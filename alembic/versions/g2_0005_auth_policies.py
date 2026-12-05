"""Store live authentication policy, receipts and in-progress throttle rules."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "g2_0005"
down_revision = "g2_0004"
branch_labels = None
depends_on = None

GROUP = "5a8e7c01-4fe9-4ad9-bc0a-f88cc3582602"
ROLE = "5a8e7c01-4fe9-4ad9-bc0a-f88cc3582604"


def upgrade() -> None:
    op.create_table(
        "auth_policy_state",
        sa.Column("id", sa.Integer, primary_key=True, autoincrement=False),
        sa.Column("revision", sa.Uuid),
        sa.Column("overrides", JSONB, nullable=False),
        sa.CheckConstraint("id = 1", name="ck_auth_policy_singleton"),
    )
    op.execute("INSERT INTO auth_policy_state (id, overrides) VALUES (1, '{}')")
    op.add_column("security_audit", sa.Column("policy_change", JSONB))
    op.add_column("login_throttle", sa.Column("window_limit", sa.Integer))
    op.add_column("login_throttle", sa.Column("window_cooldown", sa.Integer))
    op.add_column("local_users", sa.Column("current_password_window_limit", sa.Integer))
    op.add_column("local_users", sa.Column("current_password_window_cooldown", sa.Integer))
    # Capture the rules under which pre-R01-03B windows actually began.
    op.execute("UPDATE login_throttle SET window_limit = 5, window_cooldown = 60")
    op.execute("""
        UPDATE local_users SET current_password_window_limit = 5, current_password_window_cooldown = 60
        WHERE current_password_until IS NOT NULL
    """)
    op.alter_column("login_throttle", "window_limit", nullable=False)
    op.alter_column("login_throttle", "window_cooldown", nullable=False)

    op.execute(f"""
        INSERT INTO app_roles (id, key, permission)
        SELECT '{ROLE}', 'authentication-policy-administrator', 'app.auth_policy.manage'
        FROM personal_groups WHERE id = '{GROUP}';
        INSERT INTO app_role_assignments (group_id, role_id)
        SELECT id, '{ROLE}' FROM personal_groups WHERE id = '{GROUP}';

        CREATE FUNCTION g2_protect_auth_policy_assignment() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            IF TG_TABLE_NAME = 'app_roles' THEN
                IF OLD.id <> '{ROLE}' THEN
                    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
                    RETURN NEW;
                END IF;
            ELSIF OLD.group_id <> '{GROUP}' OR OLD.role_id <> '{ROLE}' THEN
                IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
                RETURN NEW;
            END IF;
            RAISE EXCEPTION 'Protected authentication policy role or assignment' USING ERRCODE = '23514';
        END;
        $$;
        CREATE TRIGGER protect_auth_policy_role BEFORE UPDATE OR DELETE ON app_roles
        FOR EACH ROW EXECUTE FUNCTION g2_protect_auth_policy_assignment();
        CREATE TRIGGER protect_auth_policy_assignment BEFORE UPDATE OR DELETE ON app_role_assignments
        FOR EACH ROW EXECUTE FUNCTION g2_protect_auth_policy_assignment();
    """)


def downgrade() -> None:
    raise RuntimeError("g2_0005 contains persistent authentication policies. Use forward migrations.")
