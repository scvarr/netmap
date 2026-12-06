from enum import StrEnum
from uuid import UUID

from sqlalchemy import CheckConstraint, ForeignKey, Index, String, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base

NAME_LIMIT = 120
DESCRIPTION_LIMIT = 500


class WorkspaceRole(StrEnum):
    OWNER = "owner"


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


class WorkspaceSystemMap(Base):
    __tablename__ = "workspace_system_maps"

    workspace_id: Mapped[UUID] = mapped_column(Uuid, ForeignKey("network_workspaces.id"), primary_key=True)
    id: Mapped[UUID] = mapped_column(unique=True)


class WorkspaceRoleAssignment(Base):
    __tablename__ = "workspace_role_assignments"
    __table_args__ = (
        CheckConstraint(f"role = '{WorkspaceRole.OWNER}'", name="ck_workspace_role"),
        Index("ix_workspace_role_group", "group_id", "workspace_id"),
    )

    workspace_id: Mapped[UUID] = mapped_column(Uuid, ForeignKey("network_workspaces.id"), primary_key=True)
    group_id: Mapped[UUID] = mapped_column(ForeignKey("app_groups.id"), primary_key=True)
    role: Mapped[str] = mapped_column(String(16))
