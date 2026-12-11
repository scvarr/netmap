from concurrent.futures import ThreadPoolExecutor
from threading import Event
from time import monotonic, sleep
from uuid import uuid4

import pytest
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError

from app import workspace_assignments, workspace_port_types, workspaces
from app.auth_models import ADMIN_GROUP_ID
from test_local_auth import (
    LIBRARY, PORT_DATA, PORT_LIST, WORKSPACES, admin, assignment_command, assignment_revision, browser, command,
    corrective_database, execute, failing_audit, include, library_administrator, library_change, lifecycle_command,
    local_workspace_user, pytestmark, scalar, workspace_command,
)
from test_transceiver_seed import RJ45, assert_seed, migrate, template_id
from test_transceivers import (
    TEMPLATES, command_json, create_draft, engine, mount_type, outcome, spec, target, transceiver_db,
)


def workspace(client, name):
    created = workspace_command(client, name)
    assert created.json()["status"] == "applied", created.text
    return client.get(f"{WORKSPACES}/{created.json()['workspace_id']}").json()


def path(scope):
    return f"{WORKSPACES}/{scope['id']}/port-types"


def intent(scope, action="create", **fields):
    return {"operation_id": str(uuid4()), "confirmed": True, "action": action,
            "expected_lifecycle_revision": scope["lifecycle_revision"], **fields}


def submit(client, scope, payload):
    return client.post(path(scope) + "/operations", json=payload)


def receipt(client, scope, payload):
    return client.get(path(scope) + "/operations/" + payload["operation_id"])


def port_target(row):
    return {"id": row["id"], "expected_revision": row["revision"]}


def records(db, table, *new_columns):
    with db.connect() as conn:
        return conn.scalars(text(f"SELECT to_jsonb(t) - CAST(:new AS text[]) FROM {table} t ORDER BY t.id"),
                            {"new": list(new_columns)}).all()


def test_g2_0022_preserves_existing_workspaces_library_and_transceiver_links(transceiver_db):
    with corrective_database(transceiver_db[0]) as (db, env):
        migrate(env, "g2_0021")
        assert_seed(db)
        assert admin("bootstrap", changes=env) == "ready"
        scope, custom = uuid4(), uuid4()
        execute(db, """
            WITH new_workspace AS (
                INSERT INTO network_workspaces (id, name, active, metadata_revision, lifecycle_revision)
                VALUES (:scope, 'Existing workspace', true, gen_random_uuid(), gen_random_uuid()) RETURNING id
            ), new_map AS (
                INSERT INTO workspace_system_maps (workspace_id, id)
                SELECT id, gen_random_uuid() FROM new_workspace
            )
            INSERT INTO workspace_role_assignments (workspace_id, group_id, role, revision)
            SELECT id, :owner, 'owner', gen_random_uuid() FROM new_workspace
        """, scope=scope, owner=ADMIN_GROUP_ID)
        execute(db, """
            INSERT INTO port_types (id, name, color, medium, members, active, revision, description)
            VALUES (:custom, 'Existing optical', '#123456', 'FIBER', ARRAY['RX','TX'], true, gen_random_uuid(),
                    'Custom metadata')
        """, custom=custom)
        execute(db, """
            INSERT INTO transceiver_drafts (id, template_id, source_revision_id, generation, check_id,
                module_port_type_id, port_type_id, port_structure_id, endpoint_id)
            SELECT gen_random_uuid(), template_id, id, 3, gen_random_uuid(), module_port_type_id,
                   port_type_id, port_structure_id, endpoint_id
            FROM transceiver_revisions WHERE template_id = :template
        """, template=template_id(1))
        execute(db, "UPDATE port_types SET active = false, revision = gen_random_uuid() WHERE id IN (:custom, :rj45)",
                custom=custom, rj45=RJ45)
        tables = {
            "port_types": ("workspace_id", "shared"),
            "transceiver_drafts": ("port_type_shared",),
            "transceiver_revisions": ("port_type_shared",),
            "transceiver_templates": (),
            "network_workspaces": (),
            "security_audit": (),
        }
        before = {table: records(db, table) for table in tables}
        migrate(env, "head")
        assert scalar(db, "SELECT version_num FROM alembic_version") == "g2_0022"
        assert {table: records(db, table, *added) for table, added in tables.items()} == before
        assert scalar(db, "SELECT count(*) FROM port_types WHERE workspace_id IS NOT NULL OR NOT shared") == 0
        assert scalar(db, "SELECT port_type_shared FROM transceiver_drafts WHERE template_id = :id", id=template_id(1))
        checked = command("alembic", "check", changes=env)
        assert checked.returncode == 0, checked.stdout + checked.stderr


