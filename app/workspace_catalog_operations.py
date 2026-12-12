from collections.abc import Callable, Iterator
from contextlib import contextmanager
from typing import Literal
from uuid import UUID

from fastapi import Request
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.auth_models import SecurityEvent
from app.auth_routes import Confirmation, Denied, context_actor
from app.auth_service import SignedIn, now
from app.library import Outcome, own_library_event
from app.workspace_models import WorkspaceRole, allows_engineering_write
from app.workspaces import (
    CATALOG_AUDIT_KIND, PORT_TYPE_AUDIT_KIND, get_workspace, own_event, require_engineering_write,
)

Catalog = Literal["port-types", "module-port-types", "module-bay-types", "location-types", "manufacturers"]
Action = Literal["create", "edit", "archive", "restore", "delete"]
ApplyChange = Callable[[Session, UUID], tuple[Outcome, dict | None, dict | None]]


class WorkspaceCatalogConfirmation(Confirmation):
    action: Action
    expected_lifecycle_revision: UUID


class WorkspaceCatalogOutcome(BaseModel):
    status: Literal[
        "applied", "unknown", "revision_conflict", "lifecycle_conflict", "missing_target",
        "invalid_state", "definition_in_use",
    ]
    id: UUID | None = None
    action: Action | None = None


@contextmanager
def catalog_read(request: Request, workspace_id: UUID) -> Iterator[tuple[Session, SignedIn]]:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request, record_activity=False)
        get_workspace(db, actor, workspace_id)
        yield db, actor


def may_change(role: WorkspaceRole, action: str) -> bool:
    return role == WorkspaceRole.OWNER if action == "delete" else allows_engineering_write(True, role)


def audit_kind(catalog: Catalog) -> str:
    # Keep the event kind and stored facts of the accepted PortType contract.
    return PORT_TYPE_AUDIT_KIND if catalog == "port-types" else CATALOG_AUDIT_KIND


def matches_catalog(event: SecurityEvent, workspace_id: UUID, catalog: Catalog) -> bool:
    return (event.kind == audit_kind(catalog) and event.subject_id == workspace_id
            and event.workspace_change["catalog"] == catalog)


def read_catalog_outcome(
    request: Request, workspace_id: UUID, catalog: Catalog, operation_id: UUID,
) -> WorkspaceCatalogOutcome:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request, record_activity=False)
        _, role = get_workspace(db, actor, workspace_id)
        event = own_event(db, actor, operation_id)
        if (event is None or not matches_catalog(event, workspace_id, catalog)
                or not may_change(role, event.workspace_change["intent"]["action"])):
            return WorkspaceCatalogOutcome(status="unknown")
        return WorkspaceCatalogOutcome.model_validate(event.workspace_change["outcome"])


def change_catalog(
    request: Request, workspace_id: UUID, catalog: Catalog,
    change: WorkspaceCatalogConfirmation, apply: ApplyChange,
) -> WorkspaceCatalogOutcome:
    with Session(request.app.state.auth_engine) as db, db.begin():
        # The access lock coordinates revocation. The account lock serializes
        # operation IDs across both Workspace and shared library writes.
        actor = context_actor(db, request, record_activity=False)
        _, role = get_workspace(db, actor, workspace_id)
        if not may_change(role, change.action):
            raise Denied("workspace_write_denied", 403, actor)
        intent = {"workspace_id": str(workspace_id), **change.model_dump(mode="json", exclude={"operation_id"})}
        event = own_event(db, actor, change.operation_id)
        if event is not None:
            if not matches_catalog(event, workspace_id, catalog) or event.workspace_change["intent"] != intent:
                raise Denied("intent_conflict", 409, actor)
            return WorkspaceCatalogOutcome.model_validate(event.workspace_change["outcome"])
        if own_library_event(db, actor, change.operation_id) is not None:
            raise Denied("intent_conflict", 409, actor)

        workspace = require_engineering_write(db, request, workspace_id)
        before = after = None
        if workspace.lifecycle_revision != change.expected_lifecycle_revision:
            outcome = WorkspaceCatalogOutcome(status="lifecycle_conflict", action=change.action)
        else:
            result, before, after = apply(db, workspace.id)
            outcome = WorkspaceCatalogOutcome.model_validate(result.model_dump())
        db.add(SecurityEvent(
            at=now(), kind=audit_kind(catalog), actor_id=actor.user.id, subject_id=workspace.id,
            workspace_operation_id=change.operation_id,
            workspace_change={
                "scope": "workspace", "catalog": catalog, "intent": intent,
                "before": before, "after": after, "outcome": outcome.model_dump(mode="json"),
            },
        ))
    return outcome
