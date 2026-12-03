from app.schemas import SaveModuleLayoutRequest, AutomaticLocationLayout
import logging
import json
import uuid
from typing import Annotated, Literal

from fastapi import Body, Depends, FastAPI, HTTPException, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, Response
from sqlalchemy import exists, select, text
from sqlalchemy.exc import DataError, IntegrityError, OperationalError
from sqlalchemy.orm import Session

from app.adjacency_resolver import StructuralAdjacencyResolver
from app.hardware_catalog import HardwareCatalog
from app.module_installation_deletion import ModuleInstallationDeletionCatalog
from app.catalog_inventory_resolver import CatalogInventoryResolver
from app.cable_labels import CableLabelCatalog
from app.database import engine, get_session
from app.perf_instrumentation import instrument_request, install_listener
from app.device_catalog import DeviceCatalog
from app.device_details_resolver import ConfiguredDeviceDetailsResolver
from app.errors import ModelError, NetMapError, ValidationError
from app.interface_resolver import InterfacePhysicalResolver
from app.l2_resolver import L2ReachabilityResolver
from app.l2_catalog import L2Catalog, L2ForwardingContextBindingInput
from app.l3_resolver import SelectedTableRouteDecisionResolver
from app.models import Cable, MapViewKey, PhysicalObject
from app.l3_reachability_resolver import ConfiguredL3ReachabilityResolver
from app.location_catalog import LocationCatalog
from app.next_hop_resolver import SelectedTableNextHopResolver
from app.nat_resolver import ConfiguredNATPolicyResolver
from app.nat_evaluation_resolver import ConfiguredNATEvaluationResolver
from app.packet_processing_plan_resolver import PacketProcessingPlanValidationResolver
from app.packet_processing_plan_selection_resolver import PacketProcessingPlanSelectionResolver
from app.packet_processing_executor import PacketProcessingPlanExecutor
from app.packet_flow_resolver import ConfiguredPacketFlowResolver
from app.optical_diagnostics import diagnose_composed_trace, diagnose_exact_traces
from app.physical_connections import (
    ConnectionPointEndpoint,
    NetworkInterfaceEndpoint,
    PhysicalConnectionCatalog,
)
from app.physical_object_details_resolver import ConfiguredPhysicalObjectDetailsResolver
from app.physical_object_l1_resolver import PhysicalObjectL1Resolver
from app.physical_object_deletion import PhysicalObjectDeletionCatalog
from app.repository import CanonicalRepository
from app.resolver import L1Resolver
from app.saved_map_catalog import SavedMapCatalog
from app.module_port_types import row_mount
from app.port_types import router as port_type_router
from app.workspace_portability import PackageError, export_package, import_package, reset_dataset
from app.base_template_review import BaseTemplateReview, publication_state
from app.module_template_review import ModuleTemplateReview
from app.routing_policy_resolver import ConfiguredRoutingPolicyResolver
from app.security_resolver import ConfiguredSecurityPolicyResolver
from app.security_evaluation_resolver import ConfiguredSecurityEvaluationResolver
from app.schemas import (
    AdjacencyCandidatesArtifact,
    AdjacencyCandidatesQuery,
    CreateConnectionPointRequest,
    CreateMapPlacementRequest, CreateMapPresentationVariantRequest,
    CreateBaseTemplateRequest,
    CreateModuleTemplateRequest, InstallModuleRequest, ReplaceTransceiverRequest,
    CreateDeviceInterfaceRequest,
    CableFiberTypeDocument, CreatePhysicalEndpointConnectionRequest,
    CreateBulkPhysicalConnectionsRequest,
    BulkCableDeletePreview,
    BulkCableDeleteRequest,
    CableReconnectRequest,
    PhysicalCompatibilityPreview,
    CableReconnectSnapshot,
    BulkCableLabelPreviewDocument,
    BulkPhysicalConnectionCreationDocument,
    BulkPhysicalConnectionItem,
    CreatePhysicalLinkRequest,
    CreateCableLabelTemplateRequest,
    CreatePhysicalObjectRequest,
    CreateMapTextAnnotationRequest,
    CreateLocationRequest,
    CreateSavedMapRequest,
    CreateL2ForwardingContextRequest,
    CatalogInventoryDocument,
    CableLabelSettingsDocument,
    CableLabelTemplateDocument,
    CableLabelTemplateListDocument,
    DeviceDetailsDocument,
    ErrorResponse,
    EvaluationView,
    InterfacePhysicalTraceArtifact,
    InterfacePhysicalTraceQuery,
    L1TraceGroupArtifact,
    L1TraceGroupQuery,
    L1TraceQuery,
    PhysicalObjectL1TraceArtifact,
    PhysicalObjectL1TraceQuery,
    L2ReachabilityQuery,
    L2ReachabilityTraceArtifact,
    L2ForwardingContextCreationDocument,
    LocationDocument,
    LocationListDocument,
    LocationSeriesRequest,
    LocationSeriesPreviewDocument,
    LocationSeriesCreatedDocument,
    MapPlacementsDocument,
    SetMapFaceRequest, MapLocationBoundaryPlacement, MapLocationGeometry, MapTextAnnotationDocument, MapPresentationVariantDocument, MapLocationStateDocument, MapLocationDirectElementChoice, SetMapLocationStateRequest,
    L3ReachabilityArtifact,
    L3ReachabilityQuery,
    NextHopResolutionArtifact,
    NextHopResolutionQuery,
    NATPolicyEvaluationArtifact,
    NATPolicyEvaluationQuery,
    PacketProcessingPlanValidationArtifact,
    PacketProcessingPlanValidationQuery,
    PacketProcessingPlanSelectionArtifact,
    PacketProcessingPlanSelectionQuery,
    PacketProcessingEvaluationArtifact,
    PacketProcessingEvaluationQuery,
    PacketFlowEvaluationArtifact,
    PacketFlowEvaluationQuery,
    BaseTemplateCreationDocument,
    BaseTemplateInstantiationDocument,
    BaseTemplateListDocument,
    BaseTemplateRevisionDocument,
    PhysicalConnectionCreationDocument,
    PhysicalEndpointConnectionCreationDocument,
    PhysicalEndpointMaterialization,
    PhysicalObjectDetailsDocument,
    PhysicalObjectLocationDocument,
    NATEvaluationArtifact,
    NATEvaluationQuery,
    MoveMapPlacementRequest,
    GroupMoveLocationRequest,
    ReplaceMapTextAnnotationRequest,
    SetMapViewLockRequest,
    GenerateCableLabelRequest,
    SetCableLabelRequest,
    SetCableLabelSettingsRequest,
    RouteDecisionArtifact,
    RouteDecisionQuery,
    RoutingPolicyEvaluationArtifact,
    RoutingPolicyEvaluationQuery,
    SecurityPolicyEvaluationArtifact,
    SecurityPolicyEvaluationQuery,
    SecurityEvaluationArtifact,
    SecurityEvaluationQuery,
    SetPhysicalObjectClassRequest,
    SetPhysicalObjectDisplayNameRequest,
    SetPhysicalObjectLocationRequest,
    SavedMapDocument,
    SavedMapListDocument,
    StructuralAdjacencyArtifact,
    StructuralAdjacencyQuery,
    TopologyProjectionDocument,
    TopologyProjectionRequest,
    TraceArtifact,
    ReparentLocationRequest,
    UpdateLocationRequest,
    UpdateCableLabelTemplateRequest,
)
from app.structural_adjacency_resolver import StructuralAdjacencyProofResolver
from app.topology_projection_resolver import ConfiguredTopologyProjectionResolver

logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s %(message)s")
logger = logging.getLogger("netmap")

app = FastAPI(title="NetMap", version="0.1.0")
app.include_router(port_type_router)
install_listener(engine)
app.middleware("http")(instrument_request)


@app.get("/v1/workspace/package")
def export_current_workspace(session: Session = Depends(get_session)) -> Response:
    with session.begin():
        session.execute(text("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY"))
        package = export_package(session)
    return Response(
        content=json.dumps(package, ensure_ascii=False, allow_nan=False),
        media_type="application/json",
        headers={"Content-Disposition": 'attachment; filename="netmap-workspace.json"'},
    )


@app.delete("/v1/workspace/dataset", status_code=204)
def reset_current_workspace(session: Session = Depends(get_session)) -> None:
    with session.begin():
        reset_dataset(session)


@app.post("/v1/workspace/package", status_code=204)
async def import_current_workspace(request: Request, session: Session = Depends(get_session)) -> None:
    body = await request.body()
    if len(body) > 50_000_000:
        raise HTTPException(413, "NetMap package exceeds the 50 MB limit")
    try:
        package = json.loads(body)
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise HTTPException(422, "Malformed NetMap package JSON") from exc
    try:
        with session.begin():
            import_package(session, package)
    except PackageError as exc:
        status = 409 if str(exc) == "Import requires a completely empty dataset" else 422
        raise HTTPException(status, str(exc)) from exc
    except (DataError, IntegrityError) as exc:
        raise HTTPException(422, "NetMap package violates dataset constraints") from exc


@app.get(
    "/v1/catalog/inventory",
    response_model=CatalogInventoryDocument,
    response_model_exclude_none=True,
    responses={422: {"model": ErrorResponse}, 409: {"model": ErrorResponse}},
)
def get_catalog_inventory(session: Session = Depends(get_session)) -> CatalogInventoryDocument:
    return CatalogInventoryResolver(CanonicalRepository(session)).resolve()


