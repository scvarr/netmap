import json
from concurrent.futures import ThreadPoolExecutor
from threading import Event
from uuid import uuid4

import pytest
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError

from app import workspace_assignments, workspace_catalog_operations, workspace_catalogs, workspaces
from app.auth_models import ADMIN_ID
from test_local_auth import (
    LIBRARY, PORT_DATA, WORKSPACES, admin, assign_library, assignment_command, assignment_revision, browser, command,
    corrective_database, execute, failing_audit, include, library_administrator, library_change, lifecycle_command,
    local_workspace_user, mount_change, pytestmark, scalar,
)
from test_transceiver_seed import RJ45, SFP, assert_seed, migrate, template_id
from test_transceivers import (
    TEMPLATES, check, command_json, create_draft, engine, outcome, read, save, target, transceiver_db,
)
from test_workspace_port_types import assert_database_wait, intent, port_target, records, workspace

CATALOGS = {
    "module-port-types": ("module_port_types", "module_port_type"),
    "module-bay-types": ("module_bay_types", "module_bay_type"),
    "location-types": ("location_types", "location_type"),
    "manufacturers": ("manufacturers", "manufacturer"),
}


def catalog_path(scope, catalog):
    return f"{WORKSPACES}/{scope['id']}/{catalog}"


def data_for(catalog, name="Independent catalog record"):
    data = {"name": name, "description": "Catalog description"}
    if catalog != "manufacturers":
        data["color"] = "#112233"
    if catalog == "port-types":
        data |= {"medium": "FIBER", "members": ["A"]}
    return data


def submit(client, scope, catalog, payload):
    return client.post(catalog_path(scope, catalog) + "/operations", json=payload)


def receipt(client, scope, catalog, payload):
    return client.get(catalog_path(scope, catalog) + "/operations/" + payload["operation_id"])


def read_definition(client, endpoint, identifier):
    response = client.get(f"{endpoint}/{identifier}")
    assert response.status_code == 200, response.text
    return response.json()


