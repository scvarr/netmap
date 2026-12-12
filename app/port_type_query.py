from typing import Annotated, Literal, TypeVar
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator
from sqlalchemy import Integer, String, case, cast, func, literal_column, select, true
from sqlalchemy.orm import Session

from app.library_models import FormFactor, LocationType, Manufacturer, ModuleBayType, ModulePortType, MountFamily, PortType
from app.transceiver_models import TransceiverTemplate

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

NamedCatalog = (
    type[PortType] | type[ModuleBayType] | type[ModulePortType] | type[MountFamily] | type[FormFactor]
    | type[LocationType] | type[Manufacturer]
)
OwnedDefinition = TypeVar("OwnedDefinition", bound=PortType | ModulePortType | ModuleBayType | LocationType | Manufacturer)


def natural_name(model: NamedCatalog | type[TransceiverTemplate]):
    # Only the mapped table name is interpolated. Equal digit runs, including
    # leading zeroes, compare equally without converting to bounded integers.
    return literal_column(f"""
        ARRAY(SELECT CASE WHEN part[1] ~ '^[0-9]'
            THEN '0' || lpad(length(ltrim(part[1], '0'))::text, 3, '0') || ltrim(part[1], '0')
            ELSE '1' || lower(part[1]) END
          FROM regexp_matches({model.__tablename__}.name, '[0-9]+|[^0-9]+', 'g')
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


def get_port_type(db: Session, port_type_id: UUID, *, workspace_id: UUID | None,
                  lock: Literal["update", "share", "key_share"] | None = None) -> PortType | None:
    return get_owned_definition(db, PortType, port_type_id, workspace_id=workspace_id, lock=lock)


def get_owned_definition(
    db: Session, model: type[OwnedDefinition], identifier: UUID, *, workspace_id: UUID | None,
    lock: Literal["update", "share", "key_share"] | None = None,
) -> OwnedDefinition | None:
    statement = select(model).where(model.id == identifier, model.workspace_id == workspace_id)
    if lock is not None:
        statement = statement.with_for_update(read=lock != "update", key_share=lock == "key_share")
        statement = statement.execution_options(populate_existing=True)
    return db.scalar(statement)


def query_rows(db: Session, query: RowsQuery, *, workspace_id: UUID | None):
    sort_column = natural_name(PortType) if query.sort == "name" else columns[query.sort]
    if query.sort == "state":
        sort_column = PortType.active.is_(False)
    return named_catalog_page(
        db, PortType, tuple(query.conditions()), sort_column, query.direction, query.page, query.size,
        scope=(PortType.workspace_id == workspace_id,),
    )


def named_catalog_page(db: Session, model: NamedCatalog, conditions, sort_column, direction: Direction,
                       requested_page: int, size: int, *, scope: tuple = ()):
    conditions = (*scope, *conditions)
    counts = select(func.count().label("total")).select_from(model).where(*conditions).cte("counts")
    # One statement gives rows, total and page clamping a common MVCC snapshot.
    # Numeric pages permit arbitrary jumps without reading preceding pages over HTTP.
    last = func.greatest(1, (counts.c.total + size - 1) // size)
    page_number = func.least(requested_page, last)
    offset = select((page_number - 1) * size).scalar_subquery()
    sort_key = sort_column.label("sort_key")
    order = (lambda value: value.asc()) if direction == "asc" else (lambda value: value.desc())
    # Load metadata only for the bounded page. Detect duplicate names across the whole catalog.
    page = (select(model.id, model.name, sort_key).where(*conditions)
            .order_by(order(sort_key), order(model.id)).limit(size).offset(offset).cte("catalog_page"))
    duplicate_names = (select(model.name).where(*scope, model.name.in_(select(page.c.name)))
                       .group_by(model.name).having(func.count() > 1).cte("duplicate_names"))
    has_any = select(model.id).where(*scope).exists()
    statement = (select(model, counts.c.total, page_number, has_any, duplicate_names.c.name)
                 .select_from(counts).outerjoin(page, true())
                 .outerjoin(model, model.id == page.c.id)
                 .outerjoin(duplicate_names, duplicate_names.c.name == page.c.name)
                 .order_by(order(page.c.sort_key), order(page.c.id)))
    result = db.execute(statement).all()
    _, total, actual_page, catalog_has_rows, _ = result[0]
    return (
        [record[0] for record in result if record[0] is not None],
        total, actual_page, catalog_has_rows,
        sorted({record[4] for record in result if record[4] is not None}),
    )


def query_options(db: Session, query: OptionsQuery, *, workspace_id: UUID | None) -> OptionsPage:
    field = columns[query.column]
    conditions = [PortType.workspace_id == workspace_id, *query.conditions(query.column)]
    if query.search.strip():
        label = case((PortType.active, "active"), else_="archived") if query.column == "state" else cast(field, String)
        conditions.append(label.icontains(query.search.strip(), autoescape=True))
    if query.after is not None:
        conditions.append(field > column_value(query.column, query.after))
    return catalog_options(db, field, conditions, state=query.column == "state")


def catalog_options(db: Session, field, conditions, *, state: bool) -> OptionsPage:
    rows = db.scalars(select(field).where(*conditions).distinct().order_by(field).limit(OPTION_SIZE + 1)).all()
    values = [
        ("active" if value else "archived") if state else str(value)
        for value in rows[:OPTION_SIZE]
    ]
    return OptionsPage(values=values, next_cursor=values[-1] if len(rows) > OPTION_SIZE else None)