@app.get("/v1/catalog/equipment-exists")
def catalog_equipment_exists(session: Session = Depends(get_session)) -> bool:
    return bool(session.scalar(select(exists().where(PhysicalObject.id.is_not(None)))))


def _saved_map_document(detail) -> dict[str, object]:
    saved_map = detail.saved_map
    return {
        "map_ref": {"entity_type": "SavedMap", "entity_id": saved_map.id},
        "name": saved_map.name,
        "created_at": saved_map.created_at,
        "updated_at": saved_map.updated_at,
        "active_variant_ref": {"entity_type": "MapPresentationVariant", "entity_id": detail.variant.id},
        "variants": [{"variant_ref": {"entity_type": "MapPresentationVariant", "entity_id": variant.id}, "name": variant.name, "automatic_layout": variant.automatic_layout, "default_face": variant.default_face} for variant in detail.variants],
        "location_states": [{
            "location_ref": {"ref_type": "CANONICAL_FACT", "entity_type": "Location", "entity_id": state.location_id},
            "geometry": state.geometry,
            "manual_bounds": state.manual_bounds,
            "face_override": state.face_override,
            "boundary_point_id": uuid.uuid5(saved_map.id, str(state.location_id)),
            "collapsed": state.collapsed,
            "visible_direct_elements": detail.valid_location_refs[state.location_id],
        } for state in detail.location_states],
        "placements": [
            {
                "physical_object_ref": {
                    "ref_type": "CANONICAL_FACT",
                    "entity_type": "PhysicalObject",
                    "entity_id": placement.physical_object_id,
                },
                # Live canonical context for this SavedMap scene; it is not
                # MapPlacement-owned state or Location membership.
                "location_ref": (
                    {
                        "ref_type": "CANONICAL_FACT",
                        "entity_type": "Location",
                        "entity_id": placement.physical_object.location_id,
                    }
                    if placement.physical_object.location_id is not None
                    else None
                ),
                "positions": {
                    str(position.view_key): {
                        "x": position.x,
                        "y": position.y,
                        "locked": position.locked,
                        **({"face_override": position.face_override} if position.face_override is not None else {}),
                        **({"display_width": position.display_width} if position.display_width is not None else {}),
                    }
                    for position in placement.view_positions if position.variant_id == detail.variant.id
                },
            }
            for placement in detail.placements
        ],
        "text_annotations": [
            {
                "annotation_ref": {"entity_type": "MapTextAnnotation", "entity_id": annotation.id},
                "text": annotation.text,
                "position": annotation.position,
                "text_color": annotation.text_color,
                "font_size": annotation.font_size,
            }
            for annotation in detail.text_annotations
        ],
    }


@app.exception_handler(NetMapError)
async def netmap_error_handler(_request: Request, exc: NetMapError) -> JSONResponse:
    logger.warning("netmap_error code=%s details=%s", exc.code, exc.details)
    status_code = 422 if exc.code == "VALIDATION_ERROR" else 409
    return JSONResponse(
        status_code=status_code,
        content={"error": {"code": exc.code, "message": exc.message, "details": exc.details}},
    )


@app.exception_handler(RequestValidationError)
async def request_validation_error_handler(
    _request: Request, exc: RequestValidationError
) -> JSONResponse:
    error = ValidationError("Request validation failed", {"errors": exc.errors()})
    return JSONResponse(
        status_code=422,
        content={"error": {"code": error.code, "message": error.message, "details": error.details}},
    )


@app.get("/health")
def health(session: Session = Depends(get_session)) -> dict[str, str]:
    session.execute(text("SELECT 1"))
    return {"status": "ok"}


def _location_document(location) -> dict[str, object]:
    return {
        "location_ref": {
            "ref_type": "CANONICAL_FACT",
            "entity_type": "Location",
            "entity_id": location.id,
        },
        "name": location.name,
        "type": location.type,
        "parent_location_ref": (
            {
                "ref_type": "CANONICAL_FACT",
                "entity_type": "Location",
                "entity_id": location.parent_location_id,
            }
            if location.parent_location_id is not None
            else None
        ),
    }


def _physical_object_location_document(physical_object) -> dict[str, object]:
    return {
        "physical_object_ref": {
            "ref_type": "CANONICAL_FACT",
            "entity_type": "PhysicalObject",
            "entity_id": physical_object.id,
        },
        "location_ref": (
            {
                "ref_type": "CANONICAL_FACT",
                "entity_type": "Location",
                "entity_id": physical_object.location_id,
            }
            if physical_object.location_id is not None
            else None
        ),
    }


@app.get("/v1/locations", response_model=LocationListDocument, response_model_exclude_none=True)
def list_locations(session: Session = Depends(get_session)) -> LocationListDocument:
    return {"locations": [_location_document(location) for location in LocationCatalog(session).list()]}


@app.post(
    "/v1/locations",
    response_model=LocationDocument,
    response_model_exclude_none=True,
    status_code=201,
    responses={422: {"model": ErrorResponse}},
)
def create_location(
    query: CreateLocationRequest, session: Session = Depends(get_session)
) -> LocationDocument:
    with session.begin():
        location = LocationCatalog(session).create(query.name, query.type, query.parent_location_id)
        return _location_document(location)


@app.post("/v1/locations/series/preview", response_model=LocationSeriesPreviewDocument,
          responses={422: {"model": ErrorResponse}})
def preview_location_series(query: LocationSeriesRequest, session: Session = Depends(get_session)) -> LocationSeriesPreviewDocument:
    names, conflicts = LocationCatalog(session).preview_series(
        query.parent_location_id, query.pattern, query.from_, query.to, query.step, query.type
    )
    return {"names": names, "conflicts": conflicts}


@app.post("/v1/locations/series", response_model=LocationSeriesCreatedDocument,
          status_code=201, responses={422: {"model": ErrorResponse}})
def create_location_series(query: LocationSeriesRequest, session: Session = Depends(get_session)) -> LocationSeriesCreatedDocument:
    with session.begin():
        locations = LocationCatalog(session).create_series(
            query.parent_location_id, query.pattern, query.from_, query.to, query.step, query.type
        )
        return {"locations": [_location_document(location) for location in locations]}


@app.get(
    "/v1/locations/{location_id}",
    response_model=LocationDocument,
    response_model_exclude_none=True,
    responses={422: {"model": ErrorResponse}},
)
def get_location(location_id: uuid.UUID, session: Session = Depends(get_session)) -> LocationDocument:
    return _location_document(LocationCatalog(session).get(location_id))


@app.put(
    "/v1/locations/{location_id}",
    response_model=LocationDocument,
    response_model_exclude_none=True,
    responses={422: {"model": ErrorResponse}},
)
def update_location(
    location_id: uuid.UUID,
    query: UpdateLocationRequest,
    session: Session = Depends(get_session),
) -> LocationDocument:
    with session.begin():
        location = LocationCatalog(session).update(location_id, query.name, query.type)
        return _location_document(location)


@app.put(
    "/v1/locations/{location_id}/parent",
    response_model=LocationDocument,
    response_model_exclude_none=True,
    responses={422: {"model": ErrorResponse}},
)
def reparent_location(
    location_id: uuid.UUID,
    query: ReparentLocationRequest,
    session: Session = Depends(get_session),
) -> LocationDocument:
    with session.begin():
        location = LocationCatalog(session).reparent(location_id, query.parent_location_id)
        return _location_document(location)


@app.delete(
    "/v1/locations/{location_id}",
    status_code=204,
    responses={422: {"model": ErrorResponse}, 409: {"model": ErrorResponse}},
)
def delete_location(location_id: uuid.UUID, session: Session = Depends(get_session)) -> None:
    with session.begin():
        LocationCatalog(session).delete(location_id)


@app.get(
    "/v1/topology/physical-objects/{physical_object_id}/location",
    response_model=PhysicalObjectLocationDocument,
    response_model_exclude_none=True,
    responses={422: {"model": ErrorResponse}},
)
def get_physical_object_location(
    physical_object_id: uuid.UUID, session: Session = Depends(get_session)
) -> PhysicalObjectLocationDocument:
    return _physical_object_location_document(
        LocationCatalog(session).get_physical_object_location(physical_object_id)
    )


@app.put(
    "/v1/topology/physical-objects/{physical_object_id}/location",
    response_model=PhysicalObjectLocationDocument,
    response_model_exclude_none=True,
    responses={422: {"model": ErrorResponse}},
)
def set_physical_object_location(
    physical_object_id: uuid.UUID,
    query: SetPhysicalObjectLocationRequest,
    session: Session = Depends(get_session),
) -> PhysicalObjectLocationDocument:
    with session.begin():
        physical_object = LocationCatalog(session).set_physical_object_location(
            physical_object_id, query.location_id
        )
        return _physical_object_location_document(physical_object)


@app.get("/v1/maps", response_model=SavedMapListDocument)
def list_saved_maps(session: Session = Depends(get_session)) -> SavedMapListDocument:
    maps = SavedMapCatalog(session).list()
    return {"maps": [
        {"map_ref": {"entity_type": "SavedMap", "entity_id": saved_map.id}, "name": saved_map.name,
         "created_at": saved_map.created_at, "updated_at": saved_map.updated_at}
        for saved_map in maps
    ]}


@app.post("/v1/maps", response_model=SavedMapDocument, response_model_exclude_none=True, status_code=201, responses={422: {"model": ErrorResponse}, 409: {"model": ErrorResponse}})
def create_saved_map(query: CreateSavedMapRequest, session: Session = Depends(get_session)) -> SavedMapDocument:
    with session.begin():
        catalog = SavedMapCatalog(session)
        saved_map = catalog.create(query.name)
        return _saved_map_document(catalog.detail(saved_map.id))


