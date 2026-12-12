"""Scope module mounts, LocationType and Manufacturer to their owner."""

import sqlalchemy as sa
from alembic import op

revision = "g2_0023"
down_revision = "g2_0022"
branch_labels = None
depends_on = None

CATALOGS = (
    ("module_port_types", "module_port_type"),
    ("module_bay_types", "module_bay_type"),
    ("location_types", "location_type"),
    ("manufacturers", "manufacturer"),
)


def require_shared(source, target, key, constraint, old_constraint):
    flag = key.removesuffix("_id") + "_shared"
    op.add_column(source, sa.Column(
        flag, sa.Boolean(),
        sa.Computed(f"CASE WHEN ({key} IS NOT NULL) THEN true ELSE NULL::boolean END", persisted=True),
    ))
    op.drop_constraint(old_constraint, source, type_="foreignkey")
    op.create_foreign_key(
        constraint, source, target, [key, flag], ["id", "shared"],
        match="FULL", onupdate="RESTRICT", ondelete="RESTRICT",
    )


def upgrade() -> None:
    op.execute("SET CONSTRAINTS fk_transceiver_draft_source IMMEDIATE")
    op.execute("""
        CREATE FUNCTION g2_guard_catalog_owner() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            IF NEW.workspace_id IS DISTINCT FROM OLD.workspace_id THEN
                RAISE EXCEPTION 'Catalog owner is immutable' USING ERRCODE = '23514';
            END IF;
            RETURN NEW;
        END;
        $$;
    """)
    for table, name in CATALOGS:
        op.add_column(table, sa.Column("workspace_id", sa.Uuid()))
        op.create_foreign_key(
            f"fk_{name}_workspace", table, "network_workspaces", ["workspace_id"], ["id"],
            onupdate="RESTRICT", ondelete="RESTRICT",
        )
        op.execute(f"""
            CREATE TRIGGER guard_{name}_owner BEFORE UPDATE ON {table}
            FOR EACH ROW EXECUTE FUNCTION g2_guard_catalog_owner();
        """)
        op.drop_index(f"ix_{name}_name", table_name=table)
        op.drop_index(f"ix_{name}_state_name", table_name=table)
        op.create_index(f"ix_{name}_owner_name", table, ["workspace_id", "name", "id"])
        op.create_index(f"ix_{name}_owner_state_name", table, ["workspace_id", "active", "name", "id"])

    for table, name in (("module_port_types", "module_port_type"), ("manufacturers", "manufacturer")):
        op.add_column(table, sa.Column(
            "shared", sa.Boolean(), sa.Computed("workspace_id IS NULL", persisted=True), nullable=False,
        ))
        op.create_unique_constraint(f"uq_{name}_owned", table, ["id", "shared"])

    for kind in ("draft", "revision"):
        table = f"transceiver_{kind}s"
        require_shared(
            table, "module_port_types", "module_port_type_id", f"fk_transceiver_{kind}_module_port_type",
            f"{table}_module_port_type_id_fkey",
        )
    require_shared(
        "transceiver_templates", "manufacturers", "manufacturer_id",
        "fk_transceiver_template_manufacturer", "fk_transceiver_template_manufacturer",
    )
    op.execute("SET CONSTRAINTS fk_transceiver_draft_source DEFERRED")


def downgrade() -> None:
    raise RuntimeError("g2_0023 stores Workspace-owned catalog definitions. Use forward migrations.")
