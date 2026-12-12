from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Body, Request
from sqlalchemy.orm import Session

from app.auth_routes import Denied, Source
from app.auth_service import SignedIn
from app.library import (
    Create, Edit, Lifecycle, PortTypeDocument, PortTypePage, apply_port_change, port_type_page,
)
from app.port_type_query import OptionsPage, OptionsQuery, RowsQuery, get_port_type, query_options
from app.transceiver_query import TransceiverUsesPage
from app.workspace_catalog_operations import (
    WorkspaceCatalogConfirmation, WorkspaceCatalogOutcome, catalog_read, change_catalog, read_catalog_outcome,
)

router = APIRouter(prefix="/auth/workspaces/{workspace_id}/port-types")


class WorkspacePortTypeCreate(Create, WorkspaceCatalogConfirmation):
    pass


class WorkspacePortTypeEdit(Edit, WorkspaceCatalogConfirmation):
    pass


class WorkspacePortTypeLifecycle(Lifecycle, WorkspaceCatalogConfirmation):
    pass


Change = Annotated[
    WorkspacePortTypeCreate | WorkspacePortTypeEdit | WorkspacePortTypeLifecycle, Body(discriminator="action"),
]


class WorkspacePortTypeOutcome(WorkspaceCatalogOutcome):
    pass


@router.post("/query")
def list_port_types(request: Request, source: Source, workspace_id: UUID, query: RowsQuery) -> PortTypePage:
    with catalog_read(request, workspace_id) as (db, _):
        return port_type_page(db, query, workspace_id=workspace_id)


@router.post("/options")
def list_port_type_options(
    request: Request, source: Source, workspace_id: UUID, query: OptionsQuery,
) -> OptionsPage:
    with catalog_read(request, workspace_id) as (db, _):
        return query_options(db, query, workspace_id=workspace_id)


def require_port_type(db: Session, actor: SignedIn, workspace_id: UUID, port_type_id: UUID):
    row = get_port_type(db, port_type_id, workspace_id=workspace_id)
    if row is None:
        raise Denied("port_type_missing", 404, actor)
    return row


@router.get("/{port_type_id}")
def read_port_type(request: Request, source: Source, workspace_id: UUID, port_type_id: UUID) -> PortTypeDocument:
    with catalog_read(request, workspace_id) as (db, actor):
        return PortTypeDocument.model_validate(require_port_type(db, actor, workspace_id, port_type_id))


@router.get("/{port_type_id}/dependencies")
def read_port_type_dependencies(
    request: Request, source: Source, workspace_id: UUID, port_type_id: UUID,
) -> TransceiverUsesPage:
    with catalog_read(request, workspace_id) as (db, actor):
        require_port_type(db, actor, workspace_id, port_type_id)
        # All existing Transceiver consumers belong to the shared library.
        return TransceiverUsesPage(items=[], next_cursor=None)


@router.get("/operations/{operation_id}")
def read_port_type_outcome(
    request: Request, source: Source, workspace_id: UUID, operation_id: UUID,
) -> WorkspacePortTypeOutcome:
    result = read_catalog_outcome(request, workspace_id, "port-types", operation_id)
    return WorkspacePortTypeOutcome.model_validate(result, from_attributes=True)


@router.post("/operations")
def change_port_type(
    request: Request, source: Source, workspace_id: UUID, change: Change,
) -> WorkspacePortTypeOutcome:
    result = change_catalog(
        request, workspace_id, "port-types", change,
        lambda db, owner: apply_port_change(db, change, workspace_id=owner),
    )
    return WorkspacePortTypeOutcome.model_validate(result, from_attributes=True)