@app.get("/v1/maps/{map_id}", response_model=SavedMapDocument, response_model_exclude_none=True, responses={422: {"model": ErrorResponse}})
def get_saved_map(map_id: uuid.UUID, variant_id: uuid.UUID | None = None, session: Session = Depends(get_session)) -> SavedMapDocument:
    return _saved_map_document(SavedMapCatalog(session).detail(map_id, variant_id))


@app.put("/v1/maps/{map_id}/presentation-variants/{variant_id}/locations/{location_id}", response_model=MapLocationStateDocument, responses={422: {"model": ErrorResponse}})
def set_map_location_state(map_id: uuid.UUID, variant_id: uuid.UUID, location_id: uuid.UUID, query: SetMapLocationStateRequest, session: Session = Depends(get_session)) -> MapLocationStateDocument:
    with session.begin():
        state = SavedMapCatalog(session).set_location_state(map_id, variant_id, location_id, query.collapsed, [
            {"entity_type": ref.entity_type, "entity_id": str(ref.entity_id)} for ref in query.visible_direct_elements
        ])
        return {"location_ref": {"ref_type": "CANONICAL_FACT", "entity_type": "Location", "entity_id": state.location_id}, "geometry": next(item.geometry for item in SavedMapCatalog(session)._location_states(variant_id) if item.location_id == location_id), "boundary_point_id": uuid.uuid5(map_id, str(location_id)), "collapsed": state.collapsed, "visible_direct_elements": state.visible_direct_elements, "face_override": state.face_override}


@app.put("/v1/maps/{map_id}/presentation-variants/{variant_id}/locations/{location_id}/boundary-placement", response_model=SavedMapDocument, response_model_exclude_none=True)
def set_map_location_boundary_placement(map_id: uuid.UUID, variant_id: uuid.UUID, location_id: uuid.UUID, query: MapLocationBoundaryPlacement, session: Session = Depends(get_session)):
    with session.begin():
        catalog = SavedMapCatalog(session)
        catalog.set_location_boundary_placement(map_id, variant_id, location_id, query.model_dump())
        return _saved_map_document(catalog.detail(map_id, variant_id))


@app.put("/v1/maps/{map_id}/presentation-variants/{variant_id}/locations/{location_id}/geometry", response_model=SavedMapDocument, response_model_exclude_none=True)
def set_map_location_geometry(map_id: uuid.UUID, variant_id: uuid.UUID, location_id: uuid.UUID, query: MapLocationGeometry, session: Session = Depends(get_session)):
    with session.begin():
        catalog = SavedMapCatalog(session)
        catalog.set_location_geometry(map_id, variant_id, location_id, query.model_dump())
        return _saved_map_document(catalog.detail(map_id, variant_id))


@app.get("/v1/maps/{map_id}/presentation-variants/{variant_id}/locations/{location_id}/direct-elements", response_model=list[MapLocationDirectElementChoice], responses={422: {"model": ErrorResponse}})
def get_map_location_direct_elements(map_id: uuid.UUID, variant_id: uuid.UUID, location_id: uuid.UUID, session: Session = Depends(get_session)) -> list[MapLocationDirectElementChoice]:
    return SavedMapCatalog(session).direct_location_elements(map_id, variant_id, location_id)


@app.put("/v1/maps/{map_id}/presentation-variants/{variant_id}/automatic-layout", response_model=SavedMapDocument)
def set_automatic_location_layout(map_id: uuid.UUID, variant_id: uuid.UUID, query: AutomaticLocationLayout | None = Body(default=None), session: Session = Depends(get_session)):
    with session.begin():
        catalog = SavedMapCatalog(session)
        catalog.set_automatic_layout(map_id, variant_id, query.model_dump(mode="json") if query else None)
        return _saved_map_document(catalog.detail(map_id, variant_id))


@app.put("/v1/maps/{map_id}/presentation-variants/{variant_id}/face", response_model=SavedMapDocument, response_model_exclude_none=True)
def set_map_default_face(map_id: uuid.UUID, variant_id: uuid.UUID, query: SetMapFaceRequest,
                         session: Session = Depends(get_session)):
    with session.begin():
        catalog = SavedMapCatalog(session)
        catalog.set_face(map_id, variant_id, query.face)
        return _saved_map_document(catalog.detail(map_id, variant_id))


@app.put("/v1/maps/{map_id}/presentation-variants/{variant_id}/face/{kind}/{entity_id}", response_model=SavedMapDocument, response_model_exclude_none=True)
def set_map_face_override(map_id: uuid.UUID, variant_id: uuid.UUID,
                          kind: Literal["locations", "objects"], entity_id: uuid.UUID,
                          query: SetMapFaceRequest, session: Session = Depends(get_session)):
    with session.begin():
        catalog = SavedMapCatalog(session)
        catalog.set_face(map_id, variant_id, query.face, kind, entity_id)
        return _saved_map_document(catalog.detail(map_id, variant_id))


@app.post("/v1/maps/{map_id}/presentation-variants", response_model=MapPresentationVariantDocument, status_code=201, responses={422: {"model": ErrorResponse}, 409: {"model": ErrorResponse}})
def create_map_presentation_variant(map_id: uuid.UUID, query: CreateMapPresentationVariantRequest, session: Session = Depends(get_session)) -> MapPresentationVariantDocument:
    with session.begin():
        catalog = SavedMapCatalog(session); variant = catalog.create_variant(map_id, query.name, query.source_variant_id)
        return {
            "variant_ref": {"entity_type": "MapPresentationVariant", "entity_id": variant.id},
            "name": variant.name,
            "automatic_layout": variant.automatic_layout,
            "default_face": variant.default_face,
        }


@app.delete("/v1/maps/{map_id}/presentation-variants/{variant_id}", status_code=204, responses={422: {"model": ErrorResponse}})
def delete_map_presentation_variant(map_id: uuid.UUID, variant_id: uuid.UUID, session: Session = Depends(get_session)) -> None:
    with session.begin():
        SavedMapCatalog(session).delete_variant(map_id, variant_id)


@app.delete("/v1/maps/{map_id}", status_code=204, responses={422: {"model": ErrorResponse}})
def delete_saved_map(map_id: uuid.UUID, session: Session = Depends(get_session)) -> None:
    with session.begin():
        SavedMapCatalog(session).delete(map_id)


def _map_placements_document(detail) -> dict[str, object]:
    document = _saved_map_document(detail)
    return {"map_ref": document["map_ref"], "placements": document["placements"]}


@app.get("/v1/maps/{map_id}/placements", response_model=MapPlacementsDocument, response_model_exclude_none=True, responses={422: {"model": ErrorResponse}})
def list_map_placements(map_id: uuid.UUID, session: Session = Depends(get_session)) -> MapPlacementsDocument:
    return _map_placements_document(SavedMapCatalog(session).placements(map_id))


@app.post("/v1/maps/{map_id}/placements", response_model=MapPlacementsDocument, response_model_exclude_none=True, status_code=201, responses={422: {"model": ErrorResponse}, 409: {"model": ErrorResponse}})
def add_map_placement(map_id: uuid.UUID, query: CreateMapPlacementRequest, variant_id: uuid.UUID | None = None, session: Session = Depends(get_session)) -> MapPlacementsDocument:
    with session.begin():
        catalog = SavedMapCatalog(session)
        catalog.add_placement(map_id, query.physical_object_id, query.x, query.y, query.display_width, variant_id)
        return _map_placements_document(catalog.placements(map_id))


@app.put("/v1/maps/{map_id}/placements/{physical_object_id}", response_model=MapPlacementsDocument, response_model_exclude_none=True, responses={422: {"model": ErrorResponse}})
def move_map_placement(map_id: uuid.UUID, physical_object_id: uuid.UUID, query: MoveMapPlacementRequest, session: Session = Depends(get_session)) -> MapPlacementsDocument:
    """Compatibility alias for the physical (`L1/PHYSICAL_OBJECT`) position."""
    with session.begin():
        catalog = SavedMapCatalog(session)
        catalog.move_placement(map_id, physical_object_id, query.x, query.y, query.display_width)
        return _map_placements_document(catalog.placements(map_id))


@app.put("/v1/maps/{map_id}/placements/{physical_object_id}/positions/{view_key}", response_model=SavedMapDocument, response_model_exclude_none=True, responses={422: {"model": ErrorResponse}})
def set_map_view_position(map_id: uuid.UUID, physical_object_id: uuid.UUID, view_key: Literal["physical", "logical"], query: MoveMapPlacementRequest, variant_id: uuid.UUID | None = None, session: Session = Depends(get_session)) -> SavedMapDocument:
    with session.begin():
        catalog = SavedMapCatalog(session)
        catalog.set_view_position(
            map_id,
            physical_object_id,
            MapViewKey.PHYSICAL if view_key == "physical" else MapViewKey.LOGICAL,
            query.x, query.y, query.display_width, variant_id,
        )
        return _saved_map_document(catalog.detail(map_id, variant_id))


@app.put("/v1/maps/{map_id}/placements/{physical_object_id}/locks/{view_key}", response_model=MapPlacementsDocument, response_model_exclude_none=True, responses={422: {"model": ErrorResponse}})
def set_map_view_lock(map_id: uuid.UUID, physical_object_id: uuid.UUID, view_key: Literal["physical", "logical"], query: SetMapViewLockRequest, variant_id: uuid.UUID | None = None, session: Session = Depends(get_session)) -> MapPlacementsDocument:
    with session.begin():
        catalog = SavedMapCatalog(session)
        catalog.set_view_lock(
            map_id,
            physical_object_id,
            MapViewKey.PHYSICAL if view_key == "physical" else MapViewKey.LOGICAL,
            query.locked, variant_id,
        )
        return _map_placements_document(catalog.placements(map_id))


