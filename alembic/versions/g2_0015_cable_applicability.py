"""Store the applicability of cable line families to termination types."""

import json

import sqlalchemy as sa
from alembic import op

revision = "g2_0015"
down_revision = "g2_0014"
branch_labels = None
depends_on = None

# These are immutable migration inputs. Descriptions and sources are in
# docs/r02/cable-applicability-presets.md.
PORTS = (
    # RJ45
    ("f99f45aa-6ebe-47cd-9721-0179348ecc35", "COPPER", ('1',), (
        "a3a9a148-7e41-435e-b097-915c2c72bccd",  # Витая пара Cat 3
        "ece26e85-27ba-4409-92f9-f402592c7fc2",  # Витая пара Cat 4
        "61535c34-44ba-4de7-8a9c-9b3706e7559a",  # Витая пара Cat 5
        "94537479-3542-447a-b2f7-685f5307eacb",  # Витая пара Cat 5e
        "fc861725-cb38-45b6-bf94-b09f78487b89",  # Витая пара Cat 6
        "63daf67c-06de-4191-9113-b904b02728da",  # Витая пара Cat 6A
        "af89f257-d4c4-4820-ae60-2d7d70dad482",  # Витая пара Cat 8
    )),
    # BNC 50 Ω
    ("d11a7905-846b-4770-a2fe-42f72677a905", "COPPER", ('1',), (
        "90e4581f-d41a-4736-a1f4-29423f666b32",  # Коаксиальный кабель 50 Ω
    )),
    # N 50 Ω
    ("ae2f8178-8dc0-431b-ad19-82b5eb4b1f90", "COPPER", ('1',), (
        "90e4581f-d41a-4736-a1f4-29423f666b32",  # Коаксиальный кабель 50 Ω
    )),
    # RJ-48C
    ("fe98ee15-c41d-4f53-857a-4c337423acf8", "COPPER", ('1',), (
        "a3a9a148-7e41-435e-b097-915c2c72bccd",  # Витая пара Cat 3
        "61535c34-44ba-4de7-8a9c-9b3706e7559a",  # Витая пара Cat 5
    )),
    # BNC 75 Ω
    ("48331133-ecad-4b22-8f99-aa095c280660", "COPPER", ('1',), (
        "3f09c40a-38db-4897-bec8-091040ecc5e6",  # Коаксиальный кабель 75 Ω
    )),
    # SMB 75 Ω
    ("7090e284-d16f-4f09-ba4e-a6c5a4d3c22b", "COPPER", ('1',), (
        "3f09c40a-38db-4897-bec8-091040ecc5e6",  # Коаксиальный кабель 75 Ω
    )),
    # F 75 Ω
    ("2c899280-fc79-4f22-9319-42d9f3716f0b", "COPPER", ('1',), (
        "3f09c40a-38db-4897-bec8-091040ecc5e6",  # Коаксиальный кабель 75 Ω
    )),
    # M8 D-coded Ethernet
    ("5c34dd5a-7f26-4835-9c87-a250c999057a", "COPPER", ('1',), (
        "61535c34-44ba-4de7-8a9c-9b3706e7559a",  # Витая пара Cat 5
    )),
    # M12 D-coded Ethernet
    ("f835883a-84ec-40b0-bbeb-9e99d748cd61", "COPPER", ('1',), (
        "61535c34-44ba-4de7-8a9c-9b3706e7559a",  # Витая пара Cat 5
        "94537479-3542-447a-b2f7-685f5307eacb",  # Витая пара Cat 5e
    )),
    # M12 X-coded Ethernet
    ("d6d0a54b-335b-4417-8e9f-02acca0e0c23", "COPPER", ('1',), (
        "63daf67c-06de-4191-9113-b904b02728da",  # Витая пара Cat 6A
    )),
    # ix Industrial Type A
    ("eef0ca53-3767-4061-be30-7ff5e9e0511c", "COPPER", ('1',), (
        "94537479-3542-447a-b2f7-685f5307eacb",  # Витая пара Cat 5e
        "63daf67c-06de-4191-9113-b904b02728da",  # Витая пара Cat 6A
    )),
    # Mini I/O Type I
    ("f6698bb5-74d7-4a2c-bde6-5d587b6cde43", "COPPER", ('1',), (
        "94537479-3542-447a-b2f7-685f5307eacb",  # Витая пара Cat 5e
    )),
    # Mini I/O Type II
    ("1106585c-f1aa-4596-9476-6efdafee33ec", "COPPER", ('1',), (
        "94537479-3542-447a-b2f7-685f5307eacb",  # Витая пара Cat 5e
    )),
    # LC Simplex
    ("32a44417-efee-4847-8da4-4734d801ebb3", "FIBER", ('1',), (
        "cb5b1683-0b76-4788-97fd-7883ca2b1e7d",  # Оптический кабель OS2
        "13730cca-5939-4235-b7fe-904c32da1a28",  # Оптический кабель OM1
        "fac95f71-2fda-4818-95b2-63d65134e6d4",  # Оптический кабель OM2
        "e1e48841-e821-45d7-ae9f-b1704800de51",  # Оптический кабель OM3
        "7c0cdd18-da60-4378-b7ca-cb06842fedf6",  # Оптический кабель OM4
        "67b68a29-7588-4199-98a1-43473b10f8ba",  # Оптический кабель ITU-T G.657
    )),
    # SC Simplex
    ("431f31e6-af18-4237-beb4-61bc1c6a8e1f", "FIBER", ('1',), (
        "cb5b1683-0b76-4788-97fd-7883ca2b1e7d",  # Оптический кабель OS2
        "13730cca-5939-4235-b7fe-904c32da1a28",  # Оптический кабель OM1
        "fac95f71-2fda-4818-95b2-63d65134e6d4",  # Оптический кабель OM2
        "e1e48841-e821-45d7-ae9f-b1704800de51",  # Оптический кабель OM3
        "7c0cdd18-da60-4378-b7ca-cb06842fedf6",  # Оптический кабель OM4
        "67b68a29-7588-4199-98a1-43473b10f8ba",  # Оптический кабель ITU-T G.657
    )),
    # FC
    ("b4475ca6-6e70-4ae4-b9a3-d0b580f3058e", "FIBER", ('1',), (
        "cb5b1683-0b76-4788-97fd-7883ca2b1e7d",  # Оптический кабель OS2
        "fac95f71-2fda-4818-95b2-63d65134e6d4",  # Оптический кабель OM2
    )),
    # ST
    ("5cd69f89-2d31-4336-ac21-39263c1e1aca", "FIBER", ('1',), (
        "cb5b1683-0b76-4788-97fd-7883ca2b1e7d",  # Оптический кабель OS2
        "13730cca-5939-4235-b7fe-904c32da1a28",  # Оптический кабель OM1
        "fac95f71-2fda-4818-95b2-63d65134e6d4",  # Оптический кабель OM2
        "e1e48841-e821-45d7-ae9f-b1704800de51",  # Оптический кабель OM3
        "7c0cdd18-da60-4378-b7ca-cb06842fedf6",  # Оптический кабель OM4
    )),
    # E-2000 Simplex
    ("12fd64d4-e876-41fe-8e09-97ccdc7bbc9c", "FIBER", ('1',), (
        "cb5b1683-0b76-4788-97fd-7883ca2b1e7d",  # Оптический кабель OS2
        "67b68a29-7588-4199-98a1-43473b10f8ba",  # Оптический кабель ITU-T G.657
    )),
    # DIN LSA
    ("3b20a897-8c5e-4267-ac72-f950e6ce9f6e", "FIBER", ('1',), (
        "cb5b1683-0b76-4788-97fd-7883ca2b1e7d",  # Оптический кабель OS2
    )),
    # LC Duplex
    ("936ba05b-57e6-46a0-9463-59aa6fda5c46", "FIBER", ('A', 'B'), (
        "cb5b1683-0b76-4788-97fd-7883ca2b1e7d",  # Оптический кабель OS2
        "13730cca-5939-4235-b7fe-904c32da1a28",  # Оптический кабель OM1
        "e1e48841-e821-45d7-ae9f-b1704800de51",  # Оптический кабель OM3
        "7c0cdd18-da60-4378-b7ca-cb06842fedf6",  # Оптический кабель OM4
        "92a4a0ec-0800-4f0b-9972-9e008251cf09",  # Оптический кабель OM5
        "11aea6eb-60c0-4c4a-87f0-ab6377fc76e8",  # Оптический кабель ITU-T G.652
    )),
    # SC Duplex
    ("b6656898-4180-496d-a816-dd3b890a1c7d", "FIBER", ('A', 'B'), (
        "cb5b1683-0b76-4788-97fd-7883ca2b1e7d",  # Оптический кабель OS2
        "13730cca-5939-4235-b7fe-904c32da1a28",  # Оптический кабель OM1
        "e1e48841-e821-45d7-ae9f-b1704800de51",  # Оптический кабель OM3
        "7c0cdd18-da60-4378-b7ca-cb06842fedf6",  # Оптический кабель OM4
        "92a4a0ec-0800-4f0b-9972-9e008251cf09",  # Оптический кабель OM5
        "11aea6eb-60c0-4c4a-87f0-ab6377fc76e8",  # Оптический кабель ITU-T G.652
    )),
    # E-2000 Duplex
    ("53b8bf71-df66-4832-b4c3-475a34c91919", "FIBER", ('A', 'B'), (
        "cb5b1683-0b76-4788-97fd-7883ca2b1e7d",  # Оптический кабель OS2
        "67b68a29-7588-4199-98a1-43473b10f8ba",  # Оптический кабель ITU-T G.657
    )),
    # CS Duplex
    ("35641d1e-4f5e-4758-831a-f5438e7bb3f7", "FIBER", ('A', 'B'), (
        "cb5b1683-0b76-4788-97fd-7883ca2b1e7d",  # Оптический кабель OS2
        "e1e48841-e821-45d7-ae9f-b1704800de51",  # Оптический кабель OM3
        "7c0cdd18-da60-4378-b7ca-cb06842fedf6",  # Оптический кабель OM4
        "92a4a0ec-0800-4f0b-9972-9e008251cf09",  # Оптический кабель OM5
    )),
    # MPO 8 (4+4)
    ("4ba68185-79a1-4144-a15f-a6658afd4380", "FIBER", ('1', '2', '3', '4', '9', '10', '11', '12'), (
        "7c0cdd18-da60-4378-b7ca-cb06842fedf6",  # Оптический кабель OM4
    )),
    # MPO 12
    ("756a76fc-2766-4be7-baa6-2b59da261111", "FIBER", ('1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'), (
        "cb5b1683-0b76-4788-97fd-7883ca2b1e7d",  # Оптический кабель OS2
        "e1e48841-e821-45d7-ae9f-b1704800de51",  # Оптический кабель OM3
        "7c0cdd18-da60-4378-b7ca-cb06842fedf6",  # Оптический кабель OM4
        "92a4a0ec-0800-4f0b-9972-9e008251cf09",  # Оптический кабель OM5
    )),
    # MPO 16
    ("528a73c0-2e24-4ee2-829c-22caa9664ed1", "FIBER", ('1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '13', '14', '15', '16'), (
        "cb5b1683-0b76-4788-97fd-7883ca2b1e7d",  # Оптический кабель OS2
        "7c0cdd18-da60-4378-b7ca-cb06842fedf6",  # Оптический кабель OM4
    )),
    # MPO 24
    ("470b65eb-9ca4-4725-9df1-2a271583f29b", "FIBER", ('1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '13', '14', '15', '16', '17', '18', '19', '20', '21', '22', '23', '24'), (
        "cb5b1683-0b76-4788-97fd-7883ca2b1e7d",  # Оптический кабель OS2
        "e1e48841-e821-45d7-ae9f-b1704800de51",  # Оптический кабель OM3
    )),
)
CABLES = (
    ("a3a9a148-7e41-435e-b097-915c2c72bccd", "COPPER", None),  # Витая пара Cat 3
    ("ece26e85-27ba-4409-92f9-f402592c7fc2", "COPPER", None),  # Витая пара Cat 4
    ("61535c34-44ba-4de7-8a9c-9b3706e7559a", "COPPER", None),  # Витая пара Cat 5
    ("94537479-3542-447a-b2f7-685f5307eacb", "COPPER", None),  # Витая пара Cat 5e
    ("fc861725-cb38-45b6-bf94-b09f78487b89", "COPPER", None),  # Витая пара Cat 6
    ("63daf67c-06de-4191-9113-b904b02728da", "COPPER", None),  # Витая пара Cat 6A
    ("af89f257-d4c4-4820-ae60-2d7d70dad482", "COPPER", None),  # Витая пара Cat 8
    ("90e4581f-d41a-4736-a1f4-29423f666b32", "COPPER", None),  # Коаксиальный кабель 50 Ω
    ("3f09c40a-38db-4897-bec8-091040ecc5e6", "COPPER", None),  # Коаксиальный кабель 75 Ω
    ("cb5b1683-0b76-4788-97fd-7883ca2b1e7d", "FIBER", 'SM'),  # Оптический кабель OS2
    ("11aea6eb-60c0-4c4a-87f0-ab6377fc76e8", "FIBER", 'SM'),  # Оптический кабель ITU-T G.652
    ("67b68a29-7588-4199-98a1-43473b10f8ba", "FIBER", 'SM'),  # Оптический кабель ITU-T G.657
    ("13730cca-5939-4235-b7fe-904c32da1a28", "FIBER", 'MM'),  # Оптический кабель OM1
    ("fac95f71-2fda-4818-95b2-63d65134e6d4", "FIBER", 'MM'),  # Оптический кабель OM2
    ("e1e48841-e821-45d7-ae9f-b1704800de51", "FIBER", 'MM'),  # Оптический кабель OM3
    ("7c0cdd18-da60-4378-b7ca-cb06842fedf6", "FIBER", 'MM'),  # Оптический кабель OM4
    ("92a4a0ec-0800-4f0b-9972-9e008251cf09", "FIBER", 'MM'),  # Оптический кабель OM5
)


