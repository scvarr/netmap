from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator
from sqlalchemy import Integer, String, case, cast, func, literal_column, select, true
from sqlalchemy.orm import Session

from app.library_models import PortType

NAME_LIMIT = 255
PAGE_SIZES = (25, 50, 100)
OPTION_SIZE = 25
Column = Literal["name", "medium", "cardinality", "state"]
Direction = Literal["asc", "desc"]
Value = Annotated[str, StringConstraints(max_length=NAME_LIMIT, pattern=r"^[^\x00]*$")]

columns = {
    "name": PortType.name,
    "medium": PortType.medium,
    "cardinality": func.cardinality(PortType.members, type_=Integer),
    "state": PortType.active,
}

# Keep digit runs numeric without casting to a bounded integer. Equal numeric runs,
# including leading zeroes, compare equally. UUID breaks ties in either direction.
natural_name = literal_column("""
    ARRAY(SELECT CASE WHEN part[1] ~ '^[0-9]'
        THEN '0' || lpad(length(ltrim(part[1], '0'))::text, 3, '0') || ltrim(part[1], '0')
        ELSE '1' || lower(part[1]) END
      FROM regexp_matches(port_types.name, '[0-9]+|[^0-9]+', 'g')
        WITH ORDINALITY AS pieces(part, position)
      ORDER BY position)
""").collate("C")


class Selection(BaseModel):
    model_config = ConfigDict(extra="forbid")
    mode: Literal["include", "exclude"]
    values: Annotated[list[Value], Field(max_length=2048)]


def column_value(column: Column, value: str):
    if column == "state":
        if value in ("active", "archived"):
            return value == "active"
    elif column == "cardinality":
        if value.isascii() and value.isdecimal() and len(value) <= 10 and 0 < int(value) <= 2147483647:
            return int(value)
    elif column == "name":
        if value:
            return value
    elif value in ("COPPER", "FIBER"):
        return value
    raise ValueError(f"Invalid value for {column}")


class Criteria(BaseModel):
    model_config = ConfigDict(extra="forbid")
    q: Value = ""
    filters: dict[Column, Selection] = Field(default_factory=lambda: {
        "state": Selection(mode="include", values=["active"]),
    })

    @model_validator(mode="after")
    def validate_values(self):
        for column, selection in self.filters.items():
            for value in selection.values:
                column_value(column, value)
        return self

    def conditions(self, except_column: Column | None = None):
        if self.q.strip():
            yield PortType.name.icontains(self.q.strip(), autoescape=True)
        for column, selection in self.filters.items():
            if column != except_column:
                values = [column_value(column, value) for value in selection.values]
                field = columns[column]
                yield field.in_(values) if selection.mode == "include" else field.not_in(values)


class RowsQuery(Criteria):
    sort: Column = "name"
    direction: Direction = "asc"
    page: Annotated[int, Field(ge=1, le=2147483647)] = 1
    size: Literal[25, 50, 100] = PAGE_SIZES[0]


class OptionsQuery(Criteria):
    column: Column
    search: Value = ""
    after: Value | None = None

    @model_validator(mode="after")
    def validate_cursor(self):
        if self.after is not None:
            column_value(self.column, self.after)
        return self


class OptionsPage(BaseModel):
    values: list[str]
    next_cursor: str | None


def query_rows(db: Session, query: RowsQuery):
    conditions = tuple(query.conditions())
    counts = select(func.count().label("total")).select_from(PortType).where(*conditions).cte("counts")
    # One statement gives rows, total and page clamping a common MVCC snapshot.
    # Numeric pages permit arbitrary jumps without reading preceding pages over HTTP.
    last = func.greatest(1, (counts.c.total + query.size - 1) // query.size)
    page_number = func.least(query.page, last)
    offset = select((page_number - 1) * query.size).scalar_subquery()
    sort_column = natural_name if query.sort == "name" else columns[query.sort]
    # False represents archived. Order by its displayed state key (active first).
    if query.sort == "state":
        sort_column = PortType.active.is_(False)
    sort_key = sort_column.label("sort_key")
    order = (lambda value: value.asc()) if query.direction == "asc" else (lambda value: value.desc())
    # Sort just the query keys. Large member arrays and metadata are loaded for the bounded page.
    page = (select(PortType.id, PortType.name, sort_key).where(*conditions)
            .order_by(order(sort_key), order(PortType.id)).limit(query.size).offset(offset).cte("port_page"))
    duplicate_names = (select(PortType.name).where(PortType.name.in_(select(page.c.name)))
                       .group_by(PortType.name).having(func.count() > 1).cte("duplicate_names"))
    has_any = select(PortType.id).exists()
    statement = (select(PortType, counts.c.total, page_number, has_any, duplicate_names.c.name)
                 .select_from(counts).outerjoin(page, true())
                 .outerjoin(PortType, PortType.id == page.c.id)
                 .outerjoin(duplicate_names, duplicate_names.c.name == page.c.name)
                 .order_by(order(page.c.sort_key), order(page.c.id)))
    result = db.execute(statement).all()
    _, total, actual_page, catalog_has_rows, _ = result[0]
    return (
        [record[0] for record in result if record[0] is not None],
        total, actual_page, catalog_has_rows,
        sorted({record[4] for record in result if record[4] is not None}),
    )


def query_options(db: Session, query: OptionsQuery) -> OptionsPage:
    field = columns[query.column]
    conditions = list(query.conditions(query.column))
    if query.search.strip():
        label = case((PortType.active, "active"), else_="archived") if query.column == "state" else cast(field, String)
        conditions.append(label.icontains(query.search.strip(), autoescape=True))
    if query.after is not None:
        conditions.append(field > column_value(query.column, query.after))
    rows = db.scalars(select(field).where(*conditions).distinct().order_by(field).limit(OPTION_SIZE + 1)).all()
    values = [
        ("active" if value else "archived") if query.column == "state" else str(value)
        for value in rows[:OPTION_SIZE]
    ]
    return OptionsPage(values=values, next_cursor=values[-1] if len(rows) > OPTION_SIZE else None)