@app.delete("/v1/maps/{map_id}/placements/{physical_object_id}", status_code=204, responses={422: {"model": ErrorResponse}})
def delete_map_placement(map_id: uuid.UUID, physical_object_id: uuid.UUID, session: Session = Depends(get_session)) -> None:
    with session.begin():
        SavedMapCatalog(session).remove_placement(map_id, physical_object_id)


@app.post("/v1/maps/{map_id}/presentation-variants/{variant_id}/locations/{location_id}/group-move", status_code=204, responses={422: {"model": ErrorResponse}})
def move_map_location_group(map_id: uuid.UUID, variant_id: uuid.UUID, location_id: uuid.UUID, query: GroupMoveLocationRequest, session: Session = Depends(get_session)) -> None:
    with session.begin():
        SavedMapCatalog(session).move_location_group(
            map_id, variant_id, location_id, query.delta_x, query.delta_y,
            [item.model_dump() for item in query.footprints],
        )


@app.post("/v1/maps/{map_id}/text-annotations", response_model=MapTextAnnotationDocument, status_code=201, responses={422: {"model": ErrorResponse}})
def create_map_text_annotation(map_id: uuid.UUID, query: CreateMapTextAnnotationRequest, session: Session = Depends(get_session)) -> MapTextAnnotationDocument:
    with session.begin():
        annotation = SavedMapCatalog(session).create_text_annotation(map_id, query.text, query.position.model_dump(), query.text_color, query.font_size)
        return {"annotation_ref": {"entity_type": "MapTextAnnotation", "entity_id": annotation.id}, **query.model_dump()}


@app.put("/v1/maps/{map_id}/text-annotations/{annotation_id}", response_model=MapTextAnnotationDocument, responses={422: {"model": ErrorResponse}})
def replace_map_text_annotation(map_id: uuid.UUID, annotation_id: uuid.UUID, query: ReplaceMapTextAnnotationRequest, session: Session = Depends(get_session)) -> MapTextAnnotationDocument:
    with session.begin():
        annotation = SavedMapCatalog(session).replace_text_annotation(map_id, annotation_id, query.text, query.position.model_dump(), query.text_color, query.font_size)
        return {"annotation_ref": {"entity_type": "MapTextAnnotation", "entity_id": annotation.id}, **query.model_dump()}


@app.delete("/v1/maps/{map_id}/text-annotations/{annotation_id}", status_code=204, responses={422: {"model": ErrorResponse}})
def delete_map_text_annotation(map_id: uuid.UUID, annotation_id: uuid.UUID, session: Session = Depends(get_session)) -> None:
    with session.begin():
        SavedMapCatalog(session).delete_text_annotation(map_id, annotation_id)


@app.post(
    "/v1/topology/projection",
    response_model=TopologyProjectionDocument,
    response_model_exclude_none=True,
    responses={422: {"model": ErrorResponse}, 409: {"model": ErrorResponse}},
)
def project_topology(
    query: TopologyProjectionRequest,
    session: Session = Depends(get_session),
) -> TopologyProjectionDocument:
    repository = CanonicalRepository(session)
    return ConfiguredTopologyProjectionResolver(repository).resolve(
        query, EvaluationView()
    )


@app.get(
    "/v1/topology/devices/{physical_object_id}",
    response_model=DeviceDetailsDocument,
    response_model_exclude_none=True,
    responses={422: {"model": ErrorResponse}, 409: {"model": ErrorResponse}},
)
def get_device_details(
    physical_object_id: uuid.UUID,
    session: Session = Depends(get_session),
) -> DeviceDetailsDocument:
    return ConfiguredDeviceDetailsResolver(CanonicalRepository(session)).resolve(
        physical_object_id
    )


@app.get(
    "/v1/topology/physical-objects/{physical_object_id}",
    response_model=PhysicalObjectDetailsDocument,
    response_model_exclude_none=True,
    responses={422: {"model": ErrorResponse}, 409: {"model": ErrorResponse}},
)
def get_physical_object_details(
    physical_object_id: uuid.UUID,
    session: Session = Depends(get_session),
) -> PhysicalObjectDetailsDocument:
    return ConfiguredPhysicalObjectDetailsResolver(CanonicalRepository(session)).resolve(
        physical_object_id
    )


@app.delete(
    "/v1/topology/physical-objects/{physical_object_id}",
    status_code=204,
    responses={422: {"model": ErrorResponse}, 409: {"model": ErrorResponse}},
)
def delete_physical_object(
    physical_object_id: uuid.UUID,
    session: Session = Depends(get_session),
) -> None:
    with session.begin():
        PhysicalObjectDeletionCatalog(session).delete(physical_object_id)


@app.put(
    "/v1/topology/physical-objects/{physical_object_id}/display-name",
    response_model=PhysicalObjectDetailsDocument,
    response_model_exclude_none=True,
    responses={422: {"model": ErrorResponse}, 409: {"model": ErrorResponse}},
)
def set_physical_object_display_name(
    physical_object_id: uuid.UUID,
    query: SetPhysicalObjectDisplayNameRequest,
    session: Session = Depends(get_session),
) -> PhysicalObjectDetailsDocument:
    with session.begin():
        DeviceCatalog(session).set_physical_object_display_alias(
            physical_object_id, query.display_name
        )
        return ConfiguredPhysicalObjectDetailsResolver(
            CanonicalRepository(session)
        ).resolve(physical_object_id)


@app.put(
    "/v1/topology/physical-objects/{physical_object_id}/class",
    response_model=PhysicalObjectDetailsDocument,
    response_model_exclude_none=True,
    responses={422: {"model": ErrorResponse}, 409: {"model": ErrorResponse}},
)
def set_physical_object_class(
    physical_object_id: uuid.UUID,
    query: SetPhysicalObjectClassRequest,
    session: Session = Depends(get_session),
) -> PhysicalObjectDetailsDocument:
    with session.begin():
        DeviceCatalog(session).set_physical_object_class(
            physical_object_id, query.value
        )
        return ConfiguredPhysicalObjectDetailsResolver(
            CanonicalRepository(session)
        ).resolve(physical_object_id)


@app.post(
    "/v1/library/base-templates",
    response_model=BaseTemplateCreationDocument,
    status_code=201,
    responses={422: {"model": ErrorResponse}},
)
def create_object_blueprint(
    query: CreateBaseTemplateRequest,
    session: Session = Depends(get_session),
) -> BaseTemplateCreationDocument:
    with session.begin():
        created = HardwareCatalog(session).create_initial_version(query)
        return {
            "blueprint_ref": {"entity_type": "BaseTemplate", "entity_id": created.template_id},
            "version_ref": {"entity_type": "BaseTemplateRevision", "entity_id": created.version_id},
        }


@app.get(
    "/v1/library/base-templates",
    response_model=BaseTemplateListDocument,
)
def list_base_templates(
    session: Session = Depends(get_session),
) -> BaseTemplateListDocument:
    return _template_review_snapshot(session, lambda: _base_template_list_document(session))


def _base_template_list_document(session):
    blueprints = HardwareCatalog(session).list_blueprints()
    return {
        "blueprints": [
            {
                "blueprint_ref": {"entity_type": "BaseTemplate", "entity_id": item.template_id},
                "name": item.name,
                "version_ref": {"entity_type": "BaseTemplateRevision", "entity_id": item.version_id},
                "version_number": item.version_number,
                "default_physical_object_class": item.default_physical_object_class,
                "body": {
                    "kind": item.body_kind, "width": item.width,
                    "height": item.height, "fill_color": item.fill_color,
                },
                "slot_count": item.slot_count,
                "internal_link_count": item.internal_link_count,
                "version_count": item.version_count,
                "publication_state": publication_state(session, item.template_id),
            }
            for item in blueprints
        ],
    }


@app.get(
    "/v1/library/base-templates/{template_id}/versions/{version_id}",
    response_model=BaseTemplateRevisionDocument,
    responses={422: {"model": ErrorResponse}},
)
def get_object_blueprint_version(
    template_id: uuid.UUID,
    version_id: uuid.UUID,
    session: Session = Depends(get_session),
) -> BaseTemplateRevisionDocument:
    version = HardwareCatalog(session).get_version_detail(template_id, version_id)
    return {
        "blueprint_ref": {"entity_type": "BaseTemplate", "entity_id": version.template_id},
        "name": version.name,
        "version_ref": {"entity_type": "BaseTemplateRevision", "entity_id": version.version_id},
        "version_number": version.version_number,
        "next_panel_number": version.next_panel_number,
        "default_physical_object_class": version.default_physical_object_class,
        "body": {
            "kind": version.body_kind, "width": version.width,
            "height": version.height, "fill_color": version.fill_color,
        },
        "panels": [
            {"panel_key": panel.panel_key, "panel_number": panel.panel_number, "face": panel.face,
             "display_name": panel.display_name, "x": panel.x, "y": panel.y,
             "width": panel.width, "height": panel.height}
            for panel in version.panels
        ],
        "slots": [
            {
                "key": slot.slot_key, "display_name": slot.display_name, "kind": slot.kind, "cardinality": slot.cardinality,
                "port_type_id": str(slot.port_type_id),
                "panel_key": slot.panel_key,
                "rendered_position": {"x": slot.position_x, "y": slot.position_y},
            }
            for slot in version.slots
        ],
        "bays": [{**row_mount(bay), **{key: getattr(bay, key) for key in ("bay_key", "display_name", "panel_key", "kind", "x", "y", "width", "height", "hardware_interface_key")}} for bay in version.bays],
        "internal_links": [
            {"from_slot_key": left, "to_slot_key": right, "member_mappings": mappings}
            for left, right, mappings in version.internal_links
        ],
    }


