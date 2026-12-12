from uuid import UUID, uuid4

from sqlalchemy import (
    BigInteger, CheckConstraint, Computed, Float, ForeignKey, ForeignKeyConstraint, Index, String, Text, UniqueConstraint,
    text, true,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base

SPECIFICATIONS = ("speed_mbps", "reach_m", "tx_wavelength_nm", "rx_wavelength_nm")


class TransceiverTemplateIdentity(Base):
    __tablename__ = "transceiver_template_identities"

    id: Mapped[UUID] = mapped_column(primary_key=True)


class TransceiverTemplate(Base):
    __tablename__ = "transceiver_templates"
    __table_args__ = (
        CheckConstraint("length(btrim(name)) > 0", name="ck_transceiver_template_name"),
        ForeignKeyConstraint(
            ["manufacturer_id", "manufacturer_shared"], ["manufacturers.id", "manufacturers.shared"],
            name="fk_transceiver_template_manufacturer", match="FULL", onupdate="RESTRICT", ondelete="RESTRICT",
        ),
        Index("ix_transceiver_template_name", "name"),
        Index("ix_transceiver_template_manufacturer", "manufacturer_id", "id"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    name: Mapped[str] = mapped_column(String(255))
    model: Mapped[str | None] = mapped_column(String(255))
    manufacturer_id: Mapped[UUID | None]
    manufacturer_shared: Mapped[bool | None] = mapped_column(
        Computed("CASE WHEN (manufacturer_id IS NOT NULL) THEN true ELSE NULL::boolean END", persisted=True),
    )
    description: Mapped[str | None] = mapped_column(Text)
    metadata_revision: Mapped[UUID] = mapped_column(default=uuid4)
    active: Mapped[bool] = mapped_column(server_default=true())
    lifecycle_revision: Mapped[UUID] = mapped_column(server_default=text("gen_random_uuid()"))


class TransceiverConstruction:
    port_type_shared: Mapped[bool | None] = mapped_column(
        Computed("CASE WHEN port_type_id IS NOT NULL THEN true END", persisted=True),
    )
    module_port_type_shared: Mapped[bool | None] = mapped_column(
        Computed("CASE WHEN (module_port_type_id IS NOT NULL) THEN true ELSE NULL::boolean END", persisted=True),
    )
    fiber_type: Mapped[str | None] = mapped_column(String(2))
    speed_mbps: Mapped[float | None] = mapped_column(Float)
    reach_m: Mapped[float | None] = mapped_column(Float)
    tx_wavelength_nm: Mapped[float | None] = mapped_column(Float)
    rx_wavelength_nm: Mapped[float | None] = mapped_column(Float)
    notes: Mapped[str | None] = mapped_column(Text)


def construction_constraints(kind: str) -> tuple:
    return (
        ForeignKeyConstraint(
            ["port_type_id", "port_structure_id", "port_type_shared"],
            ["port_types.id", "port_types.structure_id", "port_types.shared"],
            name=f"fk_transceiver_{kind}_port_structure", match="FULL", onupdate="RESTRICT", ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["module_port_type_id", "module_port_type_shared"], ["module_port_types.id", "module_port_types.shared"],
            name=f"fk_transceiver_{kind}_module_port_type", match="FULL", onupdate="RESTRICT", ondelete="RESTRICT",
        ),
        CheckConstraint("fiber_type IN ('SM', 'MM')", name=f"ck_transceiver_{kind}_fiber_type"),
        *(CheckConstraint(f"{field} > 0 AND {field} < 'Infinity'::double precision",
                          name=f"ck_transceiver_{kind}_{field}") for field in SPECIFICATIONS),
        Index(f"ix_transceiver_{kind}_port_type", "port_type_id"),
        Index(f"ix_transceiver_{kind}_mount_type", "module_port_type_id"),
    )


class TransceiverRevision(TransceiverConstruction, Base):
    __tablename__ = "transceiver_revisions"
    __table_args__ = (
        *construction_constraints("revision"),
        UniqueConstraint("template_id", "number", name="uq_transceiver_revision_number"),
        UniqueConstraint("template_id", "id", name="uq_transceiver_revision_identity"),
        CheckConstraint("number > 0", name="ck_transceiver_revision_number"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True)
    template_id: Mapped[UUID] = mapped_column(ForeignKey("transceiver_templates.id", ondelete="CASCADE"))
    number: Mapped[int] = mapped_column(BigInteger)
    module_port_type_id: Mapped[UUID]
    port_type_id: Mapped[UUID]
    port_structure_id: Mapped[UUID]
    endpoint_id: Mapped[UUID]


class TransceiverDraft(TransceiverConstruction, Base):
    __tablename__ = "transceiver_drafts"
    __table_args__ = (
        *construction_constraints("draft"),
        UniqueConstraint("template_id", name="uq_transceiver_draft_template"),
        ForeignKeyConstraint(
            ["template_id", "source_revision_id"], ["transceiver_revisions.template_id", "transceiver_revisions.id"],
            name="fk_transceiver_draft_source", deferrable=True, initially="DEFERRED",
        ),
        CheckConstraint("generation > 0", name="ck_transceiver_draft_generation"),
        CheckConstraint("(port_type_id IS NULL) = (endpoint_id IS NULL)", name="ck_transceiver_draft_endpoint"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True)
    template_id: Mapped[UUID] = mapped_column(ForeignKey("transceiver_templates.id", ondelete="CASCADE"))
    source_revision_id: Mapped[UUID | None]
    generation: Mapped[int] = mapped_column(BigInteger)
    check_id: Mapped[UUID | None]
    module_port_type_id: Mapped[UUID | None]
    port_type_id: Mapped[UUID | None]
    port_structure_id: Mapped[UUID | None]
    endpoint_id: Mapped[UUID | None]
