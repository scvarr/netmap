from uuid import UUID

from sqlalchemy import func, select, text, true
from sqlalchemy.orm import Session

from app.auth_models import APP_ACCESS, AppGroup, AppGroupMember, AppRole, AppRoleAssignment
from app.workspace_models import (
    ROLES_BY_LEVEL, NetworkWorkspace, WorkspaceRole, WorkspaceRoleAssignment, role_level,
)


def group_ids(user_id: UUID):
    return select(AppGroup.id.label("id")).where(AppGroup.member_id == user_id).union_all(
        select(AppGroupMember.group_id).where(AppGroupMember.user_id == user_id)
    )


def group_users(group_id: UUID):
    return select(AppGroup.member_id.label("id")).where(
        AppGroup.id == group_id, AppGroup.member_id.is_not(None),
    ).union_all(select(AppGroupMember.user_id).where(AppGroupMember.group_id == group_id))


def workspace_grants(user_id: UUID, workspace_ids: list[UUID] | None = None):
    groups = group_ids(user_id).subquery()
    assignment = WorkspaceRoleAssignment
    grants = select(assignment.workspace_id, assignment.role).where(assignment.group_id == groups.c.id)
    if workspace_ids is not None:
        grants = grants.where(assignment.workspace_id.in_(workspace_ids))
    # Keep index lookups anchored to the subject's group IDs.
    scoped = grants.order_by(assignment.workspace_id).offset(0).lateral()
    return (
        select(scoped.c.workspace_id, func.max(role_level(scoped.c.role)).label("level"))
        .select_from(groups.join(scoped, true()))
        .group_by(scoped.c.workspace_id)
        .subquery()
    )


def effective_role(db: Session, user_id: UUID, workspace_id: UUID) -> WorkspaceRole | None:
    grants = workspace_grants(user_id, [workspace_id])
    return ROLES_BY_LEVEL.get(db.scalar(select(grants.c.level)))


def affected_owned_workspaces(db: Session, *, user_id: UUID | None, access_group_id: UUID | None) -> list[UUID]:
    if user_id is not None:
        groups = group_ids(user_id)
    else:
        assert access_group_id is not None
        users = group_users(access_group_id).cte()
        groups = groups_for_users(users)
    return list(db.scalars(select(WorkspaceRoleAssignment.workspace_id).where(
        WorkspaceRoleAssignment.group_id.in_(groups), WorkspaceRoleAssignment.role == WorkspaceRole.OWNER,
    ).distinct()))


def leaves_workspace_unmanaged(db: Session, workspace_ids: list[UUID]) -> bool:
    if not workspace_ids:
        return False
    db.flush()
    return bool(db.scalar(text("""
        SELECT EXISTS (
            SELECT FROM unnest(CAST(:workspaces AS uuid[])) AS affected(id)
            JOIN network_workspaces w ON w.id = affected.id AND w.active
            WHERE NOT EXISTS (
                  SELECT FROM workspace_role_assignments owner
                  JOIN app_groups owner_group ON owner_group.id = owner.group_id
                  JOIN LATERAL (
                      SELECT owner_group.member_id AS user_id WHERE owner_group.member_id IS NOT NULL
                      UNION ALL
                      SELECT m.user_id FROM app_group_members m WHERE m.group_id = owner.group_id
                  ) members ON true
                  JOIN local_users u ON u.id = members.user_id AND u.enabled
                  WHERE owner.workspace_id = affected.id AND owner.role = :owner
                    AND EXISTS (
                        SELECT FROM (
                            SELECT g.id FROM app_groups g WHERE g.member_id = u.id
                            UNION ALL
                            SELECT m.group_id FROM app_group_members m WHERE m.user_id = u.id
                        ) memberships
                        JOIN app_role_assignments a ON a.group_id = memberships.id
                        JOIN app_roles r ON r.id = a.role_id AND r.permission = :app_access
                    )
              )
        )
    """), {"workspaces": workspace_ids, "app_access": APP_ACCESS, "owner": WorkspaceRole.OWNER}))


def groups_for_users(users):
    return select(AppGroup.id.label("id")).join(users, users.c.id == AppGroup.member_id).union(
        select(AppGroupMember.group_id).join(users, users.c.id == AppGroupMember.user_id)
    )


def app_access_groups(groups):
    return select(AppRoleAssignment.group_id).join(AppRole, AppRole.id == AppRoleAssignment.role_id).where(
        AppRoleAssignment.group_id.in_(groups), AppRole.permission == APP_ACCESS,
    )


def unauthorized_grant(db: Session, actor_id: UUID, grants) -> bool:
    actor_owns = select(WorkspaceRoleAssignment.workspace_id).where(
        WorkspaceRoleAssignment.workspace_id == grants.c.workspace_id,
        WorkspaceRoleAssignment.group_id.in_(group_ids(actor_id)),
        WorkspaceRoleAssignment.role == WorkspaceRole.OWNER,
    ).exists()
    missing_delegation = (
        select(grants.c.workspace_id)
        .join(NetworkWorkspace, NetworkWorkspace.id == grants.c.workspace_id)
        .where(NetworkWorkspace.active, ~actor_owns)
    )
    return bool(db.scalar(select(missing_delegation.exists())))


def membership_escalates(db: Session, actor_id: UUID, user_id: UUID, group_id: UUID) -> bool:
    assignment = WorkspaceRoleAssignment
    alternative = WorkspaceRoleAssignment.__table__.alias("alternative")
    covers_proposed_role = select(alternative.c.workspace_id).where(
        alternative.c.workspace_id == assignment.workspace_id,
        alternative.c.group_id.in_(group_ids(user_id)),
        role_level(alternative.c.role) >= role_level(assignment.role),
    ).exists()
    proposed = select(assignment.workspace_id).where(
        assignment.group_id == group_id,
        ~covers_proposed_role,
    ).subquery()
    if unauthorized_grant(db, actor_id, proposed):
        return True
    # Membership can also introduce app.access and activate assignments in other groups.
    gives_access = db.scalar(select(app_access_groups(select(AppGroup.id).where(AppGroup.id == group_id)).exists()))
    if gives_access and not db.scalar(select(app_access_groups(group_ids(user_id)).exists())):
        return unauthorized_grant(db, actor_id, workspace_grants(user_id))
    return False


def app_access_escalates(db: Session, actor_id: UUID, group_id: UUID) -> bool:
    users = group_users(group_id).cte()
    other_memberships = select(AppGroup.id.label("id")).where(AppGroup.member_id == users.c.id).correlate(users).union_all(
        select(AppGroupMember.group_id).where(AppGroupMember.user_id == users.c.id).correlate(users),
    )
    activated = select(users.c.id).where(~app_access_groups(other_memberships).exists()).cte()
    grants = select(WorkspaceRoleAssignment.workspace_id).where(
        WorkspaceRoleAssignment.group_id.in_(groups_for_users(activated)),
    ).subquery()
    return unauthorized_grant(db, actor_id, grants)


def enabling_escalates(db: Session, actor_id: UUID, user_id: UUID) -> bool:
    if not db.scalar(select(app_access_groups(group_ids(user_id)).exists())):
        return False
    return unauthorized_grant(db, actor_id, workspace_grants(user_id))
