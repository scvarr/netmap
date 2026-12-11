from uuid import UUID, uuid4

import pytest
from sqlalchemy import text

from test_local_auth import (
    admin, browser, catalog_snapshot, command, corrective_database, execute, library_administrator, pytestmark, scalar,
)
from test_manufacturers import edit_metadata
from test_transceivers import (
    TEMPLATES, check, command_json, delete_target, lifecycle_target, outcome, read, save, transceiver_db,
)

SFP = "20f48e32-028e-4460-8e2f-0f40067ee249"
QSFP = "c7af4de5-c4f2-44de-95e6-8373d2544c4c"
RJ45 = "f99f45aa-6ebe-47cd-9721-0179348ecc35"
LC = "936ba05b-57e6-46a0-9463-59aa6fda5c46"
MPO = "4ba68185-79a1-4144-a15f-a6658afd4380"
MAKERS = {
    "D-Link": "f7316a8b-5587-4581-8c37-41ef3d401b08",
    "Huawei": "095df379-ee06-4caf-9ea1-a7ca8aa21653",
    "Lenovo": "37516cd2-931d-41ed-9716-3e90d954507c",
    "Cisco": "ec18b65c-3a65-4622-8699-0739e3b276d1",
}

# Acceptance register, independent of the migration's declarations.
EXPECTED = (
    ("D-Link", "DGS-712", SFP, RJ45, None, 1000, 100, None, None),
    ("D-Link", "DEM-311GT", SFP, LC, "MM", 1000, 550, 850, None),
    ("D-Link", "DEM-310GT", SFP, LC, "SM", 1000, 10000, 1310, None),
    ("D-Link", "DEM-410T", SFP, RJ45, None, 10000, 30, None, None),
    ("D-Link", "DEM-431XT", SFP, LC, "MM", 10000, 300, 850, None),
    ("D-Link", "DEM-432XT", SFP, LC, "SM", 10000, 10000, 1310, None),
    ("D-Link", "DEM-S2801SR", SFP, LC, "MM", 25000, 100, 850, None),
    ("Huawei", "02313URD", SFP, LC, "MM", 1000, 550, 850, None),
    ("Huawei", "02313URF", SFP, LC, "SM", 1000, 10000, 1310, None),
    ("Huawei", "02311SKW", SFP, LC, "MM", 10000, 300, 850, None),
    ("Huawei", "02310QDJ", SFP, LC, "SM", 10000, 10000, 1310, None),
    ("Lenovo", "00FE333", SFP, RJ45, None, 1000, 100, None, None),
    ("Lenovo", "81Y1622", SFP, LC, "MM", 1000, 550, 850, None),
    ("Lenovo", "90Y9424", SFP, LC, "SM", 1000, 10000, 1310, None),
    ("Lenovo", "7G17A03130", SFP, RJ45, None, 10000, 30, None, None),
    ("Lenovo", "46C3447", SFP, LC, "MM", 10000, 400, 850, None),
    ("Lenovo", "90Y9412", SFP, LC, "SM", 10000, 10000, 1310, None),
    ("Cisco", "SFP-10G-ER", SFP, LC, "SM", 10000, 40000, 1550, 1550),
    ("Cisco", "QSFP-40G-SR4-S", QSFP, MPO, "MM", 40000, 150, 850, 850),
    ("Cisco", "QSFP-100G-LR-S", QSFP, LC, "SM", 100000, 10000, 1310, 1310),
)


def template_id(number):
    return f"2943b0ac-0c55-48a4-a210-168df93af{number:03}"


def assert_seed(db, *, skip=(), skip_makers=(), user_ids=()):
    expected = []
    for number, (brand, model, mount, port, fiber, speed, reach, tx, rx) in enumerate(EXPECTED, 1):
        if number in skip or brand in skip_makers:
            continue
        expected.append((
            template_id(number), brand, model, mount, port, fiber, speed, reach, tx, rx, MAKERS[brand], 1,
            f"c13821d3-83ae-404f-9122-a5861236a{number:03}", f"6f3a5e54-d345-4c36-ab62-915ed30d5{number:03}",
        ))
    with db.connect() as conn:
        rows = conn.execute(text("""
            SELECT t.id::text, m.name, t.model, r.module_port_type_id::text, r.port_type_id::text,
                   r.fiber_type, r.speed_mbps, r.reach_m, r.tx_wavelength_nm, r.rx_wavelength_nm,
                   m.id::text, r.number, r.id::text, r.endpoint_id::text
            FROM transceiver_templates t
            JOIN transceiver_template_identities i ON i.id = t.id
            JOIN manufacturers m ON m.id = t.manufacturer_id
            JOIN transceiver_revisions r ON r.template_id = t.id
            JOIN port_types p ON (p.id, p.structure_id) = (r.port_type_id, r.port_structure_id)
            JOIN module_port_types s ON s.id = r.module_port_type_id
            WHERE t.active AND m.active AND p.active AND s.active AND t.description <> ''
              AND NOT EXISTS (SELECT 1 FROM transceiver_drafts d WHERE d.template_id = t.id)
            ORDER BY t.id
        """)).all()
        assert [row for row in rows if row[0] not in user_ids] == expected
        actual_ids = conn.scalars(text("SELECT id::text FROM transceiver_templates")).all()
        assert set(actual_ids) == {row[0] for row in expected} | set(user_ids)