def test_g2_0023_preserves_catalogs_links_and_recorded_port_type_intent(transceiver_db, monkeypatch):
    with corrective_database(transceiver_db[0]) as (db, env):
        migrate(env, "g2_0022")
        assert_seed(db)
        assert admin("bootstrap", changes=env) == "ready"
        monkeypatch.setenv("POSTGRES_DB", env["POSTGRES_DB"])
        added = {
            "port_types": (),
            "module_port_types": ("workspace_id", "shared"),
            "module_bay_types": ("workspace_id",),
            "location_types": ("workspace_id",),
            "manufacturers": ("workspace_id", "shared"),
            "transceiver_templates": ("manufacturer_shared",),
            "transceiver_drafts": ("module_port_type_shared",),
            "transceiver_revisions": ("module_port_type_shared",),
            "network_workspaces": (),
            "security_audit": (),
        }
        with browser() as owner:
            library_administrator(owner)
            scope = workspace(owner, "Existing Workspace at g2_0022")
            data = PORT_DATA | {"color": PORT_DATA["color"].upper(), "description": "Pre-migration PortType"}
            original = intent(scope, data=data)
            definition, revision = uuid4(), uuid4()
            stored = {"status": "applied", "id": str(definition), "action": "create"}
            # The frozen R02-04.1A record contains the category outside the confirmed intent.
            audit = {
                "scope": "workspace", "catalog": "port-types", "before": None, "outcome": stored,
                "intent": {"workspace_id": scope["id"], **{
                    key: value for key, value in original.items() if key != "operation_id"
                }},
                "after": data | {"id": str(definition), "revision": str(revision), "active": True,
                                 "cardinality": len(data["members"])},
            }
            execute(db, """
                INSERT INTO port_types (id, workspace_id, name, color, medium, members, description, active, revision)
                VALUES (:id, :scope, :name, :color, :medium, :members, :description, true, :revision)
            """, id=definition, scope=scope["id"], revision=revision, **data)
            execute(db, """
                INSERT INTO security_audit (id, at, kind, actor_id, subject_id, workspace_operation_id, workspace_change)
                VALUES (gen_random_uuid(), now(), 'workspace_port_type', :actor, :scope, :operation, CAST(:audit AS jsonb))
            """, actor=ADMIN_ID, scope=scope["id"], operation=original["operation_id"], audit=json.dumps(audit))

            for catalog, (table, _) in CATALOGS.items():
                facts = data_for(catalog, "Existing archived definition")
                columns = ", ".join(facts)
                values = ", ".join(f":{field}" for field in facts)
                execute(db, f"""
                    INSERT INTO {table} (id, active, revision, {columns})
                    VALUES (gen_random_uuid(), false, gen_random_uuid(), {values})
                """, **facts)
            execute(db, """
                INSERT INTO transceiver_drafts (id, template_id, source_revision_id, generation, check_id,
                    module_port_type_id, port_type_id, port_structure_id, endpoint_id)
                SELECT gen_random_uuid(), template_id, id, 3, gen_random_uuid(), module_port_type_id,
                       port_type_id, port_structure_id, endpoint_id
                FROM transceiver_revisions WHERE template_id = :template
            """, template=template_id(1))
            execute(db, "UPDATE module_port_types SET active = false WHERE id = :mount", mount=SFP)
            execute(db, """
                UPDATE manufacturers SET active = false WHERE id IN
                    (SELECT manufacturer_id FROM transceiver_templates WHERE id = :template)
            """, template=template_id(1))
            before = {table: records(db, table) for table in added}
            migrate(env, "head")
            assert scalar(db, "SELECT version_num FROM alembic_version") == "g2_0023"
            assert {table: records(db, table, *columns) for table, columns in added.items()} == before
            for catalog in CATALOGS:
                page = owner.post(catalog_path(scope, catalog) + "/query", json={}).json()
                assert page["items"] == [] and page["has_any"] is False
            assert outcome(receipt(owner, scope, "port-types", original)) == stored
            assert outcome(submit(owner, scope, "port-types", original)) == stored
            assert read_definition(owner, catalog_path(scope, "port-types"), definition) == audit["after"]
            rejected = submit(owner, scope, "module-port-types", original | {"data": data_for("module-port-types")})
            assert rejected.status_code == 409
            assert scalar(db, "SELECT count(*) FROM security_audit WHERE workspace_operation_id = :op",
                          op=original["operation_id"]) == 1
            assert scalar(db, "SELECT workspace_change FROM security_audit WHERE workspace_operation_id = :op",
                          op=original["operation_id"]) == audit
            transceiver = read(owner, template_id(1))
            assert not transceiver["manufacturer"]["active"]
            assert not transceiver["definitions"]["mounts"][SFP]["active"]
        result = command("alembic", "check", changes=env)
        assert result.returncode == 0, result.stdout + result.stderr