def _template_review_snapshot(session, operation):
    # Configure isolation before the first data query. No table locks: all reads
    # (draft, candidate, inputs and impact) share one PostgreSQL MVCC snapshot.
    for attempt in range(2):
        try:
            with session.begin():
                session.execute(text("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ"))
                return operation()
        except OperationalError as error:
            if getattr(error.orig, "sqlstate", None) != "40001":
                raise
            if attempt:
                raise ModelError("Draft changed concurrently; retry the request", {"reason": "DRAFT_CONFLICT"}) from error


@app.get("/v1/library/base-templates/{template_id}/draft")
def open_base_template_draft(template_id: uuid.UUID, session: Session = Depends(get_session)):
    return _template_review_snapshot(session, lambda: BaseTemplateReview(session).open(template_id))


@app.put("/v1/library/base-templates/{template_id}/draft")
def save_base_template_draft(template_id: uuid.UUID, query: CreateBaseTemplateRequest,
                             expected_generation: int, session: Session = Depends(get_session)):
    with session.begin():
        return BaseTemplateReview(session).save(template_id, query.model_dump(mode="json"), expected_generation)


@app.post("/v1/library/base-templates/{template_id}/draft/restore-source")
def restore_base_template_draft_source(template_id: uuid.UUID, expected_generation: int,
                                       session: Session = Depends(get_session)):
    with session.begin():
        return BaseTemplateReview(session).restore_source(template_id, expected_generation)


@app.post("/v1/library/base-templates/{template_id}/draft/check")
def check_base_template_draft(template_id: uuid.UUID, expected_generation: int,
                              session: Session = Depends(get_session)):
    return _template_review_snapshot(session, lambda: BaseTemplateReview(session).check(template_id, expected_generation))


@app.post("/v1/library/base-templates/{template_id}/candidates/{candidate_id}/publish")
def publish_base_template_candidate(template_id: uuid.UUID, candidate_id: uuid.UUID,
                                    session: Session = Depends(get_session)):
    # READ COMMITTED: all revalidation reads occur AFTER publication input locks.
    for attempt in range(3):
        try:
            with session.begin():
                return BaseTemplateReview(session).publish(template_id, candidate_id)
        except OperationalError as error:
            if getattr(error.orig, "sqlstate", None) not in ("40001", "40P01"):
                raise
            if attempt == 2:
                raise ModelError("Конкурирующее изменение данных. Повторите проверку изменений и публикацию.",
                                 {"reason": "PUBLICATION_CONFLICT", "recheck_required": True}) from error


@app.post("/v1/library/base-templates/{template_id}/reconcile")
def reconcile_base_template_objects(
    template_id: uuid.UUID, session: Session = Depends(get_session), *,
    object_ids: Annotated[list[uuid.UUID] | None, Query()] = None,
):
    from app.object_reconciliation import reconcile_objects
    return reconcile_objects(session, template_id, object_ids)


@app.delete(
    "/v1/library/base-templates/{template_id}",
    status_code=204,
    responses={409: {"model": ErrorResponse}, 422: {"model": ErrorResponse}},
)
def delete_object_blueprint(
    template_id: uuid.UUID,
    session: Session = Depends(get_session),
) -> None:
    with session.begin():
        HardwareCatalog(session).delete_blueprint(template_id)


@app.post(
    "/v1/topology/physical-objects",
    response_model=BaseTemplateInstantiationDocument,
    response_model_exclude_none=True,
    status_code=201,
    responses={422: {"model": ErrorResponse}, 409: {"model": ErrorResponse}},
)
def create_physical_object(
    query: CreatePhysicalObjectRequest,
    session: Session = Depends(get_session),
) -> BaseTemplateInstantiationDocument:
    with session.begin():
        created = HardwareCatalog(session).create_object(query.base_template_id, query.display_name, query.class_)
        if query.location_id is not None:
            LocationCatalog(session).set_physical_object_location(
                created.physical_object_id, query.location_id
            )
        return {
            "blueprint_ref": {"entity_type": "BaseTemplate", "entity_id": created.template_id},
            "version_ref": {"entity_type": "BaseTemplateRevision", "entity_id": created.version_id},
            "physical_object_ref": {
                "ref_type": "CANONICAL_FACT", "entity_type": "PhysicalObject", "entity_id": created.physical_object_id,
            },
            "slots": [
                {
                    "slot_key": slot.slot_key,
                    "connection_point_ref": {
                        "ref_type": "CANONICAL_FACT", "entity_type": "ConnectionPoint", "entity_id": slot.connection_point_id,
                    },
                    **({"network_interface_ref": {
                        "ref_type": "CANONICAL_FACT", "entity_type": "NetworkInterface", "entity_id": slot.network_interface_id,
                    }} if slot.network_interface_id is not None else {}),
                }
                for slot in created.slots
            ],
        }


@app.post(
    "/v1/topology/physical-objects/{physical_object_id}/connection-points",
    response_model=PhysicalObjectDetailsDocument,
    response_model_exclude_none=True,
    status_code=201,
    responses={422: {"model": ErrorResponse}, 409: {"model": ErrorResponse}},
)
def create_connection_point(
    physical_object_id: uuid.UUID,
    query: CreateConnectionPointRequest,
    session: Session = Depends(get_session),
) -> PhysicalObjectDetailsDocument:
    with session.begin():
        DeviceCatalog(session).create_connection_point(
            physical_object_id,
            query.display_name,
        )
        return ConfiguredPhysicalObjectDetailsResolver(
            CanonicalRepository(session)
        ).resolve(physical_object_id)


@app.post(
    "/v1/topology/devices/{physical_object_id}/interfaces",
    response_model=DeviceDetailsDocument,
    response_model_exclude_none=True,
    status_code=201,
    responses={422: {"model": ErrorResponse}, 409: {"model": ErrorResponse}},
)
def create_device_interface(
    physical_object_id: uuid.UUID,
    query: CreateDeviceInterfaceRequest,
    session: Session = Depends(get_session),
) -> DeviceDetailsDocument:
    with session.begin():
        DeviceCatalog(session).create_device_interface(
            physical_object_id,
            query.display_name,
        )
        return ConfiguredDeviceDetailsResolver(CanonicalRepository(session)).resolve(
            physical_object_id
        )


@app.post(
    "/v1/l2/forwarding-contexts",
    response_model=L2ForwardingContextCreationDocument,
    response_model_exclude_none=True,
    status_code=201,
    responses={422: {"model": ErrorResponse}, 409: {"model": ErrorResponse}},
)
def create_l2_forwarding_context(
    query: CreateL2ForwardingContextRequest,
    session: Session = Depends(get_session),
) -> L2ForwardingContextCreationDocument:
    def ref(entity_type: str, entity_id: uuid.UUID) -> dict[str, object]:
        return {"ref_type": "CANONICAL_FACT", "entity_type": entity_type, "entity_id": entity_id}

    try:
        with session.begin():
            created = L2Catalog(session).create_forwarding_context([
                L2ForwardingContextBindingInput(
                    interface_id=binding.interface_id,
                    ingress_exact_stacks=[
                        [label.model_dump() for label in stack]
                        for stack in binding.ingress_exact_stacks
                    ],
                    egress_emit_stack=(
                        [label.model_dump() for label in binding.egress_emit_stack]
                        if binding.egress_emit_stack is not None
                        else None
                    ),
                )
                for binding in query.bindings
            ])
            return L2ForwardingContextCreationDocument(
                forwarding_context_ref=ref("L2ForwardingContext", created.forwarding_context_id),
                bindings=[
                    {
                        "interface_ref": ref("NetworkInterface", binding.interface_id),
                        "binding_ref": ref("L2Binding", binding.binding_id),
                        "ingress_rule_refs": [ref("L2IngressRule", rule_id) for rule_id in binding.ingress_rule_ids],
                        "egress_rule_ref": (
                            ref("L2EgressRule", binding.egress_rule_id)
                            if binding.egress_rule_id is not None
                            else None
                        ),
                    }
                    for binding in created.bindings
                ],
            )
    except IntegrityError as exc:
        raise ValidationError(
            "L2 forwarding context violates canonical uniqueness constraints"
        ) from exc


@app.post(
    "/v1/topology/physical-links",
    response_model=PhysicalConnectionCreationDocument,
    status_code=201,
    responses={200: {"model": PhysicalCompatibilityPreview}, 422: {"model": ErrorResponse}, 409: {"model": ErrorResponse}},
)
def create_physical_link(
    query: CreatePhysicalLinkRequest,
    preview: bool = False,
    session: Session = Depends(get_session),
) -> PhysicalConnectionCreationDocument | Response:
    with session.begin():
        created = PhysicalConnectionCatalog(session).create_atomic_link(
            query.source_interface_id,
            query.target_interface_id,
            fiber_type=query.fiber_type,
            cable_label=query.cable_label,
            cable_label_template_id=query.cable_label_template_id,
            generate_cable_label=query.generate_cable_label,
            preview=preview,
            compatibility=query.compatibility,
        )
        if isinstance(created, PhysicalCompatibilityPreview):
            return JSONResponse(created.model_dump(mode="json"))

        def ref(entity_type: str, entity_id: uuid.UUID) -> dict[str, object]:
            return {
                "ref_type": "CANONICAL_FACT",
                "entity_type": entity_type,
                "entity_id": entity_id,
            }

        return PhysicalConnectionCreationDocument(
            source_interface_ref=ref("NetworkInterface", created.source_interface_id),
            target_interface_ref=ref("NetworkInterface", created.target_interface_id),
            cable_ref=ref("Cable", created.cable_id),
            source_binding_ref=ref(
                "InterfacePhysicalBinding", created.source_binding_id
            ),
            target_binding_ref=ref(
                "InterfacePhysicalBinding", created.target_binding_id
            ),
            connection_ref=ref("Connection", created.connection_id),
        )


