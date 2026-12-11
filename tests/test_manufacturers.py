import json
from concurrent.futures import ThreadPoolExecutor
from threading import Event
from uuid import UUID, uuid4

import pytest
from sqlalchemy import event
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.library import Lifecycle, apply_manufacturer_change
from app.library_models import Manufacturer
from app.transceiver_query import RowsQuery, TransceiverOptionsQuery, transceiver_options, transceiver_rows
from app.transceivers import CreateTransceiver, apply_transceiver_change
from test_local_auth import (
    LIBRARY, admin, assign_library, browser, catalog_snapshot, command, corrective_database, execute,
    failing_audit, library_administrator, local_workspace_user, mount_change, pytestmark, scalar,
)
from test_transceivers import (
    TEMPLATES, command_json, create_draft, delete_target, engine, lifecycle_target, mount_type, outcome,
    port_type, publish_and_reopen, read, spec, transceiver_db,
)

CATALOG = "manufacturers"
PATH = LIBRARY + "/" + CATALOG


def manufacturer(client, name):
    return outcome(mount_change(client, CATALOG, "create", data={"name": name}))["id"]


def record(client, identifier):
    response = client.get(f"{PATH}/{identifier}")
    assert response.status_code == 200, response.text
    return response.json()


def change(client, row, action, **fields):
    return mount_change(client, CATALOG, action, id=row["id"], expected_revision=row["revision"], **fields)


def edit_metadata(client, row, manufacturer_id, *, operation=None, **fields):
    return command_json(client, "edit_metadata", operation=operation, **lifecycle_target(row),
                        expected_revision=row["metadata_revision"],
                        data={"name": row["name"], "model": row["model"], "description": row["description"],
                              "manufacturer_id": manufacturer_id} | fields)


@pytest.mark.parametrize("upgrade", [False, True], ids=["clean", "from-g2_0019"])
def test_manufacturer_migration(transceiver_db, upgrade, monkeypatch):
    with corrective_database(transceiver_db[0]) as (db, env):
        identifier, operation = uuid4(), uuid4()
        payload = {"name": "Pre-M fixture", "model": "Marking", "description": None}
        historical = {"status": "applied", "action": "create", "id": str(identifier)}
        if upgrade:
            result = command("alembic", "upgrade", "g2_0019", changes=env)
            assert result.returncode == 0, result.stderr
            assert admin("bootstrap", changes=env) == "ready"
            execute(db, """
                INSERT INTO transceiver_templates (id, name, model, metadata_revision)
                VALUES (:id, 'Pre-M fixture', 'Marking', gen_random_uuid());
            """, id=identifier)
            execute(db, """
                INSERT INTO transceiver_drafts (id, template_id, generation, check_id, port_type_id, port_structure_id,
                                                endpoint_id, module_port_type_id)
                SELECT gen_random_uuid(), :id, 1, gen_random_uuid(), id, structure_id, gen_random_uuid(),
                       (SELECT id FROM module_port_types WHERE active LIMIT 1)
                FROM port_types WHERE active AND medium = 'COPPER' LIMIT 1
            """, id=identifier)
            execute(db, """
                INSERT INTO transceiver_revisions (id, template_id, number, port_type_id, port_structure_id,
                                                   endpoint_id, module_port_type_id)
                SELECT gen_random_uuid(), template_id, 1, port_type_id, port_structure_id, endpoint_id, module_port_type_id
                FROM transceiver_drafts WHERE template_id = :id
            """, id=identifier)
            execute(db, "DELETE FROM transceiver_drafts WHERE template_id = :id", id=identifier)
            execute(db, """
                INSERT INTO transceiver_drafts (id, template_id, source_revision_id, generation, port_type_id,
                                                port_structure_id, endpoint_id, module_port_type_id)
                SELECT gen_random_uuid(), template_id, id, 6, port_type_id, port_structure_id, endpoint_id, module_port_type_id
                FROM transceiver_revisions WHERE template_id = :id
            """, id=identifier)
            execute(db, """
                INSERT INTO security_audit (id, at, kind, actor_id, subject_id, library_operation_id, library_change)
                SELECT gen_random_uuid(), now(), 'library_change', id, :target, :operation, CAST(:change AS jsonb)
                FROM local_users
            """, target=identifier, operation=operation, change=json.dumps({
                "scope": "library", "intent": {"catalog": "transceiver-templates", "action": "create",
                                              "confirmed": True, "data": payload},
                "outcome": historical,
            }))
            tables = ("transceiver_template_identities", "transceiver_drafts", "transceiver_revisions", "security_audit")
            before = catalog_snapshot(db, tables)
            template = scalar(db, "SELECT to_jsonb(t) FROM transceiver_templates t WHERE id = :id", id=identifier)

        result = command("alembic", "upgrade", "head", changes=env)
        assert result.returncode == 0, result.stderr
        assert scalar(db, "SELECT version_num FROM alembic_version") == "g2_0020"
        result = command("alembic", "check", changes=env)
        assert result.returncode == 0, result.stdout + result.stderr
        assert scalar(db, "SELECT count(*) FROM manufacturers") == 0
        if upgrade:
            assert catalog_snapshot(db, tables) == before
            assert scalar(db, "SELECT to_jsonb(t) FROM transceiver_templates t WHERE id = :id", id=identifier) == (
                template | {"manufacturer_id": None}
            )
            monkeypatch.setenv("POSTGRES_DB", env["POSTGRES_DB"])
            with browser() as client:
                library_administrator(client)
                replay = outcome(command_json(client, "create", operation=operation,
                                              data=payload | {"manufacturer_id": None}))
                assert replay["id"] == str(identifier)
                assert outcome(client.get(f"{LIBRARY}/operations/{operation}")) == replay
            assert scalar(db, "SELECT count(*) FROM transceiver_templates") == 1