@pytest.mark.parametrize("catalog", CATALOGS)
def test_catalog_isolates_reads_writes_and_all_page_facts(engine, catalog):
    with browser() as owner:
        library_administrator(owner)
        first, second = workspace(owner, "Catalog owner A"), workspace(owner, "Catalog owner B")
        a, b = (catalog_path(scope, catalog) for scope in (first, second))
        shared = f"{LIBRARY}/{catalog}"
        data = data_for(catalog, f"Independent {catalog} 2")
        scope_only = f"Independent {catalog} 900"
        assert owner.post(a + "/query", json={}).json()["has_any"] is False
        assert owner.post(b + "/query", json={}).json()["has_any"] is False
        shared_id = outcome(mount_change(owner, catalog, "create", data=data))["id"]
        a_id = outcome(submit(owner, first, catalog, intent(first, data=data)))["id"]
        b_id = outcome(submit(owner, second, catalog, intent(second, data=data)))["id"]
        assert len({a_id, b_id, shared_id}) == 3

        for endpoint, identifier in ((a, a_id), (b, b_id), (shared, shared_id)):
            page = owner.post(endpoint + "/query", json={"q": data["name"], "page": 99}).json()
            assert page["total"] == page["page"] == 1 and page["has_any"]
            assert page["duplicate_names"] == [] and [row["id"] for row in page["items"]] == [identifier]
            row = read_definition(owner, endpoint, identifier)
            assert ("color" in row) is (catalog != "manufacturers")
            assert row.get("display_identifier") is None

        duplicate = outcome(submit(owner, first, catalog, intent(first, data=data)))["id"]
        duplicate_row = read_definition(owner, a, duplicate)
        outcome(submit(owner, first, catalog, intent(first, "archive", **port_target(duplicate_row))))
        row = read_definition(owner, a, a_id)
        if catalog in ("location-types", "manufacturers"):
            assert row["display_identifier"] == a_id[:8]
        assert owner.post(a + "/query", json={"q": data["name"]}).json()["duplicate_names"] == [data["name"]]
        for endpoint in (b, shared):
            assert owner.post(endpoint + "/query", json={"q": data["name"]}).json()["duplicate_names"] == []

        table, _ = CATALOGS[catalog]
        column, value = ("", "") if catalog == "manufacturers" else (", color", ", '#112233'")
        execute(engine, f"""
            INSERT INTO {table} (id, workspace_id, name, active, revision{column})
            SELECT gen_random_uuid(), :workspace, :prefix || n, true, gen_random_uuid(){value}
            FROM generate_series(3, 27) n
        """, workspace=first["id"], prefix=f"Independent {catalog} ")
        outcome(submit(owner, second, catalog, intent(second, data=data_for(catalog, scope_only))))
        query = {"q": f"Independent {catalog}", "filters": {"state": include("active")}}
        page = owner.post(a + "/query", json=query).json()
        assert page["total"] == 26 and page["size"] == 25
        assert [row["name"] for row in page["items"]] == [f"Independent {catalog} {n}" for n in range(2, 27)]
        page = owner.post(a + "/query", json=query | {"page": 99}).json()
        assert page["page"] == 2 and [row["name"] for row in page["items"]] == [f"Independent {catalog} 27"]
        reversed_page = owner.post(a + "/query", json=query | {"direction": "desc"}).json()
        assert reversed_page["items"][0]["name"] == f"Independent {catalog} 27"
        facets = owner.post(a + "/options", json=query | {"column": "name"}).json()
        assert len(facets["values"]) == 25 and scope_only not in facets["values"]
        next_page = owner.post(a + "/options", json=query | {"column": "name", "after": facets["next_cursor"]}).json()
        assert len(next_page["values"]) == 1 and next_page["next_cursor"] is None
        assert owner.post(b + "/options", json=query | {"column": "name"}).json()["values"] == [
            data["name"], scope_only,
        ]
        assert owner.post(shared + "/options", json=query | {"column": "name"}).json()["values"] == [data["name"]]
        assert owner.post(a + "/options", json={"column": "state", "filters": {
            "name": include(data["name"]),
        }}).json()["values"] == ["archived", "active"]
        for endpoint, identifier in ((a, b_id), (a, shared_id), (b, a_id), (shared, a_id)):
            assert owner.get(f"{endpoint}/{identifier}").status_code == 404
            if endpoint != shared:
                assert owner.get(f"{endpoint}/{identifier}/dependencies").status_code == 404
        assert owner.get(f"{a}/{a_id}/dependencies").json() == {"items": [], "next_cursor": None}
        assert outcome(submit(owner, second, catalog, intent(second, "delete", **port_target(row))),
                       "missing_target")["id"] is None
        assert outcome(mount_change(owner, catalog, "edit", **port_target(row), data=data),
                       "missing_target")["id"] is None
        assert read_definition(owner, a, a_id) == row


