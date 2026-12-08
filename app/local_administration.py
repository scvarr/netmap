from typing import Annotated, Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, Body, Request
from pydantic import BaseModel, Field, SecretStr, StrictBool
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth_models import (
    ADMIN_GROUP_ID, ADMIN_ID, APP_ACCESS, APP_ACCESS_ROLE_ID,
    MANAGE_ASSIGNMENTS, MANAGE_GROUPS, MANAGE_MEMBERSHIP, MANAGE_USERS,
    WORKSPACE_CREATE, WORKSPACE_CREATE_ROLE_ID,
    AppGroup, AppGroupMember, AppRole, AppRoleAssignment, LocalUser, SecurityEvent,
)
from app.auth_policy import LOGIN_PATTERN, PolicyId, password_allowed
from app.auth_routes import Confirmation, Denied, Source, context_actor
from app.auth_service import SignedIn, has_permission, now, password_hash
from app.library_access import (
    app_access_grants_library, effective_library_role, enabling_grants_library, membership_grants_library,
)
from app.library_models import LibraryRole
from app.workspace_access import (
    affected_owned_workspaces, app_access_escalates, enabling_escalates, group_users, leaves_workspace_unmanaged,
    membership_escalates,
)

router = APIRouter(prefix="/auth/administration")
AUDIT_KIND = "local_administration"
GROUP_PERMISSIONS = (MANAGE_GROUPS, MANAGE_MEMBERSHIP, MANAGE_ASSIGNMENTS)
DELEGABLE_PERMISSIONS = {APP_ACCESS, WORKSPACE_CREATE}


class CreateUser(Confirmation):
    action: Literal["create_user"]
    login: str = Field(max_length=64)
    initial_password: SecretStr = Field(exclude=True)
    grant_app_access: StrictBool = False


class SetUserEnabled(Confirmation):
    action: Literal["set_user_enabled"]
    user_id: UUID
    enabled: StrictBool


class CreateGroup(Confirmation):
    action: Literal["create_group"]
    name: str = Field(max_length=64)


class SetMembership(Confirmation):
    action: Literal["set_membership"]
    group_id: UUID
    user_id: UUID
    member: StrictBool


class SetAppAccess(Confirmation):
    action: Literal["set_app_access"]
    group_id: UUID
    granted: StrictBool


class SetWorkspaceCreate(Confirmation):
    action: Literal["set_workspace_create"]
    group_id: UUID
    granted: StrictBool


GroupChange = SetMembership | SetAppAccess | SetWorkspaceCreate
Change = Annotated[CreateUser | SetUserEnabled | CreateGroup | GroupChange, Body(discriminator="action")]
CHANGE_PERMISSIONS = {
    "create_user": MANAGE_USERS,
    "set_user_enabled": MANAGE_USERS,
    "create_group": MANAGE_GROUPS,
    "set_membership": MANAGE_MEMBERSHIP,
    "set_app_access": MANAGE_ASSIGNMENTS,
    "set_workspace_create": MANAGE_ASSIGNMENTS,
}


class Outcome(BaseModel):
    status: Literal[
        "applied", "unknown", "intent_conflict", "protected_target", "missing_target",
        "invalid_login", "duplicate_login", "invalid_group_name", "duplicate_group_name", "password_policy",
    ]
    user_id: UUID | None = None
    group_id: UUID | None = None


def intent_permissions(intent: dict) -> tuple[str, ...]:
    action = intent["action"]
    permission = CHANGE_PERMISSIONS[action]
    if action == "create_user" and intent.get("grant_app_access", False):
        return permission, MANAGE_ASSIGNMENTS
    return (permission,)


def require_intent_permissions(db: Session, actor: SignedIn, intent: dict) -> None:
    if not all(has_permission(db, actor.user.id, permission) for permission in intent_permissions(intent)):
        raise Denied("administration_denied", 403, actor)


@router.get("")
def read_administration(request: Request, source: Source):
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request)
        permissions = {
            permission for permission in (MANAGE_USERS, *GROUP_PERMISSIONS)
            if has_permission(db, actor.user.id, permission)
        }
        if not permissions:
            raise Denied("administration_denied", 403, actor)
        users = []
        if permissions & {MANAGE_USERS, MANAGE_MEMBERSHIP}:
            users = [
                {"id": user_id, "login": login, "enabled": enabled, "protected": user_id == ADMIN_ID,
                 "must_change_password": must_change, "personal_group_id": group_id}
                for user_id, login, enabled, must_change, group_id in db.execute(
                    select(LocalUser.id, LocalUser.login, LocalUser.enabled, LocalUser.must_change_password, AppGroup.id)
                    .join(AppGroup, AppGroup.member_id == LocalUser.id)
                    .order_by(LocalUser.login)
                )
            ]
        groups = []
        if permissions.intersection(GROUP_PERMISSIONS):
            members: dict[UUID, list[UUID]] = {}
            for group_id, user_id in db.execute(select(AppGroupMember.group_id, AppGroupMember.user_id)):
                members.setdefault(group_id, []).append(user_id)
            assigned: dict[UUID, set[str]] = {}
            for group_id, permission in db.execute(
                select(AppRoleAssignment.group_id, AppRole.permission).join(AppRole, AppRole.id == AppRoleAssignment.role_id)
            ):
                assigned.setdefault(group_id, set()).add(permission)

            for group, owner in db.execute(
                select(AppGroup, LocalUser.login).outerjoin(LocalUser, LocalUser.id == AppGroup.member_id)
                .order_by(AppGroup.name, LocalUser.login, AppGroup.id)
            ):
                group_permissions = assigned.get(group.id, set())
                groups.append({
                    "id": group.id, "name": group.name if group.member_id is None else owner,
                    "personal": group.member_id is not None, "protected": group.id == ADMIN_GROUP_ID,
                    "administrative": bool(group_permissions - DELEGABLE_PERMISSIONS),
                    "members": [group.member_id] if group.member_id else sorted(members.get(group.id, [])),
                    "app_access": APP_ACCESS in group_permissions,
                    "workspace_create": WORKSPACE_CREATE in group_permissions,
                })
        return {"permissions": sorted(permissions), "users": users, "groups": groups}