def test_manufacturer_lifecycle_and_transceiver_metadata(engine):
    with browser() as client:
        library_administrator(client)
        identifier = manufacturer(client, "M lifecycle")
        known = outcome(command_json(client, "create", data={"name": "M known", "manufacturer_id": identifier}))["id"]
        row = read(client, known)
        assert row["manufacturer"]["id"] == identifier
        row = publish_and_reopen(client, known, row["draft"], **spec(port_type(client)[0], mount_type(client)))
        historical = read(client, known, "/revisions/" + row["current"]["id"])
        original_draft = row["draft"]
        current = record(client, identifier)
        outcome(change(client, current, "edit", data={"name": "M renamed", "description": "Notes"}))
        assert read(client, known)["manufacturer"]["name"] == "M renamed"
        outcome(change(client, current, "archive"), "revision_conflict")
        outcome(change(client, record(client, identifier), "archive"))
        assert client.get(PATH + "/selector?q=M%20renamed").json()["items"] == []
        assert not read(client, known)["manufacturer"]["active"]
        outcome(command_json(client, "create", data={"name": "M rejected", "manufacturer_id": identifier}),
                "manufacturer_unavailable")
        draft_only, _ = create_draft(client, "M unknown")
        assert read(client, draft_only)["manufacturer"] is None
        outcome(edit_metadata(client, read(client, draft_only), identifier), "manufacturer_unavailable")
        operation = uuid4()
        edited = outcome(edit_metadata(client, row, identifier, operation=operation, model="Updated marking"))
        assert outcome(client.get(f"{LIBRARY}/operations/{operation}")) == edited
        assert outcome(edit_metadata(client, row, identifier, operation=operation, model="Updated marking")) == edited
        assert edit_metadata(client, row, None, operation=operation).status_code == 409
        outcome(edit_metadata(client, row, None), "revision_conflict")
        updated = read(client, known)
        assert updated["metadata_revision"] != row["metadata_revision"]
        assert updated["current"] == row["current"] and updated["draft"] == original_draft
        assert read(client, known, "/revisions/" + row["current"]["id"]) == historical
        outcome(command_json(client, "archive", **lifecycle_target(updated)))
        archived = read(client, known)
        uses = client.get(f"{PATH}/{identifier}/transceiver-uses").json()
        assert [(entry["id"], entry["active"]) for entry in uses["items"]] == [(known, False)]
        outcome(change(client, record(client, identifier), "delete"), "definition_in_use")
        with pytest.raises(IntegrityError, match="fk_transceiver_template_manufacturer"):
            execute(engine, "DELETE FROM manufacturers WHERE id = :id", id=UUID(identifier))
        outcome(command_json(client, "restore", **lifecycle_target(archived)))
        outcome(edit_metadata(client, read(client, known), None))
        assert read(client, known)["manufacturer_id"] is None
        outcome(change(client, record(client, identifier), "restore"))
        assert [row["id"] for row in client.get(PATH + "/selector?q=M%20renamed").json()["items"]] == [identifier]
        outcome(edit_metadata(client, read(client, draft_only), identifier))
        outcome(change(client, record(client, identifier), "delete"), "definition_in_use")
        outcome(command_json(client, "delete", **delete_target(read(client, draft_only))))
        outcome(change(client, record(client, identifier), "delete"))
        assert client.get(f"{PATH}/{identifier}").status_code == 404