def test_catalogs_are_closed_in_lists_options_cards_and_common_transceivers(engine):
    with browser() as owner:
        library_administrator(owner)
        first = workspace(owner, "Ownership A")
        second = workspace(owner, "Ownership B")
        data = {"name": "RJ45", "color": "#112233", "medium": "COPPER", "members": ["1"]}
        shared = owner.get(TEMPLATES + "/selectors/port-types", params={"q": data["name"]}).json()["items"][0]
        assert shared["display_identifier"] is None
        assert owner.post(path(first) + "/query", json={}).json()["has_any"] is False
        a = outcome(submit(owner, first, intent(first, data=data)))["id"]
        assert owner.post(path(second) + "/query", json={}).json()["has_any"] is False
        b = outcome(submit(owner, second, intent(second, data=data)))["id"]
        assert len({a, b, shared["id"]}) == 3

        for endpoint, identifier in ((path(first), a), (path(second), b), (PORT_LIST, shared["id"])):
            page = owner.post(endpoint + "/query", json={"q": data["name"], "page": 99}).json()
            assert page["duplicate_names"] == [] and page["total"] == page["page"] == 1
            assert page["items"][0]["id"] == identifier and page["has_any"]
            options = owner.post(endpoint + "/options", json={"q": "RJ45", "column": "medium"}).json()
            assert options == {"values": ["COPPER"], "next_cursor": None}

        execute(engine, """
            INSERT INTO port_types (id, workspace_id, name, color, medium, members, active, revision)
            SELECT gen_random_uuid(), :first, 'Scope test ' || n, '#112233', 'FIBER', ARRAY['1','2'],
                   n > 1, gen_random_uuid() FROM generate_series(1, 26) n
        """, first=first["id"])
        execute(engine, """
            INSERT INTO port_types (id, workspace_id, name, color, medium, members, active, revision)
            VALUES (gen_random_uuid(), :second, 'Scope test 999', '#112233', 'COPPER', ARRAY['1'], true,
                    gen_random_uuid());
        """, second=second["id"])
        criteria = {"q": "Scope test", "filters": {"cardinality": include("2"), "medium": include("FIBER")}}
        page = owner.post(path(first) + "/query", json=criteria).json()
        assert [row["name"] for row in page["items"]] == [f"Scope test {i}" for i in range(1, 26)]
        assert page["total"] == 26 and page["size"] == 25
        page = owner.post(path(first) + "/query", json=criteria | {"page": 10}).json()
        assert page["page"] == 2 and [row["name"] for row in page["items"]] == ["Scope test 26"]
        assert owner.post(path(second) + "/query", json=criteria).json()["items"] == []
        assert owner.post(PORT_LIST + "/query", json=criteria).json()["items"] == []
        options = owner.post(path(first) + "/options", json=criteria | {"column": "state"}).json()
        assert options["values"] == ["archived", "active"]
        facet = owner.post(path(first) + "/options", json=criteria | {"column": "name"}).json()
        assert len(facet["values"]) == 25 and facet["next_cursor"]
        rest = owner.post(path(first) + "/options", json=criteria | {
            "column": "name", "after": facet["next_cursor"],
        }).json()
        assert len(rest["values"]) == 1 and rest["next_cursor"] is None

        row = owner.get(f"{path(first)}/{a}").json()
        outcome(submit(owner, first, intent(first, "create", data=data)))
        page = owner.post(path(first) + "/query", json={"q": "RJ45"}).json()
        assert page["total"] == 2 and page["duplicate_names"] == ["RJ45"]
        assert outcome(submit(owner, second, intent(second, "delete", **port_target(row))), "missing_target")["id"] is None
        assert outcome(library_change(owner, "edit", **port_target(row), data=data), "missing_target")["id"] is None
        for url in (f"{path(second)}/{a}", f"{path(second)}/{a}/dependencies", f"{PORT_LIST}/{a}",
                    f"{PORT_LIST}/{a}/transceiver-uses", f"{path(first)}/{shared['id']}"):
            assert owner.get(url).status_code == 404
        assert owner.get(f"{path(first)}/{a}/dependencies").json() == {"items": [], "next_cursor": None}
        assert owner.get(TEMPLATES + "/selectors/port-types", params={"q": data["name"]}).json()["items"] == [shared]
        facets = owner.post(TEMPLATES + "/options", json={"column": "port", "filters": {"port": include(a)}}).json()
        assert a not in facets["references"] and a not in facets["values"]
        template, draft = create_draft(owner, "Ownership validation")
        rejected = outcome(command_json(owner, "save_draft", **target(template, draft),
                                        data=spec(a, mount_type(owner))), "invalid_construction")
        assert "port_type_missing" in rejected["issues"]


