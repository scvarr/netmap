from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import Boolean, CheckConstraint, DateTime, ForeignKey, Index, Integer, LargeBinary, String, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base

ADMIN_ID = UUID("5a8e7c01-4fe9-4ad9-bc0a-f88cc3582601")
ADMIN_GROUP_ID = UUID("5a8e7c01-4fe9-4ad9-bc0a-f88cc3582602")
ADMIN_ROLE_ID = UUID("5a8e7c01-4fe9-4ad9-bc0a-f88cc3582603")
APP_ACCESS = "app.access"
AUTH_POLICY_ADMIN = "app.auth_policy.manage"
AUTH_POLICY_ROLE_ID = UUID("5a8e7c01-4fe9-4ad9-bc0a-f88cc3582604")
APP_ACCESS_ROLE_ID = UUID("5a8e7c01-4fe9-4ad9-bc0a-f88cc3582609")
WORKSPACE_CREATE = "app.workspace.create"
WORKSPACE_CREATE_ROLE_ID = UUID("5a8e7c01-4fe9-4ad9-bc0a-f88cc3582610")
MANAGE_USERS = "app.users.manage"
MANAGE_GROUPS = "app.groups.manage"
MANAGE_MEMBERSHIP = "app.membership.manage"
MANAGE_ASSIGNMENTS = "app.assignments.manage"
LOCAL_ADMIN_ROLES = {
    MANAGE_USERS: UUID("5a8e7c01-4fe9-4ad9-bc0a-f88cc3582605"),
    MANAGE_GROUPS: UUID("5a8e7c01-4fe9-4ad9-bc0a-f88cc3582606"),
    MANAGE_MEMBERSHIP: UUID("5a8e7c01-4fe9-4ad9-bc0a-f88cc3582607"),
    MANAGE_ASSIGNMENTS: UUID("5a8e7c01-4fe9-4ad9-bc0a-f88cc3582608"),
}


class AuthPolicyState(Base):
    __tablename__ = "auth_policy_state"
    __table_args__ = (CheckConstraint("id = 1", name="ck_auth_policy_singleton"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=False)
    revision: Mapped[UUID | None]
    overrides: Mapped[dict[str, int]] = mapped_column(JSONB)



class LocalUser(Base):
    __tablename__ = "local_users"

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    login: Mapped[str] = mapped_column(String(64), unique=True)
    password_hash: Mapped[str] = mapped_column(String(256))
    enabled: Mapped[bool] = mapped_column(Boolean)
    must_change_password: Mapped[bool] = mapped_column(Boolean)
    current_password_failures: Mapped[int] = mapped_column(Integer, server_default="0")
    current_password_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    current_password_window_limit: Mapped[int | None]
    current_password_window_cooldown: Mapped[int | None]
    settings_revision: Mapped[UUID | None]


class AppGroup(Base):
    __tablename__ = "app_groups"
    __table_args__ = (
        CheckConstraint("(member_id IS NULL) <> (name IS NULL)", name="ck_app_group_kind"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    member_id: Mapped[UUID | None] = mapped_column(ForeignKey("local_users.id"), unique=True)
    name: Mapped[str | None] = mapped_column(String(64), unique=True)


class AppGroupMember(Base):
    __tablename__ = "app_group_members"
    __table_args__ = (Index("ix_app_group_members_user", "user_id"),)

    group_id: Mapped[UUID] = mapped_column(ForeignKey("app_groups.id"), primary_key=True)
    user_id: Mapped[UUID] = mapped_column(ForeignKey("local_users.id"), primary_key=True)


class AppRole(Base):
    __tablename__ = "app_roles"

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    key: Mapped[str] = mapped_column(String(64), unique=True)
    permission: Mapped[str] = mapped_column(String(64))


class AppRoleAssignment(Base):
    __tablename__ = "app_role_assignments"

    group_id: Mapped[UUID] = mapped_column(ForeignKey("app_groups.id"), primary_key=True)
    role_id: Mapped[UUID] = mapped_column(ForeignKey("app_roles.id"), primary_key=True)


class LocalSession(Base):
    __tablename__ = "local_sessions"
    __table_args__ = (Index("ix_local_sessions_user_expiry", "user_id", "expires_at"),)

    token_hash: Mapped[bytes] = mapped_column(LargeBinary(32), primary_key=True)
    user_id: Mapped[UUID] = mapped_column(ForeignKey("local_users.id", ondelete="CASCADE"))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    last_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class LoginThrottle(Base):
    __tablename__ = "login_throttle"

    source: Mapped[str] = mapped_column(String(45), primary_key=True)
    failures: Mapped[int] = mapped_column(Integer)
    until: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    window_limit: Mapped[int]
    window_cooldown: Mapped[int]


class SecurityEvent(Base):
    __tablename__ = "security_audit"
    __table_args__ = (Index("ux_security_audit_workspace_intent", "actor_id", "workspace_operation_id", unique=True,
                            postgresql_where=text("workspace_operation_id IS NOT NULL")),
                      Index("ux_security_audit_library_intent", "actor_id", "library_operation_id", unique=True,
                            postgresql_where=text("library_operation_id IS NOT NULL")))

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    kind: Mapped[str] = mapped_column(String(48))
    actor_id: Mapped[UUID | None]
    subject_id: Mapped[UUID | None]
    reason: Mapped[str | None] = mapped_column(String(48))
    operation_id: Mapped[UUID | None] = mapped_column(unique=True)
    policy_change: Mapped[dict | None] = mapped_column(JSONB(none_as_null=True))
    administration_change: Mapped[dict | None] = mapped_column(JSONB(none_as_null=True))
    workspace_operation_id: Mapped[UUID | None]
    workspace_change: Mapped[dict | None] = mapped_column(JSONB(none_as_null=True))
    library_operation_id: Mapped[UUID | None]
    library_change: Mapped[dict | None] = mapped_column(JSONB(none_as_null=True))


class AdminPasswordReset(Base):
    __tablename__ = "admin_password_resets"
    __table_args__ = (
        CheckConstraint(
            "(status = 'pending' AND staged_hash IS NOT NULL) OR "
            "(status IN ('applied', 'expired') AND staged_hash IS NULL)",
            name="ck_admin_password_reset_state",
        ),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    status: Mapped[str] = mapped_column(String(12))
    staged_hash: Mapped[str | None] = mapped_column(String(256))
