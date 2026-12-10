import os
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from threading import Barrier, Event
from time import monotonic, sleep
from uuid import UUID, uuid4

import pytest
from sqlalchemy import event, text
from sqlalchemy.exc import IntegrityError, OperationalError

from app import library
from app.database import make_auth_engine
from test_local_auth import (
    COOKIE, LIBRARY, PORT_DATA, PORT_LIST, admin, assign_library, browser, catalog_snapshot, command, corrective_database,
    execute, failing_audit, library_administrator, library_change, local_workspace_user,
    mount_change, pytestmark, scalar,
)

TEMPLATES = LIBRARY + "/transceiver-templates"
MOUNTS = "module-port-types"


@pytest.fixture(scope="module")
def transceiver_db():
    assert os.environ["POSTGRES_DB"] == "netmap_auth_test"
    server = make_auth_engine()
    try:
        with corrective_database(server) as (isolated, env):
            result = command("alembic", "upgrade", "head", changes=env)
            assert result.returncode == 0, result.stderr
            assert admin("bootstrap", changes=env) == "ready"
            yield isolated, env
    finally:
        server.dispose()


@pytest.fixture
def engine(transceiver_db, monkeypatch):
    db, env = transceiver_db
    monkeypatch.setenv("POSTGRES_DB", env["POSTGRES_DB"])
    assert admin("reset-admin-password", admin("prepare-reset")) == "applied"
    return db


def command_json(client, action, *, operation=None, **fields):
    if "id" in fields and "expected_lifecycle_revision" not in fields:
        fields["expected_lifecycle_revision"] = read(client, fields["id"])["lifecycle_revision"]
    return client.post(TEMPLATES + "/operations", json={
        "action": action, "operation_id": str(operation or uuid4()), "confirmed": True, **fields,
    })


def outcome(response, expected="applied"):
    assert response.status_code == 200, response.text
    result = response.json()
    assert result["status"] == expected, result
    return result


def read(client, identifier, suffix=""):
    response = client.get(f"{TEMPLATES}/{identifier}{suffix}")
    assert response.status_code == 200, response.text
    return response.json()


def target(template, draft):
    return {"id": template, "draft_id": draft["id"], "expected_generation": draft["generation"]}


def save(client, template, draft, **data):
    outcome(command_json(client, "save_draft", **target(template, draft), data=data))
    return read(client, template)["draft"]


def create_draft(client, name="R02-03A transceiver"):
    created = outcome(command_json(client, "create", data={"name": name, "model": "SFP"}))
    return created["id"], read(client, created["id"])["draft"]


def port_type(client, *, medium="FIBER"):
    data = PORT_DATA | {"name": "R02-03A port type", "medium": medium}
    return outcome(library_change(client, "create", data=data))["id"], data


def mount_type(client):
    data = {"name": "R02-03A mount type", "color": "#112233"}
    return outcome(mount_change(client, MOUNTS, "create", data=data))["id"]


def catalog_change(client, identifier, action, *, mount=False, **fields):
    endpoint = f"{LIBRARY}/{MOUNTS}" if mount else PORT_LIST
    row = client.get(f"{endpoint}/{identifier}").json()
    expected = {"id": identifier, "expected_revision": row["revision"]}
    if mount:
        return mount_change(client, MOUNTS, action, **expected, **fields)
    return library_change(client, action, **expected, **fields)


def check(client, template, draft):
    intent = target(template, draft) | {"expected_lifecycle_revision": read(client, template)["lifecycle_revision"]}
    result = outcome(command_json(client, "check_draft", **intent))
    assert result["check_id"] is not None
    return intent | {"check_id": result["check_id"]}


def spec(port, mount):
    return {"module_port_type_id": mount, "port_type_id": port, "fiber_type": "SM",
            "speed_mbps": 10000, "reach_m": 5000, "tx_wavelength_nm": 1310, "rx_wavelength_nm": 1490}


def test_transceiver_library_pages_facets_and_effective_construction(engine):
    with browser() as client:
        library_administrator(client)
        name = "R02-03B page duplicate"
        mount = mount_type(client)
        optical, _ = port_type(client)
        copper = scalar(engine, "SELECT id FROM port_types WHERE name = 'RJ45'")
        published, draft = create_draft(client, name)
        draft = save(client, published, draft, **spec(optical, mount))
        revision = outcome(command_json(client, "publish", **check(client, published, draft)))["revision"]
        outcome(command_json(client, "open_draft", id=published, expected_revision=revision["id"]))
        draft = read(client, published)["draft"]
        save(client, published, draft, module_port_type_id=mount, port_type_id=str(copper))
        unpublished, initial = create_draft(client, name)
        save(client, unpublished, initial, module_port_type_id=mount, port_type_id=str(copper))
        execute(engine, """
            WITH templates AS (
                INSERT INTO transceiver_templates (id, name, model, metadata_revision)
                SELECT gen_random_uuid(), :name, 'SFP', gen_random_uuid() FROM generate_series(1, 103)
                RETURNING id
            )
            INSERT INTO transceiver_drafts (id, template_id, generation)
            SELECT gen_random_uuid(), id, 1 FROM templates
        """, name=name)

        def query(**criteria):
            response = client.post(TEMPLATES + "/query", json={"q": name, **criteria})
            assert response.status_code == 200, response.text
            return response.json()

        statements = []

        def capture(_conn, _cursor, statement, _parameters, _context, _executemany):
            statements.append(statement)

        observed_engine = client.app.state.auth_engine
        event.listen(observed_engine, "before_cursor_execute", capture)
        try:
            first = query(size=25)
            count = len(statements)
            assert sum("transceiver_templates" in statement for statement in statements) == 1
            statements.clear()
            large = query(size=100)
            assert len(statements) == count
        finally:
            event.remove(observed_engine, "before_cursor_execute", capture)
        assert first["total"] == large["total"] == 105
        assert first["page_sizes"] == [25, 50, 100]
        assert len(first["items"]) == 25 and len(large["items"]) == 100
        last = query(page=9, size=50)
        assert last["page"] == 3 and len(last["items"]) == 5
        all_ids = [item["id"] for item in large["items"] + last["items"]]
        assert sorted(set(all_ids)) == all_ids
        assert query(q="", size=100)["items"] == large["items"]
        assert query(direction="desc")["items"][0]["id"] == all_ids[-1]
        assert query(q=unpublished)["items"][0]["id"] == unpublished

        def includes(*values):
            return {"mode": "include", "values": values}

        filters = {"state": includes("published_with_draft", "draft"), "mount": includes(mount)}
        by_id = {row["id"]: row for row in query(filters=filters)["items"]}
        assert set(by_id) == {published, unpublished}
        assert (by_id[published]["state"], by_id[published]["medium"], by_id[published]["fiber_type"],
                by_id[published]["revision"]) == ("published_with_draft", "FIBER", "SM", 1)
        assert by_id[unpublished]["medium"] == "COPPER" and by_id[unpublished]["cardinality"] == 1
        assert by_id[unpublished]["revision"] is None and by_id[unpublished]["fiber_type"] is None
        filters["medium"] = includes("COPPER")
        assert [row["id"] for row in query(filters=filters)["items"]] == [unpublished]
        options = client.post(TEMPLATES + "/options", json={"q": name, "filters": filters, "column": "medium"})
        assert options.json() == {"values": ["COPPER", "FIBER"], "references": {}, "next_cursor": None}
        references = client.post(TEMPLATES + "/options", json={"q": name, "filters": filters, "column": "port"})
        assert references.json()["references"] == {str(copper): {
            "id": str(copper), "name": "RJ45", "display_identifier": None, "medium": "COPPER", "cardinality": 1,
        }}
        assert query(filters={"revision": includes("")})["total"] == 104
        assert query(q=name + "%")["total"] == 0


