import re
from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, BeforeValidator, ConfigDict, Field, PlainSerializer, model_validator
from sqlalchemy import String, case, cast, func, or_, select
from sqlalchemy.orm import Session

from app.library_models import FormFactor, MountFamily
from app.port_type_query import (
    OPTION_SIZE, PAGE_SIZES, Direction, OptionsPage, Selection, Value, catalog_options,
    column_value, named_catalog_page, natural_name,
)

MIN_MM = Decimal("0.001")
MAX_MM = Decimal("999999999.999")
DIMENSION_PATTERN = re.compile(r"[0-9]{1,9}(?:\.[0-9]{1,3})?")
NO_FAMILY = "-"
FormColumn = Literal["name", "mount_family_id", "width_mm", "height_mm", "state"]


def parse_dimension(value: object) -> Decimal:
    if isinstance(value, Decimal):
        parsed = value
    elif isinstance(value, str) and DIMENSION_PATTERN.fullmatch(value):
        parsed = Decimal(value)
    else:
        raise ValueError("Expected decimal millimetres as a string with at most three fractional digits")
    if not parsed.is_finite() or not MIN_MM <= parsed <= MAX_MM or parsed != round(parsed, 3):
        raise ValueError("Dimension is outside the supported range or precision")
    return parsed


def dimension_text(value: Decimal) -> str:
    return format(value.normalize(), "f")


Dimension = Annotated[
    Decimal, BeforeValidator(parse_dimension, json_schema_input_type=str),
    PlainSerializer(dimension_text, when_used="json"),
]
FAMILY_VALUE = func.coalesce(cast(FormFactor.mount_family_id, String), NO_FAMILY).collate("C")
fields = {
    "name": FormFactor.name,
    "mount_family_id": FormFactor.mount_family_id,
    "width_mm": FormFactor.width_mm,
    "height_mm": FormFactor.height_mm,
    "state": FormFactor.active,
}


def filter_value(column: FormColumn, value: str):
    if column in ("width_mm", "height_mm"):
        return parse_dimension(value)
    if column == "mount_family_id":
        return value if value == NO_FAMILY else str(UUID(value))
    return column_value(column, value)


class FormCriteria(BaseModel):
    model_config = ConfigDict(extra="forbid")
    q: Value = ""
    filters: dict[FormColumn, Selection] = Field(default_factory=lambda: {
        "state": Selection(mode="include", values=["active"]),
    })

    @model_validator(mode="after")
    def validate_values(self):
        for column, selection in self.filters.items():
            for value in selection.values:
                filter_value(column, value)
        return self

    def conditions(self, except_column: FormColumn | None = None):
        if self.q.strip():
            yield FormFactor.name.icontains(self.q.strip(), autoescape=True)
        for column, selection in self.filters.items():
            if column != except_column:
                values = [filter_value(column, value) for value in selection.values]
                field = fields[column]
                if column == "mount_family_id":
                    matches = field.in_([UUID(value) for value in values if value != NO_FAMILY])
                    matches = or_(field.is_(None), matches) if NO_FAMILY in values else field.is_not(None) & matches
                    yield matches if selection.mode == "include" else ~matches
                else:
                    yield field.in_(values) if selection.mode == "include" else field.not_in(values)


class FormRowsQuery(FormCriteria):
    sort: FormColumn = "name"
    direction: Direction = "asc"
    page: Annotated[int, Field(ge=1, le=2147483647)] = 1
    size: Literal[25, 50, 100] = PAGE_SIZES[0]


class FormOptionsQuery(FormCriteria):
    column: FormColumn
    search: Value = ""
    after: Value | None = None

    @model_validator(mode="after")
    def validate_cursor(self):
        if self.after is not None:
            filter_value(self.column, self.after)
        return self


class FamilyReference(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    name: str
    active: bool
    display_identifier: str | None


class FamilyOptionsPage(OptionsPage):
    families: list[FamilyReference]


def form_rows(db: Session, query: FormRowsQuery):
    if query.sort == "name":
        sort = natural_name(FormFactor)
    elif query.sort == "mount_family_id":
        # PostgreSQL places NULL last ascending and first descending.
        sort = select(natural_name(MountFamily)).select_from(MountFamily).where(
            MountFamily.id == FormFactor.mount_family_id,
        ).scalar_subquery()
    elif query.sort == "state":
        sort = FormFactor.active.is_(False)
    else:
        sort = fields[query.sort]
    return named_catalog_page(db, FormFactor, tuple(query.conditions()), sort, query.direction, query.page, query.size)


def form_options(db: Session, query: FormOptionsQuery) -> OptionsPage | FamilyOptionsPage:
    column = query.column
    field = FAMILY_VALUE if column == "mount_family_id" else fields[column]
    conditions = list(query.conditions(column))
    if query.after is not None:
        conditions.append(field > filter_value(column, query.after))
    if column == "mount_family_id":
        choices = select(field.label("value"), FormFactor.mount_family_id.label("family_id")).select_from(FormFactor)
        if query.search.strip():
            choices = choices.join(MountFamily)
            conditions.append(MountFamily.name.icontains(query.search.strip(), autoescape=True))
        page = choices.where(*conditions).distinct().order_by(field).limit(OPTION_SIZE + 1).subquery()
        rows = db.execute(select(page.c.value, MountFamily).select_from(page)
                          .outerjoin(MountFamily, MountFamily.id == page.c.family_id).order_by(page.c.value)).all()
        values = [value for value, _ in rows[:OPTION_SIZE]]
        families = [family for _, family in rows[:OPTION_SIZE] if family is not None]
        # A committed filter can include a family outside the current facet page or search.
        selected = query.filters.get(column)
        if selected and query.after is None:
            missing = {UUID(value) for value in selected.values if value != NO_FAMILY} - {row.id for row in families}
            if missing:
                families.extend(db.scalars(select(MountFamily).where(MountFamily.id.in_(missing))).all())
        return FamilyOptionsPage(values=values, next_cursor=values[-1] if len(rows) > OPTION_SIZE else None,
                                 families=[FamilyReference.model_validate(family) for family in families])
    if query.search.strip():
        if column == "state":
            label = case((FormFactor.active, "active"), else_="archived")
        elif column in ("width_mm", "height_mm"):
            label = cast(func.trim_scale(field), String)
        else:
            label = FormFactor.name
        conditions.append(label.icontains(query.search.strip(), autoescape=True))
    if column in ("width_mm", "height_mm"):
        field = func.trim_scale(field)
    return catalog_options(db, field, conditions, state=column == "state")
