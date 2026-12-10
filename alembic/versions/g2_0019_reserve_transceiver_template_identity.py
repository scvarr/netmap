"""Keep a permanent UUID reservation for every transceiver template."""

import sqlalchemy as sa
from alembic import op

revision = "g2_0019"
down_revision = "g2_0018"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table("transceiver_template_identities", sa.Column("id", sa.Uuid(), primary_key=True))
    op.execute("""
        LOCK TABLE transceiver_templates IN SHARE ROW EXCLUSIVE MODE;
        INSERT INTO transceiver_template_identities (id)
        SELECT id FROM transceiver_templates;

        CREATE FUNCTION g2_reserve_transceiver_template_identity() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            IF TG_OP = 'INSERT' THEN
                -- The unique index arbitrates reuse even across concurrent transactions and snapshots.
                INSERT INTO transceiver_template_identities (id) VALUES (NEW.id);
            ELSIF NEW.id IS DISTINCT FROM OLD.id THEN
                RAISE EXCEPTION 'Transceiver template identity is immutable' USING ERRCODE = '23514';
            END IF;
            RETURN NULL;
        END;
        $$;
        CREATE TRIGGER reserve_transceiver_template_identity
        AFTER INSERT OR UPDATE OF id ON transceiver_templates
        FOR EACH ROW EXECUTE FUNCTION g2_reserve_transceiver_template_identity();

        CREATE FUNCTION g2_guard_transceiver_template_identity() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            RAISE EXCEPTION 'Transceiver template identity reservations are immutable' USING ERRCODE = '23514';
        END;
        $$;
        CREATE TRIGGER transceiver_template_identity_immutable
        BEFORE UPDATE OR DELETE ON transceiver_template_identities
        FOR EACH ROW EXECUTE FUNCTION g2_guard_transceiver_template_identity();
        CREATE TRIGGER transceiver_template_identity_no_truncate
        BEFORE TRUNCATE ON transceiver_template_identities
        FOR EACH STATEMENT EXECUTE FUNCTION g2_guard_transceiver_template_identity();
    """)


def downgrade():
    raise RuntimeError("g2_0019 protects transceiver template identity reservations. Use forward migrations.")