def upgrade() -> None:
    op.create_table(
        "port_type_cable_types",
        sa.Column("port_type_id", sa.Uuid(), sa.ForeignKey("port_types.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("cable_type_id", sa.Uuid(), sa.ForeignKey("cable_types.id", ondelete="CASCADE"), primary_key=True),
    )
    op.create_index("ix_port_type_cable_types_cable_port", "port_type_cable_types", ["cable_type_id", "port_type_id"])
    op.execute("""
        CREATE FUNCTION check_applicability_media() RETURNS trigger LANGUAGE plpgsql AS $$
        DECLARE
            port_medium text;
            cable_medium text;
        BEGIN
            SELECT medium INTO port_medium FROM port_types WHERE id = NEW.port_type_id FOR SHARE;
            SELECT medium INTO cable_medium FROM cable_types WHERE id = NEW.cable_type_id FOR SHARE;
            IF port_medium IS DISTINCT FROM cable_medium THEN
                RAISE EXCEPTION 'Applicability requires matching media'
                    USING ERRCODE = 'check_violation', CONSTRAINT = 'ck_applicability_medium';
            END IF;
            RETURN NEW;
        END
        $$;
        CREATE TRIGGER check_applicability_media BEFORE INSERT OR UPDATE ON port_type_cable_types
            FOR EACH ROW EXECUTE FUNCTION check_applicability_media();

        CREATE FUNCTION check_medium_change_with_applicability() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            IF TG_TABLE_NAME = 'port_types' THEN
                IF NOT EXISTS (SELECT 1 FROM port_type_cable_types WHERE port_type_id = OLD.id) THEN
                    RETURN NEW;
                END IF;
            ELSIF NOT EXISTS (SELECT 1 FROM port_type_cable_types WHERE cable_type_id = OLD.id) THEN
                RETURN NEW;
            END IF;
            RAISE EXCEPTION 'Remove old applicability before changing medium'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'ck_applicability_medium';
        END
        $$;
        CREATE TRIGGER check_port_type_applicability_medium BEFORE UPDATE OF medium ON port_types
            FOR EACH ROW WHEN (OLD.medium IS DISTINCT FROM NEW.medium)
            EXECUTE FUNCTION check_medium_change_with_applicability();
        CREATE TRIGGER check_cable_type_applicability_medium BEFORE UPDATE OF medium ON cable_types
            FOR EACH ROW WHEN (OLD.medium IS DISTINCT FROM NEW.medium)
            EXECUTE FUNCTION check_medium_change_with_applicability();
    """)
    # Exchange fixed seed values as SQL string literals to support Alembic's offline
    # mode. Values come exclusively from this snapshot, never user data.
    ports = json.dumps([
        {"id": identity, "medium": medium, "members": members, "cables": cables}
        for identity, medium, members, cables in PORTS
    ]).replace("'", "''")
    cables = json.dumps([
        {"id": identity, "medium": medium, "fiber_type": fiber_type}
        for identity, medium, fiber_type in CABLES
    ]).replace("'", "''")
    op.execute(f"""
        WITH expected_ports AS (
            SELECT * FROM jsonb_to_recordset('{ports}'::jsonb)
                AS port(id uuid, medium text, members varchar[], cables uuid[])
        ),
        expected_cables AS (
            SELECT * FROM jsonb_to_recordset('{cables}'::jsonb)
                AS cable(id uuid, medium text, fiber_type text)
        ),
        seeded AS (
            INSERT INTO port_type_cable_types (port_type_id, cable_type_id)
            SELECT port.id, cable.id
            FROM expected_ports AS ep
            JOIN port_types AS port USING (id, medium, members)
            CROSS JOIN LATERAL unnest(ep.cables) AS permitted(cable_id)
            JOIN expected_cables AS ec ON ec.id = permitted.cable_id AND ec.medium = ep.medium
            JOIN cable_types AS cable ON cable.id = ec.id AND cable.medium = ec.medium
                AND cable.fiber_type IS NOT DISTINCT FROM ec.fiber_type
            RETURNING port_type_id, cable_type_id
        ),
        ports_before AS MATERIALIZED (
            SELECT id, revision FROM port_types WHERE id IN (SELECT port_type_id FROM seeded)
        ),
        cables_before AS MATERIALIZED (
            SELECT id, revision FROM cable_types WHERE id IN (SELECT cable_type_id FROM seeded)
        ),
        port_revisions AS (
            UPDATE port_types SET revision = gen_random_uuid()
            FROM ports_before AS prior WHERE port_types.id = prior.id
            RETURNING port_types.id, prior.revision AS before, port_types.revision AS after
        ),
        cable_revisions AS (
            UPDATE cable_types SET revision = gen_random_uuid()
            FROM cables_before AS prior WHERE cable_types.id = prior.id
            RETURNING cable_types.id, prior.revision AS before, cable_types.revision AS after
        )
        INSERT INTO security_audit (id, at, kind, library_change)
        SELECT gen_random_uuid(), now(), 'library_seeded',
            jsonb_build_object(
                'scope', 'library', 'migration', 'g2_0015',
                'added', coalesce((SELECT jsonb_agg(seeded ORDER BY port_type_id, cable_type_id) FROM seeded), '[]'::jsonb),
                'port_revisions', coalesce((SELECT jsonb_agg(port_revisions ORDER BY id) FROM port_revisions), '[]'::jsonb),
                'cable_revisions', coalesce((SELECT jsonb_agg(cable_revisions ORDER BY id) FROM cable_revisions), '[]'::jsonb)
            )
    """)


def downgrade() -> None:
    raise RuntimeError("g2_0015 stores editable applicability data. Use forward migrations.")