def test_transceiver_selector_pages_archive_and_detail(engine):
    with browser() as client:
        library_administrator(client)
        template, draft = create_draft(client)
        mount = mount_type(client)
        port, _ = port_type(client)
        save(client, template, draft, **spec(port, mount))
        outcome(catalog_change(client, port, "archive"))
        activity = "SELECT last_seen_at FROM local_sessions WHERE token_hash = :digest"
        digest = sha256(client.cookies.get(COOKIE).encode("ascii")).digest()
        before = scalar(engine, activity, digest=digest)
        detail = read(client, template)
        assert detail["definitions"]["ports"][port]["active"] is False
        assert detail["definitions"]["mounts"][mount]["name"] == "R02-03A mount type"
        first = client.get(TEMPLATES + "/selectors/port-types").json()
        second = client.get(TEMPLATES + "/selectors/port-types", params={"cursor": first["next_cursor"]}).json()
        first_ids = {row["id"] for row in first["items"]}
        second_ids = {row["id"] for row in second["items"]}
        assert len(first_ids) == 25 and not first_ids & second_ids and port not in first_ids | second_ids
        rj45 = client.get(TEMPLATES + "/selectors/port-types", params={"q": "RJ45"}).json()["items"][0]
        assert rj45["name"] == "RJ45" and len(rj45["members"]) == 1 and rj45["medium"] == "COPPER"
        sfp = client.get(TEMPLATES + "/selectors/module-port-types", params={"q": "SFP"}).json()["items"]
        assert any(row["name"] == "SFP" for row in sfp)
        assert scalar(engine, activity, digest=digest) == before


def test_transceiver_display_identifiers_use_catalog_peers_outside_the_page(engine):
    with browser() as client:
        library_administrator(client)
        name = "REV-01 mount z"
        for prefix in ("ab000001", "ab000002"):
            execute(engine, """INSERT INTO module_port_types (id, name, color, active, revision)
                VALUES (:id, :name, '#112233', true, gen_random_uuid())""",
                id=UUID(prefix + "-0000-0000-0000-000000000001"), name=name)
        execute(engine, """INSERT INTO module_port_types (id, name, color, active, revision)
            SELECT gen_random_uuid(), 'REV-01 mount a' || n, '#112233', true, gen_random_uuid()
            FROM generate_series(1, 24) n""")
        endpoint = TEMPLATES + "/selectors/module-port-types"
        first = client.get(endpoint, params={"q": "REV-01 mount"}).json()
        assert len(first["items"]) == 25
        assert first["items"][0]["display_identifier"] is None
        mount = first["items"][-1]
        assert mount["display_identifier"] == "ab000001"
        second = client.get(endpoint, params={"q": "REV-01 mount", "cursor": first["next_cursor"]}).json()
        assert second["items"][0]["display_identifier"] == "ab000002"
        outcome(catalog_change(client, second["items"][0]["id"], "archive", mount=True))
        assert client.get(endpoint, params={"q": name}).json()["items"] == [mount]

        def create_port(medium):
            return outcome(library_change(client, "create", data=PORT_DATA | {
                "name": "REV-01 port", "medium": medium,
            }))["id"]

        port = create_port("COPPER")
        optical = create_port("FIBER")
        options = client.get(TEMPLATES + "/selectors/port-types", params={"q": "REV-01 port"}).json()["items"]
        assert {item["id"]: item["display_identifier"] for item in options} == {port: None, optical: None}
        peer = create_port("COPPER")
        outcome(catalog_change(client, peer, "archive"))
        template, draft = create_draft(client, "REV-01 template")
        save(client, template, draft, module_port_type_id=mount["id"], port_type_id=port)
        detail = read(client, template)
        assert detail["display_identifier"] is None
        assert detail["definitions"]["ports"][port]["display_identifier"] == port[:8]
        assert detail["definitions"]["mounts"][mount["id"]]["display_identifier"] == "ab000001"
        create_draft(client, "REV-01 template")
        assert read(client, template)["display_identifier"] == template[:8]
        page = client.post(TEMPLATES + "/query", json={"q": "REV-01 template"}).json()["items"]
        row = next(item for item in page if item["id"] == template)
        assert (row["display_identifier"], row["mount_identifier"], row["port_identifier"]) == (
            template[:8], "ab000001", port[:8],
        )
        options = client.post(TEMPLATES + "/options", json={"column": "port", "q": "REV-01 template"}).json()
        assert options["references"][port]["display_identifier"] == port[:8]
        options = client.post(TEMPLATES + "/options", json={
            "column": "port", "q": "REV-01 template", "search": "no matching option",
            "filters": {"port": {"mode": "include", "values": [port]}},
        }).json()
        assert options["values"] == [] and options["references"][port]["display_identifier"] == port[:8]


def test_transceiver_revision_history_is_bounded_and_reads_exact_immutable_id(engine):
    with browser() as client:
        library_administrator(client)
        template, draft = create_draft(client)
        port, _ = port_type(client)
        mount = mount_type(client)
        draft = save(client, template, draft, **spec(port, mount))
        first = outcome(command_json(client, "publish", **check(client, template, draft)))["revision"]
        newest = first
        for number in range(2, 28):
            outcome(command_json(client, "open_draft", id=template, expected_revision=newest["id"]))
            draft = read(client, template)["draft"]
            draft = save(client, template, draft, **spec(port, mount), notes=f"revision {number}")
            newest = outcome(command_json(client, "publish", **check(client, template, draft)))["revision"]
        first_page = read(client, template, "/revisions")
        assert [item["number"] for item in first_page["items"]] == list(range(27, 2, -1))
        assert first_page["next_cursor"] == 3
        last_page = read(client, template, "/revisions?cursor=3")
        assert [item["number"] for item in last_page["items"]] == [2, 1]
        assert last_page["next_cursor"] is None
        historical = read(client, template, f"/revisions/{first['id']}")
        assert historical["number"] == 1 and historical["construction"]["notes"] is None
        assert read(client, template)["current"]["construction"]["notes"] == "revision 27"
        for path in (f"{TEMPLATES}/{template}/dependencies", f"{PORT_LIST}/{port}/transceiver-uses"):
            queries = []

            def capture(_conn, _cursor, statement, _parameters, _context, _executemany):
                queries.append(statement)

            observed = client.app.state.auth_engine
            event.listen(observed, "before_cursor_execute", capture)
            try:
                first_refs = client.get(path).json()
                count = len(queries)
                queries.clear()
                last_refs = client.get(path, params={"cursor": first_refs["next_cursor"]}).json()
                assert len(queries) == count
                assert sum("reference_page" in query for query in queries) == 1
            finally:
                event.remove(observed, "before_cursor_execute", capture)
            assert len(first_refs["items"]) == 25 and len(last_refs["items"]) == 2
            assert last_refs["next_cursor"] is None
            combined = first_refs["items"] + last_refs["items"]
            assert sorted(row["number"] for row in combined) == list(range(1, 28))


def parallel(*operations):
    ready = Barrier(len(operations))

    def run(operation):
        ready.wait(timeout=5)
        return operation()

    with ThreadPoolExecutor(max_workers=len(operations)) as pool:
        return list(pool.map(run, operations))


