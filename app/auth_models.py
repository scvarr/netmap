from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import Boolean, CheckConstraint, DateTime, ForeignKey, Index, Integer, LargeBinary, String
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base

ADMIN_ID = UUID("5a8e7c01-4fe9-4ad9-bc0a-f88cc3582601")
ADMIN_GROUP_ID = UUID("5a8e7c01-4fe9-4ad9-bc0a-f88cc3582602")
ADMIN_ROLE_ID = UUID("5a8e7c01-4fe9-4ad9-bc0a-f88cc3582603")
APP_ACCESS = "app.access"


class LocalUser(Base):
    __tablename__ = "local_users"

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    login: Mapped[str] = mapped_column(String(64), unique=True)
    password_hash: Mapped[str] = mapped_column(String(256))
    enabled: Mapped[bool] = mapped_column(Boolean)
    must_change_password: Mapped[bool] = mapped_column(Boolean)
    current_password_failures: Mapped[int] = mapped_column(Integer, server_default="0")
    current_password_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    settings_revision: Mapped[UUID | None]


class PersonalGroup(Base):
    __tablename__ = "personal_groups"

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    member_id: Mapped[UUID] = mapped_column(ForeignKey("local_users.id"), unique=True)


class AppRole(Base):
    __tablename__ = "app_roles"

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    key: Mapped[str] = mapped_column(String(64), unique=True)
    permission: Mapped[str] = mapped_column(String(64))


class AppRoleAssignment(Base):
    __tablename__ = "app_role_assignments"

    group_id: Mapped[UUID] = mapped_column(ForeignKey("personal_groups.id"), primary_key=True)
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


class SecurityEvent(Base):
    __tablename__ = "security_audit"

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    kind: Mapped[str] = mapped_column(String(48))
    actor_id: Mapped[UUID | None]
    subject_id: Mapped[UUID | None]
    reason: Mapped[str | None] = mapped_column(String(48))
    operation_id: Mapped[UUID | None] = mapped_column(unique=True)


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
