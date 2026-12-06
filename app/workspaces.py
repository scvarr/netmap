from typing import Annotated, Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, Body, Query, Request
from pydantic import BaseModel, ConfigDict, StringConstraints, field_validator
from sqlalchemy import select, true
from sqlalchemy.orm import Session

from app.auth_models import WORKSPACE_CREATE, AppGroup, SecurityEvent
from app.auth_routes import Confirmation, Denied, Source, context_actor
from app.auth_service import SignedIn, has_permission, now
from app.workspace_access import group_ids
from app.workspace_models import (
    DESCRIPTION_LIMIT, NAME_LIMIT, NetworkWorkspace, WorkspaceRole, WorkspaceRoleAssignment, WorkspaceSystemMap,
)

router = APIRouter(prefix="/auth/workspaces")
AUDIT_KIND = "workspace_metadata"


class Metadata(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=NAME_LIMIT)]
    description: Annotated[str, StringConstraints(strip_whitespace=True, max_length=DESCRIPTION_LIMIT)] | None = None

    @field_validator("name", "description")
    @classmethod
    def valid_text(cls, value: str | None) -> str | None:
        if value is not None and ("\x00" in value or any(0xD800 <= ord(char) <= 0xDFFF for char in value)):
            raise ValueError("Invalid text.")
        return value or None


class CreateWorkspace(Confirmation):
    action: Literal["create"]
    metadata: Metadata


class EditWorkspace(Confirmation):
    action: Literal["edit"]
    workspace_id: UUID
    expected_revision: UUID
    metadata: Metadata


Change = Annotated[CreateWorkspace | EditWorkspace, Body(discriminator="action")]


class WorkspaceSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    name: str
    description: str | None
    active: bool
    metadata_revision: UUID
    # Owner is the only Workspace role in this milestone.
    can_edit: Literal[True] = True


class WorkspaceList(BaseModel):
    can_create: bool
    items: list[WorkspaceSummary]


class SystemMap(BaseModel):
    workspace: WorkspaceSummary
    id: UUID


class Outcome(BaseModel):
    status: Literal["applied", "unknown", "intent_conflict", "revision_conflict"]
    workspace_id: UUID | None = None
    action: Literal["create", "edit"] | None = None


def workspace_grant(user_id: UUID, workspace_id: UUID):
    return select(WorkspaceRoleAssignment.workspace_id).where(
        WorkspaceRoleAssignment.workspace_id == workspace_id,
        WorkspaceRoleAssignment.group_id.in_(group_ids(user_id)),
        WorkspaceRoleAssignment.role == WorkspaceRole.OWNER,
    ).exists()


def get_workspace(db: Session, actor: SignedIn, workspace_id: UUID, *, write: bool = False) -> NetworkWorkspace:
    query = select(NetworkWorkspace).where(
        NetworkWorkspace.id == workspace_id, NetworkWorkspace.active, workspace_grant(actor.user.id, workspace_id),
    )
    workspace = db.scalar(query.with_for_update() if write else query)
    if workspace is None:
        raise Denied("workspace_unavailable", 404, actor)
    return workspace


def accessible_workspaces(user_id: UUID, q: str):
    groups = group_ids(user_id).subquery()
    # Each current Workspace assignment grants read. The group index covers both columns.
    # Keep its order and lookup boundary so a large unrelated group does not drive a table scan.
    grants = (
        select(WorkspaceRoleAssignment.workspace_id)
        .where(WorkspaceRoleAssignment.group_id == groups.c.id)
        .order_by(WorkspaceRoleAssignment.workspace_id)
        .offset(0).lateral()
    )
    ids = select(grants.c.workspace_id).select_from(groups.join(grants, true())).distinct().subquery()
    lookup = select(NetworkWorkspace).where(NetworkWorkspace.id == ids.c.workspace_id, NetworkWorkspace.active)
    if q:
        lookup = lookup.where(NetworkWorkspace.name.icontains(q, autoescape=True))
    rows = lookup.offset(0).lateral()
    return select(*rows.c).select_from(ids.join(rows, true())).order_by(rows.c.name, rows.c.id)


@router.get("")
def list_workspaces(request: Request, source: Source, q: Annotated[str, Query(max_length=NAME_LIMIT)] = "") -> WorkspaceList:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request)
        rows = db.execute(accessible_workspaces(actor.user.id, q.strip())).mappings()
        return WorkspaceList(
            can_create=has_permission(db, actor.user.id, WORKSPACE_CREATE),
            items=[WorkspaceSummary.model_validate(row) for row in rows],
        )


