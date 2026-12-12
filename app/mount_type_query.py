from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import case
from sqlalchemy.orm import Session

from app.library_models import LocationType, Manufacturer, ModuleBayType, ModulePortType, MountFamily
from app.port_type_query import (
    PAGE_SIZES, Direction, OptionsPage, Selection, Value, catalog_options, column_value,
    named_catalog_page, natural_name,
)

MountModel = type[ModulePortType] | type[ModuleBayType] | type[MountFamily] | type[LocationType] | type[Manufacturer]
MountColumn = Literal["name", "state"]


class MountCriteria(BaseModel):
    model_config = ConfigDict(extra="forbid")
    q: Value = ""
    filters: dict[MountColumn, Selection] = Field(default_factory=lambda: {
        "state": Selection(mode="include", values=["active"]),
    })

    @model_validator(mode="after")
    def validate_values(self):
        for column, selection in self.filters.items():
            for value in selection.values:
                column_value(column, value)
        return self

    def conditions(self, model: MountModel, except_column: MountColumn | None = None):
        if self.q.strip():
            yield model.name.icontains(self.q.strip(), autoescape=True)
        for column, selection in self.filters.items():
            if column != except_column:
                field = model.name if column == "name" else model.active
                values = [column_value(column, value) for value in selection.values]
                yield field.in_(values) if selection.mode == "include" else field.not_in(values)


class MountRowsQuery(MountCriteria):
    sort: MountColumn = "name"
    direction: Direction = "asc"
    page: Annotated[int, Field(ge=1, le=2147483647)] = 1
    size: Literal[25, 50, 100] = PAGE_SIZES[0]


class MountOptionsQuery(MountCriteria):
    column: MountColumn
    search: Value = ""
    after: Value | None = None

    @model_validator(mode="after")
    def validate_cursor(self):
        if self.after is not None:
            column_value(self.column, self.after)
        return self


def mount_scope(model: MountModel, workspace_id: UUID | None) -> tuple:
    return () if model is MountFamily else (model.workspace_id == workspace_id,)


def mount_rows(db: Session, model: MountModel, query: MountRowsQuery, *, workspace_id: UUID | None):
    sort = natural_name(model) if query.sort == "name" else model.active.is_(False)
    return named_catalog_page(
        db, model, tuple(query.conditions(model)), sort, query.direction, query.page, query.size,
        scope=mount_scope(model, workspace_id),
    )


def mount_options(db: Session, model: MountModel, query: MountOptionsQuery, *, workspace_id: UUID | None) -> OptionsPage:
    state = query.column == "state"
    field = model.active if state else model.name
    conditions = [*mount_scope(model, workspace_id), *query.conditions(model, query.column)]
    if query.search.strip():
        label = case((model.active, "active"), else_="archived") if state else model.name
        conditions.append(label.icontains(query.search.strip(), autoescape=True))
    if query.after is not None:
        conditions.append(field > column_value(query.column, query.after))
    return catalog_options(db, field, conditions, state=state)
