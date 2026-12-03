import uuid
from collections import defaultdict

from sqlalchemy import select, union
from sqlalchemy.orm import joinedload

from app.module_endpoint_names import EndpointNames
from app.device_catalog import DeviceCatalog, DisplayAliasRecord
from app.cable_labels import resolved_cable_label
from app.models import Cable, Connection, MapPlacement, PhysicalObject, SavedMap
from app.repository import CanonicalRepository, ConnectionPointRecord
from app.schemas import (
    CatalogInventoryCableEndpoint,
    CatalogInventoryCableItem,
    CatalogInventoryDocument,
    CatalogInventoryEquipmentItem,
    CatalogInventoryMapMembership,
    CatalogInventoryOccupancy,
    ProjectionSourceRef,
    SavedMapRef,
)


class CatalogInventoryResolver:
    """Bulk public read model for catalog inventory; it does not use projections."""

    def __init__(self, repository: CanonicalRepository) -> None:
        self.repository = repository

    def resolve(self) -> CatalogInventoryDocument:
        object_ids = self.repository.get_physical_object_ids()
        catalog = DeviceCatalog(self.repository.session)
        object_scope = select(PhysicalObject.id)
        aliases = catalog.physical_object_display_aliases(object_scope)
        classes = catalog.physical_object_classes(object_scope)
        points = self.repository.get_physical_read_points(None)
        members = self.repository.get_physical_connection_member_records()
        cable_points = union(
            select(Connection.point_a_id.label("point_id")).join(Cable),
            select(Connection.point_b_id.label("point_id")).join(Cable),
        ).subquery()
        point_aliases = EndpointNames(self.repository.session).connection_points(select(cable_points.c.point_id))
        points_by_id = {point.point_id: point for point in points}
        points_by_object = self._points_by_object(points)
        connected_by_object = self._external_points(members)
        members_by_connection = defaultdict(list)
        for member in members:
            members_by_connection[member.connection_id].append(member)
        memberships = self._map_memberships()

        equipment = [
            self._equipment_item(object_id, aliases.get(object_id), classes.get(object_id),
                                 memberships[object_id], points_by_object, connected_by_object)
            for object_id in object_ids
        ]
        cables = [
            self._cable(cable, points_by_id, point_aliases, aliases, members_by_connection.get(cable.connection_id, ()))
            for cable in self.repository.session.scalars(
                select(Cable).options(joinedload(Cable.connection)).order_by(Cable.id)
            )
        ]
        return CatalogInventoryDocument(equipment=equipment, cables=cables, gaps=[], warnings=[])

    def _equipment_item(self, object_id, alias, object_class, memberships, points_by_object, connected_by_object):
        return CatalogInventoryEquipmentItem(
            physical_object_ref=self._ref("PhysicalObject", object_id),
            label=self._label(alias, "PhysicalObject", object_id),
            label_source=None if alias else "TECHNICAL_FALLBACK",
            class_=object_class.value if object_class else None,
            occupancy=self._occupancy(points_by_object.get(object_id, ()), connected_by_object.get(object_id, ())),
            map_memberships=memberships,
        )

    def _map_memberships(self, object_ids=None) -> dict[uuid.UUID, list[CatalogInventoryMapMembership]]:
        values: dict[uuid.UUID, list[CatalogInventoryMapMembership]] = defaultdict(list)
        statement = (
            select(MapPlacement.physical_object_id, SavedMap.id, SavedMap.name)
            .join(SavedMap, SavedMap.id == MapPlacement.map_id)
            .order_by(MapPlacement.physical_object_id, SavedMap.name, SavedMap.id)
        )
        if object_ids is not None:
            statement = statement.where(MapPlacement.physical_object_id.in_(object_ids))
        for object_id, map_id, name in self.repository.session.execute(statement):
            values[object_id].append(CatalogInventoryMapMembership(map_ref=SavedMapRef(entity_id=map_id), name=name))
        return values

    @staticmethod
    def _points_by_object(points: tuple[ConnectionPointRecord, ...]) -> dict[uuid.UUID, tuple[ConnectionPointRecord, ...]]:
        values: dict[uuid.UUID, list[ConnectionPointRecord]] = defaultdict(list)
        for point in points:
            values[point.physical_object_id].append(point)
        return {object_id: tuple(items) for object_id, items in values.items()}

    @staticmethod
    def _external_points(members):
        values = defaultdict(set)
        for member in members:
            if member.object_a_id != member.object_b_id:
                values[member.object_a_id].add(member.point_a_id)
                values[member.object_b_id].add(member.point_b_id)
        return values

    @staticmethod
    def _occupancy(points, externally_connected) -> CatalogInventoryOccupancy | None:
        if any(point.cardinality != 1 for point in points):
            return None
        total = len(points)
        connected = sum(point.point_id in externally_connected for point in points)
        return CatalogInventoryOccupancy(total_ports=total, connected_ports=connected, free_ports=total - connected)

    def _cable(self, cable, point_by_id, point_aliases, object_aliases, cable_members) -> CatalogInventoryCableItem:
        endpoints = []
        connection = cable.connection
        evidence = [
            self._ref("Cable", cable.id),
            self._ref("Connection", connection.id),
            *(self._ref("ConnectionMember", member.connection_member_id) for member in cable_members),
        ]
        for point_id in (connection.point_a_id, connection.point_b_id):
            object_id = point_by_id[point_id].physical_object_id
            endpoints.append(CatalogInventoryCableEndpoint(
                remote_physical_object_ref=self._ref("PhysicalObject", object_id),
                remote_physical_object_label=self._label(object_aliases.get(object_id), "PhysicalObject", object_id),
                remote_connection_point_ref=self._ref("ConnectionPoint", point_id),
                remote_connection_point_label=self._label(point_aliases.get(point_id), "ConnectionPoint", point_id),
                evidence_refs=evidence,
            ))
        endpoints.sort(key=lambda item: (str(item.remote_physical_object_ref.entity_id), str(item.remote_connection_point_ref.entity_id)))
        label, label_source = resolved_cable_label(cable)
        return CatalogInventoryCableItem(
            cable_ref=self._ref("Cable", cable.id),
            connection_ref=self._ref("Connection", connection.id),
            label=label,
            label_source=label_source,
            endpoint_a=endpoints[0],
            endpoint_b=endpoints[1],
            gaps=[],
            warnings=[],
        )

    @staticmethod
    def _label(alias: DisplayAliasRecord | None, entity_type: str, entity_id: uuid.UUID) -> str:
        return alias.value if alias else f"{entity_type} {str(entity_id)[:8]}"

    @staticmethod
    def _ref(entity_type: str, entity_id: uuid.UUID) -> ProjectionSourceRef:
        return ProjectionSourceRef(ref_type="CANONICAL_FACT", entity_type=entity_type, entity_id=entity_id)