@app.post(
    "/v1/topology/physical-connections",
    response_model=PhysicalEndpointConnectionCreationDocument,
    response_model_exclude_none=True,
    status_code=201,
    responses={200: {"model": PhysicalCompatibilityPreview}, 422: {"model": ErrorResponse}, 409: {"model": ErrorResponse}},
)
def create_physical_endpoint_connection(
    query: CreatePhysicalEndpointConnectionRequest,
    preview: bool = False,
    session: Session = Depends(get_session),
) -> PhysicalEndpointConnectionCreationDocument | Response:
    def endpoint(value: object) -> NetworkInterfaceEndpoint | ConnectionPointEndpoint:
        if value.kind == "NETWORK_INTERFACE":
            return NetworkInterfaceEndpoint(value.network_interface_id)
        return ConnectionPointEndpoint(value.connection_point_id, value.member_index)

    def ref(entity_type: str, entity_id: uuid.UUID) -> dict[str, object]:
        return {
            "ref_type": "CANONICAL_FACT",
            "entity_type": entity_type,
            "entity_id": entity_id,
        }

    def materialization(value: object) -> PhysicalEndpointMaterialization:
        original = value.endpoint
        if isinstance(original, NetworkInterfaceEndpoint):
            kind = "NETWORK_INTERFACE"
            endpoint_ref = ref("NetworkInterface", original.interface_id)
        else:
            kind = "CONNECTION_POINT"
            endpoint_ref = ref("ConnectionPoint", original.connection_point_id)
        return PhysicalEndpointMaterialization(
            kind=kind,
            endpoint_ref=endpoint_ref,
            connection_point_ref=ref(
                "ConnectionPoint", value.connection_point_id
            ),
            interface_binding_ref=(
                ref("InterfacePhysicalBinding", value.binding_id)
                if value.binding_id is not None
                else None
            ),
            member_index=(original.member_index or 1) if isinstance(original, ConnectionPointEndpoint) else 1,
        )

    with session.begin():
        created = PhysicalConnectionCatalog(session).create_endpoint_link(
            endpoint(query.source),
            endpoint(query.target),
            fiber_type=query.fiber_type,
            cable_label=query.cable_label,
            cable_label_template_id=query.cable_label_template_id,
            generate_cable_label=query.generate_cable_label,
            preview=preview,
            compatibility=query.compatibility,
        )
        if isinstance(created, PhysicalCompatibilityPreview):
            return JSONResponse(created.model_dump(mode="json"))
        return PhysicalEndpointConnectionCreationDocument(
            source=materialization(created.source),
            target=materialization(created.target),
            cable_ref=ref("Cable", created.cable_id),
            connection_ref=ref("Connection", created.connection_id),
        )


@app.get("/v1/topology/physical-connections/bulk-label-preview", response_model=BulkCableLabelPreviewDocument)
def preview_bulk_cable_labels(
    template_id: uuid.UUID,
    count: int,
    session: Session = Depends(get_session),
) -> BulkCableLabelPreviewDocument:
    with session.begin():
        labels = CableLabelCatalog(session).preview_batch(template_id, count)
        return BulkCableLabelPreviewDocument(labels=labels)


@app.post("/v1/topology/physical-connections/bulk", response_model=BulkPhysicalConnectionCreationDocument, status_code=201,
          responses={200: {"model": PhysicalCompatibilityPreview}, 409: {"model": ErrorResponse}})
def create_bulk_physical_connections(
    query: CreateBulkPhysicalConnectionsRequest,
    preview: bool = False,
    session: Session = Depends(get_session),
) -> BulkPhysicalConnectionCreationDocument | Response:
    pairs = [
        (ConnectionPointEndpoint(pair.source.connection_point_id, pair.source.member_index),
         ConnectionPointEndpoint(pair.target.connection_point_id, pair.target.member_index))
        for pair in query.pairs
    ]
    with session.begin():
        created = PhysicalConnectionCatalog(session).create_bulk_point_links(
            pairs, template_id=query.template_id,
            expected_generated_labels=query.expected_generated_labels,
            fiber_types=[pair.fiber_type for pair in query.pairs],
            preview=preview, compatibility=query.compatibility,
        )
        if isinstance(created, PhysicalCompatibilityPreview):
            return JSONResponse(created.model_dump(mode="json"))
        items = []
        for item in created:
            source, target = item.source.endpoint, item.target.endpoint
            assert isinstance(source, ConnectionPointEndpoint) and source.member_index is not None
            assert isinstance(target, ConnectionPointEndpoint) and target.member_index is not None
            items.append(BulkPhysicalConnectionItem(
                source_connection_point_id=source.connection_point_id,
                target_connection_point_id=target.connection_point_id,
                source_member_index=source.member_index,
                target_member_index=target.member_index,
                connection_id=item.connection_id, cable_id=item.cable_id,
            ))
        return BulkPhysicalConnectionCreationDocument(created=items)


@app.get("/v1/cables/bulk-delete-preview", response_model=BulkCableDeletePreview)
def preview_bulk_cable_delete(
    source_object_id: uuid.UUID,
    target_object_id: uuid.UUID,
    session: Session = Depends(get_session),
) -> BulkCableDeletePreview:
    return BulkCableDeletePreview(cables=PhysicalConnectionCatalog(session).preview_bulk_cable_delete(
        source_object_id, target_object_id,
    ))


@app.post("/v1/cables/bulk-delete", status_code=204, responses={409: {"model": ErrorResponse}})
def bulk_delete_cables(
    request: BulkCableDeleteRequest,
    session: Session = Depends(get_session),
) -> None:
    with session.begin():
        PhysicalConnectionCatalog(session).bulk_delete_cables(
            request.source_object_id, request.target_object_id, request.cables,
        )


@app.get("/v1/cables/{cable_id}/reconnect", response_model=CableReconnectSnapshot)
def preview_cable_reconnect(
    cable_id: uuid.UUID, session: Session = Depends(get_session),
) -> CableReconnectSnapshot:
    return PhysicalConnectionCatalog(session).preview_cable_reconnect(cable_id)


@app.post("/v1/cables/{cable_id}/reconnect", status_code=204, responses={409: {"model": ErrorResponse}})
def reconnect_cable(
    cable_id: uuid.UUID, request: CableReconnectRequest, session: Session = Depends(get_session),
) -> None:
    with session.begin():
        PhysicalConnectionCatalog(session).reconnect_cable(cable_id, request)


@app.post("/v1/cables/{cable_id}/reconnect/compatibility-preview", response_model=PhysicalCompatibilityPreview,
          responses={409: {"model": ErrorResponse}})
def preview_reconnect_compatibility(
    cable_id: uuid.UUID, request: CableReconnectRequest, session: Session = Depends(get_session),
) -> PhysicalCompatibilityPreview:
    with session.begin():
        result = PhysicalConnectionCatalog(session).reconnect_cable(cable_id, request, preview=True)
        assert result is not None
        return result


@app.delete(
    "/v1/cables/{cable_id}",
    status_code=204,
    responses={422: {"model": ErrorResponse}},
)
def delete_cable(
    cable_id: uuid.UUID,
    session: Session = Depends(get_session),
) -> None:
    with session.begin():
        PhysicalConnectionCatalog(session).delete_cable(cable_id)


def cable_label_template_document(value: object) -> CableLabelTemplateDocument:
    return CableLabelTemplateDocument(
        id=value.id,
        name=value.name,
        description=value.description,
        pattern=value.pattern,
        start_at=value.start_at,
    )


@app.put(
    "/v1/cables/{cable_id}/label",
    status_code=204,
    responses={422: {"model": ErrorResponse}},
)
def set_cable_label(
    cable_id: uuid.UUID,
    query: SetCableLabelRequest,
    session: Session = Depends(get_session),
) -> None:
    with session.begin():
        CableLabelCatalog(session).set_label(cable_id, query.label)


@app.get("/v1/cables/{cable_id}/fiber-type")
def get_cable_fiber_type(
    cable_id: uuid.UUID, session: Session = Depends(get_session),
) -> CableFiberTypeDocument:
    cable = session.get(Cable, cable_id)
    if cable is None:
        raise ValidationError("Cable does not exist")
    return CableFiberTypeDocument(fiber_type=cable.fiber_type)


@app.put("/v1/cables/{cable_id}/fiber-type", status_code=204)
def set_cable_fiber_type(
    cable_id: uuid.UUID, query: CableFiberTypeDocument, session: Session = Depends(get_session),
) -> None:
    with session.begin():
        cable = session.get(Cable, cable_id, with_for_update=True)
        if cable is None:
            raise ValidationError("Cable does not exist")
        cable.fiber_type = query.fiber_type


