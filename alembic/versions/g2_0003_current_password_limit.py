"""Persist current-password verification limits on the account."""

import sqlalchemy as sa
from alembic import op

revision = "g2_0003"
down_revision = "g2_0002"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "local_users",
        sa.Column("current_password_failures", sa.Integer(), nullable=False, server_default="0"),
    )
    op.add_column(
        "local_users",
        sa.Column("current_password_until", sa.DateTime(timezone=True), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("local_users", "current_password_until")
    op.drop_column("local_users", "current_password_failures")
