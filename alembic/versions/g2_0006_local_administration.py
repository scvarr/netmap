"""Extend existing application groups and seed local administrative permissions."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "g2_0006"
down_revision = "g2_0005"
branch_labels = None
depends_on = None

ADMIN_GROUP = "5a8e7c01-4fe9-4ad9-bc0a-f88cc3582602"
ACCESS_ROLE = "5a8e7c01-4fe9-4ad9-bc0a-f88cc3582609"
ROLES = (
    ("5a8e7c01-4fe9-4ad9-bc0a-f88cc3582605", "app.users.manage"),
    ("5a8e7c01-4fe9-4ad9-bc0a-f88cc3582606", "app.groups.manage"),
    ("5a8e7c01-4fe9-4ad9-bc0a-f88cc3582607", "app.membership.manage"),
    ("5a8e7c01-4fe9-4ad9-bc0a-f88cc3582608", "app.assignments.manage"),
)


def upgrade() -> None:
    op.rename_table("personal_groups", "app_groups")
    op.execute("DROP TRIGGER protect_local_admin ON app_groups")
    op.alter_column("app_groups", "member_id", nullable=True)
    op.add_column("app_groups", sa.Column("name", sa.String(64)))
    op.create_unique_constraint("uq_app_groups_name", "app_groups", ["name"])
    op.create_check_constraint("ck_app_group_kind", "app_groups", "(member_id IS NULL) <> (name IS NULL)")
    op.execute("""
        INSERT INTO app_groups (id, member_id)
        SELECT gen_random_uuid(), u.id FROM local_users u
        WHERE NOT EXISTS (SELECT FROM app_groups g WHERE g.member_id = u.id)
    """)
    op.create_table(
        "app_group_members",
        sa.Column("group_id", sa.Uuid, sa.ForeignKey("app_groups.id"), primary_key=True),
        sa.Column("user_id", sa.Uuid, sa.ForeignKey("local_users.id"), primary_key=True),
    )
    op.create_index("ix_app_group_members_user", "app_group_members", ["user_id"])
    op.add_column("security_audit", sa.Column("administration_change", JSONB))
    op.execute(f"""
        INSERT INTO app_roles (id, key, permission)
        SELECT '{ACCESS_ROLE}', 'application-access', 'app.access' FROM app_groups WHERE id = '{ADMIN_GROUP}'
    """)
    for role, permission in ROLES:
        op.execute(f"""
            INSERT INTO app_roles (id, key, permission)
            SELECT '{role}', '{permission}', '{permission}' FROM app_groups WHERE id = '{ADMIN_GROUP}';
            INSERT INTO app_role_assignments (group_id, role_id)
            SELECT id, '{role}' FROM app_groups WHERE id = '{ADMIN_GROUP}';
        """)

    protected_roles = ", ".join(f"'{role}'" for role, _ in ROLES)
    op.execute(f"""
        CREATE FUNCTION g2_protect_app_group() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            IF TG_OP = 'UPDATE' AND NEW.id = OLD.id AND NEW.member_id IS NOT DISTINCT FROM OLD.member_id THEN
                RETURN NEW;
            ELSIF TG_OP = 'DELETE' AND OLD.id <> '{ADMIN_GROUP}' THEN
                RETURN OLD;
            END IF;
            RAISE EXCEPTION 'Protected group identity or member' USING ERRCODE = '23514';
        END;
        $$;
        CREATE TRIGGER protect_app_group BEFORE UPDATE OR DELETE ON app_groups
        FOR EACH ROW EXECUTE FUNCTION g2_protect_app_group();

        CREATE FUNCTION g2_require_ordinary_group() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            IF EXISTS (SELECT FROM app_groups WHERE id = NEW.group_id AND member_id IS NULL) THEN
                RETURN NEW;
            END IF;
            RAISE EXCEPTION 'Membership requires an ordinary group' USING ERRCODE = '23514';
        END;
        $$;
        CREATE TRIGGER require_ordinary_group BEFORE INSERT OR UPDATE ON app_group_members
        FOR EACH ROW EXECUTE FUNCTION g2_require_ordinary_group();

        CREATE FUNCTION g2_protect_local_administration() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            IF TG_TABLE_NAME = 'app_roles' THEN
                IF OLD.id NOT IN ({protected_roles}, '{ACCESS_ROLE}') THEN
                    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
                    RETURN NEW;
                END IF;
            ELSE
                IF TG_OP = 'INSERT' THEN
                    IF NEW.role_id NOT IN ({protected_roles}) OR NEW.group_id = '{ADMIN_GROUP}' THEN
                        RETURN NEW;
                    END IF;
                ELSIF OLD.role_id NOT IN ({protected_roles}) THEN
                    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
                    IF NEW.role_id NOT IN ({protected_roles}) OR NEW.group_id = '{ADMIN_GROUP}' THEN
                        RETURN NEW;
                    END IF;
                END IF;
            END IF;
            RAISE EXCEPTION 'Protected local administration role or assignment' USING ERRCODE = '23514';
        END;
        $$;
        CREATE TRIGGER protect_local_administration_role BEFORE UPDATE OR DELETE ON app_roles
        FOR EACH ROW EXECUTE FUNCTION g2_protect_local_administration();
        CREATE TRIGGER protect_local_administration_assignment BEFORE INSERT OR UPDATE OR DELETE ON app_role_assignments
        FOR EACH ROW EXECUTE FUNCTION g2_protect_local_administration();
    """)


def downgrade() -> None:
    raise RuntimeError("g2_0006 contains persistent group and administration data. Use forward migrations.")
