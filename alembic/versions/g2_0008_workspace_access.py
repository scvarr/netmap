"""Extend scoped Workspace roles and version assignments."""

import sqlalchemy as sa
from alembic import op

revision = "g2_0008"
down_revision = "g2_0007"
branch_labels = None
depends_on = None


def upgrade() -> None:
    table = "workspace_role_assignments"
    op.add_column(table, sa.Column("revision", sa.Uuid(), server_default=sa.text("gen_random_uuid()"), nullable=False))
    op.alter_column(table, "revision", server_default=None)
    op.drop_constraint("ck_workspace_role", table, type_="check")
    op.create_check_constraint("ck_workspace_role", table, "role IN ('reader', 'editor', 'owner')")
    op.drop_index("ix_workspace_role_group", table_name=table)
    op.create_index("ix_workspace_role_group", table, ["group_id", "workspace_id"], postgresql_include=["role"])


def downgrade() -> None:
    raise RuntimeError("g2_0008 contains persistent Workspace assignments. Use forward migrations.")
