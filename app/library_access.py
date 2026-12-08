from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth_models import AppGroup, AppGroupMember
from app.library_models import ROLE_LEVEL, LibraryAssignment, LibraryRole
from app.workspace_access import app_access_groups, group_ids, group_users, groups_for_users


def effective_library_role(db: Session, user_id: UUID) -> LibraryRole | None:
    roles = db.scalars(select(LibraryAssignment.role).where(LibraryAssignment.group_id.in_(group_ids(user_id))))
    return max(roles, default=None, key=ROLE_LEVEL.__getitem__)


def membership_grants_library(db: Session, user_id: UUID, group_id: UUID) -> bool:
    current = effective_library_role(db, user_id)
    assignment = db.get(LibraryAssignment, group_id)
    if assignment is not None and ROLE_LEVEL[assignment.role] > ROLE_LEVEL.get(current, 0):
        return True
    # The new group may also activate access granted by an existing membership.
    if current is None or db.scalar(select(app_access_groups(group_ids(user_id)).exists())):
        return False
    proposed_group = select(AppGroup.id).where(AppGroup.id == group_id)
    return bool(db.scalar(select(app_access_groups(proposed_group).exists())))


def app_access_grants_library(db: Session, group_id: UUID) -> bool:
    users = group_users(group_id).cte()
    memberships = select(AppGroup.id).where(AppGroup.member_id == users.c.id).correlate(users).union_all(
        select(AppGroupMember.group_id).where(AppGroupMember.user_id == users.c.id).correlate(users),
    )
    activated = select(users.c.id).where(~app_access_groups(memberships).exists()).cte()
    return bool(db.scalar(select(select(LibraryAssignment.group_id).where(
        LibraryAssignment.group_id.in_(groups_for_users(activated)),
    ).exists())))


def enabling_grants_library(db: Session, user_id: UUID) -> bool:
    return (effective_library_role(db, user_id) is not None
            and bool(db.scalar(select(app_access_groups(group_ids(user_id)).exists()))))