@pytest.mark.parametrize("catalog", CATALOGS)
def test_catalog_roles_lifecycle_and_receipts(engine, catalog):
    with browser() as owner, browser("127.0.0.2") as member, browser("127.0.0.3") as librarian:
        library_administrator(owner)
        participant = local_workspace_user(owner, member, f"catalog-member-{catalog}")
        library_user = local_workspace_user(owner, librarian, f"catalog-librarian-{catalog}")
        outcome(assign_library(owner, library_user["group_id"], "administrator"))
        assert librarian.get(LIBRARY + "/authority").json() == "administrator"
        scope = workspace(owner, "Catalog authorization")
        endpoint = catalog_path(scope, catalog)
        data = data_for(catalog)
        create = intent(scope, data=data)
        identifier = outcome(submit(owner, scope, catalog, create))["id"]
        row_url = f"{endpoint}/{identifier}"
        row = read_definition(owner, endpoint, identifier)
        for outsider in (member, librarian):
            assert outsider.post(endpoint + "/query", json={}).status_code == 404
            assert outsider.get(row_url).status_code == 404
            assert submit(outsider, scope, catalog, create).status_code == 404

        group = participant["group_id"]
        outcome(assignment_command(owner, scope["id"], group, "reader"))
        assert member.get(row_url).json() == row
        assert member.get(row_url + "/dependencies").json() == {"items": [], "next_cursor": None}
        assert member.post(endpoint + "/query", json={"q": data["name"]}).json()["total"] == 1
        assert member.post(endpoint + "/options", json={"column": "name"}).json()["values"] == [data["name"]]
        assert outcome(receipt(member, scope, catalog, create), "unknown")
        for action in ("create", "edit", "archive", "restore", "delete"):
            fields = {} if action == "create" else port_target(row)
            if action in ("create", "edit"):
                fields["data"] = data
            assert submit(member, scope, catalog, intent(scope, action, **fields)).status_code == 403

        revision = assignment_revision(owner, scope["id"], group)
        outcome(assignment_command(owner, scope["id"], group, "editor", revision))
        assert member.get(LIBRARY + "/authority").json() is None
        editor_intent = intent(scope, data=data)
        editor_result = outcome(submit(member, scope, catalog, editor_intent))
        assert editor_result["id"] != identifier
        edit = intent(scope, "edit", **port_target(row), data=data | {"description": "Edited"})
        edited = outcome(submit(member, scope, catalog, edit))
        assert outcome(submit(member, scope, catalog, edit)) == edited
        assert submit(member, scope, catalog, edit | {"data": data}).status_code == 409
        assert submit(member, scope, catalog, intent(
            scope, "archive", **port_target(row), operation_id=edit["operation_id"],
        )).status_code == 409
        stale = intent(scope, "edit", **port_target(row), data=data)
        assert outcome(submit(member, scope, catalog, stale), "revision_conflict") == outcome(
            receipt(member, scope, catalog, stale), "revision_conflict",
        )
        row = read_definition(owner, endpoint, identifier)
        assert row["description"] == "Edited"
        outcome(submit(member, scope, catalog, intent(scope, "archive", **port_target(row))))
        row = read_definition(owner, endpoint, identifier)
        assert row["active"] is False
        outcome(submit(member, scope, catalog, intent(scope, "restore", **port_target(row))))
        row = read_definition(owner, endpoint, identifier)
        assert row["active"] is True
        delete = intent(scope, "delete", **port_target(row))
        assert submit(member, scope, catalog, delete).status_code == 403
        stale_lifecycle = intent(scope, data=data)
        outcome(lifecycle_command(owner, scope["id"], "archive", scope["lifecycle_revision"]))
        archived = owner.get(f"{WORKSPACES}/{scope['id']}").json()
        assert member.get(row_url).json() == row
        assert outcome(receipt(member, scope, catalog, editor_intent)) == editor_result
        assert outcome(submit(member, scope, catalog, editor_intent)) == editor_result
        for action in ("create", "edit", "archive", "restore", "delete"):
            fields = {} if action == "create" else port_target(row)
            if action in ("create", "edit"):
                fields["data"] = data
            denied = submit(owner, archived, catalog, intent(archived, action, **fields))
            assert denied.status_code == 403 and denied.json()["code"] == "workspace_write_denied"
        outcome(lifecycle_command(owner, scope["id"], "restore", archived["lifecycle_revision"]))
        assert outcome(submit(member, scope, catalog, stale_lifecycle), "lifecycle_conflict") == outcome(
            receipt(member, scope, catalog, stale_lifecycle), "lifecycle_conflict",
        )
        scope = owner.get(f"{WORKSPACES}/{scope['id']}").json()
        delete = intent(scope, "delete", **port_target(row))
        if catalog == "manufacturers":
            with failing_audit(engine, "workspace_catalog"):
                assert submit(owner, scope, catalog, delete).status_code == 503
            assert read_definition(owner, endpoint, identifier) == row
            assert outcome(receipt(owner, scope, catalog, delete), "unknown")
        deleted = outcome(submit(owner, scope, catalog, delete))
        assert owner.get(row_url).status_code == 404
        outcome(lifecycle_command(owner, scope["id"], "archive", scope["lifecycle_revision"]))
        assert outcome(receipt(owner, scope, catalog, delete)) == outcome(submit(owner, scope, catalog, delete)) == deleted
        assert outcome(receipt(owner, scope, catalog, create))["id"] == identifier
        audit = scalar(engine, "SELECT workspace_change FROM security_audit WHERE workspace_operation_id = :id",
                       id=delete["operation_id"])
        assert audit["catalog"] == catalog and audit["scope"] == "workspace"
        assert audit["before"]["id"] == identifier and audit["after"] is None and audit["outcome"] == deleted
        assert audit["intent"] == {"workspace_id": scope["id"], **{
            key: value for key, value in delete.items() if key != "operation_id"
        }}
        revision = assignment_revision(owner, scope["id"], group)
        outcome(assignment_command(owner, scope["id"], group, "reader", revision))
        assert outcome(receipt(member, scope, catalog, editor_intent), "unknown")
        assert submit(member, scope, catalog, editor_intent).status_code == 403
        revision = assignment_revision(owner, scope["id"], group)
        outcome(assignment_command(owner, scope["id"], group, None, revision))
        assert receipt(member, scope, catalog, editor_intent).status_code == 404