def test_transceiver_lifecycle_and_physical_identity(engine):
    with browser() as client:
        library_administrator(client)
        for data in ({"name": "   "}, {"name": "SFP", "manufacturer": "legacy"}, {"name": "Bad\x00name"}):
            assert command_json(client, "create", data=data).status_code == 422
        template, draft = create_draft(client)
        same_name = outcome(command_json(client, "create", data={"name": "R02-03A transceiver"}))
        assert same_name["id"] != template and same_name["duplicate_name"]
        row = read(client, template)
        assert row["id"] == template and row["current_revision_id"] is None
        assert read(client, template, "/revisions") == {"items": [], "next_cursor": None}
        assert UUID(template) != UUID(draft["id"]) and draft["generation"] == 1
        assert set(draft["construction"]) == {
            "module_port_type_id", "port_type_id", "fiber_type", "speed_mbps", "reach_m", "tx_wavelength_nm",
            "rx_wavelength_nm", "notes", "endpoint",
        }
        assert outcome(command_json(client, "check_draft", **target(template, draft)),
                       "invalid_construction")["issues"] == ["module_port_type_required", "port_type_required"]
        port, _ = port_type(client)
        mount = mount_type(client)
        for data in ({"geometry": {}}, {"members": ["A"]}, {"speed_mbps": 0}, {"reach_m": -1},
                     {"tx_wavelength_nm": "1310"}, {"rx_wavelength_nm": True}, {"fiber_type": "OS2"}):
            assert command_json(client, "save_draft", **target(template, draft), data=data).status_code == 422
        nonfinite = ('{"action":"save_draft","confirmed":true,"id":"%s","draft_id":"%s",'
                     '"operation_id":"%s","expected_generation":1,"data":{"reach_m":1e309}}') % (
                         template, draft["id"], uuid4(),
                     )
        assert client.post(TEMPLATES + "/operations", content=nonfinite,
                           headers={"Content-Type": "application/json"}).status_code == 422
        assert outcome(command_json(client, "save_draft", **target(template, draft),
                                    data={"port_type_id": str(uuid4())}),
                       "invalid_construction")["issues"] == ["port_type_missing"]
        assert read(client, template)["draft"] == draft
        incomplete = save(client, template, draft, port_type_id=port)
        assert incomplete["id"] == draft["id"] and incomplete["generation"] == 2
        assert incomplete["construction"]["endpoint"]["kind"] == "CONNECTION_POINT"
        draft = save(client, template, incomplete, module_port_type_id=mount, port_type_id=port)
        assert outcome(command_json(client, "check_draft", **target(template, draft)),
                       "invalid_construction")["issues"] == ["fiber_type_required"]
        draft = save(client, template, draft, **spec(port, mount))
        endpoint = draft["construction"]["endpoint"]
        assert endpoint == {"id": incomplete["construction"]["endpoint"]["id"], "kind": "CONNECTION_POINT",
                            "medium": "FIBER", "cardinality": 2, "members": ["A", "B"]}
        verified = check(client, template, draft)
        assert check(client, template, draft) == verified
        assert read(client, template)["current_revision_id"] is None
        first = outcome(command_json(client, "publish", **verified))["revision"]
        assert first["number"] == 1 and len({UUID(template), UUID(draft["id"]), UUID(first["id"])}) == 3
        first_doc = read(client, template, f"/revisions/{first['id']}")
        assert first_doc["construction"] == draft["construction"]
        row = read(client, template)
        assert row["draft"] is None and row["current_revision_id"] == first["id"]
        assert {item["id"]: item["current_revision_id"] for item in client.post(TEMPLATES + "/query", json={}).json()["items"]}[
            template] == first["id"]
        assert client.get(f"{TEMPLATES}/{same_name['id']}/revisions/{first['id']}").status_code == 404

        renamed = outcome(command_json(client, "edit_metadata", id=template, expected_revision=row["metadata_revision"],
                                       data={"name": "Revised SFP label", "model": "SFP-10G"}))
        assert renamed["metadata_revision"] != row["metadata_revision"]
        outcome(command_json(client, "edit_metadata", id=template, expected_revision=row["metadata_revision"],
                             data={"name": "Stale edit"}), "revision_conflict")
        assert read(client, template, "/revisions")["items"] == [first]
        outcome(command_json(client, "open_draft", id=template, expected_revision=str(uuid4())), "revision_conflict")
        opened = outcome(command_json(client, "open_draft", id=template, expected_revision=first["id"]))
        assert outcome(command_json(client, "open_draft", id=template, expected_revision=first["id"])) == opened
        draft = read(client, template)["draft"]
        assert draft["id"] == opened["draft_id"] and draft["id"] != verified["draft_id"]
        assert draft["source_revision_id"] == first["id"] and draft["construction"] == first_doc["construction"]
        assert read(client, template)["current_revision_id"] == first["id"]
        assert outcome(command_json(client, "save_draft", **target(template, draft),
                                    data=spec(port, mount_type(client))),
                       "invalid_construction")["issues"] == ["module_port_type_locked"]
        draft = save(client, template, draft, **(spec(port, mount) | {
            "fiber_type": "MM", "notes": "updated characteristics",
        }))
        second = outcome(command_json(client, "publish", **check(client, template, draft)))["revision"]
        assert second["number"] == 2 and second["id"] != first["id"]
        second_doc = read(client, template, f"/revisions/{second['id']}")
        assert second_doc["construction"]["endpoint"] == endpoint
        assert second_doc["construction"]["fiber_type"] == "MM"

        replacement, _ = port_type(client)  # Identical medium, members and name, separate identity.
        outcome(command_json(client, "open_draft", id=template, expected_revision=second["id"]))
        draft = save(client, template, read(client, template)["draft"], **spec(replacement, mount))
        assert draft["construction"]["endpoint"]["id"] != endpoint["id"]
        reverted = save(client, template, draft, **spec(port, mount))
        assert reverted["construction"]["endpoint"] == endpoint
        draft = save(client, template, reverted, **spec(replacement, mount))
        third = outcome(command_json(client, "publish", **check(client, template, draft)))["revision"]
        assert third["number"] == 3 and read(client, template)["current_revision_id"] == third["id"]
        assert read(client, template, "/revisions")["items"] == [third, second, first]
        assert read(client, template, "/revisions?cursor=2")["items"] == [first]
        assert read(client, template, f"/revisions/{first['id']}") == first_doc
        assert read(client, template, f"/revisions/{second['id']}") == second_doc
        outcome(catalog_change(client, port, "delete"), "definition_in_use")


def test_transceiver_check_generation_and_archived_dependencies(engine):
    with browser() as client:
        library_administrator(client)
        port, data = port_type(client)
        mount = mount_type(client)
        template, draft = create_draft(client)
        draft = save(client, template, draft, **spec(port, mount))
        verified = check(client, template, draft)
        no_change = save(client, template, draft, **spec(port, mount))
        assert no_change["generation"] == draft["generation"] and no_change["check_id"] == verified["check_id"]
        draft = save(client, template, draft, **spec(port, mount), notes="changed after check")
        assert draft["check_id"] is None
        outcome(command_json(client, "publish", **verified), "draft_conflict")
        outcome(command_json(client, "publish", **target(template, draft), check_id=verified["check_id"]),
                "check_conflict")
        verified = check(client, template, draft)
        other_port, _ = port_type(client, medium="COPPER")
        outcome(catalog_change(client, other_port, "archive"))
        row = read(client, template)
        outcome(command_json(client, "edit_metadata", id=template, expected_revision=row["metadata_revision"],
                             data={"name": "metadata after check"}))
        outcome(catalog_change(client, port, "edit", data=data | {"name": "renamed", "color": "#112233"}))
        outcome(catalog_change(client, mount, "edit", mount=True, data={"name": "renamed", "color": "#000000"}))
        outcome(catalog_change(client, port, "archive"))
        rejected = uuid4()
        invalid = outcome(command_json(client, "publish", operation=rejected, **verified), "invalid_construction")
        assert invalid["issues"] == ["port_type_archived"]
        outcome(catalog_change(client, port, "restore"))
        outcome(catalog_change(client, mount, "archive", mount=True))
        assert outcome(command_json(client, "publish", **verified), "invalid_construction")["issues"] == [
            "module_port_type_archived",
        ]
        other, empty = create_draft(client)
        refused = command_json(client, "save_draft", **target(other, empty),
                               data={"port_type_id": other_port, "module_port_type_id": mount})
        assert outcome(refused, "invalid_construction")["issues"] == ["port_type_archived", "module_port_type_archived"]
        assert read(client, other)["draft"] == empty
        outcome(catalog_change(client, mount, "restore", mount=True))
        outcome(catalog_change(client, other_port, "restore"))
        refused = command_json(client, "save_draft", **target(other, empty), data=spec(other_port, mount))
        assert outcome(refused, "invalid_construction")["issues"] == ["fiber_type_not_applicable"]
        copper = save(client, other, empty, port_type_id=other_port, module_port_type_id=mount)
        copper_revision = outcome(command_json(client, "publish", **check(client, other, copper)))["revision"]
        assert read(client, other, f"/revisions/{copper_revision['id']}")["construction"]["fiber_type"] is None
        assert outcome(command_json(client, "publish", operation=rejected, **verified), "invalid_construction") == invalid
        assert outcome(command_json(client, "publish", **verified))["revision"]["number"] == 1