def test_manufacturer_authority_receipts_and_audit(engine):
    with browser() as owner, browser("127.0.0.157") as member:
        library_administrator(owner)
        user = local_workspace_user(owner, member, "manufacturer-roles")
        assert member.post(PATH + "/query", json={}).status_code == 403
        outcome(assign_library(owner, user["group_id"], "auditor"))
        assert member.post(PATH + "/query", json={}).status_code == 200
        assert mount_change(member, CATALOG, "create", data={"name": "M denied"}).status_code == 403
        revision = scalar(engine, "SELECT revision FROM library_assignments WHERE group_id = :id", id=UUID(user["group_id"]))
        outcome(assign_library(owner, user["group_id"], "operator", str(revision)))
        operation = uuid4()
        data = {"name": "M audited"}
        with failing_audit(engine, "library_change"):
            assert mount_change(member, CATALOG, "create", operation=operation, data=data).status_code == 503
        assert scalar(engine, "SELECT count(*) FROM manufacturers WHERE name = 'M audited'") == 0
        assert member.get(f"{LIBRARY}/operations/{operation}").json()["status"] == "unknown"
        created = outcome(mount_change(member, CATALOG, "create", operation=operation, data=data))
        assert outcome(member.get(f"{LIBRARY}/operations/{operation}")) == created
        assert outcome(mount_change(member, CATALOG, "create", operation=operation, data=data)) == created
        assert mount_change(member, CATALOG, "create", operation=operation, data={"name": "Changed"}).status_code == 409
        audit = scalar(engine, "SELECT library_change FROM security_audit WHERE library_operation_id = :id", id=operation)
        assert audit["before"] is None and audit["after"]["name"] == data["name"]
        assert audit["after"]["id"] == created["id"]
        assert change(member, record(member, created["id"]), "delete").status_code == 403


