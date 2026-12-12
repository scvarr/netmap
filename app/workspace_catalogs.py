from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Body, Request
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.auth_routes import Denied, Source
from app.auth_service import SignedIn
from app.library import (
    MOUNT_MODELS, Lifecycle, LocationTypeDocument, LocationTypePage, ManufacturerCreate, ManufacturerDocument,
    ManufacturerEdit, ManufacturerPage, MountCatalog, MountCreate, MountEdit, MountTypeDocument, MountTypePage,
    apply_location_type_change, apply_manufacturer_change, apply_mount_change, location_type_page, manufacturer_page,
    mount_type_page,
)
from app.library_models import LocationType, Manufacturer
from app.mount_type_query import MountOptionsQuery, MountRowsQuery, mount_options
from app.port_type_query import OptionsPage, OwnedDefinition, get_owned_definition
from app.workspace_catalog_operations import (
    WorkspaceCatalogConfirmation, WorkspaceCatalogOutcome, catalog_read, change_catalog, read_catalog_outcome,
)

router = APIRouter(prefix="/auth/workspaces/{workspace_id}")


class WorkspaceMountCreate(MountCreate, WorkspaceCatalogConfirmation):
    pass


class WorkspaceMountEdit(MountEdit, WorkspaceCatalogConfirmation):
    pass


class WorkspaceManufacturerCreate(ManufacturerCreate, WorkspaceCatalogConfirmation):
    pass


class WorkspaceManufacturerEdit(ManufacturerEdit, WorkspaceCatalogConfirmation):
    pass


class WorkspaceDefinitionLifecycle(Lifecycle, WorkspaceCatalogConfirmation):
    pass


MountChange = Annotated[
    WorkspaceMountCreate | WorkspaceMountEdit | WorkspaceDefinitionLifecycle, Body(discriminator="action"),
]
ManufacturerChange = Annotated[
    WorkspaceManufacturerCreate | WorkspaceManufacturerEdit | WorkspaceDefinitionLifecycle,
    Body(discriminator="action"),
]


class EmptyDependencies(BaseModel):
    items: tuple[()] = ()
    next_cursor: None = None


def require_definition(
    db: Session, actor: SignedIn, model: type[OwnedDefinition], identifier: UUID, workspace_id: UUID,
) -> OwnedDefinition:
    row = get_owned_definition(db, model, identifier, workspace_id=workspace_id)
    if row is None:
        raise Denied("record_missing", 404, actor)
    return row


def module_mount_routes(catalog: MountCatalog) -> APIRouter:
    routes = APIRouter(prefix=f"/{catalog}")
    model = MOUNT_MODELS[catalog]

    @routes.post("/query")
    def list_module_mounts(request: Request, source: Source, workspace_id: UUID, query: MountRowsQuery) -> MountTypePage:
        with catalog_read(request, workspace_id) as (db, _):
            return mount_type_page(db, model, query, workspace_id=workspace_id)

    @routes.post("/options")
    def list_module_mount_options(
        request: Request, source: Source, workspace_id: UUID, query: MountOptionsQuery,
    ) -> OptionsPage:
        with catalog_read(request, workspace_id) as (db, _):
            return mount_options(db, model, query, workspace_id=workspace_id)

    @routes.get("/{definition_id}")
    def read_module_mount(
        request: Request, source: Source, workspace_id: UUID, definition_id: UUID,
    ) -> MountTypeDocument:
        with catalog_read(request, workspace_id) as (db, actor):
            return MountTypeDocument.model_validate(require_definition(db, actor, model, definition_id, workspace_id))

    @routes.get("/{definition_id}/dependencies")
    def read_module_mount_dependencies(
        request: Request, source: Source, workspace_id: UUID, definition_id: UUID,
    ) -> EmptyDependencies:
        with catalog_read(request, workspace_id) as (db, actor):
            require_definition(db, actor, model, definition_id, workspace_id)
            return EmptyDependencies()

    @routes.get("/operations/{operation_id}")
    def read_module_mount_outcome(
        request: Request, source: Source, workspace_id: UUID, operation_id: UUID,
    ) -> WorkspaceCatalogOutcome:
        return read_catalog_outcome(request, workspace_id, catalog, operation_id)

    @routes.post("/operations")
    def change_module_mount(
        request: Request, source: Source, workspace_id: UUID, change: MountChange,
    ) -> WorkspaceCatalogOutcome:
        return change_catalog(
            request, workspace_id, catalog, change,
            lambda db, owner: apply_mount_change(db, model, change, workspace_id=owner),
        )

    return routes


