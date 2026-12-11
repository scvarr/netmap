"""Scope PortType to the shared library or one Workspace."""

import sqlalchemy as sa
from alembic import op

revision = "g2_0022"
down_revision = "g2_0021"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # A clean install runs the g2_0021 seed in this transaction. Drain its
    # deferred draft events before PostgreSQL rewrites the referenced tables.
    op.execute("SET CONSTRAINTS fk_transceiver_draft_source IMMEDIATE")
    op.add_column("port_types", sa.Column("workspace_id", sa.Uuid()))
    op.create_foreign_key(
        "fk_port_type_workspace", "port_types", "network_workspaces", ["workspace_id"], ["id"],
        onupdate="RESTRICT", ondelete="RESTRICT",
    )
    op.add_column("port_types", sa.Column(
        "shared", sa.Boolean(), sa.Computed("workspace_id IS NULL", persisted=True), nullable=False,
    ))
    op.execute("""
        CREATE FUNCTION g2_guard_port_type_owner() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            IF NEW.workspace_id IS DISTINCT FROM OLD.workspace_id THEN
                RAISE EXCEPTION 'PortType owner is immutable' USING ERRCODE = '23514';
            END IF;
            RETURN NEW;
        END;
        $$;
        CREATE TRIGGER guard_port_type_owner BEFORE UPDATE ON port_types
        FOR EACH ROW EXECUTE FUNCTION g2_guard_port_type_owner();
    """)
    op.create_unique_constraint("uq_port_type_owned_structure", "port_types", ["id", "structure_id", "shared"])
    for kind in ("draft", "revision"):
        table = f"transceiver_{kind}s"
        constraint = f"fk_transceiver_{kind}_port_structure"
        # MATCH FULL preserves an entirely empty draft reference and rejects all
        # partially NULL references. The shared flag cannot be set by callers.
        op.add_column(table, sa.Column(
            "port_type_shared", sa.Boolean(),
            sa.Computed("CASE WHEN port_type_id IS NOT NULL THEN true END", persisted=True),
        ))
        op.drop_constraint(constraint, table, type_="foreignkey")
        op.create_foreign_key(
            constraint, table, "port_types",
            ["port_type_id", "port_structure_id", "port_type_shared"], ["id", "structure_id", "shared"],
            match="FULL", onupdate="RESTRICT", ondelete="RESTRICT",
        )
    op.drop_constraint("uq_port_type_structure", "port_types", type_="unique")
    op.drop_index("ix_port_type_name", table_name="port_types")
    op.drop_index("ix_port_type_state_name", table_name="port_types")
    op.create_index("ix_port_type_owner_name", "port_types", ["workspace_id", "name", "id"])
    op.create_index("ix_port_type_owner_state_name", "port_types", ["workspace_id", "active", "name", "id"])
    op.execute("SET CONSTRAINTS fk_transceiver_draft_source DEFERRED")


def downgrade() -> None:
    raise RuntimeError("g2_0022 stores Workspace-owned PortTypes. Use forward migrations.")
