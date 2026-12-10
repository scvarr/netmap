"""Add transceiver drafts, immutable revisions and physical dependency protection."""

import sqlalchemy as sa
from alembic import op

revision = "g2_0017"
down_revision = "g2_0016"
branch_labels = None
depends_on = None

SPECIFICATIONS = ("speed_mbps", "reach_m", "tx_wavelength_nm", "rx_wavelength_nm")
COMPOSITION = ("module_port_type_id", "port_type_id", "port_structure_id", "endpoint_id", "fiber_type",
               *SPECIFICATIONS, "notes")


def composition(record):
    return "ROW(" + ", ".join(f"{record}.{column}" for column in COMPOSITION) + ")"


def construction(kind, *, nullable):
    return (
        sa.Column("module_port_type_id", sa.Uuid(), sa.ForeignKey("module_port_types.id", ondelete="RESTRICT"),
                  nullable=nullable),
        sa.Column("port_type_id", sa.Uuid(), nullable=nullable),
        sa.Column("port_structure_id", sa.Uuid(), nullable=nullable),
        sa.Column("endpoint_id", sa.Uuid(), nullable=nullable),
        sa.Column("fiber_type", sa.String(2)),
        *(sa.Column(field, sa.Float()) for field in SPECIFICATIONS),
        sa.Column("notes", sa.Text()),
        sa.ForeignKeyConstraint(
            ["port_type_id", "port_structure_id"], ["port_types.id", "port_types.structure_id"],
            name=f"fk_transceiver_{kind}_port_structure", match="FULL", onupdate="RESTRICT", ondelete="RESTRICT",
        ),
        sa.CheckConstraint("fiber_type IN ('SM', 'MM')", name=f"ck_transceiver_{kind}_fiber_type"),
        *(sa.CheckConstraint(f"{field} > 0 AND {field} < 'Infinity'::double precision",
                             name=f"ck_transceiver_{kind}_{field}") for field in SPECIFICATIONS),
    )