def migrate(env, target):
    result = command("alembic", "upgrade", target, changes=env)
    assert result.returncode == 0, result.stdout + result.stderr


def test_clean_install_seed_and_ordinary_lifecycle(transceiver_db, monkeypatch):
    db, env = transceiver_db
    assert scalar(db, "SELECT version_num FROM alembic_version") == "g2_0022"
    assert_seed(db)
    assert scalar(db, "SELECT count(*) FROM manufacturers") == 4
    assert scalar(db, "SELECT count(*) FROM security_audit WHERE library_operation_id IS NOT NULL") == 0
    result = command("alembic", "check", changes=env)
    assert result.returncode == 0, result.stdout + result.stderr

    monkeypatch.setenv("POSTGRES_DB", env["POSTGRES_DB"])
    identifier = template_id(1)
    with browser() as client:
        library_administrator(client)
        page = client.post(TEMPLATES + "/query", json={}).json()
        assert page["total"] == 20
        assert {(r["model"], r["manufacturer_id"], r["revision"], r["state"]) for r in page["items"]} == {
            (row[1], MAKERS[row[0]], 1, "published") for row in EXPECTED
        }
        row = read(client, identifier)
        assert row["draft"] is None
        original = row["current_revision_id"]
        outcome(edit_metadata(client, row, MAKERS["D-Link"], name="DGS-712 edited"))
        row = read(client, identifier)
        assert row["name"] == "DGS-712 edited" and row["current_revision_id"] == original
        outcome(command_json(client, "open_draft", **lifecycle_target(row), expected_revision=original))
        draft = save(client, identifier, read(client, identifier)["draft"], module_port_type_id=SFP, port_type_id=RJ45,
                     speed_mbps=1000, reach_m=100, notes="Edited through the library")
        publication = outcome(command_json(client, "publish", **check(client, identifier, draft)))["revision"]
        assert publication["number"] == 2
        assert read(client, identifier, f"/revisions/{original}")["number"] == 1
        outcome(command_json(client, "archive", **lifecycle_target(read(client, identifier))))
        row = read(client, identifier)
        assert not row["active"] and row["current_revision_id"] == publication["id"]
        outcome(command_json(client, "delete", **delete_target(row)))
        assert client.get(f"{TEMPLATES}/{identifier}").status_code == 404

    assert admin("bootstrap", changes=env) == "ready"
    migrate(env, "head")
    assert_seed(db, skip=(1,))
    assert scalar(db, "SELECT id FROM transceiver_template_identities WHERE id = :id", id=identifier) == UUID(identifier)


@pytest.mark.parametrize(("damage", "skip"), [
    ("", ()),
    ("DELETE FROM port_types WHERE id = :rj45", (1, 4, 12, 15)),
    ("UPDATE port_types SET active = false WHERE id = :mpo", (19,)),
    ("UPDATE port_types SET members = ARRAY['B','A'] WHERE id = :lc",
     (2, 3, 5, 6, 7, 8, 9, 10, 11, 13, 14, 16, 17, 18, 20)),
    ("UPDATE port_types SET medium = 'FIBER' WHERE id = :rj45", (1, 4, 12, 15)),
    ("DELETE FROM module_port_types WHERE id = :qsfp", (19, 20)),
    ("UPDATE module_port_types SET active = false WHERE id = :qsfp", (19, 20)),
])
def test_upgrade_preserves_user_rows_and_uses_exact_compatible_dependencies(transceiver_db, damage, skip):
    with corrective_database(transceiver_db[0]) as (db, env):
        migrate(env, "g2_0020")
        maker, template = str(uuid4()), str(uuid4())
        execute(db, """
            INSERT INTO manufacturers (id, name, description, active, revision)
            VALUES (:maker, 'D-Link', 'User manufacturer', true, gen_random_uuid())
        """, maker=maker)
        execute(db, """
            INSERT INTO transceiver_templates (id, name, model, description, metadata_revision, manufacturer_id)
            VALUES (:template, 'D-Link DGS-712 SFP 1000BASE-T', 'DGS-712', 'User template', gen_random_uuid(), :maker)
        """, maker=maker, template=template)
        execute(db, """
            INSERT INTO transceiver_drafts (id, template_id, generation)
            VALUES (gen_random_uuid(), :template, 3)
        """, template=template)
        execute(db, """
            INSERT INTO port_types (id, name, color, medium, members, active, revision)
            VALUES (gen_random_uuid(), 'RJ45', '#112233', 'COPPER', ARRAY['1'], true, gen_random_uuid());
            INSERT INTO module_port_types (id, name, color, active, revision)
            VALUES (gen_random_uuid(), 'QSFP', '#112233', true, gen_random_uuid());
        """)
        execute(db, "UPDATE port_types SET name = 'LC renamed' WHERE id = :id", id=LC)
        execute(db, "UPDATE module_port_types SET name = 'SFP renamed' WHERE id = :id", id=SFP)
        if damage:
            execute(db, damage, **{key: value for key, value in {"rj45": RJ45, "lc": LC, "mpo": MPO, "qsfp": QSFP}.items()
                                   if f":{key}" in damage})

        user_maker = scalar(db, "SELECT to_jsonb(m) FROM manufacturers m WHERE id = :id", id=maker)
        user_template = scalar(db, "SELECT to_jsonb(t) FROM transceiver_templates t WHERE id = :id", id=template)
        preserved = ("port_types", "module_port_types", "transceiver_drafts", "security_audit")
        snapshot = catalog_snapshot(db, preserved)
        migrate(env, "g2_0021")
        assert_seed(db, skip=skip, user_ids=(template,))
        assert catalog_snapshot(db, preserved) == snapshot
        assert scalar(db, "SELECT to_jsonb(m) FROM manufacturers m WHERE id = :id", id=maker) == user_maker
        assert scalar(db, "SELECT to_jsonb(t) FROM transceiver_templates t WHERE id = :id", id=template) == user_template
        assert scalar(db, "SELECT count(*) FROM manufacturers WHERE name = 'D-Link'") == 2
        assert scalar(db, "SELECT count(*) FROM transceiver_templates WHERE name = :name", name=user_template["name"]) == (
            1 if 1 in skip else 2
        )


