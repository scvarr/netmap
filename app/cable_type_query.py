from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import case, func
from sqlalchemy.orm import Session

from app.library_models import CableType
from app.port_type_query import (
    PAGE_SIZES, Direction, OptionsPage, Selection, Value, catalog_options, column_value,
    named_catalog_page, natural_name,
)

CableColumn = Literal["name", "state", "medium", "fiber_type"]
# Facets distinguish two meanings of NULL without persisting either as an optical mode.
MODE = case((CableType.medium == "COPPER", "NOT_APPLICABLE"),
            else_=func.coalesce(CableType.fiber_type, "UNKNOWN")).collate("C")
FIELDS = {"name": CableType.name, "state": CableType.active, "medium": CableType.medium, "fiber_type": MODE}


def cable_filter_value(column: CableColumn, value: str):
    if column == "fiber_type":
        if value in ("SM", "MM", "NOT_APPLICABLE", "UNKNOWN"):
            return value
        raise ValueError("Invalid cable optical mode filter")
    return column_value(column, value)


class CableCriteria(BaseModel):
    model_config = ConfigDict(extra="forbid")
    q: Value = ""
    filters: dict[CableColumn, Selection] = Field(default_factory=lambda: {
        "state": Selection(mode="include", values=["active"]),
    })

    @model_validator(mode="after")
    def validate_values(self):
        for column, selection in self.filters.items():
            for value in selection.values:
                cable_filter_value(column, value)
        return self

    def conditions(self, except_column: CableColumn | None = None):
        if self.q.strip():
            yield CableType.name.icontains(self.q.strip(), autoescape=True)
        for column, selection in self.filters.items():
            if column != except_column:
                values = [cable_filter_value(column, value) for value in selection.values]
                field = FIELDS[column]
                yield field.in_(values) if selection.mode == "include" else field.not_in(values)


class CableRowsQuery(CableCriteria):
    sort: CableColumn = "name"
    direction: Direction = "asc"
    page: Annotated[int, Field(ge=1, le=2147483647)] = 1
    size: Literal[25, 50, 100] = PAGE_SIZES[0]


class CableOptionsQuery(CableCriteria):
    column: CableColumn
    search: Value = ""
    after: Value | None = None

    @model_validator(mode="after")
    def validate_cursor(self):
        if self.after is not None:
            cable_filter_value(self.column, self.after)
        return self


def cable_rows(db: Session, query: CableRowsQuery):
    sort = FIELDS[query.sort]
    if query.sort == "name":
        sort = natural_name(CableType)
    elif query.sort == "state":
        sort = CableType.active.is_(False)
    return named_catalog_page(db, CableType, tuple(query.conditions()), sort, query.direction, query.page, query.size)


def cable_options(db: Session, query: CableOptionsQuery) -> OptionsPage:
    field = FIELDS[query.column]
    state = query.column == "state"
    conditions = list(query.conditions(query.column))
    if query.search.strip():
        label = case((CableType.active, "active"), else_="archived") if state else field
        conditions.append(label.icontains(query.search.strip(), autoescape=True))
    if query.after is not None:
        conditions.append(field > cable_filter_value(query.column, query.after))
    return catalog_options(db, field, conditions, state=state)