def test_transceiver_dependency_and_storage_guards(engine):
    with browser() as client:
        library_administrator(client)
        port, data = port_type(client)
        mount = mount_type(client)
        template, draft = create_draft(client)
        draft = save(client, template, draft, **spec(port, mount))
        outcome(catalog_change(client, port, "edit", data=data | {"members": ["B", "A"]}), "definition_in_use")
        outcome(catalog_change(client, port, "delete"), "definition_in_use")
        outcome(catalog_change(client, mount, "delete", mount=True), "definition_in_use")
        verified = check(client, template, draft)
        for sql, identifier in (
            ("UPDATE port_types SET members = ARRAY['B', 'A'] WHERE id = :id", port),
            ("UPDATE port_types SET medium = 'COPPER' WHERE id = :id", port),
            ("DELETE FROM port_types WHERE id = :id", port),
            ("DELETE FROM module_port_types WHERE id = :id", mount),
            ("UPDATE transceiver_drafts SET notes = 'changed without a new generation' WHERE id = :id", draft["id"]),
            ("UPDATE transceiver_drafts SET generation = generation + 1 WHERE id = :id", draft["id"]),
        ):
            with pytest.raises(IntegrityError):
                execute(engine, sql, id=UUID(identifier))
        first = outcome(command_json(client, "publish", **verified))["revision"]
        original = read(client, template, f"/revisions/{first['id']}")
        for sql in ("UPDATE transceiver_revisions SET speed_mbps = 10 WHERE id = :id",
                    "DELETE FROM transceiver_revisions WHERE id = :id",
                    "TRUNCATE transceiver_revisions CASCADE"):
            with pytest.raises(IntegrityError, match="immutable"):
                execute(engine, sql, id=UUID(first["id"]))
        outcome(catalog_change(client, port, "archive"))
        outcome(catalog_change(client, mount, "archive", mount=True))
        archived = read(client, template, f"/revisions/{first['id']}")
        assert {key: value for key, value in archived.items() if key != "definitions"} == {
            key: value for key, value in original.items() if key != "definitions"
        }
        assert not archived["definitions"]["ports"][port]["active"]
        assert not archived["definitions"]["mounts"][mount]["active"]
        outcome(command_json(client, "open_draft", id=template, expected_revision=first["id"]))
        opened = read(client, template)["draft"]
        assert opened["construction"] == original["construction"]
        assert outcome(command_json(client, "check_draft", **target(template, opened)),
                       "invalid_construction")["issues"] == ["module_port_type_archived", "port_type_archived"]

        free_port, free_data = port_type(client)
        free_mount = mount_type(client)
        other, empty = create_draft(client)
        populated = save(client, other, empty, **spec(free_port, free_mount))
        check(client, other, populated)
        save(client, other, populated)
        outcome(catalog_change(client, free_port, "edit", data=free_data | {"members": ["B", "A"]}))
        outcome(catalog_change(client, free_port, "delete"))
        outcome(catalog_change(client, free_mount, "delete", mount=True))


def test_transceiver_publication_receipt_rollback_and_replay(engine):
    with browser() as client:
        library_administrator(client)
        port, _ = port_type(client)
        mount = mount_type(client)
        template, draft = create_draft(client)
        draft = save(client, template, draft, **spec(port, mount))
        verified = check(client, template, draft)
        unchanged = read(client, template)
        operation = uuid4()
        receipt = f"{LIBRARY}/operations/{operation}"
        with failing_audit(engine, "library_change"):
            assert command_json(client, "publish", operation=operation, **verified).status_code == 503
        assert read(client, template) == unchanged
        assert read(client, template, "/revisions")["items"] == []
        outcome(client.get(receipt), "unknown")
        first, replay = parallel(
            lambda: outcome(command_json(client, "publish", operation=operation, **verified)),
            lambda: outcome(command_json(client, "publish", operation=operation, **verified)),
        )
        assert first == replay == outcome(client.get(receipt))
        assert command_json(client, "publish", operation=operation,
                            **(verified | {"check_id": str(uuid4())})).status_code == 409
        assert read(client, template, "/revisions")["items"] == [first["revision"]]
        audit = scalar(engine, "SELECT library_change FROM security_audit WHERE library_operation_id = :id", id=operation)
        assert audit["scope"] == "library" and audit["intent"]["catalog"] == "transceiver-templates"
        assert audit["before"] == {"current_revision_id": None, "draft": unchanged["draft"]}
        assert audit["outcome"] == first
        assert audit["after"]["template"]["current_revision_id"] == first["revision"]["id"]
        assert audit["after"]["revision"]["id"] == first["revision"]["id"] and audit["after"]["draft"] is None


def test_transceiver_storage_protects_concurrent_first_references(engine):
    with browser() as client:
        library_administrator(client)
        port, _ = port_type(client)
        mount = mount_type(client)
        _, draft = create_draft(client)

    with engine.begin() as writer:
        writer.execute(text("""
            UPDATE transceiver_drafts SET port_type_id = :port, module_port_type_id = :mount,
                port_structure_id = (SELECT structure_id FROM port_types WHERE id = :port),
                endpoint_id = gen_random_uuid(), generation = generation + 1
            WHERE id = :draft
        """), {"port": UUID(port), "mount": UUID(mount), "draft": UUID(draft["id"])})
        for sql, identifier in (("UPDATE port_types SET members = ARRAY['Z'] WHERE id = :id", port),
                                ("DELETE FROM module_port_types WHERE id = :id", mount)):
            with pytest.raises(OperationalError, match="lock timeout"):
                with engine.begin() as competing:
                    competing.execute(text("SET LOCAL lock_timeout = '250ms'"))
                    competing.execute(text(sql), {"id": UUID(identifier)})
    for sql, identifier in (("UPDATE port_types SET members = ARRAY['Z'] WHERE id = :id", port),
                            ("DELETE FROM module_port_types WHERE id = :id", mount)):
        with pytest.raises(IntegrityError):
            execute(engine, sql, id=UUID(identifier))