def test_intent_id_is_shared_across_local_categories_and_the_library(engine):
    with browser() as owner:
        library_administrator(owner)
        scope = workspace(owner, "Catalog intent scope")
        other = workspace(owner, "Other intent scope")
        categories = ("port-types", *CATALOGS)
        for category in categories:
            data = data_for(category)
            original = intent(scope, data=data)
            first = outcome(submit(owner, scope, category, original))
            for other_category in categories:
                if other_category == category:
                    continue
                assert outcome(receipt(owner, scope, other_category, original), "unknown")
                rejected = submit(owner, scope, other_category, original | {"data": data_for(other_category)})
                assert rejected.status_code == 409 and rejected.json()["code"] == "intent_conflict"
            assert outcome(receipt(owner, other, category, original), "unknown")
            rejected = submit(owner, other, category, original | {
                "expected_lifecycle_revision": other["lifecycle_revision"],
            })
            assert rejected.status_code == 409
            assert outcome(receipt(owner, scope, category, original)) == first
            assert owner.get(f"{WORKSPACES}/operations/{original['operation_id']}").json()["status"] == "unknown"
            assert outcome(owner.get(f"{LIBRARY}/operations/{original['operation_id']}"), "unknown")
            assert scalar(engine, "SELECT count(*) FROM security_audit WHERE workspace_operation_id = :id",
                          id=original["operation_id"]) == 1

            def submit_library(operation):
                if category == "port-types":
                    return library_change(owner, "create", operation=operation, data=data)
                return mount_change(owner, category, "create", operation=operation, data=data)

            assert submit_library(original["operation_id"]).status_code == 409
            library_first = intent(scope, data=data)
            shared = outcome(submit_library(library_first["operation_id"]))
            assert submit(owner, scope, category, library_first).status_code == 409
            assert outcome(owner.get(f"{LIBRARY}/operations/{library_first['operation_id']}")) == shared


def reject_sql(engine, sqlstate, sql, **params):
    with pytest.raises(DBAPIError) as failed:
        execute(engine, sql, **params)
    assert failed.value.orig.sqlstate == sqlstate
    return failed.value.orig.diag.constraint_name