@app.post(
    "/v1/cables/{cable_id}/generated-label",
    status_code=204,
    responses={422: {"model": ErrorResponse}},
)
def generate_cable_label(
    cable_id: uuid.UUID,
    query: GenerateCableLabelRequest,
    session: Session = Depends(get_session),
) -> None:
    with session.begin():
        CableLabelCatalog(session).generate_label_for_cable(cable_id, query.template_id)


@app.get("/v1/cable-label-settings", response_model=CableLabelSettingsDocument)
def get_cable_label_settings(session: Session = Depends(get_session)) -> CableLabelSettingsDocument:
    settings = CableLabelCatalog(session).read_settings()
    return CableLabelSettingsDocument(unique_labels=settings.unique_labels)


@app.put(
    "/v1/cable-label-settings",
    response_model=CableLabelSettingsDocument,
    responses={422: {"model": ErrorResponse}},
)
def set_cable_label_settings(
    query: SetCableLabelSettingsRequest,
    session: Session = Depends(get_session),
) -> CableLabelSettingsDocument:
    with session.begin():
        settings = CableLabelCatalog(session).set_unique_labels(query.unique_labels)
        return CableLabelSettingsDocument(unique_labels=settings.unique_labels)


@app.get("/v1/cable-label-templates", response_model=CableLabelTemplateListDocument)
def list_cable_label_templates(session: Session = Depends(get_session)) -> CableLabelTemplateListDocument:
    return CableLabelTemplateListDocument(
        templates=[cable_label_template_document(value) for value in CableLabelCatalog(session).list_templates()]
    )


@app.post(
    "/v1/cable-label-templates",
    response_model=CableLabelTemplateDocument,
    status_code=201,
    responses={422: {"model": ErrorResponse}},
)
def create_cable_label_template(
    query: CreateCableLabelTemplateRequest,
    session: Session = Depends(get_session),
) -> CableLabelTemplateDocument:
    with session.begin():
        return cable_label_template_document(CableLabelCatalog(session).create_template(**query.model_dump()))


@app.put(
    "/v1/cable-label-templates/{template_id}",
    response_model=CableLabelTemplateDocument,
    responses={422: {"model": ErrorResponse}},
)
def update_cable_label_template(
    template_id: uuid.UUID,
    query: UpdateCableLabelTemplateRequest,
    session: Session = Depends(get_session),
) -> CableLabelTemplateDocument:
    with session.begin():
        return cable_label_template_document(CableLabelCatalog(session).update_template(template_id, **query.model_dump()))


@app.delete(
    "/v1/cable-label-templates/{template_id}",
    status_code=204,
    responses={422: {"model": ErrorResponse}},
)
def delete_cable_label_template(template_id: uuid.UUID, session: Session = Depends(get_session)) -> None:
    with session.begin():
        CableLabelCatalog(session).delete_template(template_id)


@app.delete(
    "/v1/topology/physical-connections/{connection_id}",
    status_code=204,
    responses={422: {"model": ErrorResponse}},
)
def delete_external_physical_connection(
    connection_id: uuid.UUID,
    session: Session = Depends(get_session),
) -> None:
    with session.begin():
        PhysicalConnectionCatalog(session).delete_external_connection(connection_id)


@app.post(
    "/v1/traces/packet-processing/plan-validation",
    response_model=PacketProcessingPlanValidationArtifact,
    responses={422: {"model": ErrorResponse}, 409: {"model": ErrorResponse}},
)
def validate_packet_processing_plan(
    query: PacketProcessingPlanValidationQuery,
    session: Session = Depends(get_session),
) -> PacketProcessingPlanValidationArtifact:
    repository = CanonicalRepository(session)
    return PacketProcessingPlanValidationResolver(repository).resolve(
        query, EvaluationView()
    )


@app.post(
    "/v1/traces/packet-processing/plan-selection",
    response_model=PacketProcessingPlanSelectionArtifact,
    responses={422: {"model": ErrorResponse}, 409: {"model": ErrorResponse}},
)
def select_packet_processing_plan(
    query: PacketProcessingPlanSelectionQuery,
    session: Session = Depends(get_session),
) -> PacketProcessingPlanSelectionArtifact:
    repository = CanonicalRepository(session)
    return PacketProcessingPlanSelectionResolver(repository).resolve(
        query, EvaluationView()
    )


@app.post(
    "/v1/traces/packet-processing/evaluation",
    response_model=PacketProcessingEvaluationArtifact,
    responses={422: {"model": ErrorResponse}, 409: {"model": ErrorResponse}},
)
def evaluate_packet_processing_plan(
    query: PacketProcessingEvaluationQuery,
    session: Session = Depends(get_session),
) -> PacketProcessingEvaluationArtifact:
    repository = CanonicalRepository(session)
    return PacketProcessingPlanExecutor(repository).resolve(query, EvaluationView())


@app.post(
    "/v1/traces/packet-flow/evaluation",
    response_model=PacketFlowEvaluationArtifact,
    responses={422: {"model": ErrorResponse}, 409: {"model": ErrorResponse}},
)
def evaluate_packet_flow(
    query: PacketFlowEvaluationQuery,
    session: Session = Depends(get_session),
) -> PacketFlowEvaluationArtifact:
    repository = CanonicalRepository(session)
    return ConfiguredPacketFlowResolver(repository).resolve(
        query, EvaluationView()
    )


@app.post(
    "/v1/traces/l1",
    response_model=TraceArtifact,
    responses={422: {"model": ErrorResponse}, 409: {"model": ErrorResponse}},
)
def trace_l1(
    query: L1TraceQuery, session: Session = Depends(get_session)
) -> TraceArtifact:
    session.connection(execution_options={"isolation_level": "REPEATABLE READ"})
    repository = CanonicalRepository(session)
    result = L1Resolver(repository).resolve(query, EvaluationView())
    diagnose_exact_traces(session, [result])
    return result


@app.post(
    "/v1/traces/l1/group",
    response_model=L1TraceGroupArtifact,
    responses={422: {"model": ErrorResponse}},
)
def trace_l1_group(
    query: L1TraceGroupQuery, session: Session = Depends(get_session)
) -> L1TraceGroupArtifact:
    session.connection(execution_options={"isolation_level": "REPEATABLE READ"})
    result = L1Resolver(CanonicalRepository(session)).resolve_group(query, EvaluationView())
    diagnose_exact_traces(session, result.results)
    return result


@app.post(
    "/v1/traces/interfaces/physical",
    response_model=InterfacePhysicalTraceArtifact,
    responses={422: {"model": ErrorResponse}, 409: {"model": ErrorResponse}},
)
def trace_interface_physical(
    query: InterfacePhysicalTraceQuery,
    session: Session = Depends(get_session),
) -> InterfacePhysicalTraceArtifact:
    session.connection(execution_options={"isolation_level": "REPEATABLE READ"})
    repository = CanonicalRepository(session)
    result = InterfacePhysicalResolver(repository).resolve(query, EvaluationView())
    diagnose_composed_trace(session, result)
    return result


@app.post(
    "/v1/traces/physical-objects/l1",
    response_model=PhysicalObjectL1TraceArtifact,
    responses={422: {"model": ErrorResponse}, 409: {"model": ErrorResponse}},
)
def trace_physical_objects_l1(
    query: PhysicalObjectL1TraceQuery,
    session: Session = Depends(get_session),
) -> PhysicalObjectL1TraceArtifact:
    session.connection(execution_options={"isolation_level": "REPEATABLE READ"})
    result = PhysicalObjectL1Resolver(CanonicalRepository(session)).resolve(query, EvaluationView())
    diagnose_composed_trace(session, result)
    return result


@app.post(
    "/v1/traces/l2/reachability",
    response_model=L2ReachabilityTraceArtifact,
    responses={422: {"model": ErrorResponse}, 409: {"model": ErrorResponse}},
)
def trace_l2_reachability(
    query: L2ReachabilityQuery,
    session: Session = Depends(get_session),
) -> L2ReachabilityTraceArtifact:
    repository = CanonicalRepository(session)
    return L2ReachabilityResolver(repository).resolve(query, EvaluationView())


@app.post(
    "/v1/traces/l3/route-decision",
    response_model=RouteDecisionArtifact,
    responses={422: {"model": ErrorResponse}, 409: {"model": ErrorResponse}},
)
def trace_l3_route_decision(
    query: RouteDecisionQuery,
    session: Session = Depends(get_session),
) -> RouteDecisionArtifact:
    repository = CanonicalRepository(session)
    return SelectedTableRouteDecisionResolver(repository).resolve(
        query, EvaluationView()
    )


@app.post(
    "/v1/traces/l3/next-hop-resolution",
    response_model=NextHopResolutionArtifact,
    responses={422: {"model": ErrorResponse}, 409: {"model": ErrorResponse}},
)
def trace_l3_next_hop_resolution(
    query: NextHopResolutionQuery,
    session: Session = Depends(get_session),
) -> NextHopResolutionArtifact:
    repository = CanonicalRepository(session)
    return SelectedTableNextHopResolver(repository).resolve(query, EvaluationView())


@app.post(
    "/v1/traces/l3/adjacency-candidates",
    response_model=AdjacencyCandidatesArtifact,
    responses={422: {"model": ErrorResponse}, 409: {"model": ErrorResponse}},
)
def trace_l3_adjacency_candidates(
    query: AdjacencyCandidatesQuery,
    session: Session = Depends(get_session),
) -> AdjacencyCandidatesArtifact:
    repository = CanonicalRepository(session)
    return StructuralAdjacencyResolver(repository).resolve(query, EvaluationView())


