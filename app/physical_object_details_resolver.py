import re
import uuid
from collections import defaultdict

from sqlalchemy import and_, select

from app.physical_compatibility import point_member_designations
from app.module_endpoint_names import EndpointNames
from app.device_catalog import DeviceCatalog, DisplayAliasRecord
from app.cable_labels import resolved_cable_label
from app.models import BuiltInEndpointDefinition, ObjectConfiguration, BuiltInEndpointMapping, Cable, InterfacePhysicalBinding, ConnectionPoint, Location, PhysicalObject, BaseTemplate, BaseTemplateRevision, PresentationPanel
from app.repository import CanonicalRepository, PhysicalBindingRecord
from app.schemas import ObjectConfigurationProvenance, BlueprintLibraryRef, BlueprintSlotMetadata, ConnectionPointDetails, DirectInterfaceBindingDetails, ExternalPhysicalAttachmentDetails, InternalPhysicalCounterpartDetails, PhysicalObjectDetails, PhysicalObjectDetailsDocument, ProjectionSourceRef, PhysicalPanelDetails, EndpointPanelContext


class ConfiguredPhysicalObjectDetailsResolver:
    def __init__(self, repository: CanonicalRepository) -> None:
        self.repository = repository

    def resolve(self, physical_object_id: uuid.UUID) -> PhysicalObjectDetailsDocument:
        object_scope = self.repository.require_physical_objects([physical_object_id])
        catalog = DeviceCatalog(self.repository.session)
        incident = self.repository.get_physical_connection_member_records(object_ids=object_scope)
        members_by_point = defaultdict(list)
        for member in incident:
            members_by_point[member.point_a_id].append(member)
            members_by_point[member.point_b_id].append(member)
        endpoint_ids = set(members_by_point)
        peer_point_ids = {
            point_id
            for member in incident
            for point_id, object_id in ((member.point_a_id, member.object_a_id), (member.point_b_id, member.object_b_id))
            if object_id != physical_object_id
        }
        read_points = self.repository.get_physical_read_points(object_scope, peer_point_ids=peer_point_ids)
        points = tuple(point for point in read_points if point.physical_object_id == physical_object_id)
        point_ids = {point.point_id for point in points}
        point_by_id = {point.point_id: point for point in read_points}
        cables_by_connection = {
            cable.connection_id: cable
            for cable in self.repository.session.scalars(select(Cable).where(Cable.connection_id.in_({member.connection_id for member in incident})))
        }
        canonical_aliases = catalog.connection_point_display_aliases(list(point_ids))
        point_aliases = EndpointNames(self.repository.session).connection_points(list(endpoint_ids | point_ids))
        object_ids = {point_by_id[endpoint].physical_object_id for endpoint in endpoint_ids}
        object_aliases = catalog.physical_object_display_aliases(list(object_ids | {physical_object_id}))
        object_class = catalog.physical_object_classes([physical_object_id]).get(physical_object_id)
        bindings_by_point: dict[uuid.UUID, list[PhysicalBindingRecord]] = {point_id: [] for point_id in point_ids}
        for binding in self.repository.session.scalars(select(InterfacePhysicalBinding).where(InterfacePhysicalBinding.point_id.in_(point_ids)).order_by(InterfacePhysicalBinding.point_id, InterfacePhysicalBinding.id)):
            bindings_by_point[binding.point_id].append(PhysicalBindingRecord(binding.id, binding.interface_id, binding.point_id, binding.point_member))
        interface_ids = {binding.interface_id for values in bindings_by_point.values() for binding in values}
        interface_aliases = EndpointNames(self.repository.session).network_interfaces(list(interface_ids))
        built_in = _built_in_panel_contexts(self.repository.session, endpoint_ids | point_ids)
        provenance, slots, contexts, panels = self._blueprint_instance(physical_object_id, built_in, point_ids)
        designations = point_member_designations(self.repository.session, endpoint_ids | point_ids)
        details = [
            self._point_details(
                point, point_aliases.get(point.point_id), members_by_point[point.point_id], point_by_id,
                point_aliases, object_aliases, bindings_by_point[point.point_id],
                interface_aliases, slots.get(point.point_id), cables_by_connection,
                canonical_aliases.get(point.point_id), built_in, designations,
            )
            for point in points
        ]
        for detail in details:
            detail.panel_context = contexts.get(detail.connection_point_ref.entity_id)
        details.sort(key=lambda value: self._natural_key(value.ordering_key))
        owners = self.repository.get_physical_read_owners(object_scope)
        object_alias = object_aliases.get(physical_object_id)
        return PhysicalObjectDetailsDocument(physical_object=PhysicalObjectDetails(source_ref=self._ref("PhysicalObject", physical_object_id), label=self._label(object_alias, "PhysicalObject", physical_object_id), label_source=None if object_alias else "TECHNICAL_FALLBACK", class_=(object_class.value if object_class else None)), blueprint_provenance=provenance, panels=panels, connection_points=details, owned_interface_count=len(owners), gaps=[], warnings=[])

    def _point_details(self, point, alias, point_members, point_by_id, point_aliases, object_aliases, bindings, interface_aliases, slot, cables_by_connection, canonical_alias, built_in, designations):
        refs = [self._ref("ConnectionPoint", point.point_id)]
        if alias and alias.metadata_id: refs.append(self._ref("EntityMetadata", alias.metadata_id))
        direct_bindings = []
        for binding in bindings:
            interface_alias = interface_aliases.get(binding.interface_id)
            evidence = [self._ref("InterfacePhysicalBinding", binding.binding_id), self._ref("NetworkInterface", binding.interface_id)]
            refs.extend(evidence)
            direct_bindings.append(DirectInterfaceBindingDetails(interface_ref=self._ref("NetworkInterface", binding.interface_id), label=self._label(interface_alias, "NetworkInterface", binding.interface_id), label_source=None if interface_alias else "TECHNICAL_FALLBACK", evidence_refs=evidence))
        internal, external, external_connections = [], [], set()
        for member in point_members:
            peer_point_id = member.point_b_id if member.point_a_id == point.point_id else member.point_a_id
            peer_object_id = point_by_id[peer_point_id].physical_object_id
            evidence = [self._ref("Connection", member.connection_id), self._ref("ConnectionMember", member.connection_member_id)]
            refs.extend(evidence)
            peer_alias = point_aliases.get(peer_point_id)
            module_context = getattr(peer_alias, "context", {})
            peer_panel_name = (
                built_in[peer_point_id][1].display_name if peer_point_id in built_in
                else module_context.get("panel_display_name")
            )
            peer_label = self._label(peer_alias, "ConnectionPoint", peer_point_id)
            if module_context:
                peer_label = f"{module_context['bay_display_name']} / {module_context['local_display_name']}"
            if peer_object_id == point.physical_object_id:
                internal.append(InternalPhysicalCounterpartDetails(connection_point_ref=self._ref("ConnectionPoint", peer_point_id), label=peer_label, panel_name=peer_panel_name, label_source=None if peer_alias else "TECHNICAL_FALLBACK", connection_ref=self._ref("Connection", member.connection_id), evidence_refs=evidence))
                continue
            external_connections.add(member.connection_id)
            cable = cables_by_connection.get(member.connection_id)
            if cable is not None:
                evidence.append(self._ref("Cable", cable.id))
            local_is_a = member.point_a_id == point.point_id
            local_index = member.point_a_member if local_is_a else member.point_b_member
            remote_index = member.point_b_member if local_is_a else member.point_a_member
            external.append(ExternalPhysicalAttachmentDetails(
                local_member_index=local_index,
                remote_member_index=remote_index,
                remote_member_designation=designations.get(peer_point_id, {}).get(remote_index, str(remote_index)),
                kind="CABLE" if cable is not None else "DIRECT_CONNECTION",
                connection_ref=self._ref("Connection", member.connection_id),
                evidence_refs=evidence,
                cable_ref=self._ref("Cable", cable.id) if cable is not None else None,
                cable_label=resolved_cable_label(cable)[0] if cable is not None else None,
                remote_physical_object_ref=self._ref("PhysicalObject", peer_object_id),
                remote_physical_object_label=self._label(object_aliases.get(peer_object_id), "PhysicalObject", peer_object_id),
                remote_connection_point_ref=self._ref("ConnectionPoint", peer_point_id),
                remote_panel_name=peer_panel_name,
                remote_connection_point_label=peer_label,
            ))
        occupied = {attachment.local_member_index for attachment in external}
        point_designations = designations.get(point.point_id, {})
        members = [
            {"index": index, "designation": point_designations.get(index, str(index)), "occupied": index in occupied}
            for index in range(1, point.cardinality + 1)
        ]
        return ConnectionPointDetails(members=members, canonical_label=(canonical_alias.value if canonical_alias else None), connection_point_ref=self._ref("ConnectionPoint", point.point_id), label=self._label(alias, "ConnectionPoint", point.point_id), label_source=None if alias else "TECHNICAL_FALLBACK", cardinality=point.cardinality, incident_connection_count=len({member.connection_id for member in point_members}), external_connection_count=len(external_connections), direct_interface_binding_count=len(bindings), ordering_key=slot.slot_key if slot else self._label(alias, "ConnectionPoint", point.point_id), blueprint_slot=slot, direct_interface_bindings=direct_bindings, internal_physical_counterparts=internal, external_physical_attachments=external, source_refs=self._dedupe_refs(refs))

    def _blueprint_instance(self, object_id, built_in, point_ids):
        row = self.repository.session.execute(select(ObjectConfiguration, BaseTemplateRevision, BaseTemplate).join(BaseTemplateRevision, BaseTemplateRevision.id == ObjectConfiguration.base_revision_id).join(BaseTemplate, BaseTemplate.id == BaseTemplateRevision.template_id).where(ObjectConfiguration.physical_object_id == object_id)).one_or_none()
        if row is None:
            return None, {}, {}, []
        _, version, blueprint = row
        panels = [
            PhysicalPanelDetails(
                panel_key=panel.panel_key, display_name=panel.display_name,
                panel_number=panel.panel_number, face=panel.face,
            )
            for panel in self.repository.session.scalars(
                select(PresentationPanel).where(PresentationPanel.base_revision_id == version.id)
                .order_by(PresentationPanel.panel_number)
            )
        ]
        slots = {}
        contexts = {}
        for point_id in point_ids & built_in.keys():
            slot, panel = built_in[point_id]
            slots[point_id] = BlueprintSlotMetadata(slot_key=slot.slot_key, kind=slot.kind, port_type_id=slot.port_type_id)
            contexts[point_id] = EndpointPanelContext(
                panel_key=panel.panel_key, panel_name=panel.display_name, port_name=slot.display_name,
            )
        from app.hardware_catalog import HardwareCatalog
        configuration = HardwareCatalog(self.repository.session).configuration_document(object_id)
        installed = [bay["installation"] for bay in configuration["bays"] if bay["installation"]]
        for installation in [*installed, *configuration["nested_installations"]]:
            for endpoint in installation["endpoints"]:
                point_id = uuid.UUID(endpoint["connection_point_id"])
                contexts[point_id] = EndpointPanelContext(
                    panel_key=endpoint["panel_key"], panel_name=endpoint["panel_display_name"], port_name=endpoint["local_display_name"],
                    module_name=installation["name"], bay_name=endpoint["bay_display_name"],
                )
                slots[point_id] = BlueprintSlotMetadata(
                    slot_key=f"{installation['id']}:{endpoint['key']}", kind=endpoint["kind"],
                    port_type_id=endpoint["port_type_id"],
                )
        return ObjectConfigurationProvenance(blueprint_ref=BlueprintLibraryRef(entity_type="BaseTemplate", entity_id=blueprint.id), version_ref=BlueprintLibraryRef(entity_type="BaseTemplateRevision", entity_id=version.id), version_number=version.version_number), slots, contexts, panels

    @staticmethod
    def _label(alias: DisplayAliasRecord | None, entity_type: str, entity_id: uuid.UUID) -> str: return alias.value if alias else f"{entity_type} {str(entity_id)[:8]}"
    @staticmethod
    def _ref(entity_type: str, entity_id: uuid.UUID) -> ProjectionSourceRef: return ProjectionSourceRef(ref_type="CANONICAL_FACT", entity_type=entity_type, entity_id=entity_id)
    @staticmethod
    def _dedupe_refs(refs):
        by_key = {(ref.entity_type, str(ref.entity_id)): ref for ref in refs}
        return [by_key[key] for key in sorted(by_key)]
    @staticmethod
    def _natural_key(value: str): return tuple(int(part) if part.isdigit() else part.casefold() for part in re.split(r"(\d+)", value))