def test_catalog_owner_and_shared_foreign_keys_are_enforced_by_postgres(engine):
    with browser() as owner:
        library_administrator(owner)
        first, second = workspace(owner, "DB catalog owner A"), workspace(owner, "DB catalog owner B")
        identifiers = {}
        for catalog, (table, name) in CATALOGS.items():
            data = data_for(catalog)
            shared = outcome(mount_change(owner, catalog, "create", data=data))["id"]
            local = outcome(submit(owner, first, catalog, intent(first, data=data)))["id"]
            identifiers[catalog] = (shared, local)
            columns = ", ".join(data)
            values = ", ".join(f":{field}" for field in data)
            assert reject_sql(engine, "23503", f"""
                INSERT INTO {table} (id, workspace_id, active, revision, {columns})
                VALUES (gen_random_uuid(), :workspace, true, gen_random_uuid(), {values})
            """, workspace=uuid4(), **data) == f"fk_{name}_workspace"
            for record, new_owner in ((shared, first["id"]), (local, None), (local, second["id"])):
                reject_sql(engine, "23514", f"UPDATE {table} SET workspace_id = :owner WHERE id = :id",
                           owner=new_owner, id=record)

        shared_mount, local_mount = identifiers["module-port-types"]
        shared_maker, local_maker = identifiers["manufacturers"]
        template, draft = create_draft(owner, "Direct owner guard")
        assert read(owner, template)["manufacturer"] is None
        assert scalar(engine, "SELECT manufacturer_shared FROM transceiver_templates WHERE id = :id",
                      id=template) is None
        assert scalar(engine, "SELECT module_port_type_shared FROM transceiver_drafts WHERE id = :id",
                      id=draft["id"]) is None

        draft_mount = """
            UPDATE transceiver_drafts SET generation = generation + 1, check_id = NULL, module_port_type_id = :mount
            WHERE id = :id
        """
        template_maker = "UPDATE transceiver_templates SET manufacturer_id = :maker WHERE id = :id"
        assert reject_sql(engine, "23503", draft_mount, mount=local_mount,
                          id=draft["id"]) == "fk_transceiver_draft_module_port_type"
        assert reject_sql(engine, "23503", template_maker, maker=local_maker,
                          id=template) == "fk_transceiver_template_manufacturer"
        for table, field, identifier in (
            ("module_port_types", "shared", local_mount), ("manufacturers", "shared", local_maker),
            ("transceiver_drafts", "module_port_type_shared", draft["id"]),
            ("transceiver_templates", "manufacturer_shared", template),
        ):
            reject_sql(engine, "428C9", f"UPDATE {table} SET {field} = NULL WHERE id = :id", id=identifier)

        # Isolate the publication FK from the independent publication-candidate guard.
        with engine.connect() as conn, conn.begin() as transaction:
            conn.execute(text("ALTER TABLE transceiver_revisions DISABLE TRIGGER guard_transceiver_publication"))
            with pytest.raises(DBAPIError) as failed, conn.begin_nested():
                conn.execute(text("""
                    INSERT INTO transceiver_revisions (id, template_id, number, port_type_id, port_structure_id,
                                                       endpoint_id, module_port_type_id)
                    SELECT gen_random_uuid(), :template, 1, id, structure_id, gen_random_uuid(), :mount
                    FROM port_types WHERE id = :port
                """), {"template": template, "mount": local_mount, "port": RJ45})
            assert failed.value.orig.sqlstate == "23503"
            assert failed.value.orig.diag.constraint_name == "fk_transceiver_revision_module_port_type"
            transaction.rollback()

        # Valid common references still restrict deletion. Clearing either optional link remains valid.
        execute(engine, draft_mount, mount=shared_mount, id=draft["id"])
        execute(engine, template_maker, maker=shared_maker, id=template)
        assert reject_sql(engine, "23503", "DELETE FROM module_port_types WHERE id = :id",
                          id=shared_mount) == "fk_transceiver_draft_module_port_type"
        assert reject_sql(engine, "23503", "DELETE FROM manufacturers WHERE id = :id",
                          id=shared_maker) == "fk_transceiver_template_manufacturer"
        execute(engine, draft_mount, mount=None, id=draft["id"])
        execute(engine, template_maker, maker=None, id=template)
        reject_sql(engine, "23514", "UPDATE transceiver_revisions SET notes = 'changed' WHERE template_id = :id",
                   id=template_id(1))