def upgrade():
    op.add_column("port_types", sa.Column("structure_id", sa.Uuid(), server_default=sa.text("gen_random_uuid()"),
                                          nullable=False))
    op.create_unique_constraint("uq_port_type_structure", "port_types", ["id", "structure_id"])
    op.execute("""
        CREATE FUNCTION g2_version_port_structure() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            IF ROW(NEW.medium, NEW.members) IS DISTINCT FROM ROW(OLD.medium, OLD.members) THEN
                NEW.structure_id := gen_random_uuid();
            ELSE
                NEW.structure_id := OLD.structure_id;
            END IF;
            RETURN NEW;
        END;
        $$;
        CREATE TRIGGER version_port_structure BEFORE UPDATE ON port_types
        FOR EACH ROW EXECUTE FUNCTION g2_version_port_structure();
    """)

    op.create_table(
        "transceiver_templates",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("name", sa.String(255), nullable=False),
        sa.Column("model", sa.String(255)),
        sa.Column("description", sa.Text()),
        sa.Column("metadata_revision", sa.Uuid(), nullable=False),
        sa.CheckConstraint("length(btrim(name)) > 0", name="ck_transceiver_template_name"),
    )
    op.create_index("ix_transceiver_template_name", "transceiver_templates", ["name"])
    op.create_table(
        "transceiver_revisions",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("template_id", sa.Uuid(), sa.ForeignKey("transceiver_templates.id", ondelete="RESTRICT"),
                  nullable=False),
        sa.Column("number", sa.BigInteger(), nullable=False),
        *construction("revision", nullable=False),
        sa.UniqueConstraint("template_id", "number", name="uq_transceiver_revision_number"),
        sa.UniqueConstraint("template_id", "id", name="uq_transceiver_revision_identity"),
        sa.CheckConstraint("number > 0", name="ck_transceiver_revision_number"),
    )
    op.create_table(
        "transceiver_drafts",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("template_id", sa.Uuid(), sa.ForeignKey("transceiver_templates.id", ondelete="RESTRICT"),
                  nullable=False),
        sa.Column("source_revision_id", sa.Uuid()),
        sa.Column("generation", sa.BigInteger(), nullable=False),
        sa.Column("check_id", sa.Uuid()),
        *construction("draft", nullable=True),
        sa.UniqueConstraint("template_id", name="uq_transceiver_draft_template"),
        sa.ForeignKeyConstraint(
            ["template_id", "source_revision_id"], ["transceiver_revisions.template_id", "transceiver_revisions.id"],
            name="fk_transceiver_draft_source", ondelete="RESTRICT",
        ),
        sa.CheckConstraint("generation > 0", name="ck_transceiver_draft_generation"),
        sa.CheckConstraint("(port_type_id IS NULL) = (endpoint_id IS NULL)", name="ck_transceiver_draft_endpoint"),
    )
    for kind in ("draft", "revision"):
        for column in ("port_type", "mount_type"):
            field = "module_port_type_id" if column == "mount_type" else "port_type_id"
            op.create_index(f"ix_transceiver_{kind}_{column}", f"transceiver_{kind}s", [field])

    # A saved candidate uses the same columns and foreign keys as its draft. Changing
    # that composition requires advancing its generation and clearing the candidate.
    op.execute(f"""
        CREATE FUNCTION g2_guard_transceiver_draft() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            IF ROW(NEW.id, NEW.template_id, NEW.source_revision_id)
                    IS DISTINCT FROM ROW(OLD.id, OLD.template_id, OLD.source_revision_id)
                OR NEW.generation < OLD.generation
                OR ({composition("NEW")} IS DISTINCT FROM {composition("OLD")} AND NEW.generation = OLD.generation)
                OR (NEW.generation <> OLD.generation AND NEW.check_id IS NOT NULL) THEN
                RAISE EXCEPTION 'Invalid transceiver draft transition' USING ERRCODE = '23514';
            END IF;
            RETURN NEW;
        END;
        $$;
        CREATE TRIGGER guard_transceiver_draft BEFORE UPDATE ON transceiver_drafts
        FOR EACH ROW EXECUTE FUNCTION g2_guard_transceiver_draft();
    """)
    op.execute(f"""
        CREATE FUNCTION g2_guard_transceiver_publication() RETURNS trigger LANGUAGE plpgsql AS $$
        DECLARE
            previous transceiver_revisions%ROWTYPE;
            candidate transceiver_drafts%ROWTYPE;
            port port_types%ROWTYPE;
            mount_active boolean;
        BEGIN
            PERFORM id FROM transceiver_templates WHERE id = NEW.template_id FOR UPDATE;
            SELECT * INTO previous FROM transceiver_revisions WHERE template_id = NEW.template_id
                ORDER BY number DESC LIMIT 1;
            SELECT * INTO candidate FROM transceiver_drafts WHERE template_id = NEW.template_id FOR UPDATE;
            IF candidate.check_id IS NULL
                OR candidate.source_revision_id IS DISTINCT FROM previous.id
                OR {composition("NEW")} IS DISTINCT FROM {composition("candidate")}
                OR NEW.number <> COALESCE(previous.number + 1, 1)
                OR (previous.id IS NOT NULL AND (
                    NEW.module_port_type_id <> previous.module_port_type_id
                    OR (NEW.port_type_id = previous.port_type_id) <> (NEW.endpoint_id = previous.endpoint_id)
                )) THEN
                RAISE EXCEPTION 'Publication must match the current transceiver candidate' USING ERRCODE = '23514';
            END IF;
            SELECT * INTO port FROM port_types WHERE id = NEW.port_type_id FOR SHARE;
            SELECT active INTO mount_active FROM module_port_types WHERE id = NEW.module_port_type_id FOR SHARE;
            IF port.active IS NOT TRUE OR mount_active IS NOT TRUE
                OR (port.medium = 'FIBER') <> (NEW.fiber_type IS NOT NULL) THEN
                RAISE EXCEPTION 'Invalid transceiver publication dependencies' USING ERRCODE = '23514';
            END IF;
            RETURN NEW;
        END;
        $$;
        CREATE TRIGGER guard_transceiver_publication BEFORE INSERT ON transceiver_revisions
        FOR EACH ROW EXECUTE FUNCTION g2_guard_transceiver_publication();

        CREATE FUNCTION g2_reject_transceiver_revision_write() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            RAISE EXCEPTION 'Transceiver revisions are immutable' USING ERRCODE = '23514';
        END;
        $$;
        CREATE TRIGGER transceiver_revision_immutable BEFORE UPDATE OR DELETE ON transceiver_revisions
        FOR EACH ROW EXECUTE FUNCTION g2_reject_transceiver_revision_write();
        CREATE TRIGGER transceiver_revision_no_truncate BEFORE TRUNCATE ON transceiver_revisions
        FOR EACH STATEMENT EXECUTE FUNCTION g2_reject_transceiver_revision_write();
    """)


def downgrade():
    raise RuntimeError("g2_0017 stores immutable transceiver history. Use forward migrations.")
