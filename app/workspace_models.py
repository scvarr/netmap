from enum import StrEnum
from uuid import UUID, uuid4

from sqlalchemy import CheckConstraint, ForeignKey, Index, String, Uuid, case
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base

NAME_LIMIT = 120
DESCRIPTION_LIMIT = 500


class WorkspaceRole(StrEnum):
    READER = "reader"
    EDITOR = "editor"
    OWNER = "owner"


ROLE_LEVELS = {role: level for level, role in enumerate(WorkspaceRole, start=1)}
ROLES_BY_LEVEL = {level: role for role, level in ROLE_LEVELS.items()}


def allows_engineering_write(active: bool, role: WorkspaceRole) -> bool:
    return active and role in (WorkspaceRole.EDITOR, WorkspaceRole.OWNER)


def role_level(column):
    return case({role.value: level for role, level in ROLE_LEVELS.items()}, value=column)


class NetworkWorkspace(Base):
    __tablename__ = "network_workspaces"

    id: Mapped[UUID] = mapped_column(Uuid, ForeignKey(
        "workspace_system_maps.workspace_id", name="fk_workspace_system_map",
        deferrable=True, initially="DEFERRED", use_alter=True,
    ), primary_key=True)
    name: Mapped[str] = mapped_column(String(NAME_LIMIT))
    description: Mapped[str | None] = mapped_column(String(DESCRIPTION_LIMIT))
    active: Mapped[bool]
    metadata_revision: Mapped[UUID]
    lifecycle_revision: Mapped[UUID] = mapped_column(default=uuid4)


class WorkspaceSystemMap(Base):
    __tablename__ = "workspace_system_maps"

    workspace_id: Mapped[UUID] = mapped_column(Uuid, ForeignKey("network_workspaces.id"), primary_key=True)
    id: Mapped[UUID] = mapped_column(unique=True)


class WorkspaceRoleAssignment(Base):
    __tablename__ = "workspace_role_assignments"
    __table_args__ = (
        CheckConstraint("role IN (" + ", ".join(f"'{role}'" for role in WorkspaceRole) + ")", name="ck_workspace_role"),
        Index("ix_workspace_role_group", "group_id", "workspace_id", postgresql_include=["role"]),
    )

    workspace_id: Mapped[UUID] = mapped_column(Uuid, ForeignKey("network_workspaces.id"), primary_key=True)
    group_id: Mapped[UUID] = mapped_column(ForeignKey("app_groups.id"), primary_key=True)
    role: Mapped[str] = mapped_column(String(16))
    revision: Mapped[UUID] = mapped_column(default=uuid4)
