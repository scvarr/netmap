"""Persist protected network workspaces and their mandatory system maps."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "g2_0007"
down_revision = "g2_0006"
branch_labels = None
depends_on = None

ADMIN_GROUP = "5a8e7c01-4fe9-4ad9-bc0a-f88cc3582602"
CREATE_ROLE = "5a8e7c01-4fe9-4ad9-bc0a-f88cc3582610"


def upgrade() -> None:
    op.create_table(
        "network_workspaces",
        sa.Column("id", sa.Uuid, primary_key=True),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("description", sa.String(500)),
        sa.Column("active", sa.Boolean, nullable=False),
        sa.Column("metadata_revision", sa.Uuid, nullable=False),
    )
    op.create_table(
        "workspace_system_maps",
        sa.Column("workspace_id", sa.Uuid, sa.ForeignKey("network_workspaces.id"), primary_key=True),
        sa.Column("id", sa.Uuid, unique=True, nullable=False),
    )
    op.create_foreign_key(
        "fk_workspace_system_map", "network_workspaces", "workspace_system_maps", ["id"], ["workspace_id"],
        deferrable=True, initially="DEFERRED",
    )
    op.create_table(
        "workspace_role_assignments",
        sa.Column("workspace_id", sa.Uuid, sa.ForeignKey("network_workspaces.id"), primary_key=True),
        sa.Column("group_id", sa.Uuid, sa.ForeignKey("app_groups.id"), primary_key=True),
        sa.Column("role", sa.String(16), nullable=False),
        sa.CheckConstraint("role = 'owner'", name="ck_workspace_role"),
    )
    op.create_index("ix_workspace_role_group", "workspace_role_assignments", ["group_id", "workspace_id"])
    op.add_column("security_audit", sa.Column("workspace_operation_id", sa.Uuid))
    op.add_column("security_audit", sa.Column("workspace_change", JSONB))
    op.create_index(
        "ux_security_audit_workspace_intent", "security_audit", ["actor_id", "workspace_operation_id"],
        unique=True, postgresql_where=sa.text("workspace_operation_id IS NOT NULL"),
    )
    op.execute(f"""
        INSERT INTO app_roles (id, key, permission)
        SELECT '{CREATE_ROLE}', 'app.workspace.create', 'app.workspace.create'
        FROM app_groups WHERE id = '{ADMIN_GROUP}';
        INSERT INTO app_role_assignments (group_id, role_id)
        SELECT id, '{CREATE_ROLE}' FROM app_groups WHERE id = '{ADMIN_GROUP}';

        CREATE FUNCTION g2_protect_workspace_create_permission() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            IF TG_TABLE_NAME = 'app_roles' THEN
                IF OLD.id <> '{CREATE_ROLE}' THEN
                    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
                    RETURN NEW;
                END IF;
            ELSIF (OLD.group_id, OLD.role_id) <> ('{ADMIN_GROUP}'::uuid, '{CREATE_ROLE}'::uuid) THEN
                IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
                RETURN NEW;
            END IF;
            RAISE EXCEPTION 'Protected workspace creation permission' USING ERRCODE = '23514';
        END;
        $$;
        CREATE TRIGGER protect_workspace_create_role BEFORE UPDATE OR DELETE ON app_roles
        FOR EACH ROW EXECUTE FUNCTION g2_protect_workspace_create_permission();
        CREATE TRIGGER protect_workspace_create_assignment BEFORE UPDATE OR DELETE ON app_role_assignments
        FOR EACH ROW EXECUTE FUNCTION g2_protect_workspace_create_permission();

        CREATE FUNCTION g2_protect_system_map() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            RAISE EXCEPTION 'System map identity is permanent' USING ERRCODE = '23514';
        END;
        $$;
        CREATE TRIGGER protect_system_map BEFORE UPDATE OR DELETE OR TRUNCATE ON workspace_system_maps
        FOR EACH STATEMENT EXECUTE FUNCTION g2_protect_system_map();
    """)


def downgrade() -> None:
    raise RuntimeError("g2_0007 contains persistent workspaces. Use forward migrations.")
