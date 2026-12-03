"""LAB-02B.2 routes, loaded only by the experimental Compose command."""
from collections import defaultdict
from typing import Annotated, Literal
from uuid import UUID

from fastapi import Depends
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import String, and_, cast, func, select
from sqlalchemy.orm import Session, joinedload

from app.cable_labels import resolved_cable_label
from app.catalog_inventory_resolver import CatalogInventoryResolver
from app.database import get_session
from app.device_catalog import DISPLAY_ALIAS_KEY, PHYSICAL_OBJECT_CLASS_KEY, DeviceCatalog
from app.main import app
from app.models import Cable, Connection, ConnectionPoint, EntityMetadata, PhysicalObject
from app.module_endpoint_names import EndpointNames
from app.repository import CanonicalRepository
from app.schemas import CatalogInventoryCableItem, CatalogInventoryEquipmentItem, CatalogInventoryOccupancy, ProjectionSourceRef
from perf.safety import require_confirmed_perf_database

PAGE_SIZE = 100
PREFIX = "/lab/inventory"
require_confirmed_perf_database()


class PageQuery(BaseModel):
    model_config = ConfigDict(extra="forbid")
    after: UUID | None = None
    object_ids: list[UUID] | None = Field(default=None, max_length=100)
    q: str | None = Field(default=None, min_length=1, max_length=80)


class EquipmentQuery(PageQuery):
    object_class: str | None = Field(default=None, min_length=1, max_length=255)


class CableQuery(PageQuery):
    fiber_type: Literal["SM", "MM"] | None = None


class OccupancyQuery(BaseModel):
    model_config = ConfigDict(extra="forbid")
    object_ids: list[UUID] = Field(max_length=2)


class Page[T](BaseModel):
    items: list[T]
    next_after: UUID | None = None


class OccupancyItem(BaseModel):
    physical_object_ref: ProjectionSourceRef
    occupancy: CatalogInventoryOccupancy | None


def _search_label(label, identifier, kind, query):
    fallback = func.concat(kind + " ", func.substr(cast(identifier, String), 1, 8))
    return func.coalesce(label, fallback).icontains(query, autoescape=True)


def _incident_connections(object_ids):
    points = select(ConnectionPoint.id).where(ConnectionPoint.physical_object_id.in_(object_ids)).cte("scope_points")
    return select(Connection.id).join(points, points.c.id == Connection.point_a_id).union(
        select(Connection.id).join(points, points.c.id == Connection.point_b_id)
    )