@pytest.mark.parametrize(("action", "assign_first"), [
    ("archive", True), ("archive", False), ("delete", True), ("delete", False),
])
def test_assignment_serializes_with_manufacturer_lifecycle(engine, action, assign_first):
    with Session(engine) as db, db.begin():
        manufacturer = Manufacturer(name="M concurrent", active=True)
        db.add(manufacturer)
        db.flush()
        identifier, revision = manufacturer.id, manufacturer.revision
    assign = CreateTransceiver(action="create", confirmed=True, operation_id=uuid4(),
                               data={"name": "M concurrent draft", "manufacturer_id": identifier})
    lifecycle = Lifecycle(action=action, confirmed=True, operation_id=uuid4(), id=identifier, expected_revision=revision)
    entered, release, querying = Event(), Event(), Event()

    def apply(operation, data, hold):
        with Session(engine) as db, db.begin():
            if not hold:
                @event.listens_for(db.connection(), "before_cursor_execute")
                def watch(_connection, _cursor, statement, _params, _context, _many):
                    if "FOR UPDATE" in statement or "FOR SHARE" in statement:
                        querying.set()
            result, _, _ = operation(db, data)
            if hold:
                entered.set()
                assert release.wait(5)
            return result

    operations = ((apply_transceiver_change, assign), (apply_manufacturer_change, lifecycle))
    first, second = operations if assign_first else operations[::-1]
    with ThreadPoolExecutor(max_workers=2) as pool:
        first_result = pool.submit(apply, *first, True)
        try:
            assert entered.wait(5)
            second_result = pool.submit(apply, *second, False)
            assert querying.wait(5)
            assert not second_result.done()
        finally:
            release.set()
        assert first_result.result(timeout=5).status == "applied"
        expected = ("definition_in_use" if action == "delete" else "applied") if assign_first else "manufacturer_unavailable"
        assert second_result.result(timeout=5).status == expected


def test_manufacturer_read_surfaces_are_bounded_and_exact(engine):
    with browser() as client:
        library_administrator(client)
        first = manufacturer(client, "M facet duplicate")
        second = manufacturer(client, "M facet duplicate")
        alpha = manufacturer(client, "M facet Alpha")
        none, _ = create_draft(client, "M facet unknown")
        execute(engine, """
            INSERT INTO transceiver_templates (id, name, metadata_revision, manufacturer_id)
            SELECT gen_random_uuid(), 'M facet bulk ' || n, gen_random_uuid(), :id
            FROM generate_series(1, 26) n
        """, id=UUID(first))
        other = outcome(command_json(client, "create", data={"name": "M facet other", "manufacturer_id": second}))["id"]
        outcome(command_json(client, "create", data={"name": "M facet alpha", "manufacturer_id": alpha}))
        rows = client.post(TEMPLATES + "/query", json={"q": "M facet", "sort": "manufacturer", "size": 50}).json()
        assert len(rows["items"]) == 29 and rows["total"] == 29
        assert rows["items"][0]["manufacturer_id"] == alpha and rows["items"][-1]["id"] == none
        assert all(row["manufacturer_identifier"] for row in rows["items"] if row["manufacturer_id"] == first)
        query = {"filters": {"manufacturer": {"mode": "include", "values": [second, ""]}}}
        filtered = client.post(TEMPLATES + "/query", json=query | {"q": "M facet", "sort": "manufacturer"}).json()
        assert [row["id"] for row in filtered["items"]] == [other, none]
        options = client.post(TEMPLATES + "/options", json=query | {"column": "manufacturer", "q": "M facet"}).json()
        assert set(options["values"]) == {"", first, second, alpha}
        assert options["references"][first]["display_identifier"] != options["references"][second]["display_identifier"]
        selector = client.get(PATH + "/selector?q=M%20facet%20duplicate").json()
        assert {item["id"] for item in selector["items"]} == {first, second}
        uses = client.get(f"{PATH}/{first}/transceiver-uses").json()
        assert len(uses["items"]) == 25
        last = client.get(f"{PATH}/{first}/transceiver-uses", params={"cursor": uses["next_cursor"]}).json()
        assert len(last["items"]) == 1 and last["next_cursor"] is None
        assert last["items"][0]["id"] not in {row["id"] for row in uses["items"]}

    with Session(engine) as db, db.begin():
        statements = []

        @event.listens_for(db.connection(), "before_cursor_execute")
        def capture(_connection, _cursor, statement, _params, _context, _many):
            statements.append(statement)

        page = transceiver_rows(db, RowsQuery(q="M facet", size=50, sort="manufacturer"))
        options = transceiver_options(db, TransceiverOptionsQuery(column="manufacturer", search="Alpha", **query))
        assert page.total == 29 and options.values == [alpha]
        assert options.references[second].name == "M facet duplicate"
        # Each read resolves rows, counts or option labels in one PostgreSQL snapshot.
        assert len(statements) == 2