def test_storage_enforces_owner_exact_shared_reference_and_null_rules(engine):
    with browser() as owner:
        library_administrator(owner)
        first, second = workspace(owner, "DB scope A"), workspace(owner, "DB scope B")
        local = outcome(submit(owner, first, intent(first, data=PORT_DATA)))["id"]
        structure = scalar(engine, "SELECT structure_id FROM port_types WHERE id = :id", id=local)
        template, draft = create_draft(owner, "DB ownership guards")
        mount = mount_type(owner)

    def reject(sqlstate, sql, **params):
        with pytest.raises(DBAPIError) as failed:
            execute(engine, sql, **params)
        assert failed.value.orig.sqlstate == sqlstate
        return failed.value.orig.diag.constraint_name

    insert = """
        INSERT INTO port_types (id, workspace_id, name, color, medium, members, active, revision)
        VALUES (gen_random_uuid(), :workspace, 'Invalid owner', '#112233', 'FIBER', ARRAY['1'], true, gen_random_uuid())
    """
    assert reject("23503", insert, workspace=uuid4()) == "fk_port_type_workspace"
    reject("22P02", insert, workspace="library")
    reject("428C9", insert.replace("id, workspace_id", "id, shared, workspace_id")
           .replace("gen_random_uuid(), :workspace", "gen_random_uuid(), NULL, :workspace"), workspace=first["id"])
    for port, workspace_id in ((local, second["id"]), (local, None), (RJ45, first["id"])):
        reject("23514", "UPDATE port_types SET workspace_id = :owner WHERE id = :id", id=port, owner=workspace_id)

    update = """
        UPDATE transceiver_drafts SET generation = generation + 1,
            port_type_id = :port, port_structure_id = :structure, endpoint_id = :endpoint WHERE id = :draft
    """
    for port, key in ((local, structure), (local, None), (None, structure), (RJ45, uuid4())):
        constraint = reject("23503", update, port=port, structure=key, endpoint=uuid4() if port else None,
                            draft=draft["id"])
        assert constraint == "fk_transceiver_draft_port_structure"
    reject("428C9", "UPDATE transceiver_drafts SET port_type_shared = NULL WHERE id = :id", id=draft["id"])

    # Isolate the revision FK from the independent publication-candidate trigger.
    # Roll back the trigger change in the outer transaction.
    with engine.connect() as conn, conn.begin() as transaction:
        conn.execute(text("ALTER TABLE transceiver_revisions DISABLE TRIGGER guard_transceiver_publication"))
        with pytest.raises(DBAPIError) as failed, conn.begin_nested():
            conn.execute(text("""
                INSERT INTO transceiver_revisions (id, template_id, number, port_type_id, port_structure_id,
                                                  endpoint_id, module_port_type_id, fiber_type)
                VALUES (gen_random_uuid(), :template, 1, :port, :structure, gen_random_uuid(), :mount, 'SM')
            """), {"template": template, "port": local, "structure": structure, "mount": mount})
        assert failed.value.orig.sqlstate == "23503"
        assert failed.value.orig.diag.constraint_name == "fk_transceiver_revision_port_structure"
        transaction.rollback()
    reject("23503", "UPDATE port_types SET members = ARRAY['A', 'B'] WHERE id = :port", port=RJ45)
    reject("23503", "DELETE FROM port_types WHERE id = :port", port=RJ45)
    reject("23514", "UPDATE transceiver_revisions SET notes = 'changed' WHERE template_id = :id", id=template_id(1))


