from decimal import Decimal
from enum import StrEnum
from uuid import UUID, uuid4

from sqlalchemy import CheckConstraint, ForeignKey, Index, Numeric, String, Text, Uuid, case, cast, func, select
from sqlalchemy.dialects.postgresql import ARRAY
from sqlalchemy.orm import Mapped, column_property, mapped_column, relationship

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


class MountFamily(Base):
    __tablename__ = "mount_families"
    __table_args__ = (
        Index("ix_mount_family_name", "name", "id"),
        Index("ix_mount_family_state_name", "active", "name", "id"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    name: Mapped[str] = mapped_column(String(255))
    description: Mapped[str | None] = mapped_column(Text)
    active: Mapped[bool] = mapped_column(default=True)
    revision: Mapped[UUID] = mapped_column(default=uuid4)


def duplicate_name_identifier(table):
    peer = table.alias("catalog_name_peer")
    peers = select(peer.c.id).where(peer.c.name == table.c.name, peer.c.id != table.c.id).correlate(table)
    identity = cast(table.c.id, String)
    prefix = func.left(identity, 8, type_=String)
    # UUID ranges let both lookups use the existing (name, id) index.
    prefix_peer = peers.where(peer.c.id.between(
        cast(prefix + "-0000-0000-0000-000000000000", Uuid),
        cast(prefix + "-ffff-ffff-ffff-ffffffffffff", Uuid),
    ))
    return case((prefix_peer.exists(), identity), (peers.exists(), prefix))


MountFamily.display_identifier = column_property(duplicate_name_identifier(MountFamily.__table__))


class FormFactor(Base):
    __tablename__ = "form_factors"
    __table_args__ = (
        CheckConstraint(
            "width_mm BETWEEN 0.001 AND 999999999.999 AND width_mm = trunc(width_mm, 3)",
            name="ck_form_factor_width_mm",
        ),
        CheckConstraint(
            "height_mm BETWEEN 0.001 AND 999999999.999 AND height_mm = trunc(height_mm, 3)",
            name="ck_form_factor_height_mm",
        ),
        Index("ix_form_factor_name", "name", "id"),
        Index("ix_form_factor_state_name", "active", "name", "id"),
        Index("ix_form_factor_family", "mount_family_id"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    name: Mapped[str] = mapped_column(String(255))
    description: Mapped[str | None] = mapped_column(Text)
    mount_family_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("mount_families.id", ondelete="RESTRICT", name="fk_form_factor_mount_family"),
    )
    mount_family: Mapped[MountFamily | None] = relationship(lazy="joined")
    # Keep NUMERIC unconstrained at coercion time so the checks reject excess precision.
    width_mm: Mapped[Decimal] = mapped_column(Numeric())
    height_mm: Mapped[Decimal] = mapped_column(Numeric())
    active: Mapped[bool] = mapped_column(default=True)
    revision: Mapped[UUID] = mapped_column(default=uuid4)


class LocationType(Base):
    __tablename__ = "location_types"
    __table_args__ = (
        CheckConstraint("color ~ '^#[0-9A-F]{6}$'", name="ck_location_type_color"),
        Index("ix_location_type_name", "name", "id"),
        Index("ix_location_type_state_name", "active", "name", "id"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    name: Mapped[str] = mapped_column(String(255))
    description: Mapped[str | None] = mapped_column(Text)
    color: Mapped[str] = mapped_column(String(7))
    active: Mapped[bool] = mapped_column(default=True)
    revision: Mapped[UUID] = mapped_column(default=uuid4)


class CableType(Base):
    __tablename__ = "cable_types"
    __table_args__ = (
        CheckConstraint("color ~ '^#[0-9A-F]{6}$'", name="ck_cable_type_color"),
        CheckConstraint("medium IN ('COPPER', 'FIBER')", name="ck_cable_type_medium"),
        CheckConstraint("fiber_type IS NULL OR (medium = 'FIBER' AND fiber_type IN ('SM', 'MM'))",
                        name="ck_cable_type_fiber_type"),
        Index("ix_cable_type_name", "name", "id"),
        Index("ix_cable_type_state_name", "active", "name", "id"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    name: Mapped[str] = mapped_column(String(255))
    description: Mapped[str | None] = mapped_column(Text)
    color: Mapped[str] = mapped_column(String(7))
    medium: Mapped[str] = mapped_column(String(6))
    fiber_type: Mapped[str | None] = mapped_column(String(2))
    active: Mapped[bool] = mapped_column(default=True)
    revision: Mapped[UUID] = mapped_column(default=uuid4)


class PortTypeCableType(Base):
    __tablename__ = "port_type_cable_types"
    __table_args__ = (
        Index("ix_port_type_cable_types_cable_port", "cable_type_id", "port_type_id"),
    )

    port_type_id: Mapped[UUID] = mapped_column(
        ForeignKey("port_types.id", ondelete="CASCADE"), primary_key=True,
    )
    cable_type_id: Mapped[UUID] = mapped_column(
        ForeignKey("cable_types.id", ondelete="CASCADE"), primary_key=True,
    )


LocationType.display_identifier = column_property(duplicate_name_identifier(LocationType.__table__))
CableType.display_identifier = column_property(duplicate_name_identifier(CableType.__table__))
