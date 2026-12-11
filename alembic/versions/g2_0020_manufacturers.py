"""Add the manufacturer catalog and optional template metadata reference."""

import sqlalchemy as sa
from alembic import op

revision = "g2_0020"
down_revision = "g2_0019"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "manufacturers",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("name", sa.String(255), nullable=False),
        sa.Column("description", sa.Text()),
        sa.Column("active", sa.Boolean(), nullable=False),
        sa.Column("revision", sa.Uuid(), nullable=False),
        sa.CheckConstraint("length(btrim(name)) > 0", name="ck_manufacturer_name"),
    )
    op.create_index("ix_manufacturer_name", "manufacturers", ["name", "id"])
    op.create_index("ix_manufacturer_state_name", "manufacturers", ["active", "name", "id"])
    op.add_column("transceiver_templates", sa.Column("manufacturer_id", sa.Uuid()))
    op.create_foreign_key(
        "fk_transceiver_template_manufacturer", "transceiver_templates", "manufacturers",
        ["manufacturer_id"], ["id"], ondelete="RESTRICT",
    )
    op.create_index("ix_transceiver_template_manufacturer", "transceiver_templates", ["manufacturer_id", "id"])


def downgrade() -> None:
    raise RuntimeError("g2_0020 stores manufacturer records and assignments. Use forward migrations.")