def _built_in_panel_contexts(session, point_ids):
    rows = session.execute(
        select(BuiltInEndpointMapping.connection_point_id, BuiltInEndpointDefinition, PresentationPanel)
        .select_from(BuiltInEndpointMapping)
        .join(BuiltInEndpointDefinition, BuiltInEndpointDefinition.id == BuiltInEndpointMapping.definition_id)
        .join(ObjectConfiguration, and_(
            ObjectConfiguration.id == BuiltInEndpointMapping.configuration_id,
            ObjectConfiguration.base_revision_id == BuiltInEndpointDefinition.base_revision_id,
        ))
        .join(PresentationPanel, and_(
            PresentationPanel.base_revision_id == ObjectConfiguration.base_revision_id,
            PresentationPanel.panel_key == BuiltInEndpointDefinition.panel_key,
        ))
        .where(BuiltInEndpointMapping.connection_point_id.in_(point_ids))
    )
    return {point_id: (slot, panel) for point_id, slot, panel in rows}


def cable_endpoint_addresses(session, point_ids):
    """Resolve addresses for the requested cable ends in one batch, independent of maps."""
    points = tuple(session.scalars(select(ConnectionPoint).where(ConnectionPoint.id.in_(point_ids))))
    object_ids = {point.physical_object_id for point in points}
    names = EndpointNames(session).connection_points(list(point_ids))
    object_names = DeviceCatalog(session).physical_object_display_aliases(list(object_ids))
    designations = point_member_designations(session, point_ids)
    built_in = _built_in_panel_contexts(session, point_ids)
    panels = {(owner_id, panel.panel_key): panel for owner_id, panel in session.execute(
        select(ObjectConfiguration.physical_object_id, PresentationPanel)
        .join(PresentationPanel, PresentationPanel.base_revision_id == ObjectConfiguration.base_revision_id)
        .where(ObjectConfiguration.physical_object_id.in_(object_ids))
    )}
    locations_by_object = dict(session.execute(
        select(PhysicalObject.id, PhysicalObject.location_id).where(PhysicalObject.id.in_(object_ids))
    ).all())
    ancestors = select(Location.id, Location.name, Location.parent_location_id).where(
        Location.id.in_({location_id for location_id in locations_by_object.values() if location_id is not None})
    ).cte("endpoint_locations", recursive=True)
    ancestors = ancestors.union(select(Location.id, Location.name, Location.parent_location_id)
                                .join(ancestors, Location.id == ancestors.c.parent_location_id))
    locations = {row.id: row for row in session.execute(select(ancestors))}

    addresses = {}
    for point in points:
        point_id, object_id = point.id, point.physical_object_id
        name = names.get(point_id)
        context = getattr(name, "context", {})
        panel = panels.get((object_id, context.get("panel_key")))
        label = name.value if name else None
        if point_id in built_in:
            slot, panel = built_in[point_id]
            label = slot.display_name
        elif context:
            label = name.value.removeprefix(f"{context['panel_display_name']} / ")
        location_path = []
        location_id = locations_by_object[object_id]
        seen = set()
        while location_id in locations and location_id not in seen:
            location = locations[location_id]
            location_path.append({"location_id": str(location.id), "name": location.name})
            seen.add(location_id)
            location_id = location.parent_location_id
        addresses[point_id] = {
            "point_id": str(point_id),
            "object_id": str(object_id),
            "object_label": object_names[object_id].value if object_id in object_names else None,
            "point_label": label,
            "panel": ({"panel_key": panel.panel_key, "name": panel.display_name,
                       "face": panel.face, "number": panel.panel_number} if panel else None),
            "location_path": list(reversed(location_path)),
            "cardinality": point.cardinality,
            "members": [{"index": index, "designation": designations.get(point_id, {}).get(index, str(index))}
                        for index in range(1, point.cardinality + 1)],
        }
    return addresses