def test_workspace_roles_are_independent_and_archive_blocks_new_writes(engine):
    with browser() as owner, browser("127.0.0.2") as member, browser("127.0.0.3") as librarian:
        library_administrator(owner)
        participant = local_workspace_user(owner, member, "port-type-reader-editor")
        library_user = local_workspace_user(owner, librarian, "port-type-library-admin")
        assert library_change(owner, "assign", group_id=library_user["group_id"], expected_revision=None,
                              role="administrator").json()["status"] == "applied"
        assert librarian.get(LIBRARY + "/authority").json() == "administrator"
        scope = workspace(owner, "Role matrix")
        created = intent(scope, data=PORT_DATA)
        identifier = outcome(submit(owner, scope, created))["id"]
        row_url = f"{path(scope)}/{identifier}"
        row = owner.get(row_url).json()
        for outsider in (member, librarian):
            assert outsider.post(path(scope) + "/query", json={}).status_code == 404
            assert outsider.get(row_url).status_code == 404
            assert submit(outsider, scope, intent(scope, data=PORT_DATA)).status_code == 404

        assert assignment_command(owner, scope["id"], participant["group_id"], "reader").json()["status"] == "applied"
        assert member.get(row_url).json() == row
        assert member.get(row_url + "/dependencies").json()["items"] == []
        assert member.post(path(scope) + "/query", json={"q": PORT_DATA["name"]}).json()["total"] == 1
        assert member.post(path(scope) + "/options", json={"column": "medium"}).json()["values"] == ["FIBER"]
        assert outcome(receipt(member, scope, created), "unknown")
        for action in ("create", "edit", "archive", "restore", "delete"):
            fields = {} if action == "create" else port_target(row)
            if action in ("create", "edit"):
                fields["data"] = PORT_DATA
            assert submit(member, scope, intent(scope, action, **fields)).status_code == 403

        group = participant["group_id"]
        current = assignment_revision(owner, scope["id"], group)
        assert assignment_command(owner, scope["id"], group, "editor", current).json()["status"] == "applied"
        assert member.get(LIBRARY + "/authority").json() is None
        editor_intent = intent(scope, data=PORT_DATA)
        assert outcome(submit(member, scope, editor_intent))["id"] != identifier
        edited = PORT_DATA | {"description": "Workspace editor"}
        outcome(submit(member, scope, intent(scope, "edit", **port_target(row), data=edited)))
        row = owner.get(row_url).json()
        outcome(submit(member, scope, intent(scope, "archive", **port_target(row))))
        row = owner.get(row_url).json()
        assert row["active"] is False
        outcome(submit(member, scope, intent(scope, "restore", **port_target(row))))
        row = owner.get(row_url).json()
        assert row["active"] is True
        assert submit(member, scope, intent(scope, "delete", **port_target(row))).status_code == 403

        assert lifecycle_command(owner, scope["id"], "archive", scope["lifecycle_revision"]).json()["status"] == "applied"
        scope = owner.get(f"{WORKSPACES}/{scope['id']}").json()
        assert member.get(row_url).json() == row
        assert outcome(receipt(member, scope, editor_intent)) == outcome(submit(member, scope, editor_intent))
        for action in ("create", "edit", "archive", "restore", "delete"):
            fields = {} if action == "create" else port_target(row)
            if action in ("create", "edit"):
                fields["data"] = PORT_DATA
            response = submit(owner, scope, intent(scope, action, **fields))
            assert response.status_code == 403 and response.json()["code"] == "workspace_write_denied"

        current = assignment_revision(owner, scope["id"], group)
        assert assignment_command(owner, scope["id"], group, "reader", current).json()["status"] == "applied"
        assert outcome(receipt(member, scope, editor_intent), "unknown")
        assert submit(member, scope, editor_intent).status_code == 403
        current = assignment_revision(owner, scope["id"], group)
        assert assignment_command(owner, scope["id"], group, None, current).json()["status"] == "applied"
        assert receipt(member, scope, editor_intent).status_code == 404