def own_event(db: Session, actor: SignedIn, operation_id: UUID) -> SecurityEvent | None:
    return db.scalar(select(SecurityEvent).where(
        SecurityEvent.actor_id == actor.user.id, SecurityEvent.workspace_operation_id == operation_id,
        SecurityEvent.kind == AUDIT_KIND,
    ))


def visible_event(db: Session, actor: SignedIn, event: SecurityEvent) -> bool:
    return bool(db.scalar(select(NetworkWorkspace.id).where(
        NetworkWorkspace.id == event.subject_id, NetworkWorkspace.active,
        workspace_grant(actor.user.id, event.subject_id),
    )))


@router.get("/operations/{operation_id}")
def workspace_outcome(request: Request, source: Source, operation_id: UUID) -> Outcome:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request)
        event = own_event(db, actor, operation_id)
        if event is None or not visible_event(db, actor, event):
            return Outcome(status="unknown")
        return Outcome.model_validate(event.workspace_change["outcome"])


@router.get("/{workspace_id}")
def read_workspace(request: Request, source: Source, workspace_id: UUID) -> WorkspaceSummary:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request)
        return WorkspaceSummary.model_validate(get_workspace(db, actor, workspace_id))


@router.get("/{workspace_id}/system-map")
def read_system_map(request: Request, source: Source, workspace_id: UUID) -> SystemMap:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request)
        workspace = get_workspace(db, actor, workspace_id)
        system_map = db.get_one(WorkspaceSystemMap, workspace.id)
        return SystemMap(workspace=WorkspaceSummary.model_validate(workspace), id=system_map.id)


def workspace_facts(workspace: NetworkWorkspace) -> dict:
    return {
        "name": workspace.name, "description": workspace.description,
        "metadata_revision": str(workspace.metadata_revision),
    }


@router.post("")
def change_workspace(request: Request, source: Source, change: Change) -> Outcome:
    with Session(request.app.state.auth_engine) as db, db.begin():
        # Creation and managed access loss take the same exclusive lock. Edits hold its
        # shared side and lock the target row before comparing the metadata revision.
        actor = context_actor(db, request, lock_access=isinstance(change, CreateWorkspace))
        workspace = get_workspace(db, actor, change.workspace_id, write=True) if isinstance(change, EditWorkspace) else None
        intent = change.model_dump(mode="json", exclude={"operation_id"})
        event = own_event(db, actor, change.operation_id)
        if event is not None:
            if not visible_event(db, actor, event):
                return Outcome(status="unknown")
            if event.workspace_change["intent"] != intent:
                return Outcome(status="intent_conflict")
            return Outcome.model_validate(event.workspace_change["outcome"])

        before = None
        created = {}
        if workspace is None:
            if not has_permission(db, actor.user.id, WORKSPACE_CREATE):
                raise Denied("workspace_create_denied", 403, actor)
            group_id = db.scalars(select(AppGroup.id).where(AppGroup.member_id == actor.user.id)).one()
            workspace = NetworkWorkspace(
                id=uuid4(), active=True, metadata_revision=uuid4(), **change.metadata.model_dump(),
            )
            db.add(workspace)
            db.flush()
            system_map_id = uuid4()
            db.add(WorkspaceSystemMap(workspace_id=workspace.id, id=system_map_id))
            db.add(WorkspaceRoleAssignment(workspace_id=workspace.id, group_id=group_id, role=WorkspaceRole.OWNER))
            created = {"system_map_id": str(system_map_id), "owner_group_id": str(group_id)}
            outcome = Outcome(status="applied", workspace_id=workspace.id, action="create")
        else:
            before = workspace_facts(workspace)
            if workspace.metadata_revision != change.expected_revision:
                outcome = Outcome(status="revision_conflict", workspace_id=workspace.id, action="edit")
            else:
                workspace.name = change.metadata.name
                workspace.description = change.metadata.description
                workspace.metadata_revision = uuid4()
                outcome = Outcome(status="applied", workspace_id=workspace.id, action="edit")

        db.add(SecurityEvent(
            at=now(), kind=AUDIT_KIND, actor_id=actor.user.id, subject_id=workspace.id,
            workspace_operation_id=change.operation_id,
            workspace_change={
                "scope": "workspace", "intent": intent, "before": before, "after": workspace_facts(workspace),
                "outcome": outcome.model_dump(mode="json"), **created,
            },
        ))
    return outcome
