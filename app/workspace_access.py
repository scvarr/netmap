from uuid import UUID

from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.auth_models import APP_ACCESS, AppGroup, AppGroupMember


def group_ids(user_id: UUID):
    return select(AppGroup.id.label("id")).where(AppGroup.member_id == user_id).union_all(
        select(AppGroupMember.group_id).where(AppGroupMember.user_id == user_id)
    )


def affected_owner_groups(db: Session, *, user_id: UUID | None, access_group_id: UUID | None) -> list[UUID]:
    # Capture the memberships before the proposed access loss.
    if user_id is not None:
        return list(db.scalars(group_ids(user_id)))
    assert access_group_id is not None
    return list(db.scalars(text("""
        WITH affected_users AS (
            SELECT member_id AS id FROM app_groups WHERE id = :group_id AND member_id IS NOT NULL
            UNION ALL
            SELECT user_id FROM app_group_members WHERE group_id = :group_id
        )
        SELECT id FROM app_groups WHERE member_id IN (SELECT id FROM affected_users)
        UNION
        SELECT group_id FROM app_group_members WHERE user_id IN (SELECT id FROM affected_users)
    """), {"group_id": access_group_id}))


def leaves_workspace_unmanaged(db: Session, affected_groups: list[UUID]) -> bool:
    if not affected_groups:
        return False
    db.flush()
    # Check only workspaces of potentially affected owners. Another group may still grant app access
    # to the same user, or another enabled user may hold an owner assignment.
    return bool(db.scalar(text("""
        SELECT EXISTS (
            SELECT FROM workspace_role_assignments affected
            WHERE affected.group_id = ANY(:groups)
              AND NOT EXISTS (
                  SELECT FROM workspace_role_assignments owner
                  JOIN app_groups owner_group ON owner_group.id = owner.group_id
                  JOIN LATERAL (
                      SELECT owner_group.member_id AS user_id WHERE owner_group.member_id IS NOT NULL
                      UNION ALL
                      SELECT m.user_id FROM app_group_members m WHERE m.group_id = owner.group_id
                  ) members ON true
                  JOIN local_users u ON u.id = members.user_id AND u.enabled
                  WHERE owner.workspace_id = affected.workspace_id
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
    """), {"groups": affected_groups, "app_access": APP_ACCESS}))