def test_shared_transceivers_keep_selectors_labels_filters_and_reverse_uses_closed(engine):
    with browser() as owner:
        library_administrator(owner)
        scope = workspace(owner, "No shared transceiver dependencies")
        categories = ("module-port-types", "manufacturers")
        shared, local = {}, {}
        for category in categories:
            data = data_for(category, f"Closed shared {category}")
            shared[category] = outcome(mount_change(owner, category, "create", data=data))["id"]
            local[category] = outcome(submit(owner, scope, category, intent(scope, data=data)))["id"]
        mount, manufacturer = (shared[category] for category in categories)
        local_mount, local_maker = (local[category] for category in categories)
        name = "Closed shared transceiver"
        unavailable = outcome(command_json(owner, "create", data={"name": name, "manufacturer_id": local_maker}),
                              "manufacturer_unavailable")
        assert unavailable["id"] is None
        template = outcome(command_json(owner, "create", data={"name": name, "manufacturer_id": manufacturer}))["id"]
        row = read(owner, template)
        denied = outcome(command_json(owner, "edit_metadata", id=template, expected_revision=row["metadata_revision"],
                                      data={"name": name, "manufacturer_id": local_maker}), "manufacturer_unavailable")
        assert denied["metadata_revision"] is None
        issues = outcome(command_json(owner, "save_draft", **target(template, row["draft"]),
                                      data={"module_port_type_id": local_mount}), "invalid_construction")["issues"]
        assert issues == ["module_port_type_missing"]
        draft = save(owner, template, row["draft"], module_port_type_id=mount, port_type_id=RJ45)
        published = outcome(command_json(owner, "publish", **check(owner, template, draft)))["revision"]["id"]

        for category, field, identifier, selector in (
            ("module-port-types", "mount", mount, TEMPLATES + "/selectors/module-port-types"),
            ("manufacturers", "manufacturer", manufacturer, LIBRARY + "/manufacturers/selector"),
        ):
            foreign = local[category]
            hits = owner.get(selector, params={"q": f"Closed shared {category}"}).json()["items"]
            assert [label["id"] for label in hits] == [identifier] and hits[0]["display_identifier"] is None
            filters = {field: include(foreign)}
            facets = owner.post(TEMPLATES + "/options", json={"column": field, "filters": filters}).json()
            assert foreign not in facets["references"] and foreign not in facets["values"]
            assert facets["references"][identifier]["display_identifier"] is None
            assert owner.post(TEMPLATES + "/query", json={"filters": filters}).json()["total"] == 0
            assert owner.get(f"{LIBRARY}/{category}/{foreign}/transceiver-uses").status_code == 404
            uses = owner.get(f"{LIBRARY}/{category}/{identifier}/transceiver-uses").json()["items"]
            assert len(uses) == 1
            assert uses[0]["template_id" if field == "mount" else "id"] == template
            page = owner.post(TEMPLATES + "/query", json={"q": name, "sort": field}).json()
            assert page["total"] == 1 and page["items"][0][f"{field}_identifier"] is None
            row = read_definition(owner, f"{LIBRARY}/{category}", identifier)
            outcome(mount_change(owner, category, "delete", **port_target(row)), "definition_in_use")

        metadata_sorted = owner.post(TEMPLATES + "/query", json={
            "sort": "manufacturer", "filters": {"manufacturer": include(manufacturer)},
        }).json()
        assert metadata_sorted["total"] == 1
        assert metadata_sorted["items"][0]["manufacturer_identifier"] is None
        row = read(owner, template)
        assert row["manufacturer"]["display_identifier"] is None
        assert row["definitions"]["mounts"][mount]["display_identifier"] is None
        assert read(owner, template, f"/revisions/{published}")["definitions"]["mounts"][mount]["display_identifier"] is None
        references = read(owner, template, "/dependencies")["items"]
        assert [ref["mount"]["id"] for ref in references] == [mount]
        assert references[0]["mount"]["display_identifier"] is None


