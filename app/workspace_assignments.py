from typing import Annotated, Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, Query, Request, Response
from pydantic import BaseModel
from sqlalchemy import false, func, or_, select, true, tuple_, union_all
from sqlalchemy.orm import Session

from app.auth_models import AppGroup, LocalUser, SecurityEvent
from app.auth_routes import Confirmation, Denied, Source, context_actor, error_response
from app.auth_service import SignedIn, now
from app.workspace_access import effective_role, leaves_workspace_unmanaged
from app.workspace_models import WorkspaceRole, WorkspaceRoleAssignment
from app.workspaces import get_workspace, own_event

router = APIRouter(prefix="/auth/workspaces")
AUDIT_KIND = "workspace_access"
GROUP_SEARCH_LIMIT = 25
GROUP_SEARCH_LENGTH = 64
GROUP_CURSOR_LENGTH = 37 + GROUP_SEARCH_LENGTH


class GroupSummary(BaseModel):
    id: UUID
    name: str
    personal: bool


class GroupPage(BaseModel):
    items: list[GroupSummary]
    next_cursor: str | None


class Assignment(BaseModel):
    group: GroupSummary
    role: WorkspaceRole
    revision: UUID


class ChangeAssignment(Confirmation):
    group_id: UUID
    expected_revision: UUID | None
    role: WorkspaceRole | None


class AccessOutcome(BaseModel):
    status: Literal[
        "applied", "unknown", "intent_conflict", "revision_conflict", "protected_target", "missing_target",
    ]


def require_delegation(db: Session, actor: SignedIn, workspace_id: UUID) -> None:
    _, role = get_workspace(db, actor, workspace_id)
    if role != WorkspaceRole.OWNER:
        raise Denied("workspace_access_denied", 403, actor)


@router.get("/{workspace_id}/access")
def read_assignments(request: Request, source: Source, workspace_id: UUID,
                     q: Annotated[str, Query(max_length=GROUP_SEARCH_LENGTH)] = "") -> list[Assignment]:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request)
        require_delegation(db, actor, workspace_id)
        query = (
            select(AppGroup.id, AppGroup.name, LocalUser.login, WorkspaceRoleAssignment.role,
                   WorkspaceRoleAssignment.revision)
            .select_from(WorkspaceRoleAssignment)
            .join(AppGroup, AppGroup.id == WorkspaceRoleAssignment.group_id)
            .outerjoin(LocalUser, LocalUser.id == AppGroup.member_id)
            .where(WorkspaceRoleAssignment.workspace_id == workspace_id)
            .order_by(func.coalesce(AppGroup.name, LocalUser.login), AppGroup.id)
        )
        search = q.strip()
        if search:
            query = query.where(or_(AppGroup.name.icontains(search, autoescape=True),
                                    LocalUser.login.icontains(search, autoescape=True)))
        return [
            Assignment(group=GroupSummary(id=group_id, name=name or login, personal=login is not None),
                       role=role, revision=revision)
            for group_id, name, login, role, revision in db.execute(query)
        ]


@router.get("/{workspace_id}/access/groups")
def search_groups(request: Request, source: Source, workspace_id: UUID,
                  q: Annotated[str, Query(max_length=GROUP_SEARCH_LENGTH)] = "",
                  cursor: Annotated[str | None, Query(max_length=GROUP_CURSOR_LENGTH)] = None) -> GroupPage:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request)
        require_delegation(db, actor, workspace_id)
        search = q.strip()
        after = None
        if cursor is not None:
            try:
                raw_id, name = cursor.split(":", 1)
                after = (name, UUID(raw_id))
            except ValueError:
                raise Denied("invalid_request", 422, actor) from None
        unassigned = ~select(WorkspaceRoleAssignment.group_id).where(
            WorkspaceRoleAssignment.workspace_id == workspace_id, WorkspaceRoleAssignment.group_id == AppGroup.id,
        ).exists()
        ordinary = select(AppGroup.id, AppGroup.name, false().label("personal")).where(
            AppGroup.member_id.is_(None), unassigned,
        )
        personal = select(AppGroup.id, LocalUser.login.label("name"), true().label("personal")).select_from(
            LocalUser,
        ).join(AppGroup, AppGroup.member_id == LocalUser.id).where(unassigned)
        if search:
            ordinary = ordinary.where(AppGroup.name.istartswith(search, autoescape=True))
            personal = personal.where(LocalUser.login.startswith(search.lower(), autoescape=True))
        if after is not None:
            ordinary = ordinary.where(tuple_(AppGroup.name, AppGroup.id) > after)
            personal = personal.where(tuple_(LocalUser.login, AppGroup.id) > after)
        page_probe = GROUP_SEARCH_LIMIT + 1
        ordinary = ordinary.order_by(AppGroup.name, AppGroup.id).limit(page_probe)
        personal = personal.order_by(LocalUser.login, AppGroup.id).limit(page_probe)
        groups = union_all(ordinary, personal).subquery()
        rows = db.execute(select(groups).order_by(groups.c.name, groups.c.id).limit(page_probe)).mappings().all()
        items = [GroupSummary.model_validate(row) for row in rows[:GROUP_SEARCH_LIMIT]]
        last = items[-1] if len(rows) > GROUP_SEARCH_LIMIT else None
        return GroupPage(items=items, next_cursor=f"{last.id}:{last.name}" if last else None)