def create_user(db: Session, actor: SignedIn, change: CreateUser) -> tuple[Outcome, dict]:
    login = change.login.lower()
    if not LOGIN_PATTERN.fullmatch(change.login):
        return Outcome(status="invalid_login"), {}
    if db.scalar(select(LocalUser.id).where(LocalUser.login == login)) is not None:
        return Outcome(status="duplicate_login"), {}
    password = change.initial_password.get_secret_value()
    if not password_allowed(password, actor.policy.value(PolicyId.PASSWORD_MIN), actor.policy.value(PolicyId.PASSWORD_MAX)):
        return Outcome(status="password_policy"), {}
    user = LocalUser(id=uuid4(), login=login, enabled=True, must_change_password=True,
                     password_hash=password_hash(password))
    db.add(user)
    db.flush()
    group_id = uuid4()
    db.add(AppGroup(id=group_id, member_id=user.id))
    if change.grant_app_access:
        db.flush()
        db.add(AppRoleAssignment(group_id=group_id, role_id=APP_ACCESS_ROLE_ID))
    return Outcome(status="applied", user_id=user.id, group_id=group_id), {
        "after": {"enabled": True, "must_change_password": True, "app_access": change.grant_app_access},
    }


def set_user_enabled(db: Session, actor: SignedIn, change: SetUserEnabled) -> tuple[Outcome, dict]:
    if change.user_id in (ADMIN_ID, actor.user.id):
        return Outcome(status="protected_target"), {}
    user = db.get(LocalUser, change.user_id, with_for_update=True)
    if user is None:
        return Outcome(status="missing_target"), {}
    before = user.enabled
    if (change.enabled and not before and enabling_grants_library(db, user.id)
            and effective_library_role(db, actor.user.id) != LibraryRole.ADMINISTRATOR):
        raise Denied("library_delegation_denied", 403, actor)
    if change.enabled and not before and enabling_escalates(db, actor.user.id, user.id):
        return Outcome(status="protected_target"), {}
    # The existing account trigger deletes all sessions in this transaction on disable.
    user.enabled = change.enabled
    return Outcome(status="applied", user_id=user.id), {"before": before, "after": user.enabled}


def create_group(db: Session, change: CreateGroup) -> tuple[Outcome, dict]:
    name = change.name.strip()
    if not name or not name.isprintable():
        return Outcome(status="invalid_group_name"), {}
    if db.scalar(select(AppGroup.id).where(AppGroup.name == name)) is not None:
        return Outcome(status="duplicate_group_name"), {}
    group_id = uuid4()
    db.add(AppGroup(id=group_id, name=name))
    return Outcome(status="applied", group_id=group_id), {"after": {"name": name}}


