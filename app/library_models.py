from decimal import Decimal
from enum import StrEnum
from uuid import UUID, uuid4

from sqlalchemy import (
    CheckConstraint, Computed, ForeignKey, Index, Numeric, String, Text, UniqueConstraint, Uuid, case, cast, func, or_,
    select,
)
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
        UniqueConstraint("id", "structure_id", "shared", name="uq_port_type_owned_structure"),
        Index("ix_port_type_owner_name", "workspace_id", "name", "id"),
        Index("ix_port_type_owner_state_name", "workspace_id", "active", "name", "id"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    name: Mapped[str] = mapped_column(String(255))
    description: Mapped[str | None] = mapped_column(Text)
    color: Mapped[str] = mapped_column(String(7))
    medium: Mapped[str] = mapped_column(String(6))
    members: Mapped[list[str]] = mapped_column(ARRAY(String(255)))
    active: Mapped[bool] = mapped_column(default=True)
    revision: Mapped[UUID] = mapped_column(default=uuid4)
    structure_id: Mapped[UUID] = mapped_column(server_default=func.gen_random_uuid())
    workspace_id: Mapped[UUID | None] = mapped_column(ForeignKey(
        "network_workspaces.id", name="fk_port_type_workspace", onupdate="RESTRICT", ondelete="RESTRICT",
    ))
    shared: Mapped[bool] = mapped_column(Computed("workspace_id IS NULL", persisted=True))

    @property
    def cardinality(self) -> int:
        return len(self.members)


class ModulePortType(Base):
    __tablename__ = "module_port_types"
    __table_args__ = (
        CheckConstraint("color ~ '^#[0-9A-F]{6}$'", name="ck_module_port_type_color"),
        Index("ix_module_port_type_owner_name", "workspace_id", "name", "id"),
        Index("ix_module_port_type_owner_state_name", "workspace_id", "active", "name", "id"),
        UniqueConstraint("id", "shared", name="uq_module_port_type_owned"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    name: Mapped[str] = mapped_column(String(255))
    description: Mapped[str | None] = mapped_column(Text)
    color: Mapped[str] = mapped_column(String(7))
    active: Mapped[bool] = mapped_column(default=True)
    revision: Mapped[UUID] = mapped_column(default=uuid4)
    workspace_id: Mapped[UUID | None] = mapped_column(ForeignKey(
        "network_workspaces.id", name="fk_module_port_type_workspace", onupdate="RESTRICT", ondelete="RESTRICT",
    ))
    shared: Mapped[bool] = mapped_column(Computed("workspace_id IS NULL", persisted=True))


class ModuleBayType(Base):
    __tablename__ = "module_bay_types"
    __table_args__ = (
        CheckConstraint("color ~ '^#[0-9A-F]{6}$'", name="ck_module_bay_type_color"),
        Index("ix_module_bay_type_owner_name", "workspace_id", "name", "id"),
        Index("ix_module_bay_type_owner_state_name", "workspace_id", "active", "name", "id"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    name: Mapped[str] = mapped_column(String(255))
    description: Mapped[str | None] = mapped_column(Text)
    color: Mapped[str] = mapped_column(String(7))
    active: Mapped[bool] = mapped_column(default=True)
    revision: Mapped[UUID] = mapped_column(default=uuid4)
    workspace_id: Mapped[UUID | None] = mapped_column(ForeignKey(
        "network_workspaces.id", name="fk_module_bay_type_workspace", onupdate="RESTRICT", ondelete="RESTRICT",
    ))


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


def duplicate_name_identifier(table, *, facts=None, peer_scope=None):
    peer = table.alias("catalog_name_peer")
    peers = select(peer.c.id).where(peer.c.name == table.c.name, peer.c.id != table.c.id).correlate(table)
    if peer_scope is not None:
        peers = peers.where(peer_scope(peer))
    if facts is not None:
        peers = peers.where(*(left.is_not_distinct_from(right) for left, right in zip(facts(peer), facts(table))))
    identity = cast(table.c.id, String)
    prefix = func.left(identity, 8, type_=String)
    # UUID ranges let both lookups use the existing (name, id) index.
    prefix_peer = peers.where(peer.c.id.between(
        cast(prefix + "-0000-0000-0000-000000000000", Uuid),
        cast(prefix + "-ffff-ffff-ffff-ffffffffffff", Uuid),
    ))
    return case((prefix_peer.exists(), identity), (peers.exists(), prefix))


def owned_name_identifier(table):
    return duplicate_name_identifier(
        table, peer_scope=lambda peer: or_(
            peer.c.workspace_id == table.c.workspace_id,
            peer.c.workspace_id.is_(None) & table.c.workspace_id.is_(None),
        ),
    )


MountFamily.display_identifier = column_property(duplicate_name_identifier(MountFamily.__table__))


class Manufacturer(Base):
    __tablename__ = "manufacturers"
    __table_args__ = (
        CheckConstraint("length(btrim(name)) > 0", name="ck_manufacturer_name"),
        Index("ix_manufacturer_owner_name", "workspace_id", "name", "id"),
        Index("ix_manufacturer_owner_state_name", "workspace_id", "active", "name", "id"),
        UniqueConstraint("id", "shared", name="uq_manufacturer_owned"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    name: Mapped[str] = mapped_column(String(255))
    description: Mapped[str | None] = mapped_column(Text)
    active: Mapped[bool] = mapped_column(default=True)
    revision: Mapped[UUID] = mapped_column(default=uuid4)
    workspace_id: Mapped[UUID | None] = mapped_column(ForeignKey(
        "network_workspaces.id", name="fk_manufacturer_workspace", onupdate="RESTRICT", ondelete="RESTRICT",
    ))
    shared: Mapped[bool] = mapped_column(Computed("workspace_id IS NULL", persisted=True))


Manufacturer.display_identifier = column_property(owned_name_identifier(Manufacturer.__table__))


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
        Index("ix_location_type_owner_name", "workspace_id", "name", "id"),
        Index("ix_location_type_owner_state_name", "workspace_id", "active", "name", "id"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    name: Mapped[str] = mapped_column(String(255))
    description: Mapped[str | None] = mapped_column(Text)
    color: Mapped[str] = mapped_column(String(7))
    active: Mapped[bool] = mapped_column(default=True)
    revision: Mapped[UUID] = mapped_column(default=uuid4)
    workspace_id: Mapped[UUID | None] = mapped_column(ForeignKey(
        "network_workspaces.id", name="fk_location_type_workspace", onupdate="RESTRICT", ondelete="RESTRICT",
    ))


LocationType.display_identifier = column_property(owned_name_identifier(LocationType.__table__))