@pytest.mark.parametrize(("race", "catalog", "competing_catalog"), [
    ("archive", "module-port-types", "module-port-types"),
    ("revoke", "module-bay-types", "module-bay-types"),
    ("identical", "location-types", "location-types"),
    ("different_category", "manufacturers", "module-port-types"),
])
def test_workspace_catalog_intents_serialize_at_postgresql_locks(engine, monkeypatch, race, catalog, competing_catalog):
    with browser() as owner, browser("127.0.0.2") as editor:
        library_administrator(owner)
        member = local_workspace_user(owner, editor, f"catalog-race-{race}")
        scope = workspace(owner, f"Catalog race {race}")
        group = member["group_id"]
        outcome(assignment_command(owner, scope["id"], group, "editor"))
        revision = assignment_revision(owner, scope["id"], group)
        payload = intent(scope, data=data_for(catalog))
        competing = payload | {"data": data_for(competing_catalog)}
        first_entered, release_first, second_entered = Event(), Event(), Event()
        pids = {}
        authorize = workspace_catalog_operations.context_actor

        def capture_actor(db, request, **options):
            if first_entered.is_set():
                pids["waiting"] = db.scalar(text("SELECT pg_backend_pid()"))
                second_entered.set()
            return authorize(db, request, **options)

        def pause(db):
            pids["blocker"] = db.scalar(text("SELECT pg_backend_pid()"))
            first_entered.set()
            assert release_first.wait(10)

        monkeypatch.setattr(workspace_catalog_operations, "context_actor", capture_actor)
        with ThreadPoolExecutor(max_workers=2) as pool:
            if race == "archive":
                get_workspace = workspaces.get_workspace

                def hold_archive(db, *args, **options):
                    result = get_workspace(db, *args, **options)
                    if options.get("write") == "lifecycle":
                        pause(db)
                    return result

                monkeypatch.setattr(workspaces, "get_workspace", hold_archive)
                first = pool.submit(lifecycle_command, owner, scope["id"], "archive", scope["lifecycle_revision"])
            elif race == "revoke":
                apply_assignment = workspace_assignments.apply_assignment

                def hold_revocation(db, *args):
                    result = apply_assignment(db, *args)
                    pause(db)
                    return result

                monkeypatch.setattr(workspace_assignments, "apply_assignment", hold_revocation)
                first = pool.submit(assignment_command, owner, scope["id"], group, None, revision)
            else:
                function = "apply_location_type_change" if race == "identical" else "apply_manufacturer_change"
                apply_definition = getattr(workspace_catalogs, function)

                def hold_intent(db, *args, **options):
                    result = apply_definition(db, *args, **options)
                    pause(db)
                    return result

                monkeypatch.setattr(workspace_catalogs, function, hold_intent)
                first = pool.submit(submit, editor, scope, catalog, payload)

            try:
                assert first_entered.wait(5)
                second = pool.submit(submit, editor, scope, competing_catalog, competing)
                assert second_entered.wait(5)
                assert_database_wait(engine, pids["waiting"], pids["blocker"])
            finally:
                release_first.set()
            committed = outcome(first.result())
            response = second.result()
            if race == "identical":
                assert outcome(response) == committed == outcome(receipt(editor, scope, catalog, payload))
            else:
                assert response.status_code == {"archive": 403, "revoke": 404, "different_category": 409}[race]

        expected = int(race in ("identical", "different_category"))
        table, _ = CATALOGS[catalog]
        assert scalar(engine, f"SELECT count(*) FROM {table} WHERE workspace_id = :scope", scope=scope["id"]) == expected
        assert scalar(engine, "SELECT count(*) FROM security_audit WHERE workspace_operation_id = :id",
                      id=payload["operation_id"]) == expected
        if competing_catalog != catalog:
            competing_table, _ = CATALOGS[competing_catalog]
            assert scalar(engine, f"SELECT count(*) FROM {competing_table} WHERE workspace_id = :scope",
                          scope=scope["id"]) == 0
            assert outcome(receipt(editor, scope, competing_catalog, competing), "unknown")