def test_upgrade_skips_occupied_manufacturer_and_template_identities(transceiver_db):
    with corrective_database(transceiver_db[0]) as (db, env):
        migrate(env, "g2_0020")
        active_id, archived_id = MAKERS["Huawei"], MAKERS["Lenovo"]
        occupied, reserved = template_id(1), template_id(2)
        execute(db, """
            INSERT INTO manufacturers (id, name, description, active, revision)
            VALUES (:active, 'Huawei', 'User data', true, gen_random_uuid()),
                   (:archived, 'Lenovo', 'Archived user data', false, gen_random_uuid())
        """, active=active_id, archived=archived_id)
        execute(db, """
            INSERT INTO transceiver_templates (id, name, metadata_revision)
            VALUES (:occupied, 'User template', gen_random_uuid()), (:reserved, 'Deleted', gen_random_uuid())
        """, occupied=occupied, reserved=reserved)
        execute(db, "DELETE FROM transceiver_templates WHERE id = :id", id=reserved)
        execute(db, """
            INSERT INTO transceiver_drafts (
                id, template_id, generation, check_id, port_type_id, port_structure_id, endpoint_id, module_port_type_id
            )
            SELECT gen_random_uuid(), :template, 1, gen_random_uuid(), id, structure_id, gen_random_uuid(), :mount
            FROM port_types WHERE id = :port
        """, template=occupied, mount=SFP, port=RJ45)
        execute(db, """
            INSERT INTO transceiver_revisions (
                id, template_id, number, port_type_id, port_structure_id, endpoint_id, module_port_type_id
            )
            SELECT 'c13821d3-83ae-404f-9122-a5861236a003', template_id, 1,
                   port_type_id, port_structure_id, endpoint_id, module_port_type_id
            FROM transceiver_drafts WHERE template_id = :template
        """, template=occupied)
        execute(db, "DELETE FROM transceiver_drafts WHERE template_id = :template", template=occupied)
        user_revision = scalar(db, "SELECT to_jsonb(r) FROM transceiver_revisions r WHERE template_id = :id", id=occupied)
        active = scalar(db, "SELECT to_jsonb(m) FROM manufacturers m WHERE id = :id", id=active_id)
        archived = scalar(db, "SELECT to_jsonb(m) FROM manufacturers m WHERE id = :id", id=archived_id)
        user_template = scalar(db, "SELECT to_jsonb(t) FROM transceiver_templates t WHERE id = :id", id=occupied)
        migrate(env, "g2_0021")
        assert_seed(db, skip=(1, 2, 3), skip_makers=("Huawei", "Lenovo"), user_ids=(occupied,))
        assert scalar(db, "SELECT to_jsonb(m) FROM manufacturers m WHERE id = :id", id=active_id) == active
        assert scalar(db, "SELECT to_jsonb(m) FROM manufacturers m WHERE id = :id", id=archived_id) == archived
        assert scalar(db, "SELECT to_jsonb(t) FROM transceiver_templates t WHERE id = :id", id=occupied) == user_template
        assert scalar(db, "SELECT to_jsonb(r) FROM transceiver_revisions r WHERE template_id = :id", id=occupied) == (
            user_revision
        )
        assert scalar(db, "SELECT id FROM transceiver_template_identities WHERE id = :id", id=reserved) == UUID(reserved)
