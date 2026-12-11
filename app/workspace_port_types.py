from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Body, Request
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.auth_models import SecurityEvent
from app.auth_routes import Denied, Source, context_actor
from app.auth_service import SignedIn, now
from app.library import (
    Create, Edit, Lifecycle, PortTypeDocument, PortTypePage, apply_port_change, own_library_event, port_type_page,
)
from app.port_type_query import OptionsPage, OptionsQuery, RowsQuery, get_port_type, query_options
from app.transceiver_query import TransceiverUsesPage
from app.workspace_models import WorkspaceRole, allows_engineering_write
from app.workspaces import PORT_TYPE_AUDIT_KIND, get_workspace, own_event, require_engineering_write

router = APIRouter(prefix="/auth/workspaces/{workspace_id}/port-types")


class WorkspacePortTypeCreate(Create):
    expected_lifecycle_revision: UUID


class WorkspacePortTypeEdit(Edit):
    expected_lifecycle_revision: UUID


class WorkspacePortTypeLifecycle(Lifecycle):
    expected_lifecycle_revision: UUID


Change = Annotated[
    WorkspacePortTypeCreate | WorkspacePortTypeEdit | WorkspacePortTypeLifecycle, Body(discriminator="action"),
]


class WorkspacePortTypeOutcome(BaseModel):
    status: Literal[
        "applied", "unknown", "revision_conflict", "lifecycle_conflict", "missing_target",
        "invalid_state", "definition_in_use",
    ]
    id: UUID | None = None
    action: Literal["create", "edit", "archive", "restore", "delete"] | None = None


@router.post("/query")
def list_port_types(request: Request, source: Source, workspace_id: UUID, query: RowsQuery) -> PortTypePage:
    with Session(request.app.state.auth_engine) as db, db.begin():
        get_workspace(db, context_actor(db, request, record_activity=False), workspace_id)
        return port_type_page(db, query, workspace_id=workspace_id)


@router.post("/options")
def list_port_type_options(
    request: Request, source: Source, workspace_id: UUID, query: OptionsQuery,
) -> OptionsPage:
    with Session(request.app.state.auth_engine) as db, db.begin():
        get_workspace(db, context_actor(db, request, record_activity=False), workspace_id)
        return query_options(db, query, workspace_id=workspace_id)


def require_port_type(db: Session, actor: SignedIn, workspace_id: UUID, port_type_id: UUID):
    row = get_port_type(db, port_type_id, workspace_id=workspace_id)
    if row is None:
        raise Denied("port_type_missing", 404, actor)
    return row


@router.get("/{port_type_id}")
def read_port_type(request: Request, source: Source, workspace_id: UUID, port_type_id: UUID) -> PortTypeDocument:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request, record_activity=False)
        get_workspace(db, actor, workspace_id)
        return PortTypeDocument.model_validate(require_port_type(db, actor, workspace_id, port_type_id))


@router.get("/{port_type_id}/dependencies")
def read_port_type_dependencies(
    request: Request, source: Source, workspace_id: UUID, port_type_id: UUID,
) -> TransceiverUsesPage:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request, record_activity=False)
        get_workspace(db, actor, workspace_id)
        require_port_type(db, actor, workspace_id, port_type_id)
        # All existing Transceiver consumers belong to the shared library.
        return TransceiverUsesPage(items=[], next_cursor=None)


def may_change(role: WorkspaceRole, action: str) -> bool:
    return role == WorkspaceRole.OWNER if action == "delete" else allows_engineering_write(True, role)


@router.get("/operations/{operation_id}")
def read_port_type_outcome(
    request: Request, source: Source, workspace_id: UUID, operation_id: UUID,
) -> WorkspacePortTypeOutcome:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request, record_activity=False)
        _, role = get_workspace(db, actor, workspace_id)
        event = own_event(db, actor, operation_id)
        if (event is None or event.kind != PORT_TYPE_AUDIT_KIND or event.subject_id != workspace_id
                or not may_change(role, event.workspace_change["intent"]["action"])):
            return WorkspacePortTypeOutcome(status="unknown")
        return WorkspacePortTypeOutcome.model_validate(event.workspace_change["outcome"])


@router.post("/operations")
def change_port_type(
    request: Request, source: Source, workspace_id: UUID, change: Change,
) -> WorkspacePortTypeOutcome:
    with Session(request.app.state.auth_engine) as db, db.begin():
        # context_actor locks the account before the intent lookup. Concurrent
        # requests by the same actor see the first committed outcome in either area.
        actor = context_actor(db, request, record_activity=False)
        _, role = get_workspace(db, actor, workspace_id)
        if not may_change(role, change.action):
            raise Denied("workspace_write_denied", 403, actor)
        intent = {"workspace_id": str(workspace_id), **change.model_dump(mode="json", exclude={"operation_id"})}
        event = own_event(db, actor, change.operation_id)
        if event is not None:
            if (event.kind != PORT_TYPE_AUDIT_KIND or event.subject_id != workspace_id
                    or event.workspace_change["intent"] != intent):
                raise Denied("intent_conflict", 409, actor)
            return WorkspacePortTypeOutcome.model_validate(event.workspace_change["outcome"])
        if own_library_event(db, actor, change.operation_id) is not None:
            raise Denied("intent_conflict", 409, actor)

        workspace = require_engineering_write(db, request, workspace_id)
        before = after = None
        if workspace.lifecycle_revision != change.expected_lifecycle_revision:
            outcome = WorkspacePortTypeOutcome(status="lifecycle_conflict", action=change.action)
        else:
            result, before, after = apply_port_change(db, change, workspace_id=workspace.id)
            outcome = WorkspacePortTypeOutcome.model_validate(result.model_dump())
        db.add(SecurityEvent(
            at=now(), kind=PORT_TYPE_AUDIT_KIND, actor_id=actor.user.id, subject_id=workspace.id,
            workspace_operation_id=change.operation_id,
            workspace_change={
                "scope": "workspace", "catalog": "port-types", "intent": intent,
                "before": before, "after": after, "outcome": outcome.model_dump(mode="json"),
            },
        ))
    return outcome