def test_transceiver_concurrent_saves_publications_and_catalog_changes(engine):
    with browser() as client:
        library_administrator(client)
        port, data = port_type(client)
        mount = mount_type(client)
        template, draft = create_draft(client)
        saves = parallel(*(lambda note=note: command_json(client, "save_draft", **target(template, draft),
                                                         data=spec(port, mount) | {"notes": note})
                           for note in ("first edit", "second edit")))
        assert sorted(response.json()["status"] for response in saves) == ["applied", "draft_conflict"]
        draft = read(client, template)["draft"]
        assert draft["generation"] == 2 and draft["construction"]["notes"] in ("first edit", "second edit")
        verified = check(client, template, draft)
        publications = parallel(*(lambda: command_json(client, "publish", **verified) for _ in range(2)))
        assert sorted(response.json()["status"] for response in publications) == ["applied", "draft_conflict"]
        assert len(read(client, template, "/revisions")["items"]) == 1

        for field in ("port_type_id", "module_port_type_id"):
            is_mount = field == "module_port_type_id"
            dependency = mount_type(client) if is_mount else port_type(client)[0]
            other, empty = create_draft(client)
            saved, deleted = parallel(
                lambda: command_json(client, "save_draft", **target(other, empty), data={field: dependency}),
                lambda: catalog_change(client, dependency, "delete", mount=is_mount),
            )
            result = (saved.json()["status"], deleted.json()["status"])
            assert result in {("applied", "definition_in_use"), ("invalid_construction", "applied")}
            assert read(client, other)["draft"]["construction"][field] == (dependency if result[0] == "applied" else None)

        free_port, _ = port_type(client)
        other, empty = create_draft(client)
        saved, edited = parallel(
            lambda: command_json(client, "save_draft", **target(other, empty), data=spec(free_port, mount)),
            lambda: catalog_change(client, free_port, "edit", data=data | {"members": ["B", "A"]}),
        )
        outcome(saved)
        edit_result = edited.json()["status"]
        assert edit_result in ("applied", "definition_in_use")
        draft = read(client, other)["draft"]
        assert draft["construction"]["endpoint"]["members"] == (["B", "A"] if edit_result == "applied" else ["A", "B"])
        verified = check(client, other, draft)
        publication, archive = parallel(
            lambda: command_json(client, "publish", **verified),
            lambda: catalog_change(client, free_port, "archive"),
        )
        outcome(archive)
        if publication.json()["status"] == "applied":
            assert read(client, other)["current_revision_id"] == publication.json()["revision"]["id"]
        else:
            assert outcome(publication, "invalid_construction")["issues"] == ["port_type_archived"]
            assert read(client, other)["current_revision_id"] is None


def test_transceiver_role_revocation_serializes_with_publication(engine, monkeypatch):
    with browser() as admin, browser("127.0.0.53") as operator, browser("127.0.0.54") as auditor:
        library_administrator(admin)
        writer = local_workspace_user(admin, operator, "r0203a-writer")
        reader = local_workspace_user(admin, auditor, "r0203a-reader")
        grant = outcome(assign_library(admin, writer["group_id"], "operator"))
        outcome(assign_library(admin, reader["group_id"], "auditor"))
        port, _ = port_type(admin)
        mount = mount_type(admin)
        template, draft = create_draft(operator)
        assert read(auditor, template)["id"] == template
        assert command_json(auditor, "open_draft", id=template, expected_revision=str(uuid4())).status_code == 403
        draft = save(operator, template, draft, **spec(port, mount))
        verified = check(operator, template, draft)
        prior_operation = uuid4()
        outcome(command_json(operator, "check_draft", operation=prior_operation, **target(template, draft)))
        assert outcome(admin.get(f"{LIBRARY}/operations/{prior_operation}"), "unknown")["id"] is None

        entered, release, publishing = Event(), Event(), Event()
        assign = library.apply_assignment
        authenticate = library.context_actor

        def delayed_assignment(db, change):
            result = assign(db, change)
            entered.set()
            assert release.wait(5)
            return result

        def watch_publish(db, request, **options):
            if request.url.path == TEMPLATES + "/operations":
                publishing.set()
            return authenticate(db, request, **options)

        monkeypatch.setattr(library, "apply_assignment", delayed_assignment)
        monkeypatch.setattr(library, "context_actor", watch_publish)
        revision = scalar(engine, "SELECT revision FROM library_assignments WHERE group_id = :id", id=UUID(grant["id"]))
        operation = uuid4()
        with ThreadPoolExecutor(max_workers=2) as pool:
            revoke = pool.submit(assign_library, admin, writer["group_id"], "auditor", str(revision))
            try:
                assert entered.wait(5)
                publish = pool.submit(command_json, operator, "publish", operation=operation, **verified)
                assert publishing.wait(5)
            finally:
                release.set()
            outcome(revoke.result(timeout=10))
            assert publish.result(timeout=10).status_code == 403

        assert operator.get(f"{LIBRARY}/operations/{prior_operation}").status_code == 403
        assert read(operator, template)["current_revision_id"] is None
        assert read(operator, template)["draft"]["check_id"] == verified["check_id"]
        outcome(admin.get(f"{LIBRARY}/operations/{operation}"), "unknown")
        publication = outcome(command_json(admin, "publish", **verified))
        assert read(auditor, template, f"/revisions/{publication['revision']['id']}")["number"] == 1
        assert auditor.get(f"{LIBRARY}/operations/{operation}").status_code == 403


@pytest.mark.parametrize("upgrade", [False, True], ids=["clean", "from-g2_0016"])
def test_transceiver_g2_0017_migration(transceiver_db, upgrade):
    with corrective_database(transceiver_db[0]) as (isolated, changes):
        original = None
        tables = ("port_types", "module_port_types", "local_users", "library_assignments", "security_audit")
        if upgrade:
            result = command("alembic", "upgrade", "g2_0016", changes=changes)
            assert result.returncode == 0, result.stderr
            execute(isolated, """
                INSERT INTO port_types (id, name, medium, members, description, color, active, revision)
                VALUES (gen_random_uuid(), 'R02-03A upgrade fixture', 'FIBER', ARRAY['RX', 'TX'],
                        'Preserve this on upgrade', '#112233', false, gen_random_uuid())
            """)
            original = catalog_snapshot(isolated, tables)
        result = command("alembic", "upgrade", "g2_0017", changes=changes)
        assert result.returncode == 0, result.stderr
        assert scalar(isolated, "SELECT version_num FROM alembic_version") == "g2_0017"
        assert scalar(isolated, "SELECT count(*) FROM transceiver_templates") == 0
        assert scalar(isolated, "SELECT count(*) FROM port_types WHERE structure_id IS NULL") == 0
        if upgrade:
            assert catalog_snapshot(isolated, tables) == original


def lifecycle_target(row):
    return {"id": row["id"], "expected_lifecycle_revision": row["lifecycle_revision"]}


def discard_target(row):
    return lifecycle_target(row) | target(row["id"], row["draft"]) | {
        "expected_source_revision": row["current_revision_id"],
    }


def delete_target(row):
    return lifecycle_target(row) | {
        "expected_metadata_revision": row["metadata_revision"],
        "expected_current_revision": row["current_revision_id"],
        "expected_draft": {key: row["draft"][key] for key in ("id", "generation")} if row["draft"] else None,
    }


def publish_and_reopen(client, template, draft, **construction):
    draft = save(client, template, draft, **construction)
    revision = outcome(command_json(client, "publish", **check(client, template, draft)))["revision"]
    row = read(client, template)
    outcome(command_json(client, "open_draft", **lifecycle_target(row), expected_revision=revision["id"]))
    return read(client, template)


