"""Version the transceiver lifecycle and permit only aggregate deletion."""

import sqlalchemy as sa
from alembic import op

revision = "g2_0018"
down_revision = "g2_0017"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("transceiver_templates", sa.Column(
        "active", sa.Boolean(), nullable=False, server_default=sa.true(),
    ))
    op.add_column("transceiver_templates", sa.Column(
        "lifecycle_revision", sa.Uuid(), nullable=False, server_default=sa.text("gen_random_uuid()"),
    ))
    for table in ("transceiver_revisions", "transceiver_drafts"):
        name = f"{table}_template_id_fkey"
        op.drop_constraint(name, table, type_="foreignkey")
        op.create_foreign_key(name, table, "transceiver_templates", ["template_id"], ["id"], ondelete="CASCADE")
    op.drop_constraint("fk_transceiver_draft_source", "transceiver_drafts", type_="foreignkey")
    op.create_foreign_key(
        "fk_transceiver_draft_source", "transceiver_drafts", "transceiver_revisions",
        ["template_id", "source_revision_id"], ["template_id", "id"], deferrable=True, initially="DEFERRED",
    )
    op.execute("""
        CREATE OR REPLACE FUNCTION g2_reject_transceiver_revision_write() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            -- The parent's FK cascade runs after its row has been deleted.
            -- A direct DELETE against a retained template must fail, including history.
            IF TG_OP = 'DELETE' THEN
                IF NOT EXISTS (SELECT 1 FROM transceiver_templates WHERE id = OLD.template_id) THEN
                    RETURN OLD;
                END IF;
            END IF;
            RAISE EXCEPTION 'Transceiver revisions are immutable' USING ERRCODE = '23514';
        END;
        $$;
    """)


def downgrade():
    raise RuntimeError("g2_0018 stores transceiver lifecycle state. Use forward migrations.")
