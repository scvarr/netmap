"""Add the shared library and physical termination types."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "g2_0010"
down_revision = "g2_0009"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "library_assignments",
        sa.Column("group_id", sa.Uuid(), sa.ForeignKey("app_groups.id"), primary_key=True),
        sa.Column("role", sa.String(16), nullable=False),
        sa.Column("revision", sa.Uuid(), nullable=False),
        sa.CheckConstraint("role IN ('auditor', 'operator', 'administrator')", name="ck_library_role"),
    )
    op.execute("""
        INSERT INTO library_assignments (group_id, role, revision)
        SELECT id, 'administrator', gen_random_uuid() FROM app_groups
        WHERE id = '5a8e7c01-4fe9-4ad9-bc0a-f88cc3582602'
    """)
    op.create_table(
        "port_types",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("name", sa.String(255), nullable=False),
        sa.Column("description", sa.Text()),
        sa.Column("color", sa.String(7), nullable=False),
        sa.Column("medium", sa.String(6), nullable=False),
        sa.Column("members", postgresql.ARRAY(sa.String(255)), nullable=False),
        sa.Column("active", sa.Boolean(), nullable=False),
        sa.Column("revision", sa.Uuid(), nullable=False),
        sa.CheckConstraint("medium IN ('COPPER', 'FIBER')", name="ck_port_type_medium"),
        sa.CheckConstraint("cardinality(members) > 0", name="ck_port_type_members"),
        sa.CheckConstraint("color ~ '^#[0-9A-F]{6}$'", name="ck_port_type_color"),
    )
    op.create_index("ix_port_type_name", "port_types", ["name", "id"])
    op.create_index("ix_port_type_state_name", "port_types", ["active", "name", "id"])
    op.add_column("security_audit", sa.Column("library_operation_id", sa.Uuid()))
    op.add_column("security_audit", sa.Column("library_change", postgresql.JSONB()))
    op.create_index("ux_security_audit_library_intent", "security_audit", ["actor_id", "library_operation_id"],
                    unique=True, postgresql_where=sa.text("library_operation_id IS NOT NULL"))


def downgrade() -> None:
    raise RuntimeError("g2_0010 contains persistent library data. Use forward migrations.")