@pytest.mark.parametrize("discard", [False, True], ids=["save-delete-port", "discard-edit-port"])
def test_transceiver_detail_reads_a_consistent_snapshot(engine, discard):
    with browser() as client:
        library_administrator(client)
        published_port, _ = port_type(client)
        draft_port, _ = port_type(client)
        mount = mount_type(client)
        template, draft = create_draft(client)
        row = publish_and_reopen(client, template, draft, **spec(published_port, mount))
        draft = save(client, template, row["draft"], **spec(draft_port, mount))
        before = read(client, template)
        params = {"template": UUID(template), "draft": UUID(draft["id"]), "port": UUID(draft_port)}
        reader_started = Event()
        reader_pid = None

        def capture(conn, _cursor, statement, _params, _context, _executemany):
            nonlocal reader_pid
            if "transceiver_templates" in statement and "transceiver_drafts" in statement:
                reader_pid = conn.connection.driver_connection.info.backend_pid
                reader_started.set()

        reader_engine = client.app.state.auth_engine
        event.listen(reader_engine, "before_cursor_execute", capture)
        try:
            with ThreadPoolExecutor(max_workers=1) as pool, engine.begin() as writer, engine.connect() as observer:
                writer.execute(text("SELECT id FROM transceiver_templates WHERE id = :template FOR UPDATE"), params)
                if discard:
                    writer.execute(text("DELETE FROM transceiver_drafts WHERE id = :draft"), params)
                    writer.execute(text("UPDATE port_types SET members = ARRAY['Z'] WHERE id = :port"), params)
                else:
                    writer.execute(text("""
                        UPDATE transceiver_drafts SET port_type_id = :published_port, port_structure_id = p.structure_id,
                            endpoint_id = gen_random_uuid(), generation = generation + 1, check_id = NULL
                        FROM port_types AS p WHERE transceiver_drafts.id = :draft AND p.id = :published_port
                    """), params | {"published_port": UUID(published_port)})
                    writer.execute(text("DELETE FROM port_types WHERE id = :port"), params)
                pending = pool.submit(read, client, template)
                assert reader_started.wait(5)
                writer_pid = writer.connection.driver_connection.info.backend_pid
                deadline = monotonic() + 5
                while not pending.done() and monotonic() < deadline:
                    if observer.execute(text("SELECT :writer = ANY(pg_blocking_pids(:reader))"),
                                        {"writer": writer_pid, "reader": reader_pid}).scalar_one():
                        break
                    sleep(0.01)
                else:
                    assert pending.done(), "reader neither completed nor waited for the template lock"
                writer.commit()
                observed = pending.result(timeout=5)
        finally:
            event.remove(reader_engine, "before_cursor_execute", capture)

        after = read(client, template)
        assert observed in (before, after)
        assert draft_port not in after["definitions"]["ports"]
        if discard:
            assert after["draft"] is None
            assert scalar(engine, "SELECT members FROM port_types WHERE id = :port", **params) == ["Z"]
        else:
            assert after["draft"]["generation"] == draft["generation"] + 1
            assert after["draft"]["construction"]["port_type_id"] == published_port
            assert scalar(engine, "SELECT count(*) FROM port_types WHERE id = :port", **params) == 0


def test_published_template_uuid_cannot_be_reinserted_after_aggregate_delete(engine):
    with browser() as client:
        library_administrator(client)
        port, _ = port_type(client)
        mount = mount_type(client)
        template, draft = create_draft(client)
        row = publish_and_reopen(client, template, draft, **spec(port, mount))
        params = {"id": UUID(template)}
        insert = """
            INSERT INTO transceiver_templates (id, name, metadata_revision)
            VALUES (:id, 'Replacement', gen_random_uuid())
        """
        with pytest.raises(IntegrityError) as rejected:
            with engine.begin() as conn:
                assert conn.execute(text("DELETE FROM transceiver_templates WHERE id = :id"), params).rowcount == 1
                conn.execute(text("SET CONSTRAINTS ALL IMMEDIATE"))
                conn.execute(text(insert), params)
        assert rejected.value.orig.diag.constraint_name == "transceiver_template_identities_pkey"
        assert read(client, template) == row
        assert read(client, template, "/revisions")["items"] == [
            {"id": row["current_revision_id"], "number": 1},
        ]
        outcome(command_json(client, "delete", **delete_target(row)))
        assert client.get(f"{TEMPLATES}/{template}").status_code == 404
        assert scalar(engine, "SELECT count(*) FROM transceiver_revisions WHERE template_id = :id", **params) == 0
        assert scalar(engine, "SELECT count(*) FROM transceiver_template_identities WHERE id = :id", **params) == 1
        for sql in (
            "DELETE FROM transceiver_template_identities WHERE id = :id",
            "UPDATE transceiver_template_identities SET id = gen_random_uuid() WHERE id = :id",
            "TRUNCATE transceiver_template_identities",
        ):
            with pytest.raises(IntegrityError, match="identity reservations are immutable"):
                execute(engine, sql, **params)
        with pytest.raises(IntegrityError) as reused:
            execute(engine, insert, **params)
        assert reused.value.orig.diag.constraint_name == "transceiver_template_identities_pkey"

        other, _ = create_draft(client)
        # Remove the unpublished child's FK so the identity trigger itself must refuse the rename.
        with pytest.raises(IntegrityError, match="template identity is immutable"):
            with engine.begin() as conn:
                conn.execute(text("DELETE FROM transceiver_drafts WHERE template_id = :other"), {"other": UUID(other)})
                conn.execute(text("UPDATE transceiver_templates SET id = :id WHERE id = :other"),
                             params | {"other": UUID(other)})
        assert read(client, other)["draft"] is not None


def test_discard_targets_exact_shared_draft_and_preserves_metadata(engine):
    with browser() as admin, browser("127.0.0.154") as operator:
        library_administrator(admin)
        writer = local_workspace_user(admin, operator, "r0203c-discard")
        outcome(assign_library(admin, writer["group_id"], "operator"))
        template, first = create_draft(operator)
        row = read(operator, template)
        first_discard = discard_target(row) | {"expected_source_revision": str(uuid4())}
        outcome(command_json(operator, "discard_draft", **first_discard), "revision_conflict")
        assert command_json(operator, "delete", **delete_target(row)).status_code == 403
        assert read(operator, template)["draft"] == first
        port, _ = port_type(admin)
        mount = mount_type(admin)
        row = publish_and_reopen(operator, template, first, **spec(port, mount))
        stale = discard_target(row)
        save(admin, template, row["draft"], **spec(port, mount), notes="Concurrent draft")
        outcome(command_json(operator, "discard_draft", **stale), "draft_conflict")
        row = read(operator, template)
        intent = discard_target(row)
        outcome(command_json(admin, "edit_metadata", **lifecycle_target(row),
                             expected_revision=row["metadata_revision"], data={"name": "Renamed independently"}))
        outcome(command_json(operator, "discard_draft", **(intent | {"expected_source_revision": str(uuid4())})),
                "revision_conflict")
        discarded = uuid4()
        answer = outcome(command_json(operator, "discard_draft", operation=discarded, **intent))
        row = read(operator, template)
        assert row["name"] == "Renamed independently" and row["draft"] is None
        assert row["current_revision_id"] == stale["expected_source_revision"]
        outcome(command_json(admin, "open_draft", **lifecycle_target(row), expected_revision=row["current_revision_id"]))
        assert outcome(command_json(operator, "discard_draft", operation=discarded, **intent)) == answer
        outcome(command_json(operator, "discard_draft", **intent), "draft_conflict")
        assert read(operator, template)["draft"]["id"] != intent["draft_id"]
        assert outcome(operator.get(f"{LIBRARY}/operations/{discarded}")) == answer


