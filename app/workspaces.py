from typing import Annotated, Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, Body, Query, Request
from pydantic import BaseModel, ConfigDict, StringConstraints, computed_field, field_validator
from sqlalchemy import select, true
from sqlalchemy.orm import Session

from app.auth_models import WORKSPACE_CREATE, AppGroup, SecurityEvent
from app.auth_routes import Confirmation, Denied, Source, context_actor
from app.auth_service import SignedIn, has_permission, now
from app.workspace_access import effective_role, workspace_grants
from app.workspace_models import (
    DESCRIPTION_LIMIT, NAME_LIMIT, ROLES_BY_LEVEL, NetworkWorkspace, WorkspaceRole, WorkspaceRoleAssignment,
    WorkspaceSystemMap, allows_engineering_write,
)

router = APIRouter(prefix="/auth/workspaces")
AUDIT_KIND = "workspace_metadata"
LIFECYCLE_AUDIT_KIND = "workspace_lifecycle"
PORT_TYPE_AUDIT_KIND = "workspace_port_type"
CATALOG_AUDIT_KIND = "workspace_catalog"
OPEN_WORKSPACES_BATCH_LIMIT = 50
LifecycleAction = Literal["archive", "restore"]
StateFilter = Literal["active", "archived", "all"]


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


class ChangeLifecycle(Confirmation):
    action: LifecycleAction
    workspace_id: UUID
    expected_lifecycle_revision: UUID


Change = Annotated[CreateWorkspace | EditWorkspace | ChangeLifecycle, Body(discriminator="action")]


class WorkspaceSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    name: str
    description: str | None
    active: bool
    metadata_revision: UUID
    lifecycle_revision: UUID
    role: WorkspaceRole

    @computed_field
    @property
    def can_read(self) -> bool:
        return True

    @computed_field
    @property
    def can_write(self) -> bool:
        return allows_engineering_write(self.active, self.role)

    @computed_field
    @property
    def can_edit_metadata(self) -> bool:
        return self.role == WorkspaceRole.OWNER

    @computed_field
    @property
    def can_manage_access(self) -> bool:
        return self.role == WorkspaceRole.OWNER


class WorkspaceList(BaseModel):
    can_create: bool
    items: list[WorkspaceSummary]


class SystemMap(BaseModel):
    workspace: WorkspaceSummary
    id: UUID


class Outcome(BaseModel):
    status: Literal["applied", "unknown", "intent_conflict", "revision_conflict"]
    workspace_id: UUID | None = None
    action: Literal["create", "edit", "archive", "restore"] | None = None


def workspace_summary(workspace: NetworkWorkspace, role: WorkspaceRole) -> WorkspaceSummary:
    return WorkspaceSummary(role=role, id=workspace.id, name=workspace.name, description=workspace.description,
                            active=workspace.active, metadata_revision=workspace.metadata_revision,
                            lifecycle_revision=workspace.lifecycle_revision)


def get_workspace(db: Session, actor: SignedIn, workspace_id: UUID, *,
                  write: Literal["metadata", "lifecycle", "engineering"] | None = None,
                  ) -> tuple[NetworkWorkspace, WorkspaceRole]:
    role = effective_role(db, actor.user.id, workspace_id)
    if role is None:
        raise Denied("workspace_unavailable", 404, actor)
    if write == "metadata" and role != WorkspaceRole.OWNER:
        raise Denied("workspace_metadata_denied", 403, actor)
    if write == "lifecycle" and role != WorkspaceRole.OWNER:
        raise Denied("workspace_lifecycle_denied", 403, actor)
    if write == "engineering" and not allows_engineering_write(True, role):
        raise Denied("workspace_write_denied", 403, actor)
    query = select(NetworkWorkspace).where(NetworkWorkspace.id == workspace_id)
    if write is not None:
        query = query.with_for_update().execution_options(populate_existing=True)
    workspace = db.scalar(query)
    if workspace is None:
        raise Denied("workspace_unavailable", 404, actor)
    if write == "engineering" and not allows_engineering_write(workspace.active, role):
        raise Denied("workspace_write_denied", 403, actor)
    return workspace, role


def require_engineering_write(db: Session, request: Request, workspace_id: UUID) -> NetworkWorkspace:
    """Call before domain writes in the same transaction, holding the locks through commit."""
    actor = context_actor(db, request)
    workspace, _ = get_workspace(db, actor, workspace_id, write="engineering")
    return workspace


def accessible_workspaces(user_id: UUID, q: str = "", workspace_ids: list[UUID] | None = None,
                          *, state: StateFilter = "all"):
    grants = workspace_grants(user_id, workspace_ids)
    lookup = select(NetworkWorkspace).where(NetworkWorkspace.id == grants.c.workspace_id)
    if state != "all":
        lookup = lookup.where(NetworkWorkspace.active.is_(state == "active"))
    if q:
        lookup = lookup.where(NetworkWorkspace.name.icontains(q, autoescape=True))
    rows = lookup.offset(0).lateral()
    return select(*rows.c, grants.c.level).select_from(grants.join(rows, true())).order_by(rows.c.name, rows.c.id)


def workspace_summaries(db: Session, user_id: UUID, q: str = "",
                        workspace_ids: list[UUID] | None = None, *, state: StateFilter = "all",
                        ) -> list[WorkspaceSummary]:
    return [
        WorkspaceSummary.model_validate({**row, "role": ROLES_BY_LEVEL[row["level"]]})
        for row in db.execute(accessible_workspaces(user_id, q, workspace_ids, state=state)).mappings()
    ]


