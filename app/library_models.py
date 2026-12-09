from enum import StrEnum
from uuid import UUID, uuid4

from sqlalchemy import CheckConstraint, ForeignKey, Index, String, Text
from sqlalchemy.dialects.postgresql import ARRAY
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


class LibraryRole(StrEnum):
    AUDITOR = "auditor"
    OPERATOR = "operator"
    ADMINISTRATOR = "administrator"


ROLE_LEVEL = {role: level for level, role in enumerate(LibraryRole, 1)}


class LibraryAssignment(Base):
    __tablename__ = "library_assignments"
    __table_args__ = (
        CheckConstraint("role IN ('auditor', 'operator', 'administrator')", name="ck_library_role"),
    )

    group_id: Mapped[UUID] = mapped_column(ForeignKey("app_groups.id"), primary_key=True)
    role: Mapped[str] = mapped_column(String(16))
    revision: Mapped[UUID] = mapped_column(default=uuid4)


class PortType(Base):
    __tablename__ = "port_types"
    __table_args__ = (
        CheckConstraint("medium IN ('COPPER', 'FIBER')", name="ck_port_type_medium"),
        CheckConstraint("cardinality(members) > 0", name="ck_port_type_members"),
        CheckConstraint("color ~ '^#[0-9A-F]{6}$'", name="ck_port_type_color"),
        Index("ix_port_type_name", "name", "id"),
        Index("ix_port_type_state_name", "active", "name", "id"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    name: Mapped[str] = mapped_column(String(255))
    description: Mapped[str | None] = mapped_column(Text)
    color: Mapped[str] = mapped_column(String(7))
    medium: Mapped[str] = mapped_column(String(6))
    members: Mapped[list[str]] = mapped_column(ARRAY(String(255)))
    active: Mapped[bool] = mapped_column(default=True)
    revision: Mapped[UUID] = mapped_column(default=uuid4)

    @property
    def cardinality(self) -> int:
        return len(self.members)


class ModulePortType(Base):
    __tablename__ = "module_port_types"
    __table_args__ = (
        CheckConstraint("color ~ '^#[0-9A-F]{6}$'", name="ck_module_port_type_color"),
        Index("ix_module_port_type_name", "name", "id"),
        Index("ix_module_port_type_state_name", "active", "name", "id"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    name: Mapped[str] = mapped_column(String(255))
    description: Mapped[str | None] = mapped_column(Text)
    color: Mapped[str] = mapped_column(String(7))
    active: Mapped[bool] = mapped_column(default=True)
    revision: Mapped[UUID] = mapped_column(default=uuid4)


class ModuleBayType(Base):
    __tablename__ = "module_bay_types"
    __table_args__ = (
        CheckConstraint("color ~ '^#[0-9A-F]{6}$'", name="ck_module_bay_type_color"),
        Index("ix_module_bay_type_name", "name", "id"),
        Index("ix_module_bay_type_state_name", "active", "name", "id"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    name: Mapped[str] = mapped_column(String(255))
    description: Mapped[str | None] = mapped_column(Text)
    color: Mapped[str] = mapped_column(String(7))
    active: Mapped[bool] = mapped_column(default=True)
    revision: Mapped[UUID] = mapped_column(default=uuid4)