def test_archive_is_independent_and_versions_every_write_intent(engine):
    with browser() as client:
        library_administrator(client)
        port, _ = port_type(client)
        mount = mount_type(client)
        template, draft = create_draft(client, "R02-03C archive fixture")
        row = publish_and_reopen(client, template, draft, **spec(port, mount))
        candidate = check(client, template, row["draft"])
        row = read(client, template)
        original_revisions = read(client, template, "/revisions")
        commands = (
            ("edit_metadata", {"expected_revision": row["metadata_revision"], "data": {"name": "Lost edit"}}),
            ("open_draft", {"expected_revision": row["current_revision_id"]}),
            ("save_draft", target(template, row["draft"]) | {"data": spec(port, mount)}),
            ("check_draft", target(template, row["draft"])),
            ("publish", candidate),
            ("discard_draft", discard_target(row)),
        )
        original_target = lifecycle_target(row)
        outcome(command_json(client, "archive", **original_target))
        archived = read(client, template)
        assert not archived["active"] and archived["lifecycle_revision"] != row["lifecycle_revision"]
        for action, command in commands:
            outcome(command_json(client, action, **(command | lifecycle_target(archived))), "invalid_state")
        filtered = client.post(TEMPLATES + "/query", json={
            "q": archived["name"], "filters": {"state": {"mode": "include", "values": ["archived"]}},
        }).json()
        assert filtered["total"] == 1 and filtered["items"][0]["has_draft"]
        outcome(command_json(client, "restore", **original_target), "lifecycle_conflict")
        outcome(command_json(client, "restore", **lifecycle_target(archived)))
        restored = read(client, template)
        assert restored["active"] and restored["lifecycle_revision"] not in (archived["lifecycle_revision"], row["lifecycle_revision"])
        for action, command in commands:
            outcome(command_json(client, action, **(command | original_target)), "lifecycle_conflict")
        assert {k: v for k, v in restored.items() if k != "lifecycle_revision"} == {
            k: v for k, v in row.items() if k != "lifecycle_revision"
        }
        assert read(client, template, "/revisions") == original_revisions


def test_aggregate_deletion_db_guards_receipt_and_physical_fk(engine):
    with browser() as client:
        library_administrator(client)
        port, data = port_type(client)
        mount = mount_type(client)
        template, draft = create_draft(client)
        first = publish_and_reopen(client, template, draft, **spec(port, mount))
        row = publish_and_reopen(client, template, first["draft"], **spec(port, mount), notes="Second")
        id_params = {"id": UUID(template), "historical": UUID(first["current_revision_id"]),
                     "current": UUID(row["current_revision_id"])}
        for sql in (
            "DELETE FROM transceiver_revisions WHERE id = :historical",
            "DELETE FROM transceiver_revisions WHERE id = :current",
            "DELETE FROM transceiver_revisions WHERE template_id = :id",
            "UPDATE transceiver_revisions SET speed_mbps = 10 WHERE id = :historical",
            "TRUNCATE transceiver_revisions CASCADE",
        ):
            with pytest.raises(IntegrityError, match="immutable"):
                execute(engine, sql, **id_params)
        with engine.connect() as conn, conn.begin() as tx:
            conn.execute(text("DELETE FROM transceiver_templates WHERE id = :id"), id_params)
            for table, field in (("templates", "id"), ("drafts", "template_id"), ("revisions", "template_id")):
                assert conn.execute(text(f"SELECT count(*) FROM transceiver_{table} WHERE {field} = :id"), id_params).scalar_one() == 0
            tx.rollback()
        assert read(client, template) == row
        assert len(read(client, template, "/revisions")["items"]) == 2
        outcome(catalog_change(client, port, "edit", data=data | {"members": ["Z"]}), "definition_in_use")

        # A storage-only fixture proves an inbound restricted physical FK wins over the aggregate cascade.
        execute(engine, """
            CREATE TABLE r0203c_protected_reference (
                revision_id uuid REFERENCES transceiver_revisions (id) ON DELETE RESTRICT
            )
        """)
        execute(engine, """
            INSERT INTO r0203c_protected_reference (revision_id)
            SELECT id FROM transceiver_revisions WHERE id = :historical
        """, **id_params)
        try:
            outcome(command_json(client, "delete", **delete_target(row)), "definition_in_use")
            assert read(client, template) == row
        finally:
            execute(engine, "DROP TABLE r0203c_protected_reference")

        old = delete_target(row)
        outcome(command_json(client, "archive", **lifecycle_target(row)))
        outcome(command_json(client, "delete", **old), "lifecycle_conflict")
        row = read(client, template)
        intent = delete_target(row)
        for stale in (
            {"expected_metadata_revision": str(uuid4())}, {"expected_current_revision": first["current_revision_id"]},
            {"expected_draft": None}, {"expected_draft": {"id": str(uuid4()), "generation": row["draft"]["generation"]}},
            {"expected_draft": {"id": row["draft"]["id"], "generation": row["draft"]["generation"] + 1}},
        ):
            outcome(command_json(client, "delete", **(intent | stale)), "revision_conflict")
        receipt = uuid4()
        with failing_audit(engine, "library_change"):
            assert command_json(client, "delete", operation=receipt, **intent).status_code == 503
        assert read(client, template) == row
        outcome(client.get(f"{LIBRARY}/operations/{receipt}"), "unknown")
        answer = outcome(command_json(client, "delete", operation=receipt, **intent))
        assert outcome(client.get(f"{LIBRARY}/operations/{receipt}")) == answer
        assert outcome(command_json(client, "delete", operation=receipt, **intent)) == answer
        assert command_json(client, "delete", operation=receipt, **(intent | {"expected_draft": None})).status_code == 409
        assert client.get(f"{TEMPLATES}/{template}").status_code == 404
        for table, field in (("templates", "id"), ("drafts", "template_id"), ("revisions", "template_id")):
            assert scalar(engine, f"SELECT count(*) FROM transceiver_{table} WHERE {field} = :id", **id_params) == 0
        assert scalar(engine, "SELECT count(*) FROM security_audit WHERE library_operation_id = :id", id=receipt) == 1
        outcome(catalog_change(client, port, "edit", data=data | {"members": ["Z"]}))
        outcome(catalog_change(client, port, "delete"))
        outcome(catalog_change(client, mount, "delete", mount=True))
        draft_only, _ = create_draft(client)
        outcome(command_json(client, "delete", **delete_target(read(client, draft_only))))
        assert client.get(f"{TEMPLATES}/{draft_only}").status_code == 404


@pytest.mark.parametrize("op", ["save_draft", "check_draft", "publish", "archive", "definition"])
def test_delete_serializes_against_other_writes(engine, op):
    with browser() as client:
        library_administrator(client)
        port, _ = port_type(client)
        mount = mount_type(client)
        template, draft = create_draft(client)
        draft = save(client, template, draft, **spec(port, mount))
        row = read(client, template)
        latest = lifecycle_target(row)
        competitor = latest | target(template, draft)
        if op == "save_draft":
            competitor["data"] = spec(port, mount) | {"notes": "Concurrent save"}
        elif op == "publish":
            competitor = check(client, template, draft)
        elif op == "archive":
            competitor = latest

        def compete():
            return catalog_change(client, port, "delete") if op == "definition" else command_json(client, op, **competitor)

        deletion, operation = parallel(lambda: command_json(client, "delete", **delete_target(row)), compete)
        status = (deletion.json()["status"], operation.json()["status"])
        possible = {("applied", "missing_target"), ("revision_conflict", "applied")}
        if op == "archive":
            possible = {("applied", "missing_target"), ("lifecycle_conflict", "applied")}
        elif op == "check_draft":
            possible = {("applied", "missing_target"), ("applied", "applied")}
        elif op == "definition":
            possible = {("applied", "definition_in_use"), ("applied", "applied")}
        assert status in possible
        if status[0] == "applied":
            assert client.get(f"{TEMPLATES}/{template}").status_code == 404
        else:
            surviving = read(client, template)
            if op == "publish":
                assert surviving["draft"] is None and surviving["current_revision_id"]
            elif op == "archive":
                assert not surviving["active"] and surviving["draft"]["id"] == draft["id"]
            else:
                assert surviving["draft"]["generation"] == draft["generation"] + 1