@router.get("/{workspace_id}/access/operations/{operation_id}")
def access_outcome(request: Request, source: Source, workspace_id: UUID, operation_id: UUID) -> AccessOutcome:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request)
        require_delegation(db, actor, workspace_id)
        event = own_event(db, actor, operation_id)
        if event is None or event.kind != AUDIT_KIND or event.subject_id != workspace_id:
            return AccessOutcome(status="unknown")
        return AccessOutcome.model_validate(event.workspace_change["outcome"])


def apply_assignment(db: Session, workspace_id: UUID, change: ChangeAssignment,
                     assignment: WorkspaceRoleAssignment | None) -> AccessOutcome:
    if (assignment.revision if assignment else None) != change.expected_revision:
        return AccessOutcome(status="revision_conflict")
    if db.get(AppGroup, change.group_id) is None:
        return AccessOutcome(status="missing_target")
    with db.begin_nested() as proposed:
        if assignment is None and change.role is not None:
            db.add(WorkspaceRoleAssignment(workspace_id=workspace_id, group_id=change.group_id, role=change.role))
        elif assignment is not None and assignment.role != change.role:
            loses_owner = assignment.role == WorkspaceRole.OWNER
            if change.role is None:
                db.delete(assignment)
            else:
                assignment.role = change.role
                assignment.revision = uuid4()
            if loses_owner and leaves_workspace_unmanaged(db, [workspace_id]):
                proposed.rollback()
                return AccessOutcome(status="protected_target")
    return AccessOutcome(status="applied")


def assignment_facts(assignment: WorkspaceRoleAssignment | None) -> dict | None:
    return {"role": assignment.role, "revision": str(assignment.revision)} if assignment else None


@router.post("/{workspace_id}/access", response_model=AccessOutcome)
def change_assignment(request: Request, source: Source, workspace_id: UUID,
                      change: ChangeAssignment) -> AccessOutcome | Response:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request, lock_access=True)
        require_delegation(db, actor, workspace_id)
        intent = change.model_dump(mode="json", exclude={"operation_id"})
        event = own_event(db, actor, change.operation_id)
        if event is not None:
            if event.kind != AUDIT_KIND or event.subject_id != workspace_id:
                return AccessOutcome(status="unknown")
            if event.workspace_change["intent"] != intent:
                return AccessOutcome(status="intent_conflict")
            return AccessOutcome.model_validate(event.workspace_change["outcome"])

        key = (workspace_id, change.group_id)
        assignment = db.get(WorkspaceRoleAssignment, key)
        before = assignment_facts(assignment)
        outcome = apply_assignment(db, workspace_id, change, assignment)
        after = assignment_facts(db.get(WorkspaceRoleAssignment, key))
        db.add(SecurityEvent(
            at=now(), kind=AUDIT_KIND, actor_id=actor.user.id, subject_id=workspace_id,
            workspace_operation_id=change.operation_id,
            workspace_change={
                "scope": "workspace", "group_id": str(change.group_id), "intent": intent,
                "before": before, "after": after, "outcome": outcome.model_dump(mode="json"),
            },
        ))
        role_after = effective_role(db, actor.user.id, workspace_id)
    # Commit the authorised mutation before returning the ordinary current-access response.
    if role_after is None:
        return error_response("workspace_unavailable", 404)
    if role_after != WorkspaceRole.OWNER:
        return error_response("workspace_access_denied", 403)
    return outcome
