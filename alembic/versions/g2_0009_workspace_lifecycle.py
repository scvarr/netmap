"""Version Workspace lifecycle independently of metadata and assignments."""

import sqlalchemy as sa
from alembic import op

revision = "g2_0009"
down_revision = "g2_0008"
branch_labels = None
depends_on = None


def upgrade() -> None:
    table = "network_workspaces"
    op.add_column(table, sa.Column(
        "lifecycle_revision", sa.Uuid(), server_default=sa.text("gen_random_uuid()"), nullable=False,
    ))
    op.alter_column(table, "lifecycle_revision", server_default=None)


def downgrade() -> None:
    raise RuntimeError("g2_0009 contains persistent Workspace lifecycle revisions. Use forward migrations.")
