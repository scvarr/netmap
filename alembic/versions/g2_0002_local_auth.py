"""Add local identity, group-based application access, sessions and security audit."""

import sqlalchemy as sa
from alembic import op

revision = "g2_0002"
down_revision = "g2_0001"
branch_labels = None
depends_on = None

ADMIN = "5a8e7c01-4fe9-4ad9-bc0a-f88cc3582601"
GROUP = "5a8e7c01-4fe9-4ad9-bc0a-f88cc3582602"
ROLE = "5a8e7c01-4fe9-4ad9-bc0a-f88cc3582603"


def upgrade() -> None:
    op.create_table(
        "local_users",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("login", sa.String(64), nullable=False, unique=True),
        sa.Column("password_hash", sa.String(256), nullable=False),
        sa.Column("enabled", sa.Boolean(), nullable=False),
        sa.Column("must_change_password", sa.Boolean(), nullable=False),
    )
    op.create_table(
        "personal_groups",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("member_id", sa.Uuid(), sa.ForeignKey("local_users.id"), nullable=False, unique=True),
    )
    op.create_table(
        "app_roles",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("key", sa.String(64), nullable=False, unique=True),
        sa.Column("permission", sa.String(64), nullable=False),
    )
    op.create_table(
        "app_role_assignments",
        sa.Column("group_id", sa.Uuid(), sa.ForeignKey("personal_groups.id"), primary_key=True),
        sa.Column("role_id", sa.Uuid(), sa.ForeignKey("app_roles.id"), primary_key=True),
    )
    op.create_table(
        "local_sessions",
        sa.Column("token_hash", sa.LargeBinary(32), primary_key=True),
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("local_users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("last_seen_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_local_sessions_user_expiry", "local_sessions", ["user_id", "expires_at"])
    op.create_table(
        "login_throttle",
        sa.Column("source", sa.String(45), primary_key=True),
        sa.Column("failures", sa.Integer(), nullable=False),
        sa.Column("until", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_login_throttle_until", "login_throttle", ["until"])
    op.create_table(
        "security_audit",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("kind", sa.String(48), nullable=False),
        sa.Column("actor_id", sa.Uuid()),
        sa.Column("subject_id", sa.Uuid()),
        sa.Column("reason", sa.String(48)),
        sa.Column("operation_id", sa.Uuid(), unique=True),
    )
    op.create_table(
        "admin_password_resets",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("status", sa.String(12), nullable=False),
        sa.Column("staged_hash", sa.String(256)),
        sa.CheckConstraint(
            "(status = 'pending' AND staged_hash IS NOT NULL) OR "
            "(status IN ('applied', 'expired') AND staged_hash IS NULL)",
            name="ck_admin_password_reset_state",
        ),
    )
    op.execute(f"""
        CREATE FUNCTION g2_protect_local_admin() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            CASE TG_TABLE_NAME
            WHEN 'local_users' THEN
                IF OLD.id <> '{ADMIN}' OR
                    (TG_OP = 'UPDATE' AND NEW.id = OLD.id AND NEW.enabled) THEN
                    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
                    RETURN NEW;
                END IF;
            WHEN 'personal_groups' THEN
                IF TG_OP = 'UPDATE' AND NEW.id = OLD.id AND NEW.member_id = OLD.member_id THEN
                    RETURN NEW;
                ELSIF TG_OP = 'DELETE' AND OLD.id <> '{GROUP}' THEN
                    RETURN OLD;
                END IF;
            WHEN 'app_roles' THEN
                IF OLD.id <> '{ROLE}' THEN
                    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
                    RETURN NEW;
                END IF;
            WHEN 'app_role_assignments' THEN
                IF OLD.group_id <> '{GROUP}' OR OLD.role_id <> '{ROLE}' THEN
                    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
                    RETURN NEW;
                END IF;
            END CASE;
            RAISE EXCEPTION 'Protected local administrator or assignment' USING ERRCODE = '23514';
        END;
        $$;
    """)
    for table in ("local_users", "personal_groups", "app_roles", "app_role_assignments"):
        op.execute(f"""
            CREATE TRIGGER protect_local_admin BEFORE UPDATE OR DELETE ON {table}
            FOR EACH ROW EXECUTE FUNCTION g2_protect_local_admin();
        """)
    op.execute("""
        CREATE FUNCTION g2_reject_protected_write() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            RAISE EXCEPTION 'Protected authentication data' USING ERRCODE = '23514';
        END;
        $$;
        CREATE TRIGGER security_audit_append_only BEFORE UPDATE OR DELETE ON security_audit
        FOR EACH ROW EXECUTE FUNCTION g2_reject_protected_write();
    """)
    op.execute("""
        CREATE FUNCTION g2_protect_reset_result() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            IF TG_OP = 'UPDATE' AND NEW.id = OLD.id AND NEW.expires_at = OLD.expires_at
                AND OLD.status = 'pending' AND NEW.status IN ('applied', 'expired') THEN
                RETURN NEW;
            END IF;
            RAISE EXCEPTION 'Protected password reset intent' USING ERRCODE = '23514';
        END;
        $$;
        CREATE TRIGGER protect_reset_result BEFORE UPDATE OR DELETE ON admin_password_resets
        FOR EACH ROW EXECUTE FUNCTION g2_protect_reset_result();
    """)
    op.execute("""
        CREATE FUNCTION g2_revoke_disabled_user_sessions() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            DELETE FROM local_sessions WHERE user_id = NEW.id;
            RETURN NEW;
        END;
        $$;
        CREATE TRIGGER revoke_disabled_user_sessions AFTER UPDATE OF enabled ON local_users
        FOR EACH ROW WHEN (OLD.enabled AND NOT NEW.enabled)
        EXECUTE FUNCTION g2_revoke_disabled_user_sessions();
    """)
    for table in ("local_users", "personal_groups", "app_roles", "app_role_assignments", "security_audit",
                  "admin_password_resets"):
        op.execute(f"""
            CREATE TRIGGER protect_auth_truncate BEFORE TRUNCATE ON {table}
            FOR EACH STATEMENT EXECUTE FUNCTION g2_reject_protected_write();
        """)


def downgrade() -> None:
    raise RuntimeError("g2_0002 contains persistent authentication and audit data. Use forward migrations.")