def test_intent_conflicts_atomic_audit_and_recovery_after_delete(engine):
    with browser() as owner:
        library_administrator(owner)
        workspace_operation = uuid4()
        created = workspace_command(owner, "Receipts A", operation=workspace_operation).json()
        first = owner.get(f"{WORKSPACES}/{created['workspace_id']}").json()
        second = workspace(owner, "Receipts B")
        library_operation = uuid4()
        shared = outcome(library_change(owner, "create", operation=library_operation, data=PORT_DATA))
        create = intent(first, data=PORT_DATA)
        result = outcome(submit(owner, first, create))
        assert outcome(submit(owner, first, create)) == result
        assert submit(owner, first, create | {"data": PORT_DATA | {"color": "#112233"}}).status_code == 409
        assert submit(owner, second, create | {"expected_lifecycle_revision": second["lifecycle_revision"]}).status_code == 409
        assert outcome(receipt(owner, second, create), "unknown")
        assert library_change(owner, "create", operation=create["operation_id"], data=PORT_DATA).status_code == 409
        for used in (workspace_operation, library_operation):
            assert submit(owner, first, create | {"operation_id": str(used)}).status_code == 409
        assert owner.get(f"{WORKSPACES}/operations/{workspace_operation}").json() == created
        assert outcome(owner.get(f"{LIBRARY}/operations/{library_operation}")) == shared
        assert owner.get(f"{WORKSPACES}/operations/{create['operation_id']}").json()["status"] == "unknown"
        assert outcome(owner.get(f"{LIBRARY}/operations/{create['operation_id']}"), "unknown")

        row_path = f"{path(first)}/{result['id']}"
        row = owner.get(row_path).json()
        bad_revision = intent(first, "edit", id=row["id"], expected_revision=str(uuid4()), data=PORT_DATA)
        assert outcome(submit(owner, first, bad_revision), "revision_conflict") == outcome(
            receipt(owner, first, bad_revision), "revision_conflict",
        )
        mismatch = intent(first, data=PORT_DATA) | {"expected_lifecycle_revision": str(uuid4())}
        assert outcome(submit(owner, first, mismatch), "lifecycle_conflict") == outcome(
            receipt(owner, first, mismatch), "lifecycle_conflict",
        )
        assert submit(owner, first, intent(first, data=PORT_DATA | {"workspace_id": second["id"]})).status_code == 422
        assert submit(owner, first, create | {"confirmed": False}).status_code == 422
        delete = intent(first, "delete", **port_target(row))
        with failing_audit(engine, "workspace_port_type"):
            assert submit(owner, first, delete).status_code == 503
        assert owner.get(row_path).json() == row
        assert outcome(receipt(owner, first, delete), "unknown")
        deleted = outcome(submit(owner, first, delete))
        assert owner.get(row_path).status_code == 404
        assert outcome(receipt(owner, first, delete)) == outcome(submit(owner, first, delete)) == deleted
        assert outcome(receipt(owner, first, create)) == result
        audit = scalar(engine, "SELECT workspace_change FROM security_audit WHERE workspace_operation_id = :id",
                       id=delete["operation_id"])
        assert audit["before"] == row and audit["after"] is None and audit["outcome"] == deleted
        assert audit["intent"] == {"workspace_id": first["id"], **{
            key: value for key, value in delete.items() if key != "operation_id"
        }}


def assert_database_wait(engine, waiting_pid, blocker_pid):
    deadline = monotonic() + 5
    with engine.connect() as conn:
        while monotonic() < deadline:
            blocked = conn.execute(text("SELECT :blocker = ANY(pg_blocking_pids(:waiting))"),
                                   {"blocker": blocker_pid, "waiting": waiting_pid}).scalar_one()
            if blocked:
                return
            sleep(0.01)
    pytest.fail("The competing request did not wait for the expected PostgreSQL transaction")