@app.post(
    "/v1/traces/l3/structural-adjacency",
    response_model=StructuralAdjacencyArtifact,
    responses={422: {"model": ErrorResponse}, 409: {"model": ErrorResponse}},
)
def trace_l3_structural_adjacency(
    query: StructuralAdjacencyQuery,
    session: Session = Depends(get_session),
) -> StructuralAdjacencyArtifact:
    repository = CanonicalRepository(session)
    return StructuralAdjacencyProofResolver(repository).resolve(
        query, EvaluationView()
    )


@app.post(
    "/v1/traces/l3/reachability",
    response_model=L3ReachabilityArtifact,
    responses={422: {"model": ErrorResponse}, 409: {"model": ErrorResponse}},
)
def trace_l3_reachability(
    query: L3ReachabilityQuery,
    session: Session = Depends(get_session),
) -> L3ReachabilityArtifact:
    repository = CanonicalRepository(session)
    return ConfiguredL3ReachabilityResolver(repository).resolve(
        query, EvaluationView()
    )


@app.post(
    "/v1/traces/routing/policy-evaluation",
    response_model=RoutingPolicyEvaluationArtifact,
    responses={422: {"model": ErrorResponse}, 409: {"model": ErrorResponse}},
)
def evaluate_routing_policy(
    query: RoutingPolicyEvaluationQuery,
    session: Session = Depends(get_session),
) -> RoutingPolicyEvaluationArtifact:
    repository = CanonicalRepository(session)
    return ConfiguredRoutingPolicyResolver(repository).resolve(
        query, EvaluationView()
    )


@app.post(
    "/v1/traces/security/policy-evaluation",
    response_model=SecurityPolicyEvaluationArtifact,
    responses={422: {"model": ErrorResponse}, 409: {"model": ErrorResponse}},
)
def evaluate_security_policy(
    query: SecurityPolicyEvaluationQuery,
    session: Session = Depends(get_session),
) -> SecurityPolicyEvaluationArtifact:
    repository = CanonicalRepository(session)
    return ConfiguredSecurityPolicyResolver(repository).resolve(
        query, EvaluationView()
    )


@app.post(
    "/v1/traces/security/evaluation",
    response_model=SecurityEvaluationArtifact,
    responses={422: {"model": ErrorResponse}, 409: {"model": ErrorResponse}},
)
def evaluate_security_stages(
    query: SecurityEvaluationQuery,
    session: Session = Depends(get_session),
) -> SecurityEvaluationArtifact:
    repository = CanonicalRepository(session)
    return ConfiguredSecurityEvaluationResolver(repository).resolve(
        query, EvaluationView()
    )


@app.post(
    "/v1/traces/nat/policy-evaluation",
    response_model=NATPolicyEvaluationArtifact,
    responses={422: {"model": ErrorResponse}, 409: {"model": ErrorResponse}},
)
def evaluate_nat_policy(
    query: NATPolicyEvaluationQuery,
    session: Session = Depends(get_session),
) -> NATPolicyEvaluationArtifact:
    repository = CanonicalRepository(session)
    return ConfiguredNATPolicyResolver(repository).resolve(
        query, EvaluationView()
    )


@app.post(
    "/v1/traces/nat/evaluation",
    response_model=NATEvaluationArtifact,
    responses={422: {"model": ErrorResponse}, 409: {"model": ErrorResponse}},
)
def evaluate_nat_stages(
    query: NATEvaluationQuery,
    session: Session = Depends(get_session),
) -> NATEvaluationArtifact:
    repository = CanonicalRepository(session)
    return ConfiguredNATEvaluationResolver(repository).resolve(
        query, EvaluationView()
    )


@app.post("/v1/library/module-templates", status_code=201)
def create_module_template(query: CreateModuleTemplateRequest, session: Session = Depends(get_session)):
    with session.begin():
        return HardwareCatalog(session).create_module(query)


@app.get("/v1/library/module-templates")
def list_module_templates(session: Session = Depends(get_session)):
    def read():
        from app.module_template_review import publication_state as module_publication_state
        result = HardwareCatalog(session).list_modules()
        for module in result["modules"]:
            module["publication_state"] = module_publication_state(session, uuid.UUID(module["template_id"]))
        return result
    return _template_review_snapshot(session, read)


@app.get("/v1/library/module-templates/{template_id}/draft")
def open_module_template_draft(template_id: uuid.UUID, session: Session = Depends(get_session)):
    return _template_review_snapshot(session, lambda: ModuleTemplateReview(session).open(template_id))


@app.put("/v1/library/module-templates/{template_id}/draft")
def save_module_template_draft(template_id: uuid.UUID, query: CreateModuleTemplateRequest,
                               expected_generation: int, session: Session = Depends(get_session)):
    with session.begin():
        return ModuleTemplateReview(session).save(template_id, query.model_dump(mode="json"), expected_generation)


@app.post("/v1/library/module-templates/{template_id}/draft/restore-source")
def restore_module_template_draft_source(template_id: uuid.UUID, expected_generation: int,
                                         session: Session = Depends(get_session)):
    with session.begin():
        return ModuleTemplateReview(session).restore_source(template_id, expected_generation)


@app.post("/v1/library/module-templates/{template_id}/draft/check")
def check_module_template_draft(template_id: uuid.UUID, expected_generation: int,
                                session: Session = Depends(get_session)):
    return _template_review_snapshot(session, lambda: ModuleTemplateReview(session).check(template_id, expected_generation))


@app.delete(
    "/v1/library/module-templates/{template_id}",
    status_code=204,
    responses={409: {"model": ErrorResponse}, 422: {"model": ErrorResponse}},
)
def delete_module_template(template_id: uuid.UUID, session: Session = Depends(get_session)) -> None:
    with session.begin():
        HardwareCatalog(session).delete_module(template_id)


@app.get("/v1/topology/physical-objects/{physical_object_id}/configuration")
def get_object_configuration(physical_object_id: uuid.UUID, session: Session = Depends(get_session)):
    return HardwareCatalog(session).configuration_document(physical_object_id)


@app.post("/v1/topology/physical-objects/{physical_object_id}/module-installations", status_code=201)
def install_module(physical_object_id: uuid.UUID, query: InstallModuleRequest, session: Session = Depends(get_session)):
    with session.begin():
        return HardwareCatalog(session).install_module(physical_object_id, query)


@app.delete(
    "/v1/topology/physical-objects/{physical_object_id}/module-installations/{installation_id}",
    responses={409: {"model": ErrorResponse}, 422: {"model": ErrorResponse}},
)
def delete_module_installation(physical_object_id: uuid.UUID, installation_id: uuid.UUID, session: Session = Depends(get_session)):
    with session.begin():
        ModuleInstallationDeletionCatalog(session).delete(physical_object_id, installation_id)
        return HardwareCatalog(session).configuration_document(physical_object_id)


@app.post("/v1/topology/physical-objects/{physical_object_id}/module-installations/{installation_id}/replacement",
          responses={409: {"model": ErrorResponse}, 422: {"model": ErrorResponse}})
def replace_transceiver(physical_object_id: uuid.UUID, installation_id: uuid.UUID,
                        query: ReplaceTransceiverRequest, session: Session = Depends(get_session),
                        preview: bool = False):
    try:
        with session.begin() as transaction:
            result = ModuleInstallationDeletionCatalog(session).replace_transceiver(
                physical_object_id, installation_id, query, preview=preview)
            if preview:
                transaction.rollback()
            return result
    except OperationalError as error:
        if getattr(error.orig, "sqlstate", None) not in ("40001", "40P01", "55P03"):
            raise
        raise ModelError("Конкурирующее изменение конфигурации. Повторите действие.",
                         {"reason": "TRANSCEIVER_REPLACEMENT_BUSY"}) from error


@app.post("/v1/library/module-templates/{template_id}/candidates/{candidate_id}/publish")
def publish_module_template_candidate(template_id: uuid.UUID, candidate_id: uuid.UUID,
                                    session: Session = Depends(get_session)):
    # READ COMMITTED: all revalidation reads occur AFTER publication input locks.
    for attempt in range(3):
        try:
            with session.begin():
                return ModuleTemplateReview(session).publish(template_id, candidate_id)
        except OperationalError as error:
            if getattr(error.orig, "sqlstate", None) not in ("40001", "40P01"):
                raise
            if attempt == 2:
                raise ModelError("Конкурирующее изменение данных. Повторите проверку изменений и публикацию.",
                                 {"reason": "PUBLICATION_CONFLICT", "recheck_required": True}) from error


@app.post("/v1/library/module-templates/{template_id}/reconcile")
def reconcile_module_installations(
    template_id: uuid.UUID, session: Session = Depends(get_session), *,
    installation_ids: Annotated[list[uuid.UUID] | None, Query()] = None,
):
    from app.module_reconciliation import reconcile_installations
    return reconcile_installations(session, template_id, installation_ids)


@app.put("/v1/topology/physical-objects/{physical_object_id}/module-installations/{installation_id}/layout")
def save_module_layout(physical_object_id: uuid.UUID, installation_id: uuid.UUID,
                       query: SaveModuleLayoutRequest, session: Session = Depends(get_session)):
    from app.module_layout_editing import save_layout
    try:
        with session.begin():
            save_layout(session, physical_object_id, installation_id, query)
            return HardwareCatalog(session).configuration_document(physical_object_id)
    except OperationalError as error:
        if getattr(error.orig, "sqlstate", None) not in ("40001", "40P01", "55P03"):
            raise
        raise ModelError("Конкурирующее изменение компоновки. Повторите действие.",
                         {"reason": "MODULE_LAYOUT_BUSY"}) from error