class InventoryPages(CatalogInventoryResolver):
    def _page(self, statement, identifier, after):
        if after is not None:
            statement = statement.where(identifier > after)
        return list(self.repository.session.scalars(statement.order_by(identifier).limit(PAGE_SIZE + 1)))

    def _occupancy_context(self, object_ids):
        points = self.repository.get_physical_read_points(object_ids)
        members = self.repository.get_physical_connection_member_records(object_ids=object_ids)
        return self._points_by_object(points), self._external_points(members)

    def equipment(self, query: EquipmentQuery) -> Page[CatalogInventoryEquipmentItem]:
        identifier = PhysicalObject.id
        statement = select(identifier)
        if query.object_ids is not None:
            statement = statement.where(identifier.in_(query.object_ids))
        if query.q is not None:
            statement = statement.outerjoin(EntityMetadata, and_(
                EntityMetadata.physical_object_id == identifier, EntityMetadata.key == DISPLAY_ALIAS_KEY
            )).where(_search_label(EntityMetadata.value, identifier, "PhysicalObject", query.q))
        if query.object_class is not None:
            class_match = select(EntityMetadata.id).where(
                EntityMetadata.physical_object_id == identifier, EntityMetadata.key == PHYSICAL_OBJECT_CLASS_KEY,
                EntityMetadata.value == query.object_class,
            ).correlate(PhysicalObject).exists()
            statement = statement.where(class_match)
        selected = self._page(statement, identifier, query.after)
        object_ids = selected[:PAGE_SIZE]
        if not object_ids:
            return Page[CatalogInventoryEquipmentItem](items=[])
        catalog = DeviceCatalog(self.repository.session)
        aliases = catalog.physical_object_display_aliases(object_ids)
        classes = catalog.physical_object_classes(object_ids)
        memberships = self._map_memberships(object_ids)
        points, connected = self._occupancy_context(object_ids)
        items = [self._equipment_item(oid, aliases.get(oid), classes.get(oid), memberships[oid], points, connected)
                 for oid in object_ids]
        return Page[CatalogInventoryEquipmentItem](
            items=items, next_after=object_ids[-1] if len(selected) > PAGE_SIZE else None,
        )

    def cables(self, query: CableQuery) -> Page[CatalogInventoryCableItem]:
        statement = select(Cable).options(joinedload(Cable.connection))
        if query.object_ids is not None:
            statement = statement.where(Cable.connection_id.in_(_incident_connections(query.object_ids)))
        if query.q is not None:
            statement = statement.where(_search_label(Cable.label, Cable.id, "Cable", query.q))
        if query.fiber_type is not None:
            statement = statement.where(Cable.fiber_type == query.fiber_type)
        selected = self._page(statement, Cable.id, query.after)
        cables = selected[:PAGE_SIZE]
        if not cables:
            return Page[CatalogInventoryCableItem](items=[])
        point_ids = {pid for cable in cables for pid in (cable.connection.point_a_id, cable.connection.point_b_id)}
        points = self.repository.get_physical_read_points((), peer_point_ids=point_ids)
        points_by_id = {point.point_id: point for point in points}
        point_aliases = EndpointNames(self.repository.session).connection_points(sorted(point_ids))
        object_aliases = DeviceCatalog(self.repository.session).physical_object_display_aliases(
            sorted({point.physical_object_id for point in points})
        )
        members = self.repository.get_physical_connection_member_records(
            connection_ids=[cable.connection_id for cable in cables],
        )
        members_by_connection = defaultdict(list)
        for member in members:
            members_by_connection[member.connection_id].append(member)
        items = [self._cable(cable, points_by_id, point_aliases, object_aliases, members_by_connection[cable.connection_id])
                 for cable in cables]
        return Page[CatalogInventoryCableItem](
            items=items, next_after=cables[-1].id if len(selected) > PAGE_SIZE else None,
        )

    def occupancy(self, query: OccupancyQuery) -> list[OccupancyItem]:
        object_ids = list(self.repository.session.scalars(
            select(PhysicalObject.id).where(PhysicalObject.id.in_(query.object_ids)).order_by(PhysicalObject.id)
        ))
        if not object_ids:
            return []
        points, connected = self._occupancy_context(object_ids)
        return [
            OccupancyItem(physical_object_ref=self._ref("PhysicalObject", oid),
                          occupancy=self._occupancy(points.get(oid, ()), connected.get(oid, ()))
            )
            for oid in object_ids
        ]


SessionDependency = Annotated[Session, Depends(get_session)]


@app.post(PREFIX + "/equipment", response_model_exclude_none=True)
def inventory_equipment(query: EquipmentQuery, session: SessionDependency) -> Page[CatalogInventoryEquipmentItem]:
    return InventoryPages(CanonicalRepository(session)).equipment(query)


@app.post(PREFIX + "/cables", response_model_exclude_none=True)
def inventory_cables(query: CableQuery, session: SessionDependency) -> Page[CatalogInventoryCableItem]:
    return InventoryPages(CanonicalRepository(session)).cables(query)


@app.post(PREFIX + "/occupancy", response_model_exclude_none=True)
def inventory_occupancy(query: OccupancyQuery, session: SessionDependency) -> list[OccupancyItem]:
    return InventoryPages(CanonicalRepository(session)).occupancy(query)