@pytest.mark.parametrize("transition", ["archive", "revoke", "archive-restore", "duplicate"])
def test_concurrent_intents_follow_workspace_and_access_lock_order(engine, monkeypatch, transition):
    with browser() as owner, browser("127.0.0.2") as editor:
        library_administrator(owner)
        editor_user = local_workspace_user(owner, editor, f"port-type-race-{transition}")
        scope = workspace(owner, "PortType race " + transition)
        group = editor_user["group_id"]
        assert assignment_command(owner, scope["id"], group, "editor").json()["status"] == "applied"
        revision = assignment_revision(owner, scope["id"], group)
        payload = intent(scope, data=PORT_DATA)
        entered, release, waiting = Event(), Event(), Event()
        pids = {}
        actor_original = workspace_port_types.context_actor

        def capture_actor(db, request, **options):
            if entered.is_set():
                pids["waiting"] = db.scalar(text("SELECT pg_backend_pid()"))
                waiting.set()
            return actor_original(db, request, **options)

        def hold(db):
            pids["blocker"] = db.scalar(text("SELECT pg_backend_pid()"))
            entered.set()
            assert release.wait(10)

        with ThreadPoolExecutor(max_workers=2) as pool:
            if transition == "archive-restore":
                actual_guard = workspace_port_types.require_engineering_write

                def hold_old_intent(db, *args):
                    hold(db)
                    return actual_guard(db, *args)

                monkeypatch.setattr(workspace_port_types, "require_engineering_write", hold_old_intent)
                pending = pool.submit(submit, editor, scope, payload)
                try:
                    assert entered.wait(5)
                    archived = lifecycle_command(owner, scope["id"], "archive", scope["lifecycle_revision"])
                    assert archived.json()["status"] == "applied"
                    current = owner.get(f"{WORKSPACES}/{scope['id']}").json()
                    assert lifecycle_command(owner, scope["id"], "restore", current["lifecycle_revision"]).json()[
                        "status"
                    ] == "applied"
                finally:
                    release.set()
                assert outcome(pending.result(), "lifecycle_conflict") == outcome(
                    receipt(editor, scope, payload), "lifecycle_conflict",
                )
            else:
                monkeypatch.setattr(workspace_port_types, "context_actor", capture_actor)
                if transition == "archive":
                    get_workspace = workspaces.get_workspace

                    def hold_archive(db, *args, **options):
                        result = get_workspace(db, *args, **options)
                        if options.get("write") == "lifecycle":
                            hold(db)
                        return result

                    monkeypatch.setattr(workspaces, "get_workspace", hold_archive)
                    first = pool.submit(lifecycle_command, owner, scope["id"], "archive", scope["lifecycle_revision"])
                elif transition == "revoke":
                    change_assignment = workspace_assignments.apply_assignment

                    def hold_revoke(db, *args):
                        result = change_assignment(db, *args)
                        hold(db)
                        return result

                    monkeypatch.setattr(workspace_assignments, "apply_assignment", hold_revoke)
                    first = pool.submit(assignment_command, owner, scope["id"], group, None, revision)
                else:
                    apply = workspace_port_types.apply_port_change

                    def hold_first_intent(db, *args, **options):
                        result = apply(db, *args, **options)
                        hold(db)
                        return result

                    monkeypatch.setattr(workspace_port_types, "apply_port_change", hold_first_intent)
                    first = pool.submit(submit, editor, scope, payload)
                try:
                    assert entered.wait(5)
                    pending = pool.submit(submit, editor, scope, payload)
                    assert waiting.wait(5)
                    assert_database_wait(engine, pids["waiting"], pids["blocker"])
                finally:
                    release.set()
                assert first.result().json()["status"] == "applied"
                if transition == "duplicate":
                    assert outcome(pending.result()) == outcome(first.result()) == outcome(receipt(editor, scope, payload))
                else:
                    assert pending.result().status_code == (403 if transition == "archive" else 404)

        rows = scalar(engine, "SELECT count(*) FROM port_types WHERE workspace_id = :scope", scope=scope["id"])
        events = scalar(engine, "SELECT count(*) FROM security_audit WHERE workspace_operation_id = :id",
                        id=payload["operation_id"])
        assert rows == int(transition == "duplicate")
        assert events == int(transition in ("duplicate", "archive-restore"))