@router.get("")
def list_workspaces(request: Request, source: Source, q: Annotated[str, Query(max_length=NAME_LIMIT)] = "",
                    state: StateFilter = "active") -> WorkspaceList:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request)
        return WorkspaceList(
            can_create=has_permission(db, actor.user.id, WORKSPACE_CREATE),
            items=workspace_summaries(db, actor.user.id, q.strip(), state=state),
        )


@router.get("/effective")
def read_open_workspaces(request: Request, source: Source,
                         id: Annotated[list[UUID], Query(min_length=1, max_length=OPEN_WORKSPACES_BATCH_LIMIT)],
                         ) -> list[WorkspaceSummary]:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request, record_activity=False)
        return workspace_summaries(db, actor.user.id, workspace_ids=id)


def own_event(db: Session, actor: SignedIn, operation_id: UUID) -> SecurityEvent | None:
    return db.scalar(select(SecurityEvent).where(
        SecurityEvent.actor_id == actor.user.id, SecurityEvent.workspace_operation_id == operation_id,
    ))


def visible_event(db: Session, actor: SignedIn, event: SecurityEvent) -> bool:
    role = effective_role(db, actor.user.id, event.subject_id)
    if event.kind == LIFECYCLE_AUDIT_KIND:
        return role == WorkspaceRole.OWNER
    return role is not None


@router.get("/operations/{operation_id}")
def workspace_outcome(request: Request, source: Source, operation_id: UUID) -> Outcome:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request)
        event = own_event(db, actor, operation_id)
        if event is None or event.kind not in (AUDIT_KIND, LIFECYCLE_AUDIT_KIND) or not visible_event(db, actor, event):
            return Outcome(status="unknown")
        return Outcome.model_validate(event.workspace_change["outcome"])


@router.get("/{workspace_id}")
def read_workspace(request: Request, source: Source, workspace_id: UUID) -> WorkspaceSummary:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request)
        workspace, role = get_workspace(db, actor, workspace_id)
        return workspace_summary(workspace, role)


@router.get("/{workspace_id}/system-map")
def read_system_map(request: Request, source: Source, workspace_id: UUID) -> SystemMap:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request)
        workspace, role = get_workspace(db, actor, workspace_id)
        system_map = db.get_one(WorkspaceSystemMap, workspace.id)
        return SystemMap(workspace=workspace_summary(workspace, role), id=system_map.id)


def workspace_facts(workspace: NetworkWorkspace) -> dict:
    return {
        "name": workspace.name, "description": workspace.description,
        "metadata_revision": str(workspace.metadata_revision),
    }


def lifecycle_facts(workspace: NetworkWorkspace) -> dict:
    return {"active": workspace.active, "lifecycle_revision": str(workspace.lifecycle_revision)}


@router.post("")
def change_workspace(request: Request, source: Source, change: Change) -> Outcome:
    with Session(request.app.state.auth_engine) as db, db.begin():
        # Creation and managed access loss take the same exclusive lock. Metadata
        # and lifecycle hold its shared side and lock the target row before comparing revisions.
        actor = context_actor(db, request, lock_access=isinstance(change, CreateWorkspace))
        workspace = None
        kind = AUDIT_KIND
        facts = workspace_facts
        if isinstance(change, EditWorkspace):
            workspace, _ = get_workspace(db, actor, change.workspace_id, write="metadata")
        elif isinstance(change, ChangeLifecycle):
            workspace, _ = get_workspace(db, actor, change.workspace_id, write="lifecycle")
            kind = LIFECYCLE_AUDIT_KIND
            facts = lifecycle_facts
        elif not has_permission(db, actor.user.id, WORKSPACE_CREATE):
            raise Denied("workspace_create_denied", 403, actor)
        intent = change.model_dump(mode="json", exclude={"operation_id"})
        event = own_event(db, actor, change.operation_id)
        if event is not None:
            if event.kind not in (AUDIT_KIND, LIFECYCLE_AUDIT_KIND) or not visible_event(db, actor, event):
                return Outcome(status="unknown")
            if event.workspace_change["intent"] != intent:
                return Outcome(status="intent_conflict")
            return Outcome.model_validate(event.workspace_change["outcome"])

        before = facts(workspace) if workspace is not None else None
        created = {}
        if workspace is None:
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
        elif isinstance(change, ChangeLifecycle):
            active = change.action == "restore"
            if workspace.lifecycle_revision != change.expected_lifecycle_revision or workspace.active == active:
                outcome = Outcome(status="revision_conflict", workspace_id=workspace.id, action=change.action)
            else:
                workspace.active = active
                workspace.lifecycle_revision = uuid4()
                outcome = Outcome(status="applied", workspace_id=workspace.id, action=change.action)
        else:
            if workspace.metadata_revision != change.expected_revision:
                outcome = Outcome(status="revision_conflict", workspace_id=workspace.id, action="edit")
            else:
                workspace.name = change.metadata.name
                workspace.description = change.metadata.description
                workspace.metadata_revision = uuid4()
                outcome = Outcome(status="applied", workspace_id=workspace.id, action="edit")

        db.add(SecurityEvent(
            at=now(), kind=kind, actor_id=actor.user.id, subject_id=workspace.id,
            workspace_operation_id=change.operation_id,
            workspace_change={
                "scope": "workspace", "intent": intent, "before": before, "after": facts(workspace),
                "outcome": outcome.model_dump(mode="json"), **created,
            },
        ))
    return outcome