def change_group(db: Session, actor: SignedIn, change: GroupChange) -> tuple[Outcome, dict]:
    group = db.get(AppGroup, change.group_id)
    if group is None:
        return Outcome(status="missing_target"), {}
    roles = db.execute(
        select(AppRole.id, AppRole.permission).join(AppRoleAssignment, AppRoleAssignment.role_id == AppRole.id)
        .where(AppRoleAssignment.group_id == group.id)
    ).all()
    if group.id == ADMIN_GROUP_ID or any(permission not in DELEGABLE_PERMISSIONS for _, permission in roles):
        return Outcome(status="protected_target"), {}

    if isinstance(change, SetMembership):
        if group.member_id is not None:
            return Outcome(status="protected_target"), {}
        if db.get(LocalUser, change.user_id) is None:
            return Outcome(status="missing_target"), {}
        member = db.get(AppGroupMember, (group.id, change.user_id))
        if change.member and member is None:
            if (change.user_id == actor.user.id and any(permission == WORKSPACE_CREATE for _, permission in roles)
                    and not has_permission(db, actor.user.id, WORKSPACE_CREATE)):
                return Outcome(status="protected_target"), {}
            if membership_escalates(db, actor.user.id, change.user_id, group.id):
                return Outcome(status="protected_target"), {}
            if (membership_grants_library(db, change.user_id, group.id)
                    and effective_library_role(db, actor.user.id) != LibraryRole.ADMINISTRATOR):
                raise Denied("library_delegation_denied", 403, actor)
            db.add(AppGroupMember(group_id=group.id, user_id=change.user_id))
        elif not change.member and member is not None:
            db.delete(member)
        return Outcome(status="applied", group_id=group.id, user_id=change.user_id), {
            "before": member is not None, "after": change.member,
        }

    permission, standard_role = ((APP_ACCESS, APP_ACCESS_ROLE_ID) if isinstance(change, SetAppAccess)
                                 else (WORKSPACE_CREATE, WORKSPACE_CREATE_ROLE_ID))
    assigned = [role_id for role_id, granted in roles if granted == permission]
    if change.granted and not assigned:
        if permission == APP_ACCESS and app_access_escalates(db, actor.user.id, group.id):
            return Outcome(status="protected_target"), {}
        if (permission == APP_ACCESS and app_access_grants_library(db, group.id)
                and effective_library_role(db, actor.user.id) != LibraryRole.ADMINISTRATOR):
            raise Denied("library_delegation_denied", 403, actor)
        if permission == WORKSPACE_CREATE and not has_permission(db, actor.user.id, WORKSPACE_CREATE):
            members = group_users(group.id).subquery()
            own_group = select(members.c.id).where(members.c.id == actor.user.id).exists()
            if db.scalar(select(own_group)):
                return Outcome(status="protected_target"), {}
        db.add(AppRoleAssignment(group_id=group.id, role_id=standard_role))
    elif not change.granted:
        for role_id in assigned:
            db.delete(db.get_one(AppRoleAssignment, (group.id, role_id)))
    return Outcome(status="applied", group_id=group.id), {"before": bool(assigned), "after": change.granted}


def apply_access_change(db: Session, actor: SignedIn, change: SetUserEnabled | GroupChange) -> tuple[Outcome, dict]:
    user_id = None
    group_id = None
    if isinstance(change, SetUserEnabled) and not change.enabled:
        user_id = change.user_id
    elif isinstance(change, SetMembership) and not change.member:
        user_id = change.user_id
    elif isinstance(change, SetAppAccess) and not change.granted:
        group_id = change.group_id
    affected = affected_owned_workspaces(db, user_id=user_id, access_group_id=group_id) if user_id or group_id else []
    with db.begin_nested() as proposed:
        result, facts = (set_user_enabled(db, actor, change) if isinstance(change, SetUserEnabled)
                         else change_group(db, actor, change))
        if result.status == "applied" and leaves_workspace_unmanaged(db, affected):
            proposed.rollback()
            return Outcome(status="protected_target"), {}
    return result, facts


@router.post("")
def change_administration(request: Request, source: Source, change: Change) -> Outcome:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request, lock_access=True)
        intent = change.model_dump(mode="json", exclude={"operation_id"})
        require_intent_permissions(db, actor, intent)
        event = db.scalar(select(SecurityEvent).where(SecurityEvent.operation_id == change.operation_id))
        if event is not None:
            if event.kind != AUDIT_KIND or event.actor_id != actor.user.id:
                return Outcome(status="intent_conflict")
            recorded_intent = event.administration_change["intent"]
            if recorded_intent["action"] == "create_user":
                recorded_intent = {"grant_app_access": False, **recorded_intent}
            if recorded_intent != intent:
                require_intent_permissions(db, actor, recorded_intent)
                return Outcome(status="intent_conflict")
            return Outcome.model_validate(event.administration_change["outcome"])

        if isinstance(change, CreateUser):
            result, facts = create_user(db, actor, change)
        elif isinstance(change, CreateGroup):
            result, facts = create_group(db, change)
        else:
            result, facts = apply_access_change(db, actor, change)
        db.add(SecurityEvent(
            at=now(), kind=AUDIT_KIND, actor_id=actor.user.id, subject_id=result.user_id or result.group_id,
            operation_id=change.operation_id,
            administration_change={
                "scope": "application", "intent": intent, "outcome": result.model_dump(mode="json"), **facts,
            },
        ))
    return result


@router.get("/operations/{operation_id}")
def administration_outcome(request: Request, source: Source, operation_id: UUID) -> Outcome:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request)
        if not any(has_permission(db, actor.user.id, permission) for permission in CHANGE_PERMISSIONS.values()):
            raise Denied("administration_denied", 403, actor)
        event = db.scalar(select(SecurityEvent).where(
            SecurityEvent.operation_id == operation_id, SecurityEvent.kind == AUDIT_KIND,
            SecurityEvent.actor_id == actor.user.id,
        ))
        if event is None:
            return Outcome(status="unknown")
        if not all(has_permission(db, actor.user.id, permission)
                   for permission in intent_permissions(event.administration_change["intent"])):
            return Outcome(status="unknown")
        return Outcome.model_validate(event.administration_change["outcome"])
