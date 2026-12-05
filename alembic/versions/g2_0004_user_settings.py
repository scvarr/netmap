"""Persist personal setting overrides and their revision."""

import sqlalchemy as sa
from alembic import op

revision = "g2_0004"
down_revision = "g2_0003"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("local_users", sa.Column("settings_revision", sa.Uuid(), nullable=True))
    op.create_table(
        "user_setting_overrides",
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("local_users.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("setting_id", sa.String(64), primary_key=True),
        sa.Column("value", sa.String(64), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("user_setting_overrides")
    op.drop_column("local_users", "settings_revision")