@pytest.mark.parametrize("action", ["archive", "delete", "discard_draft"])
def test_lifecycle_rechecks_permissions_after_confirmation(engine, action, monkeypatch):
    with browser() as admin, browser("127.0.0.155") as member:
        library_administrator(admin)
        writer = local_workspace_user(admin, member, "r0203c-revoked-" + action)
        role = "administrator" if action == "delete" else "operator"
        grant = outcome(assign_library(admin, writer["group_id"], role))
        template, draft = create_draft(admin)
        mount = mount_type(admin)
        port, _ = port_type(admin)
        row = publish_and_reopen(admin, template, draft, **spec(port, mount))
        intent = {"archive": lifecycle_target, "delete": delete_target, "discard_draft": discard_target}[action](row)
        assert read(member, template) == row
        revision = scalar(engine, "SELECT revision FROM library_assignments WHERE group_id = :id", id=UUID(grant["id"]))
        old_receipt = uuid4()
        outcome(command_json(member, action, operation=old_receipt, **(intent | {
            "expected_lifecycle_revision": str(uuid4()),
        })), "lifecycle_conflict")
        entered, release, submitting = Event(), Event(), Event()
        assign = library.apply_assignment
        authenticate = library.context_actor

        def delayed_assignment(db, change):
            result = assign(db, change)
            entered.set()
            assert release.wait(5)
            return result

        def watch_operation(db, request, **options):
            if request.url.path == TEMPLATES + "/operations":
                submitting.set()
            return authenticate(db, request, **options)

        monkeypatch.setattr(library, "apply_assignment", delayed_assignment)
        monkeypatch.setattr(library, "context_actor", watch_operation)
        receipt = uuid4()
        new_role = "operator" if action == "delete" else "auditor"
        with ThreadPoolExecutor(max_workers=2) as pool:
            revoke = pool.submit(assign_library, admin, writer["group_id"], new_role, str(revision))
            try:
                assert entered.wait(5)
                operation = pool.submit(command_json, member, action, operation=receipt, **intent)
                assert submitting.wait(5)
            finally:
                release.set()
            outcome(revoke.result(timeout=10))
            assert operation.result(timeout=10).status_code == 403
        assert member.get(f"{LIBRARY}/operations/{old_receipt}").status_code == 403
        assert read(admin, template) == row
        assert scalar(engine, "SELECT count(*) FROM security_audit WHERE library_operation_id = :id", id=receipt) == 0


def test_lifecycle_dependency_pages_include_draft_current_and_archived_history(engine):
    with browser() as client:
        library_administrator(client)
        port, _ = port_type(client)
        new_port, _ = port_type(client)
        mount = mount_type(client)
        template, draft = create_draft(client)
        first = publish_and_reopen(client, template, draft, **spec(port, mount))
        second = publish_and_reopen(client, template, first["draft"], **spec(new_port, mount))
        save(client, template, second["draft"], **spec(port, mount))
        outcome(command_json(client, "archive", **lifecycle_target(second)))
        page = read(client, template, "/dependencies")
        refs = {entry["kind"]: entry for entry in page["items"]}
        assert {kind: row["port"]["id"] for kind, row in refs.items()} == {
            "draft": port, "current": new_port, "historical": port,
        }
        assert {row["mount"]["id"] for row in refs.values()} == {mount}
        assert page["next_cursor"] is None
        for path, kinds in ((PORT_LIST + f"/{port}", {"draft", "historical"}),
                            (PORT_LIST + f"/{new_port}", {"current"}),
                            (f"{LIBRARY}/{MOUNTS}/{mount}", set(refs))):
            page = client.get(path + "/transceiver-uses").json()
            assert {item["kind"] for item in page["items"]} == kinds
            for item in page["items"]:
                assert item["template_id"] == template and not item["active"]
                assert item["construction_id"] == refs[item["kind"]]["construction_id"]
        assert client.get(TEMPLATES + f"/{template}/dependencies?cursor=invalid").status_code == 422
        assert client.get(f"{PORT_LIST}/{uuid4()}/transceiver-uses").status_code == 404


@pytest.mark.parametrize("prior", [None, "g2_0017", "g2_0018"], ids=["clean", "from-g2_0017", "from-g2_0018"])
def test_transceiver_lifecycle_migrations(transceiver_db, prior):
    with corrective_database(transceiver_db[0]) as (isolated, changes):
        template, revision = uuid4(), uuid4()
        values = {"template": template, "revision": revision}
        if prior:
            result = command("alembic", "upgrade", "g2_0017", changes=changes)
            assert result.returncode == 0, result.stderr
            execute(isolated, """
                INSERT INTO transceiver_templates (id, name, metadata_revision)
                VALUES (:template, 'Pre-C fixture', gen_random_uuid())
            """, **values)
            execute(isolated, """
                INSERT INTO transceiver_drafts (id, template_id, generation, check_id, port_type_id, port_structure_id,
                                                endpoint_id, module_port_type_id)
                SELECT gen_random_uuid(), :template, 1, gen_random_uuid(), id, structure_id, gen_random_uuid(),
                       (SELECT id FROM module_port_types WHERE active LIMIT 1)
                FROM port_types WHERE active AND medium = 'COPPER' LIMIT 1
            """, **values)
            execute(isolated, """
                INSERT INTO transceiver_revisions (id, template_id, number, port_type_id, port_structure_id,
                                                   endpoint_id, module_port_type_id)
                SELECT :revision, template_id, 1, port_type_id, port_structure_id, endpoint_id, module_port_type_id
                FROM transceiver_drafts WHERE template_id = :template
            """, **values)
            execute(isolated, "DELETE FROM transceiver_drafts WHERE template_id = :template", **values)
            execute(isolated, """
                INSERT INTO transceiver_drafts (id, template_id, source_revision_id, generation, port_type_id,
                                                port_structure_id, endpoint_id, module_port_type_id)
                SELECT gen_random_uuid(), template_id, id, 1, port_type_id, port_structure_id, endpoint_id, module_port_type_id
                FROM transceiver_revisions WHERE id = :revision
            """, **values)
            if prior == "g2_0018":
                result = command("alembic", "upgrade", prior, changes=changes)
                assert result.returncode == 0, result.stderr
            tables = ("transceiver_drafts", "transceiver_revisions")
            if prior == "g2_0018":
                tables += ("transceiver_templates",)
            before = catalog_snapshot(isolated, tables)
        result = command("alembic", "upgrade", "head", changes=changes)
        assert result.returncode == 0, result.stderr
        assert scalar(isolated, "SELECT version_num FROM alembic_version") == "g2_0019"
        result = command("alembic", "check", changes=changes)
        assert result.returncode == 0, result.stderr
        if prior:
            assert scalar(isolated, "SELECT active AND lifecycle_revision IS NOT NULL FROM transceiver_templates WHERE id = :template",
                          **values)
            assert catalog_snapshot(isolated, tables) == before
            assert scalar(isolated, "SELECT id FROM transceiver_template_identities WHERE id = :template", **values) == template
            execute(isolated, "DELETE FROM transceiver_templates WHERE id = :template", **values)
            assert scalar(isolated, "SELECT count(*) FROM transceiver_revisions WHERE id = :revision", **values) == 0
            assert scalar(isolated, "SELECT id FROM transceiver_template_identities WHERE id = :template", **values) == template