router.include_router(module_mount_routes("module-port-types"))
router.include_router(module_mount_routes("module-bay-types"))


@router.post("/location-types/query")
def list_location_types(request: Request, source: Source, workspace_id: UUID, query: MountRowsQuery) -> LocationTypePage:
    with catalog_read(request, workspace_id) as (db, _):
        return location_type_page(db, query, workspace_id=workspace_id)


@router.post("/location-types/options")
def list_location_options(
    request: Request, source: Source, workspace_id: UUID, query: MountOptionsQuery,
) -> OptionsPage:
    with catalog_read(request, workspace_id) as (db, _):
        return mount_options(db, LocationType, query, workspace_id=workspace_id)


@router.get("/location-types/{definition_id}")
def read_location_type(
    request: Request, source: Source, workspace_id: UUID, definition_id: UUID,
) -> LocationTypeDocument:
    with catalog_read(request, workspace_id) as (db, actor):
        return LocationTypeDocument.model_validate(require_definition(db, actor, LocationType, definition_id, workspace_id))


@router.get("/location-types/{definition_id}/dependencies")
def read_location_dependencies(
    request: Request, source: Source, workspace_id: UUID, definition_id: UUID,
) -> EmptyDependencies:
    with catalog_read(request, workspace_id) as (db, actor):
        require_definition(db, actor, LocationType, definition_id, workspace_id)
        return EmptyDependencies()


@router.get("/location-types/operations/{operation_id}")
def read_location_outcome(
    request: Request, source: Source, workspace_id: UUID, operation_id: UUID,
) -> WorkspaceCatalogOutcome:
    return read_catalog_outcome(request, workspace_id, "location-types", operation_id)


@router.post("/location-types/operations")
def change_location_type(
    request: Request, source: Source, workspace_id: UUID, change: MountChange,
) -> WorkspaceCatalogOutcome:
    return change_catalog(
        request, workspace_id, "location-types", change,
        lambda db, owner: apply_location_type_change(db, change, workspace_id=owner),
    )


@router.post("/manufacturers/query")
def list_manufacturers(request: Request, source: Source, workspace_id: UUID, query: MountRowsQuery) -> ManufacturerPage:
    with catalog_read(request, workspace_id) as (db, _):
        return manufacturer_page(db, query, workspace_id=workspace_id)


@router.post("/manufacturers/options")
def list_manufacturer_options(
    request: Request, source: Source, workspace_id: UUID, query: MountOptionsQuery,
) -> OptionsPage:
    with catalog_read(request, workspace_id) as (db, _):
        return mount_options(db, Manufacturer, query, workspace_id=workspace_id)


@router.get("/manufacturers/{definition_id}")
def read_manufacturer(
    request: Request, source: Source, workspace_id: UUID, definition_id: UUID,
) -> ManufacturerDocument:
    with catalog_read(request, workspace_id) as (db, actor):
        return ManufacturerDocument.model_validate(require_definition(db, actor, Manufacturer, definition_id, workspace_id))


@router.get("/manufacturers/{definition_id}/dependencies")
def read_manufacturer_dependencies(
    request: Request, source: Source, workspace_id: UUID, definition_id: UUID,
) -> EmptyDependencies:
    with catalog_read(request, workspace_id) as (db, actor):
        require_definition(db, actor, Manufacturer, definition_id, workspace_id)
        return EmptyDependencies()


@router.get("/manufacturers/operations/{operation_id}")
def read_manufacturer_outcome(
    request: Request, source: Source, workspace_id: UUID, operation_id: UUID,
) -> WorkspaceCatalogOutcome:
    return read_catalog_outcome(request, workspace_id, "manufacturers", operation_id)


@router.post("/manufacturers/operations")
def change_manufacturer(
    request: Request, source: Source, workspace_id: UUID, change: ManufacturerChange,
) -> WorkspaceCatalogOutcome:
    return change_catalog(
        request, workspace_id, "manufacturers", change,
        lambda db, owner: apply_manufacturer_change(db, change, workspace_id=owner),
    )
