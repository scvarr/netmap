import os
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from datetime import timedelta
from hashlib import sha256
from threading import Event
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from starlette.requests import Request

from app import auth_routes, auth_service, library, local_administration, user_settings, workspace_assignments, workspaces
from app.auth_models import (
    ADMIN_GROUP_ID, ADMIN_ID, ADMIN_ROLE_ID, APP_ACCESS_ROLE_ID, AUTH_POLICY_ROLE_ID, LOCAL_ADMIN_ROLES,
    MANAGE_ASSIGNMENTS, MANAGE_MEMBERSHIP, MANAGE_USERS, WORKSPACE_CREATE_ROLE_ID,
)
from app.auth_policy import CATALOG, ConfigurationError, PolicyId, WebConfig
from app.auth_policy_store import lock_policy
from app.cable_applicability import cable_type_applies, common_cable_types
from app.database import make_auth_engine
from app.main import app

pytestmark = pytest.mark.skipif(
    os.environ.get("NETMAP_AUTH_INTEGRATION") != "1",
    reason="Requires a fresh, isolated PostgreSQL Compose project",
)
ORIGIN = "http://localhost:15174"
COOKIE = "netmap_dev_session"


def command(*args, changes=None):
    return subprocess.run([sys.executable, "-m", *args], env=os.environ | (changes or {}),
                          capture_output=True, text=True, timeout=30)


def admin(*args, changes=None):
    result = command("app.auth_admin", *args, changes=changes)
    assert result.returncode == 0, "Administrator command failed"
    return result.stdout.strip()


def scalar(engine, sql, **params):
    with engine.begin() as conn:
        return conn.execute(text(sql), params).scalar_one()


def execute(engine, sql, **params):
    with engine.begin() as conn:
        conn.execute(text(sql), params)


def event_count(engine, kind):
    return scalar(engine, "SELECT count(*) FROM security_audit WHERE kind = :kind", kind=kind)


@contextmanager
def failing_audit(engine, kind):
    assert kind in {
        "admin_bootstrapped", "admin_password_reset", "password_changed", "login_succeeded", "logout",
        "auth_policy_change", "local_administration", "workspace_metadata", "workspace_access", "workspace_lifecycle",
        "library_change", "library_seeded",
    }
    execute(engine, f"""
        CREATE FUNCTION integration_reject_audit() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            IF NEW.kind = '{kind}' THEN RAISE EXCEPTION 'Injected audit failure'; END IF;
            RETURN NEW;
        END;
        $$;
        CREATE TRIGGER integration_reject_audit BEFORE INSERT ON security_audit
        FOR EACH ROW EXECUTE FUNCTION integration_reject_audit();
    """)
    try:
        yield
    finally:
        execute(engine, "DROP TRIGGER integration_reject_audit ON security_audit; DROP FUNCTION integration_reject_audit()")


@pytest.fixture(scope="module")
def deployed():
    assert os.environ["POSTGRES_DB"] == "netmap_auth_test"
    engine = make_auth_engine()
    try:
        assert scalar(engine, "SELECT to_regclass('alembic_version')") is None
        assert command("alembic", "upgrade", "g2_0001").returncode == 0
        execute(engine, "CREATE TABLE upgrade_sentinel (value integer); INSERT INTO upgrade_sentinel VALUES (42)")
        assert command("alembic", "upgrade", "g2_0002").returncode == 0
        existing = uuid4()
        execute(engine, """
            INSERT INTO local_users (id, login, password_hash, enabled, must_change_password)
            VALUES (:id, 'migration-sentinel', 'existing-hash', true, true);
        """, id=existing)
        execute(engine, """
            INSERT INTO local_sessions VALUES (decode(repeat('aa', 32), 'hex'), :id, now() + interval '1 day', now())
        """, id=existing)
        assert command("alembic", "upgrade", "g2_0003").returncode == 0
        group, role = uuid4(), uuid4()
        execute(engine, """
            INSERT INTO personal_groups VALUES (:group, :user);
        """, group=group, user=existing)
        execute(engine, "INSERT INTO app_roles VALUES (:role, 'migration-sentinel', 'app.access')", role=role)
        execute(engine, "INSERT INTO app_role_assignments VALUES (:group, :role)", group=group, role=role)
        assert scalar(engine, "SELECT version_num FROM alembic_version") == "g2_0003"
        with ThreadPoolExecutor(max_workers=3) as pool:
            reports = list(pool.map(lambda _: command("alembic", "upgrade", "head"), range(3)))
        assert all(report.returncode == 0 for report in reports), [report.stderr for report in reports]
        assert scalar(engine, "SELECT version_num FROM alembic_version") == "g2_0015"
        assert scalar(engine, "SELECT count(*) FROM port_types") == 77
        assert event_count(engine, "library_seeded") == 2
        with engine.connect() as conn:
            row = conn.execute(text("""
                SELECT password_hash, must_change_password, current_password_failures, current_password_until
                FROM local_users WHERE id = :id
            """), {"id": existing}).one()
        assert tuple(row) == ("existing-hash", True, 0, None)
        assert scalar(engine, "SELECT count(*) FROM local_sessions WHERE user_id = :id", id=existing) == 1
        assert scalar(engine, "SELECT role_id FROM app_role_assignments WHERE group_id = :group", group=group) == role
        assert scalar(engine, "SELECT settings_revision FROM local_users WHERE id = :id", id=existing) is None
        assert scalar(engine, "SELECT count(*) FROM user_setting_overrides") == 0
        execute(engine, "DELETE FROM app_role_assignments WHERE group_id = :group", group=group)
        execute(engine, "DELETE FROM app_groups WHERE id = :group", group=group)
        execute(engine, "DELETE FROM app_roles WHERE id = :role", role=role)
        execute(engine, "DELETE FROM local_users WHERE id = :id", id=existing)
        assert scalar(engine, "SELECT value FROM upgrade_sentinel") == 42
        execute(engine, "DROP TABLE upgrade_sentinel")
        assert command("alembic", "check").returncode == 0

        for changes in ({"NETMAP_ADMIN_LOGIN": ""}, {"NETMAP_ADMIN_LOGIN": "with spaces"},
                        {"NETMAP_ADMIN_PASSWORD": ""}, {"NETMAP_ADMIN_PASSWORD": "too short"},
                        {"NETMAP_ADMIN_PASSWORD": "Password1234"}, {"NETMAP_PUBLIC_ORIGIN": "http://example.test"}):
            result = command("app.auth_admin", "bootstrap", changes=changes)
            assert result.returncode != 0
            assert os.environ["NETMAP_ADMIN_PASSWORD"] not in result.stderr
        assert scalar(engine, "SELECT count(*) FROM local_users") == 0

        with failing_audit(engine, "admin_bootstrapped"):
            assert command("app.auth_admin", "bootstrap").returncode != 0
        for table in ("local_users", "app_groups", "app_roles", "app_role_assignments"):
            assert scalar(engine, f"SELECT count(*) FROM {table}") == 0
        assert scalar(engine, "SELECT count(*) FROM security_audit WHERE kind <> 'library_seeded'") == 0

        with ThreadPoolExecutor(max_workers=4) as pool:
            assert list(pool.map(lambda _: admin("bootstrap"), range(4))) == ["ready"] * 4
        assert event_count(engine, "admin_bootstrapped") == 1
        assert scalar(engine, "SELECT id FROM local_users") == ADMIN_ID
        assert scalar(engine, "SELECT id FROM app_groups") == ADMIN_GROUP_ID
        assert scalar(engine, "SELECT role FROM library_assignments") == "administrator"
        with engine.connect() as conn:
            assert set(conn.execute(text("SELECT role_id FROM app_role_assignments")).scalars()) == {
                ADMIN_ROLE_ID, AUTH_POLICY_ROLE_ID, WORKSPACE_CREATE_ROLE_ID, *LOCAL_ADMIN_ROLES.values(),
            }
        old_hash = scalar(engine, "SELECT password_hash FROM local_users")
        assert old_hash.startswith("$argon2id$")
        assert admin("bootstrap", changes={"NETMAP_ADMIN_LOGIN": "new-login", "NETMAP_ADMIN_PASSWORD": ""}) == "ready"
        assert scalar(engine, "SELECT password_hash FROM local_users") == old_hash
        assert scalar(engine, "SELECT login FROM local_users") == os.environ["NETMAP_ADMIN_LOGIN"]
        assert event_count(engine, "admin_bootstrapped") == 1
        yield engine
    finally:
        engine.dispose()


@pytest.fixture
def engine(deployed):
    execute(deployed, "DELETE FROM login_throttle")
    execute(deployed, "UPDATE local_users SET current_password_failures = 0, current_password_until = NULL")
    assert admin("reset-admin-password", admin("prepare-reset")) == "applied"
    return deployed


def browser(source="127.0.0.1"):
    return TestClient(app, base_url=ORIGIN, headers={
        "Origin": ORIGIN, "X-NetMap-CSRF": "1", "X-NetMap-Transport": "http", "X-NetMap-Client": source,
    })


def login(client, password=None, username=None):
    return client.post("/auth/login", json={
        "login": username if username is not None else os.environ["NETMAP_ADMIN_LOGIN"],
        "password": password if password is not None else os.environ["NETMAP_ADMIN_PASSWORD"],
    })


def change(client, new, current=None):
    return client.post("/auth/password", json={
        "current_password": current if current is not None else os.environ["NETMAP_ADMIN_PASSWORD"],
        "new_password": new,
    })


def test_server_boundaries_rotation_reload_logout_and_expiry(engine):
    new = "новая парольная фраза " + uuid4().hex
    with browser() as first, browser() as second, browser() as third:
        assert first.get("/auth/session").json()["state"] == "anonymous"
        assert first.get("/auth/protected").status_code == 401
        response = login(first)
        assert response.json()["state"] == "password_change_required"
        cookie = response.headers["set-cookie"]
        assert "HttpOnly" in cookie and "SameSite=strict" in cookie and "Secure" not in cookie
        initial_token = first.cookies[COOKIE]
        stored = scalar(engine, "SELECT token_hash FROM local_sessions")
        assert stored == sha256(initial_token.encode()).digest()
        assert initial_token not in response.text
        assert login(second).status_code == 200
        assert login(first).json()["code"] == "password_change_required"
        assert first.get("/auth/protected").json()["code"] == "password_change_required"
        assert first.get("/auth/session").json()["state"] == "password_change_required"
        assert first.post("/auth/logout", headers={"Origin": "http://other.test"}).status_code == 403
        assert first.post("/auth/logout", headers={"X-NetMap-CSRF": ""}).status_code == 403
        assert first.get("/auth/session", headers={"X-NetMap-Transport": "https"}).status_code == 403
        assert first.get("/auth/session", headers={"Host": "other.test"}).status_code == 403
        assert change(first, new, current="wrong").json()["code"] == "current_password_invalid"
        assert change(first, "too short").json()["code"] == "password_policy"
        assert change(first, os.environ["NETMAP_ADMIN_PASSWORD"]).json()["code"] == "password_unchanged"
        assert change(first, new).json()["state"] == "authenticated"
        assert first.cookies[COOKIE] != initial_token
        assert second.get("/auth/session").json()["state"] == "anonymous"
        assert first.get("/auth/protected").json()["login"] == os.environ["NETMAP_ADMIN_LOGIN"]

        assert login(second, new).json()["state"] == "authenticated"
        assert login(third, new).status_code == 200
        assert first.post("/auth/logout").status_code == 204
        assert first.get("/auth/protected").status_code == 401
        assert second.get("/auth/protected").status_code == 200
        assert third.get("/auth/session").json()["state"] == "authenticated"
        assert scalar(engine, "SELECT count(*) FROM local_sessions") == 2

        execute(engine, "UPDATE local_sessions SET expires_at = now() WHERE token_hash = :digest",
                digest=sha256(second.cookies[COOKIE].encode()).digest())
        execute(engine, "UPDATE local_sessions SET last_seen_at = now() - interval '61 minute' WHERE token_hash = :digest",
                digest=sha256(third.cookies[COOKIE].encode()).digest())
        assert second.get("/auth/protected").status_code == 401
        assert third.get("/auth/session").json()["state"] == "anonymous"


def test_throttle_independent_failure_audit_and_no_secret_echo(engine):
    before = event_count(engine, "login_failed")
    secret = "private-" + uuid4().hex
    with browser() as client, browser("127.0.0.2") as independent:
        for index in range(CATALOG[PolicyId.LOGIN_FAILURE_LIMIT].default):
            username = os.environ["NETMAP_ADMIN_LOGIN"] if index % 2 else "nonexistent"
            failed = login(client, secret, username)
            assert failed.status_code == 401 and failed.json() == {"code": "invalid_credentials"}
            assert secret not in failed.text
        until = scalar(engine, "SELECT until FROM login_throttle WHERE source = '127.0.0.1'")
        limited = login(client)
        assert limited.status_code == 429 and 0 < int(limited.headers["Retry-After"]) <= 60
        assert login(client, username="nonexistent").status_code == 429
        assert scalar(engine, "SELECT until FROM login_throttle WHERE source = '127.0.0.1'") == until
        assert login(independent).status_code == 200
        execute(engine, "UPDATE login_throttle SET until = now() WHERE source = '127.0.0.1'")
        assert login(client).status_code == 200
        malformed = client.post("/auth/password", json={"new_password": {"sentinel": secret}})
        assert malformed.status_code == 422 and secret not in malformed.text
    assert event_count(engine, "login_failed") == before + 7
    assert scalar(engine, "SELECT count(*) FROM security_audit WHERE security_audit::text LIKE :secret",
                  secret=f"%{secret}%") == 0


def test_current_password_limit_serialises_attempts_across_sessions_and_expires(engine):
    new = "phrase-" + uuid4().hex
    with browser() as first, browser("127.0.0.2") as second, browser("127.0.0.3") as fresh:
        assert login(first).status_code == login(second).status_code == 200
        with ThreadPoolExecutor(max_workers=8) as pool:
            attempts = [
                pool.submit(change, client, new, "wrong")
                for client in (first, second) * 4
            ]
            concurrent_login = pool.submit(login, fresh)
            results = [attempt.result(timeout=15) for attempt in attempts]
            assert concurrent_login.result(timeout=15).status_code == 200
        assert [response.status_code for response in results].count(403) == 5
        assert [response.status_code for response in results].count(429) == 3
        assert {response.json()["code"] for response in results} == {
            "current_password_invalid", "current_password_rate_limited",
        }
        assert first.post("/auth/logout").status_code == 204
        assert login(first).status_code == 200
        until = scalar(engine, "SELECT current_password_until FROM local_users WHERE id = :id", id=ADMIN_ID)
        limited = change(first, new)
        assert limited.status_code == change(fresh, new).status_code == 429
        assert 0 < int(limited.headers["Retry-After"]) <= 60
        assert scalar(engine, "SELECT current_password_until FROM local_users WHERE id = :id", id=ADMIN_ID) == until
        assert scalar(engine, """SELECT count(*) FROM security_audit WHERE kind = 'access_denied'
                      AND reason = 'current_password_invalid' AND actor_id = :id""", id=ADMIN_ID) >= 5
        assert scalar(engine, """SELECT count(*) FROM security_audit WHERE kind = 'access_denied'
                      AND reason = 'current_password_rate_limited' AND actor_id = :id""", id=ADMIN_ID) == 5

        execute(engine, "UPDATE local_users SET current_password_until = now() WHERE id = :id", id=ADMIN_ID)
        assert change(second, new, "wrong").status_code == 403
        assert scalar(engine, "SELECT current_password_failures FROM local_users WHERE id = :id", id=ADMIN_ID) == 1
        assert change(second, new).status_code == 200
        assert scalar(engine, "SELECT current_password_failures FROM local_users WHERE id = :id", id=ADMIN_ID) == 0
        assert first.get("/auth/session").json()["state"] == "anonymous"
        assert fresh.get("/auth/session").json()["state"] == "anonymous"


def test_audit_failure_rolls_back_credentials_and_sessions(engine):
    new = "new-" + uuid4().hex
    with browser() as client:
        with failing_audit(engine, "login_succeeded"):
            response = login(client)
            assert response.status_code == 503 and "set-cookie" not in response.headers
        assert scalar(engine, "SELECT count(*) FROM local_sessions") == 0
        assert login(client).status_code == 200
        token = client.cookies[COOKIE]
        old_hash = scalar(engine, "SELECT password_hash FROM local_users")
        before = event_count(engine, "password_changed")
        with failing_audit(engine, "password_changed"):
            response = change(client, new)
            assert response.status_code == 503 and "set-cookie" not in response.headers
            assert new not in response.text
        assert scalar(engine, "SELECT password_hash FROM local_users") == old_hash
        assert client.cookies[COOKIE] == token
        assert client.get("/auth/session").json()["state"] == "password_change_required"
        assert event_count(engine, "password_changed") == before
        with failing_audit(engine, "logout"):
            assert client.post("/auth/logout").status_code == 503
        assert client.get("/auth/session").json()["state"] == "password_change_required"


def test_reset_is_confirmed_once_and_leaves_other_accounts_alone(engine):
    new = "replacement-" + uuid4().hex
    other_id = uuid4()
    execute(engine, """
        INSERT INTO local_users (id, login, password_hash, enabled, must_change_password)
        VALUES (:id, 'other-local', (SELECT password_hash FROM local_users WHERE id = :admin), true, false)
    """, id=other_id, admin=ADMIN_ID)
    execute(engine, """
        INSERT INTO local_sessions VALUES (decode(repeat('ab', 32), 'hex'), :id, now() + interval '1 day', now())
    """, id=other_id)
    try:
        with browser() as client:
            assert login(client).status_code == 200
            assert change(client, "normal-" + uuid4().hex).status_code == 200
            operation = admin("prepare-reset", changes={"NETMAP_ADMIN_PASSWORD": new})
            UUID(operation)
            assert admin("reset-status", operation) == "pending"
            other_hash = scalar(engine, "SELECT password_hash FROM local_users WHERE id = :id", id=other_id)
            before = event_count(engine, "admin_password_reset")
            with failing_audit(engine, "admin_password_reset"):
                result = command("app.auth_admin", "reset-admin-password", operation)
                assert result.returncode != 0 and new not in result.stderr
            assert admin("reset-status", operation) == "pending"
            assert client.get("/auth/protected").status_code == 200
            with ThreadPoolExecutor(max_workers=3) as pool:
                results = list(pool.map(lambda _: admin("reset-admin-password", operation,
                                                        changes={"NETMAP_ADMIN_PASSWORD": ""}), range(3)))
            assert results == ["applied"] * 3
            assert admin("reset-status", operation) == "applied"
            assert event_count(engine, "admin_password_reset") == before + 1
            assert client.get("/auth/session").json()["state"] == "anonymous"
            assert login(client, new).json()["state"] == "password_change_required"
            assert scalar(engine, "SELECT staged_hash FROM admin_password_resets WHERE id = :id",
                          id=UUID(operation)) is None
            assert scalar(engine, "SELECT password_hash FROM local_users WHERE id = :id", id=other_id) == other_hash
            assert scalar(engine, "SELECT count(*) FROM local_sessions WHERE user_id = :id", id=other_id) == 1
            assert admin("reset-status", str(uuid4())) == "unknown"
            expired = uuid4()
            execute(engine, """
                INSERT INTO admin_password_resets VALUES (:id, now() - interval '1 second', 'pending', 'test-hash')
            """, id=expired)
            assert admin("reset-status", str(expired)) == "expired"
            expired_result = command("app.auth_admin", "reset-admin-password", str(expired))
            assert expired_result.returncode == 1 and expired_result.stdout.strip() == "expired"
            assert scalar(engine, "SELECT staged_hash FROM admin_password_resets WHERE id = :id", id=expired) is None
            assert event_count(engine, "admin_password_reset") == before + 1
    finally:
        execute(engine, "DELETE FROM local_users WHERE id = :id", id=other_id)


def test_persistent_guardrails(engine):
    for sql in (
        "DELETE FROM local_users",
        "UPDATE local_users SET enabled = false",
        "DELETE FROM app_groups",
        "DELETE FROM app_role_assignments",
        "UPDATE app_roles SET permission = 'revoked'",
        "DELETE FROM security_audit",
        "UPDATE security_audit SET kind = 'changed'",
        "TRUNCATE security_audit",
        "DELETE FROM admin_password_resets",
    ):
        with pytest.raises(IntegrityError):
            execute(engine, sql)


def test_effective_access_and_disabling_are_checked_on_existing_sessions(engine):
    user_id, group_id = uuid4(), uuid4()
    execute(engine, """
        INSERT INTO local_users (id, login, password_hash, enabled, must_change_password)
        VALUES (:id, 'authz-local', (SELECT password_hash FROM local_users WHERE id = :admin), true, false)
    """, id=user_id, admin=ADMIN_ID)
    execute(engine, "INSERT INTO app_groups (id, member_id) VALUES (:group, :user)", group=group_id, user=user_id)
    execute(engine, "INSERT INTO app_role_assignments VALUES (:group, :role)", group=group_id, role=ADMIN_ROLE_ID)
    try:
        with browser() as client:
            assert login(client, username="authz-local").json()["state"] == "authenticated"
            assert client.get("/auth/protected").status_code == 200
            before = event_count(engine, "access_denied")
            execute(engine, "DELETE FROM app_role_assignments WHERE group_id = :group", group=group_id)
            assert client.get("/auth/protected").json()["code"] == "access_denied"
            assert event_count(engine, "access_denied") == before + 1
            execute(engine, "INSERT INTO app_role_assignments VALUES (:group, :role)",
                    group=group_id, role=ADMIN_ROLE_ID)
            assert client.get("/auth/protected").status_code == 200
            execute(engine, "UPDATE local_users SET enabled = false WHERE id = :user", user=user_id)
            execute(engine, "UPDATE local_users SET enabled = true WHERE id = :user", user=user_id)
            assert client.get("/auth/session").json()["state"] == "anonymous"
    finally:
        execute(engine, "DELETE FROM app_role_assignments WHERE group_id = :group", group=group_id)
        execute(engine, "DELETE FROM app_groups WHERE id = :group", group=group_id)
        execute(engine, "DELETE FROM local_users WHERE id = :user", user=user_id)


def test_personal_settings_transactions_and_access(engine):
    endpoint = "/auth/settings"
    password = "settings-test-" + uuid4().hex
    user_id, group_id = uuid4(), uuid4()
    execute(engine, """
        INSERT INTO local_users (id, login, password_hash, enabled, must_change_password)
        VALUES (:id, 'preferences-local', (SELECT password_hash FROM local_users WHERE id = :admin), true, false)
    """, id=user_id, admin=ADMIN_ID)
    execute(engine, "INSERT INTO app_groups (id, member_id) VALUES (:group, :user)", group=group_id, user=user_id)
    execute(engine, "INSERT INTO app_role_assignments VALUES (:group, :role)", group=group_id, role=ADMIN_ROLE_ID)

    def bind(client):
        context = client.get("/auth/protected").json()["settings_context"]
        client.headers["X-NetMap-Settings-Context"] = context
        return context

    def mutate(client, revision, **operation):
        return client.post(endpoint, json={"revision": revision, **operation})

    def effective(response):
        return {row["id"]: (row["value"], row["source"]) for row in response.json()["effective"]}

    defaults = {"ui.locale": ("ru", "default"), "ui.theme": ("system", "default")}
    try:
        with browser() as first, browser() as second, browser() as other:
            assert first.get(endpoint).status_code == 401
            assert login(first).json()["state"] == "password_change_required"
            assert first.get(endpoint).json()["code"] == "password_change_required"
            assert mutate(first, None, operation="reset_category", category="appearance").status_code == 403
            assert change(first, password).status_code == 200
            assert login(second, password).status_code == 200
            assert login(other, username="preferences-local").status_code == 200
            old_context = bind(first)
            bind(second)
            bind(other)

            initial = first.get(endpoint)
            assert initial.headers["Cache-Control"] == "no-store"
            assert effective(initial) == defaults
            assert initial.json()["revision"] is None
            assert [(row["id"], row["values"], row["default"]) for row in initial.json()["catalog"]] == [
                ("ui.locale", ["ru", "en"], "ru"), ("ui.theme", ["system", "light", "dark"], "system"),
            ]
            for setting, value in [("ui.locale", "dark"), ("ui.theme", "en"), ("ui.theme", True),
                                   ("ui.theme", 1), ("ui.unknown", "en")]:
                assert mutate(first, None, operation="set", id=setting, value=value).status_code == 422
            assert mutate(first, None, operation="set", id="ui.locale", value="en", user_id=str(user_id)).status_code == 422
            valid = {"revision": None, "operation": "set", "id": "ui.locale", "value": "en"}
            assert first.post(endpoint, json=valid, headers={"X-NetMap-CSRF": ""}).status_code == 403
            assert first.post(endpoint, json=valid, headers={"Origin": "http://other.test"}).status_code == 403
            assert other.post(endpoint, json=valid, headers={"X-NetMap-Settings-Context": old_context}).json()[
                "code"
            ] == "session_changed"

            locale = mutate(first, None, operation="set", id="ui.locale", value="en")
            assert locale.status_code == 200
            assert effective(locale)["ui.locale"] == ("en", "override")
            revision = locale.json()["revision"]
            stale = mutate(second, None, operation="set", id="ui.theme", value="light")
            assert stale.status_code == 409 and stale.json() == locale.json()
            with ThreadPoolExecutor(max_workers=2) as pool:
                concurrent = [
                    pool.submit(mutate, client, revision, operation="set", id="ui.theme", value=value)
                    for client, value in [(first, "system"), (second, "dark")]
                ]
                outcomes = sorted((result.result() for result in concurrent), key=lambda response: response.status_code)
            assert [response.status_code for response in outcomes] == [200, 409]
            assert outcomes[0].json() == outcomes[1].json() == first.get(endpoint).json()
            assert effective(outcomes[0])["ui.theme"][1] == "override"
            assert effective(other.get(endpoint)) == defaults

            reset = mutate(first, outcomes[0].json()["revision"], operation="reset", id="ui.locale")
            assert effective(reset)["ui.locale"] == ("ru", "default")
            assert scalar(engine, "SELECT count(*) FROM user_setting_overrides") == 1
            both = mutate(first, reset.json()["revision"], operation="set", id="ui.locale", value="en")
            system = mutate(first, both.json()["revision"], operation="set", id="ui.theme", value="system")
            assert effective(system)["ui.theme"] == ("system", "override")
            assert scalar(engine, "SELECT value FROM user_setting_overrides WHERE setting_id = 'ui.theme'") == "system"
            cleared = mutate(second, system.json()["revision"], operation="reset_category", category="appearance")
            assert effective(cleared) == defaults
            assert scalar(engine, "SELECT count(*) FROM user_setting_overrides") == 0

            before = event_count(engine, "access_denied")
            execute(engine, "DELETE FROM app_role_assignments WHERE group_id = :group", group=group_id)
            assert other.get(endpoint).json()["code"] == "access_denied"
            assert event_count(engine, "access_denied") == before + 1
            assert first.post("/auth/logout").status_code == 204
            assert mutate(first, cleared.json()["revision"], operation="reset", id="ui.theme").status_code == 401
    finally:
        execute(engine, "DELETE FROM app_role_assignments WHERE group_id = :group", group=group_id)
        execute(engine, "DELETE FROM app_groups WHERE id = :group", group=group_id)
        execute(engine, "DELETE FROM local_users WHERE id = :user", user=user_id)


def test_web_configuration_fails_closed(monkeypatch):
    for origin, flag in (("", "0"), ("http://netmap.example", "1"), ("http://localhost:15174", "0"),
                         ("https://netmap.example", "1"), ("https://user@netmap.example", "0")):
        monkeypatch.setenv("NETMAP_PUBLIC_ORIGIN", origin)
        monkeypatch.setenv("NETMAP_LOCAL_HTTP", flag)
        with pytest.raises(ConfigurationError):
            WebConfig.from_env()
    monkeypatch.setenv("NETMAP_PUBLIC_ORIGIN", "https://netmap.example")
    monkeypatch.setenv("NETMAP_LOCAL_HTTP", "0")
    assert WebConfig.from_env().cookie == "__Host-netmap_session"


POLICY_ENDPOINT = "/auth/security-policy"
POLICY_PASSWORD = "security-policy-test-password"


def bind_policy(client):
    identity = client.get("/auth/protected").json()
    client.headers["X-NetMap-Settings-Context"] = identity["settings_context"]
    return identity["can_manage_auth_policy"]


def policy_change(revision, changes, **confirmation):
    return {
        "operation_id": str(uuid4()), "revision": revision, "changes": changes,
        "confirmed": True, "confirm_session_revocation": False,
    } | confirmation


@pytest.fixture
def policy_engine(engine):
    yield engine
    execute(engine, "UPDATE auth_policy_state SET revision = NULL, overrides = '{}'")


def test_policy_permissions_and_intent_access(policy_engine):
    user, group = uuid4(), uuid4()
    execute(policy_engine, """
        INSERT INTO local_users (id, login, password_hash, enabled, must_change_password)
        SELECT :id, 'policy-delegate', password_hash, true, false FROM local_users WHERE id = :admin
    """, id=user, admin=ADMIN_ID)
    execute(policy_engine, "INSERT INTO app_groups (id, member_id) VALUES (:group, :user)", group=group, user=user)
    execute(policy_engine, "INSERT INTO app_role_assignments VALUES (:group, :role)", group=group, role=ADMIN_ROLE_ID)
    try:
        with browser() as owner, browser("127.0.0.2") as delegate:
            intent = policy_change(None, {"reset_confirmation": 20})
            receipt = f"{POLICY_ENDPOINT}/operations/{intent['operation_id']}"
            assert owner.get(POLICY_ENDPOINT).status_code == 401
            assert login(owner).json()["state"] == "password_change_required"
            assert owner.get(POLICY_ENDPOINT).json()["code"] == "password_change_required"
            assert owner.post(POLICY_ENDPOINT, json=intent).status_code == 403
            assert owner.get(receipt).status_code == 403
            assert change(owner, POLICY_PASSWORD).status_code == 200
            assert bind_policy(owner)
            assert owner.post(POLICY_ENDPOINT, json=intent).json()["status"] == "applied"

            assert login(delegate, username="policy-delegate").status_code == 200
            assert not bind_policy(delegate)
            assert delegate.get(POLICY_ENDPOINT).json()["code"] == "policy_access_denied"
            assert delegate.post(POLICY_ENDPOINT, json=intent).status_code == 403
            assert delegate.get(receipt).status_code == 403
            execute(policy_engine, "INSERT INTO app_role_assignments VALUES (:group, :role)",
                    group=group, role=AUTH_POLICY_ROLE_ID)
            assert delegate.get(POLICY_ENDPOINT).status_code == 200
            assert delegate.get(receipt).json()["status"] == "unknown"
            execute(policy_engine, "DELETE FROM app_role_assignments WHERE group_id = :group AND role_id = :role",
                    group=group, role=AUTH_POLICY_ROLE_ID)
            assert delegate.get(POLICY_ENDPOINT).json()["code"] == "policy_access_denied"
            assert delegate.get("/auth/protected").status_code == 200
            assert owner.get(receipt).json()["status"] == "applied"
    finally:
        execute(policy_engine, "DELETE FROM app_role_assignments WHERE group_id = :group", group=group)
        execute(policy_engine, "DELETE FROM app_groups WHERE id = :group", group=group)
        execute(policy_engine, "DELETE FROM local_users WHERE id = :user", user=user)


def test_policy_validation_concurrent_writes_and_audit_rollback(policy_engine):
    with browser() as first, browser() as second:
        assert login(first).status_code == 200
        assert change(first, POLICY_PASSWORD).status_code == 200
        assert login(second, POLICY_PASSWORD).status_code == 200
        assert bind_policy(first) and bind_policy(second)
        original = first.get(POLICY_ENDPOINT).json()
        assert {k: v["default"] for k, v in original["catalog"].items()} == {
            "password_min": 12, "password_max": 128, "session_absolute": 24, "session_idle": 60,
            "login_failure_limit": 5, "login_cooldown": 60, "current_password_failure_limit": 5,
            "current_password_cooldown": 60, "reset_confirmation": 10,
        }
        assert all(row["source"] == "default" for row in original["effective"].values())
        for values in [
            {"password_min": 11, "reset_confirmation": 30},
            {"password_min": 40, "password_max": 39},
            {"session_absolute": 1, "session_idle": 61},
            {"login_failure_limit": 0}, {"login_cooldown": 86401}, {"reset_confirmation": 61},
        ]:
            invalid = policy_change(original["revision"], values, confirm_session_revocation=True)
            assert first.post(POLICY_ENDPOINT, json=invalid).json()["status"] == "invalid_policy"
        assert first.post(POLICY_ENDPOINT, json=policy_change(None, {"password_min": True})).status_code == 422
        assert first.post(POLICY_ENDPOINT, json=policy_change(None, {"session_idle": 10})).json() == {
            "status": "confirmation_required", "sessions_revoked": False,
        }
        assert first.get(POLICY_ENDPOINT).json() == original

        intents = [policy_change(None, {"reset_confirmation": value}) for value in (20, 30)]
        with ThreadPoolExecutor(max_workers=2) as pool:
            outcomes = list(pool.map(lambda pair: pair[0].post(POLICY_ENDPOINT, json=pair[1]).json(),
                                     zip((first, second), intents)))
        assert sorted(result["status"] for result in outcomes) == ["applied", "revision_conflict"]
        winner = outcomes.index({"status": "applied", "sessions_revoked": False})
        applied = intents[winner]
        audit_payload = scalar(policy_engine, "SELECT policy_change FROM security_audit WHERE operation_id = :id",
                               id=applied["operation_id"])
        assert audit_payload["before"]["effective"] == original["effective"]
        assert audit_payload["after"]["effective"]["reset_confirmation"] == {
            "value": applied["changes"]["reset_confirmation"], "source": "override",
        }
        assert audit_payload["scope"] == "application.security"
        assert first.post(POLICY_ENDPOINT, json=applied).json() == outcomes[winner]
        assert first.post(POLICY_ENDPOINT, json=applied | {"changes": {"reset_confirmation": 60}}).json()[
            "status"
        ] == "intent_conflict"

        snapshot = first.get(POLICY_ENDPOINT).json()
        intent = policy_change(snapshot["revision"], {"session_absolute": 2, "reset_confirmation": None},
                               confirm_session_revocation=True)
        with failing_audit(policy_engine, "auth_policy_change"):
            assert first.post(POLICY_ENDPOINT, json=intent).status_code == 503
        assert first.get(f"{POLICY_ENDPOINT}/operations/{intent['operation_id']}").json()["status"] == "unknown"
        assert first.get(POLICY_ENDPOINT).json() == snapshot
        assert second.get("/auth/protected").status_code == 200
        reset = policy_change(snapshot["revision"], {"reset_confirmation": None})
        assert first.post(POLICY_ENDPOINT, json=reset).json()["status"] == "applied"
        assert first.get(POLICY_ENDPOINT).json()["effective"]["reset_confirmation"] == original["effective"][
            "reset_confirmation"
        ]


@pytest.fixture
def policy_login_peer(policy_engine):
    user, group = uuid4(), uuid4()
    execute(policy_engine, """
        INSERT INTO local_users (id, login, password_hash, enabled, must_change_password)
        SELECT :id, 'policy-login-peer', password_hash, true, false FROM local_users WHERE id = :admin
    """, id=user, admin=ADMIN_ID)
    execute(policy_engine, "INSERT INTO app_groups (id, member_id) VALUES (:group, :user)", group=group, user=user)
    execute(policy_engine, "INSERT INTO app_role_assignments VALUES (:group, :role)", group=group, role=ADMIN_ROLE_ID)
    try:
        yield "policy-login-peer"
    finally:
        execute(policy_engine, "DELETE FROM app_role_assignments WHERE group_id = :group", group=group)
        execute(policy_engine, "DELETE FROM app_groups WHERE id = :group", group=group)
        execute(policy_engine, "DELETE FROM local_users WHERE id = :user", user=user)


def test_policy_serializes_issuance_and_revocation(policy_engine, policy_login_peer, monkeypatch):
    issuing, release, saving = Event(), Event(), Event()
    issue_session = auth_routes.issue_session

    def pause_issuance(db, user_id, policy):
        issuing.set()
        assert release.wait(5)
        return issue_session(db, user_id, policy)

    with browser() as owner, browser("127.0.0.2") as concurrent, browser("127.0.0.3") as fresh:
        assert login(owner).status_code == 200
        assert change(owner, POLICY_PASSWORD).status_code == 200
        assert bind_policy(owner)
        monkeypatch.setattr(auth_routes, "issue_session", pause_issuance)
        intent = policy_change(None, {"session_absolute": 2, "session_idle": 25}, confirm_session_revocation=True)

        def save():
            saving.set()
            return owner.post(POLICY_ENDPOINT, json=intent)

        with ThreadPoolExecutor(max_workers=2) as pool:
            issuing_result = pool.submit(login, concurrent, None, policy_login_peer)
            try:
                assert issuing.wait(5)
                saved = pool.submit(save)
                assert saving.wait(5)
                assert not saved.done()
            finally:
                release.set()
            assert issuing_result.result().status_code == 200
            assert saved.result().json() == {"status": "applied", "sessions_revoked": True}
        assert owner.get("/auth/protected").status_code == 401
        assert concurrent.get("/auth/protected").status_code == 401
        assert login(fresh, POLICY_PASSWORD).headers["set-cookie"].find("Max-Age=7200") >= 0
        assert bind_policy(fresh)
        receipt = f"{POLICY_ENDPOINT}/operations/{intent['operation_id']}"
        assert fresh.get(receipt).json()["status"] == "applied"
        assert fresh.post(POLICY_ENDPOINT, json=intent).json()["status"] == "applied"
        assert fresh.get("/auth/protected").status_code == 200
        execute(policy_engine, "UPDATE local_sessions SET last_seen_at = now() - interval '26 minutes'")
        assert fresh.get("/auth/session").json()["state"] == "anonymous"


def test_policy_credential_and_limit_cutovers(policy_engine):
    with browser() as owner, browser("127.0.0.2") as attempts:
        assert login(owner).status_code == 200
        assert change(owner, POLICY_PASSWORD).status_code == 200
        assert bind_policy(owner)
        previous_reset = admin("prepare-reset")
        expires = "SELECT expires_at FROM admin_password_resets WHERE id = :id"
        previous_expiry = scalar(policy_engine, expires, id=previous_reset)
        new_password = "new-exact-length-password"
        assert len(new_password) < len(POLICY_PASSWORD)
        assert login(attempts, "invalid").status_code == 401
        assert change(owner, new_password, "invalid").status_code == 403
        started = policy_change(None, {
            "password_min": len(new_password), "password_max": len(new_password),
            "login_failure_limit": 1, "login_cooldown": 15,
            "current_password_failure_limit": 1, "current_password_cooldown": 15,
            "reset_confirmation": 1,
        })
        assert owner.post(POLICY_ENDPOINT, json=started).json()["status"] == "applied"
        assert scalar(policy_engine, expires, id=previous_reset) == previous_expiry
        new_reset = admin("prepare-reset")
        assert (previous_expiry - scalar(policy_engine, expires, id=new_reset)).total_seconds() > 480
        assert login(attempts, "invalid").status_code == 401
        assert change(owner, new_password, "invalid").status_code == 403

        # The old rules still determine when these two windows become lockouts.
        for _ in range(3):
            assert login(attempts, "invalid").status_code == 401
            assert change(owner, new_password, "invalid").status_code == 403
        login_until = "SELECT until FROM login_throttle WHERE source = '127.0.0.2'"
        current_until = "SELECT current_password_until FROM local_users WHERE id = :id"
        login_locked = scalar(policy_engine, login_until)
        current_locked = scalar(policy_engine, current_until, id=ADMIN_ID)
        assert int(login(attempts, "invalid").headers["Retry-After"]) > 15
        assert int(change(owner, new_password, "invalid").headers["Retry-After"]) > 15
        assert scalar(policy_engine, login_until) == login_locked
        assert scalar(policy_engine, current_until, id=ADMIN_ID) == current_locked

        execute(policy_engine, "UPDATE login_throttle SET until = now()")
        execute(policy_engine, "UPDATE local_users SET current_password_until = now() WHERE id = :id", id=ADMIN_ID)
        assert login(attempts, "invalid").status_code == 401
        assert change(owner, new_password, "invalid").status_code == 403
        assert 1 <= int(login(attempts, "invalid").headers["Retry-After"]) <= 15
        assert 1 <= int(change(owner, new_password, "invalid").headers["Retry-After"]) <= 15
        execute(policy_engine, "UPDATE local_users SET current_password_until = now() WHERE id = :id", id=ADMIN_ID)

        with browser("127.0.0.3") as fresh:
            result = login(fresh, POLICY_PASSWORD)
            assert result.status_code == 200
            assert result.json()["password_max"] == len(new_password)
            assert change(fresh, "too short", POLICY_PASSWORD).json()["code"] == "password_policy"
            assert change(fresh, new_password, POLICY_PASSWORD).status_code == 200
        assert admin("reset-admin-password", new_reset) == "applied"
        with browser("127.0.0.4") as recovered:
            assert login(recovered).json()["state"] == "password_change_required"
            assert change(recovered, "too short").json()["code"] == "password_policy"
            assert change(recovered, new_password).status_code == 200



def test_policy_migrates_existing_initial_administrator(deployed):
    database = "netmap_auth_upgrade_test"
    with deployed.connect().execution_options(isolation_level="AUTOCOMMIT") as conn:
        conn.execute(text("CREATE DATABASE netmap_auth_upgrade_test"))
    historic = create_engine(deployed.url.set(database=database), hide_parameters=True)
    env = {"POSTGRES_DB": database}
    try:
        assert command("alembic", "upgrade", "g2_0004", changes=env).returncode == 0
        execute(historic, """
            INSERT INTO local_users
                (id, login, password_hash, enabled, must_change_password,
                 current_password_failures, current_password_until)
            VALUES (:admin, 'existing-admin', 'existing-hash', true, true, 3, '2030-01-01')
        """, admin=ADMIN_ID)
        execute(historic, "INSERT INTO personal_groups VALUES (:group, :admin)", group=ADMIN_GROUP_ID, admin=ADMIN_ID)
        execute(historic, "INSERT INTO app_roles VALUES (:role, 'application-administrator', 'app.access')",
                role=ADMIN_ROLE_ID)
        execute(historic, "INSERT INTO app_role_assignments VALUES (:group, :role)",
                group=ADMIN_GROUP_ID, role=ADMIN_ROLE_ID)
        execute(historic, "INSERT INTO login_throttle VALUES ('127.0.0.1', 4, '2030-01-01')")
        execute(historic, """
            INSERT INTO local_sessions VALUES (decode(repeat('aa', 32), 'hex'), :admin, '2030-01-01', now())
        """, admin=ADMIN_ID)
        assert command("alembic", "upgrade", "g2_0005", changes=env).returncode == 0
        receipt_id, settings_revision, policy_revision = uuid4(), uuid4(), uuid4()
        execute(historic, """
            UPDATE local_users SET settings_revision = :revision WHERE id = :admin;
        """, admin=ADMIN_ID, revision=settings_revision)
        execute(historic, "INSERT INTO user_setting_overrides VALUES (:admin, 'ui.locale', 'en')", admin=ADMIN_ID)
        execute(historic, """
            UPDATE auth_policy_state SET revision = :revision, overrides = '{"password_min": 13}'
        """, revision=policy_revision)
        execute(historic, """
            INSERT INTO security_audit (id, at, kind, actor_id, operation_id, policy_change)
            VALUES (gen_random_uuid(), now(), 'auth_policy_change', :admin, :receipt, '{"before": 1, "after": 2}')
        """, admin=ADMIN_ID, receipt=receipt_id)
        assert command("alembic", "upgrade", "g2_0006", changes=env).returncode == 0
        administration_id = uuid4()
        execute(historic, """
            INSERT INTO security_audit (id, at, kind, actor_id, operation_id, administration_change)
            VALUES (gen_random_uuid(), now(), 'local_administration', :admin, :receipt, '{"scope":"application"}')
        """, admin=ADMIN_ID, receipt=administration_id)
        result = command("alembic", "upgrade", "head", changes=env)
        assert result.returncode == 0, result.stderr
        assert scalar(historic, "SELECT version_num FROM alembic_version") == "g2_0015"
        assert admin("bootstrap", changes=env) == "ready"
        assert scalar(historic, "SELECT password_hash FROM local_users") == "existing-hash"
        assert scalar(historic, "SELECT count(*) FROM local_sessions") == 1
        assert scalar(historic, "SELECT role_id FROM app_role_assignments WHERE role_id = :id",
                      id=AUTH_POLICY_ROLE_ID) == AUTH_POLICY_ROLE_ID
        assert scalar(historic, "SELECT overrides FROM auth_policy_state") == {"password_min": 13}
        assert scalar(historic, "SELECT revision FROM auth_policy_state") == policy_revision
        assert scalar(historic, "SELECT id FROM app_groups WHERE member_id = :admin", admin=ADMIN_ID) == ADMIN_GROUP_ID
        assert scalar(historic, "SELECT value FROM user_setting_overrides WHERE user_id = :admin", admin=ADMIN_ID) == "en"
        assert scalar(historic, "SELECT settings_revision FROM local_users") == settings_revision
        assert scalar(historic, "SELECT policy_change FROM security_audit WHERE operation_id = :receipt",
                      receipt=receipt_id) == {"before": 1, "after": 2}
        with historic.connect() as conn:
            assert set(conn.execute(text("SELECT role_id FROM app_role_assignments")).scalars()) == {
                ADMIN_ROLE_ID, AUTH_POLICY_ROLE_ID, WORKSPACE_CREATE_ROLE_ID, *LOCAL_ADMIN_ROLES.values(),
            }
        assert scalar(historic, "SELECT administration_change FROM security_audit WHERE operation_id = :receipt",
                      receipt=administration_id) == {"scope": "application"}
        assert scalar(historic, "SELECT count(*) FROM network_workspaces") == 0
        with historic.connect() as conn:
            assert tuple(conn.execute(text("""
                SELECT failures, window_limit, window_cooldown FROM login_throttle
            """)).one()) == (4, 5, 60)
            assert tuple(conn.execute(text("""
                SELECT current_password_failures, current_password_window_limit, current_password_window_cooldown
                FROM local_users
            """)).one()) == (3, 5, 60)
    finally:
        historic.dispose()
        with deployed.connect().execution_options(isolation_level="AUTOCOMMIT") as conn:
            conn.execute(text("DROP DATABASE netmap_auth_upgrade_test"))


ADMINISTRATION = "/auth/administration"
WORKSPACES = "/auth/workspaces"
INITIAL_LOCAL_PASSWORD = "temporary initial local passphrase 041"
LOCAL_PASSWORD = "user replacement local passphrase 041"


def bind_administration(client):
    protected = client.get("/auth/protected")
    assert protected.status_code == 200
    client.headers["X-NetMap-Settings-Context"] = protected.json()["settings_context"]
    return protected.json()


def administration_change(client, action, *, operation_id=None, **fields):
    payload = {"action": action, "operation_id": str(operation_id or uuid4()), "confirmed": True, **fields}
    return client.post(ADMINISTRATION, json=payload)


def applied(client, action, **fields):
    response = administration_change(client, action, **fields)
    assert response.status_code == 200
    result = response.json()
    assert result["status"] == "applied", result
    return result


def create_local_user(client, login):
    return applied(client, "create_user", login=login, initial_password=INITIAL_LOCAL_PASSWORD)


def workspace_command(client, name, *, operation=None, description=None, workspace=None, revision=None):
    payload = {
        "operation_id": str(operation or uuid4()), "confirmed": True,
        "metadata": {"name": name, "description": description},
    }
    if workspace is None:
        payload["action"] = "create"
    else:
        payload.update(action="edit", workspace_id=str(workspace), expected_revision=str(revision))
    return client.post(WORKSPACES, json=payload)


def local_workspace_user(admin_client, client, username, *, personal_access=True):
    user = create_local_user(admin_client, username)
    if personal_access:
        applied(admin_client, "set_app_access", group_id=user["group_id"], granted=True)
    else:
        group = applied(admin_client, "create_group", name=username)["group_id"]
        applied(admin_client, "set_membership", group_id=group, user_id=user["user_id"], member=True)
        applied(admin_client, "set_app_access", group_id=group, granted=True)
        user["access_group"] = group
    assert login(client, INITIAL_LOCAL_PASSWORD, username).json()["state"] == "password_change_required"
    assert client.get(WORKSPACES).json()["code"] == "password_change_required"
    assert change(client, LOCAL_PASSWORD, INITIAL_LOCAL_PASSWORD).status_code == 200
    bind_administration(client)
    return user


def test_workspace_creation_edit_isolation_and_atomic_audit(engine):
    with browser() as administrator, browser("127.0.0.2") as first, browser("127.0.0.3") as second:
        assert login(administrator).status_code == 200
        assert change(administrator, LOCAL_PASSWORD).status_code == 200
        bind_administration(administrator)
        a = local_workspace_user(administrator, first, "r0105-workspace-alice")
        b = local_workspace_user(administrator, second, "r0105-workspace-bob", personal_access=False)
        assert first.get(WORKSPACES).json() == {"items": [], "can_create": False}
        assert workspace_command(first, "Forbidden").json()["code"] == "workspace_create_denied"
        applied(administrator, "set_workspace_create", group_id=a["group_id"], granted=True)
        applied(administrator, "set_workspace_create", group_id=b["access_group"], granted=True)
        assert first.get(ADMINISTRATION).status_code == 403
        assert first.get("/auth/security-policy").status_code == 403
        assert first.get(WORKSPACES, headers={"X-NetMap-Settings-Context": "stale"}).json()["code"] == "session_changed"
        assert first.get(WORKSPACES).headers["cache-control"] == "no-store"
        assert first.post(WORKSPACES, json={
            "action": "create", "confirmed": 1, "operation_id": str(uuid4()), "metadata": {"name": "Unconfirmed"},
        }).status_code == 422

        rejected = uuid4()
        with failing_audit(engine, "workspace_metadata"):
            assert workspace_command(first, "Rollback", operation=rejected).status_code == 503
        for table in ("network_workspaces", "workspace_system_maps", "workspace_role_assignments"):
            assert scalar(engine, f"SELECT count(*) FROM {table}") == 0
        assert first.get(f"{WORKSPACES}/operations/{rejected}").json()["status"] == "unknown"

        intention = uuid4()
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(lambda _: workspace_command(first, "Сеть А%_", operation=intention).json(), range(2)))
        first_result = results[0]
        assert first_result["status"] == "applied"
        assert results == [first_result, first_result]
        first_id = first_result["workspace_id"]
        assert workspace_command(first, "Other intent", operation=intention).json()["status"] == "intent_conflict"
        assert scalar(engine, "SELECT count(*) FROM network_workspaces") == 1
        assert scalar(engine, "SELECT count(*) FROM workspace_system_maps") == 1
        assert scalar(engine, "SELECT group_id FROM workspace_role_assignments") == UUID(a["group_id"])
        assert event_count(engine, "workspace_metadata") == 1
        first_map = first.get(f"{WORKSPACES}/{first_id}/system-map").json()
        receipt = scalar(engine, "SELECT workspace_change FROM security_audit WHERE workspace_operation_id = :id",
                         id=intention)
        assert (receipt["scope"], receipt["system_map_id"], receipt["owner_group_id"]) == (
            "workspace", first_map["id"], a["group_id"],
        )
        with pytest.raises(IntegrityError):
            execute(engine, "DELETE FROM workspace_system_maps WHERE workspace_id = :id", id=UUID(first_id))
        with pytest.raises(IntegrityError):
            execute(engine, "UPDATE workspace_system_maps SET id = gen_random_uuid() WHERE workspace_id = :id",
                    id=UUID(first_id))

        for outsider in (administrator, second):
            assert outsider.get(WORKSPACES).json()["items"] == []
            assert outsider.get(WORKSPACES, params={"q": "сеть"}).json()["items"] == []
            for suffix in ("", "/system-map"):
                absent = outsider.get(f"{WORKSPACES}/{uuid4()}{suffix}")
                hidden = outsider.get(f"{WORKSPACES}/{first_id}{suffix}")
                assert hidden.status_code == absent.status_code == 404
                assert hidden.json() == absent.json() == {"code": "workspace_unavailable"}
            assert outsider.get(f"{WORKSPACES}/operations/{intention}").json()["status"] == "unknown"
            assert workspace_command(outsider, "Forbidden edit", workspace=first_id,
                                     revision=first_map["workspace"]["metadata_revision"]).status_code == 404
        # A caller's UUID never collides with, or confirms, another caller's intent.
        second_result = workspace_command(second, "Сеть Б", operation=intention).json()
        assert second_result["status"] == "applied"
        assert second_result["workspace_id"] != first_id
        assert second.get(f"{WORKSPACES}/operations/{intention}").json() == second_result
        assert first.get(f"{WORKSPACES}/operations/{intention}").json() == first_result
        assert [row["id"] for row in first.get(WORKSPACES, params={"q": "а%_"}).json()["items"]] == [first_id]
        assert first.get(WORKSPACES, params={"q": "%miss_"}).json()["items"] == []

        revision = first_map["workspace"]["metadata_revision"]
        with failing_audit(engine, "workspace_metadata"):
            assert workspace_command(first, "Rejected edit", workspace=first_id, revision=revision).status_code == 503
        assert first.get(f"{WORKSPACES}/{first_id}/system-map").json() == first_map
        edit_intent = uuid4()
        edit = workspace_command(first, "Переименована", operation=edit_intent, workspace=first_id,
                                 revision=revision, description="Подтверждённое описание").json()
        assert edit["status"] == "applied"
        assert workspace_command(first, "Переименована", operation=edit_intent, workspace=first_id,
                                 revision=revision, description="Подтверждённое описание").json() == edit
        conflict = uuid4()
        assert workspace_command(first, "Stale edit", operation=conflict, workspace=first_id,
                                 revision=revision).json()["status"] == "revision_conflict"
        assert first.get(f"{WORKSPACES}/operations/{conflict}").json()["status"] == "revision_conflict"
        current = first.get(f"{WORKSPACES}/{first_id}/system-map").json()
        assert current["id"] == first_map["id"]
        assert current["workspace"]["id"] == first_id
        assert current["workspace"]["name"] == "Переименована"
        assert current["workspace"]["description"] == "Подтверждённое описание"
        assert current["workspace"]["metadata_revision"] != revision

        assert administration_change(administrator, "set_user_enabled", user_id=a["user_id"],
                                     enabled=False).json()["status"] == "protected_target"
        assert administration_change(administrator, "set_app_access", group_id=a["group_id"],
                                     granted=False).json()["status"] == "protected_target"
        assert administration_change(administrator, "set_membership", group_id=b["access_group"], user_id=b["user_id"],
                                     member=False).json()["status"] == "protected_target"
        assert administration_change(administrator, "set_app_access", group_id=b["access_group"],
                                     granted=False).json()["status"] == "protected_target"
        # Another effective app.access path permits the change.
        applied(administrator, "set_app_access", group_id=b["group_id"], granted=True)
        applied(administrator, "set_membership", group_id=b["access_group"], user_id=b["user_id"], member=False)
        assert not second.get(WORKSPACES).json()["can_create"]
        assert second.get(f"{WORKSPACES}/operations/{intention}").json() == second_result
        applied(administrator, "set_workspace_create", group_id=a["group_id"], granted=False)
        assert first.get(WORKSPACES).json()["can_create"] is False
        assert first.get(f"{WORKSPACES}/operations/{intention}").json() == first_result
        assert first.get(f"{WORKSPACES}/{first_id}").status_code == 200
        assert administration_change(administrator, "set_workspace_create", group_id=str(ADMIN_GROUP_ID),
                                     granted=False).json()["status"] == "protected_target"
        with pytest.raises(IntegrityError):
            execute(engine, "DELETE FROM app_role_assignments WHERE group_id = :id AND role_id = :role",
                    id=ADMIN_GROUP_ID, role=WORKSPACE_CREATE_ROLE_ID)


def test_workspace_creation_serializes_with_access_revocation(engine, monkeypatch):
    with browser() as administrator, browser("127.0.0.4") as creator:
        assert login(administrator).status_code == 200
        assert change(administrator, LOCAL_PASSWORD).status_code == 200
        bind_administration(administrator)
        user = local_workspace_user(administrator, creator, "r0105-workspace-race")
        group = user["group_id"]
        applied(administrator, "set_workspace_create", group_id=group, granted=True)

        first, release, contender = Event(), Event(), Event()
        apply_group = local_administration.change_group
        workspace_actor = workspaces.context_actor

        def held_revoke(db, actor, change):
            result = apply_group(db, actor, change)
            if change.action == "set_app_access" and not change.granted:
                first.set()
                assert release.wait(8)
            return result

        def competing_creation(*args, **kwargs):
            contender.set()
            return workspace_actor(*args, **kwargs)

        with monkeypatch.context() as patch:
            patch.setattr(local_administration, "change_group", held_revoke)
            patch.setattr(workspaces, "context_actor", competing_creation)
            with ThreadPoolExecutor(max_workers=2) as pool:
                revoke = pool.submit(applied, administrator, "set_app_access", group_id=group, granted=False)
                try:
                    assert first.wait(8)
                    create = pool.submit(workspace_command, creator, "Revoke wins")
                    assert contender.wait(8)
                    assert not create.done()
                finally:
                    release.set()
                assert revoke.result(8)["status"] == "applied"
                assert create.result(8).json()["code"] == "access_denied"

        applied(administrator, "set_app_access", group_id=group, granted=True)
        first.clear()
        release.clear()
        contender.clear()
        facts = workspaces.workspace_facts
        administration_actor = local_administration.context_actor

        def held_creation(workspace):
            first.set()
            assert release.wait(8)
            return facts(workspace)

        def competing_revoke(*args, **kwargs):
            contender.set()
            return administration_actor(*args, **kwargs)

        monkeypatch.setattr(workspaces, "workspace_facts", held_creation)
        monkeypatch.setattr(local_administration, "context_actor", competing_revoke)
        with ThreadPoolExecutor(max_workers=2) as pool:
            create = pool.submit(workspace_command, creator, "Creation wins")
            try:
                assert first.wait(8)
                revoke = pool.submit(administration_change, administrator, "set_app_access", group_id=group, granted=False)
                assert contender.wait(8)
                assert not revoke.done()
            finally:
                release.set()
            assert create.result(8).json()["status"] == "applied"
            assert revoke.result(8).json()["status"] == "protected_target"
        assert [row["name"] for row in creator.get(WORKSPACES).json()["items"]] == ["Creation wins"]


def test_local_group_access_and_revocation(engine, monkeypatch):
    with (
        browser() as owner, browser("127.0.0.2") as first, browser("127.0.0.3") as second,
        browser("127.0.0.4") as peer, browser("127.0.0.5") as another,
    ):
        assert login(owner).status_code == 200
        assert change(owner, LOCAL_PASSWORD).status_code == 200
        assert bind_administration(owner)["can_manage_users"]
        alice = create_local_user(owner, "r0104-alice")
        bob = create_local_user(owner, "r0104-bob")
        assert alice["user_id"] != bob["user_id"] and alice["group_id"] != bob["group_id"]
        records = owner.get(ADMINISTRATION).json()
        for user in (alice, bob):
            group = next(group for group in records["groups"] if group["id"] == user["group_id"])
            assert group["personal"] and group["members"] == [user["user_id"]] and not group["app_access"]
        for user_id in (alice["user_id"], bob["user_id"]):
            assert scalar(engine, "SELECT password_hash FROM local_users WHERE id = :id", id=UUID(user_id)).startswith("$argon2id$")
        assert login(first, INITIAL_LOCAL_PASSWORD, "r0104-alice").status_code == 401
        assert login(another, INITIAL_LOCAL_PASSWORD, "r0104-bob").status_code == 401

        assert administration_change(owner, "set_membership", group_id=alice["group_id"], user_id=bob["user_id"],
                                     member=True).json()["status"] == "protected_target"
        with pytest.raises(IntegrityError):
            execute(engine, "INSERT INTO app_group_members VALUES (:group, :user)",
                    group=UUID(alice["group_id"]), user=UUID(bob["user_id"]))
        assert administration_change(owner, "set_user_enabled", user_id=str(ADMIN_ID),
                                     enabled=False).json()["status"] == "protected_target"
        assert administration_change(owner, "set_app_access", group_id=str(ADMIN_GROUP_ID),
                                     granted=False).json()["status"] == "protected_target"

        group_a = applied(owner, "create_group", name="R01-04 A")["group_id"]
        group_b = applied(owner, "create_group", name="R01-04 B")["group_id"]
        with pytest.raises(IntegrityError):
            execute(engine, "INSERT INTO app_role_assignments VALUES (:group, :role)",
                    group=UUID(group_a), role=next(iter(LOCAL_ADMIN_ROLES.values())))
        for group in (group_a, group_b):
            applied(owner, "set_membership", group_id=group, user_id=alice["user_id"], member=True)
            applied(owner, "set_app_access", group_id=group, granted=True)
            assert scalar(engine, "SELECT role_id FROM app_role_assignments WHERE group_id = :id",
                          id=UUID(group)) == APP_ACCESS_ROLE_ID
        assert login(first, INITIAL_LOCAL_PASSWORD, "r0104-alice").json()["state"] == "password_change_required"
        assert first.get(ADMINISTRATION).json()["code"] == "password_change_required"
        assert change(first, LOCAL_PASSWORD, INITIAL_LOCAL_PASSWORD).status_code == 200
        assert login(second, LOCAL_PASSWORD, "r0104-alice").status_code == 200
        assert login(peer, LOCAL_PASSWORD, "r0104-alice").status_code == 200
        for client in (first, second, peer):
            identity = bind_administration(client)
            assert not any(identity[key] for key in ("can_manage_users", "can_manage_groups", "can_manage_auth_policy"))

        assert first.get(ADMINISTRATION).status_code == 403
        for action, fields in (
            ("create_user", {"login": "forbidden", "initial_password": INITIAL_LOCAL_PASSWORD}),
            ("set_user_enabled", {"user_id": str(ADMIN_ID), "enabled": False}),
            ("create_group", {"name": "forbidden"}),
            ("set_membership", {"group_id": str(ADMIN_GROUP_ID), "user_id": alice["user_id"], "member": True}),
            ("set_app_access", {"group_id": alice["group_id"], "granted": True}),
        ):
            assert administration_change(first, action, **fields).json()["code"] == "administration_denied"
        assert administration_change(
            owner, "set_app_access", group_id=alice["group_id"], granted=True, role_id=str(AUTH_POLICY_ROLE_ID),
        ).status_code == 422
        operation = uuid4()
        applied(owner, "set_app_access", operation_id=operation, group_id=group_a, granted=False)
        assert first.get(f"{ADMINISTRATION}/operations/{operation}").status_code == 403
        assert first.get("/auth/protected").status_code == 200
        assert first.get("/auth/settings").status_code == 200

        # Pause the revoke before it commits. Competing protected work reaches the
        # shared lock while the ACL writer holds the exclusive lock.
        revoking, release, write_entered, read_entered = Event(), Event(), Event(), Event()
        change_group = local_administration.change_group
        settings_owner = user_settings.settings_owner
        current_session = auth_routes.current_session

        def held_revoke(db, actor, command):
            result = change_group(db, actor, command)
            if command.group_id == UUID(group_b):
                revoking.set()
                assert release.wait(5)
            return result

        def late_write(db, request):
            write_entered.set()
            return settings_owner(db, request)

        def late_read(db, token, policy=None):
            if token == peer.cookies.get(COOKIE):
                read_entered.set()
            return current_session(db, token, policy)

        monkeypatch.setattr(local_administration, "change_group", held_revoke)
        monkeypatch.setattr(user_settings, "settings_owner", late_write)
        monkeypatch.setattr(auth_routes, "current_session", late_read)
        with ThreadPoolExecutor(max_workers=3) as pool:
            revoke = pool.submit(applied, owner, "set_app_access", group_id=group_b, granted=False)
            try:
                assert revoking.wait(5)
                write = pool.submit(first.post, "/auth/settings", json={
                    "operation": "set", "revision": None, "id": "ui.locale", "value": "en",
                })
                read = pool.submit(peer.get, "/auth/protected")
                assert write_entered.wait(5) and read_entered.wait(5)
                assert not write.done() and not read.done()
            finally:
                release.set()
            assert revoke.result()["status"] == "applied"
            assert write.result().json()["code"] == "access_denied"
            assert read.result().json()["code"] == "access_denied"
        assert scalar(engine, "SELECT count(*) FROM user_setting_overrides WHERE user_id = :id",
                      id=UUID(alice["user_id"])) == 0

        applied(owner, "set_app_access", group_id=group_a, granted=True)
        assert first.get("/auth/protected").status_code == 200
        applied(owner, "set_user_enabled", user_id=alice["user_id"], enabled=False)
        assert scalar(engine, "SELECT count(*) FROM local_sessions WHERE user_id = :id", id=UUID(alice["user_id"])) == 0
        assert all(client.get("/auth/protected").status_code == 401 for client in (first, second, peer))
        applied(owner, "set_membership", group_id=group_a, user_id=alice["user_id"], member=False)
        applied(owner, "set_membership", group_id=group_a, user_id=bob["user_id"], member=True)
        assert login(another, INITIAL_LOCAL_PASSWORD, "r0104-bob").json()["state"] == "password_change_required"
        assert change(another, LOCAL_PASSWORD, INITIAL_LOCAL_PASSWORD).status_code == 200
        # A fixture-only policy assignment models an existing group with a
        # different permission. The administration API cannot create it.
        policy_group = UUID(applied(owner, "create_group", name="R01-04 policy fixture")["group_id"])
        execute(engine, "INSERT INTO app_group_members VALUES (:group, :user)",
                group=policy_group, user=UUID(bob["user_id"]))
        execute(engine, "INSERT INTO app_role_assignments VALUES (:group, :role)",
                group=policy_group, role=AUTH_POLICY_ROLE_ID)
        assert bind_administration(another)["can_manage_auth_policy"]
        assert administration_change(owner, "set_membership", group_id=str(policy_group), user_id=alice["user_id"],
                                     member=True).json()["status"] == "protected_target"
        assert administration_change(owner, "set_app_access", group_id=str(policy_group),
                                     granted=True).json()["status"] == "protected_target"
        applied(owner, "set_membership", group_id=group_a, user_id=bob["user_id"], member=False)
        assert another.get("/auth/protected").json()["code"] == "access_denied"
        assert login(another, LOCAL_PASSWORD, "r0104-bob").status_code == 401
        assert login(another, LOCAL_PASSWORD).json()["login"] == os.environ["NETMAP_ADMIN_LOGIN"]
        applied(owner, "set_user_enabled", user_id=alice["user_id"], enabled=True)
        assert first.get("/auth/protected").status_code == 401
        assert login(first, LOCAL_PASSWORD, "r0104-alice").status_code == 401


def test_local_administration_receipts_and_audit_atomicity(engine):
    with browser() as owner, browser("127.0.0.2") as fresh, browser("127.0.0.3") as anonymous:
        assert login(owner).status_code == 200
        assert change(owner, LOCAL_PASSWORD).status_code == 200
        bind_administration(owner)
        assert login(fresh, LOCAL_PASSWORD).status_code == 200
        bind_administration(fresh)
        operation = uuid4()
        payload = {"operation_id": operation, "login": "r0104-receipt", "initial_password": INITIAL_LOCAL_PASSWORD,
                   "grant_app_access": True}
        with ThreadPoolExecutor(max_workers=2) as pool:
            reports = list(pool.map(lambda client: applied(client, "create_user", **payload), (owner, fresh)))
        assert reports[0] == reports[1]
        assert scalar(engine, "SELECT count(*) FROM local_users WHERE login = 'r0104-receipt'") == 1
        assert scalar(engine, "SELECT count(*) FROM app_groups WHERE member_id = :id", id=UUID(reports[0]["user_id"])) == 1
        endpoint = f"{ADMINISTRATION}/operations/{operation}"
        assert anonymous.get(endpoint).status_code == 401
        assert fresh.get(endpoint).json() == reports[0]
        assert fresh.get(f"{ADMINISTRATION}/operations/{uuid4()}").json()["status"] == "unknown"
        assert administration_change(owner, "create_user", **(payload | {"login": "different"})).json()["status"] == "intent_conflict"
        assert administration_change(owner, "create_group", name="unconfirmed", confirmed=1).status_code == 422
        assert administration_change(owner, "create_user", **(payload | {"grant_app_access": False})).json()[
            "status"] == "intent_conflict"
        assert administration_change(owner, "create_user", **(payload | {"grant_app_access": "true"})).status_code == 422
        assert scalar(engine, "SELECT role_id FROM app_role_assignments WHERE group_id = :group",
                      group=UUID(reports[0]["group_id"])) == APP_ACCESS_ROLE_ID
        audit = scalar(engine, "SELECT administration_change FROM security_audit WHERE operation_id = :id", id=operation)
        assert audit["intent"] == {"action": "create_user", "login": "r0104-receipt", "confirmed": True,
                                   "grant_app_access": True}
        assert audit["after"]["app_access"] is True
        assert audit["outcome"] == reports[0]
        assert INITIAL_LOCAL_PASSWORD not in repr(audit)
        assert "$argon2" not in repr(audit)

        assert login(anonymous, INITIAL_LOCAL_PASSWORD, "r0104-receipt").json()["state"] == "password_change_required"
        assert anonymous.get("/auth/protected").json()["code"] == "password_change_required"
        assert change(anonymous, LOCAL_PASSWORD, INITIAL_LOCAL_PASSWORD).status_code == 200
        user_id = UUID(reports[0]["user_id"])
        stored_hash = scalar(engine, "SELECT password_hash FROM local_users WHERE id = :id", id=user_id)
        assert applied(owner, "create_user", **(payload | {"initial_password": "different-secret"})) == reports[0]
        assert scalar(engine, "SELECT password_hash FROM local_users WHERE id = :id", id=user_id) == stored_hash
        assert scalar(engine, "SELECT count(*) FROM security_audit WHERE operation_id = :id", id=operation) == 1

        before = {
            table: scalar(engine, f"SELECT count(*) FROM {table}")
            for table in ("local_users", "app_groups", "app_role_assignments")
        }
        operation = uuid4()
        with failing_audit(engine, "local_administration"):
            assert administration_change(owner, "create_user", operation_id=operation, login="r0104-rollback",
                                         initial_password=INITIAL_LOCAL_PASSWORD, grant_app_access=True).status_code == 503
            assert administration_change(owner, "set_user_enabled", user_id=reports[0]["user_id"],
                                         enabled=False).status_code == 503
            assert administration_change(owner, "set_app_access", group_id=reports[0]["group_id"],
                                         granted=False).status_code == 503
        assert fresh.get(f"{ADMINISTRATION}/operations/{operation}").json()["status"] == "unknown"
        for table, count in before.items():
            assert scalar(engine, f"SELECT count(*) FROM {table}") == count
        assert anonymous.get("/auth/protected").status_code == 200


def test_create_user_access_permissions_and_legacy_receipt(engine, monkeypatch):
    with browser() as owner, browser("127.0.0.2") as operator, browser("127.0.0.3") as new_user:
        assert login(owner).status_code == 200
        assert change(owner, LOCAL_PASSWORD).status_code == 200
        bind_administration(owner)
        actor = local_workspace_user(owner, operator, "fn063-operator")
        group_id = UUID(actor["group_id"])
        roles = {permission: uuid4() for permission in (MANAGE_USERS, MANAGE_ASSIGNMENTS)}
        for permission, role_id in roles.items():
            execute(engine, "INSERT INTO app_roles VALUES (:id, :key, :permission)",
                    id=role_id, key="fn063-fixture-" + permission, permission=permission)
        bind_administration(operator)

        def grant(permission):
            execute(engine, "INSERT INTO app_role_assignments VALUES (:group, :role)",
                    group=group_id, role=roles[permission])

        def revoke(permission, conn):
            conn.execute(text("DELETE FROM app_role_assignments WHERE group_id = :group AND role_id = :role"),
                         {"group": group_id, "role": roles[permission]})

        def create_payload(name, access):
            return {"operation_id": uuid4(), "login": name, "initial_password": INITIAL_LOCAL_PASSWORD,
                    "grant_app_access": access}

        denied = create_payload("fn063-denied", True)
        assert administration_change(operator, "create_user", **denied).status_code == 403
        grant(MANAGE_ASSIGNMENTS)
        assert administration_change(operator, "create_user", **denied).status_code == 403
        assert administration_change(operator, "create_user", **(denied | {"grant_app_access": False})).status_code == 403
        grant(MANAGE_USERS)
        recorded = create_payload("fn063-admitted", True)
        applied(operator, "create_user", **recorded)

        # A confirmed grant waits on the same exclusive barrier as the revocation.
        started = Event()
        context_actor = local_administration.context_actor

        def waiting_actor(*args, **kwargs):
            assert kwargs["lock_access"]
            started.set()
            return context_actor(*args, **kwargs)

        with monkeypatch.context() as patch, ThreadPoolExecutor(max_workers=1) as pool:
            patch.setattr(local_administration, "context_actor", waiting_actor)
            with Session(engine) as db, db.begin():
                lock_policy(db, write=True)
                revoke(MANAGE_ASSIGNMENTS, db)
                pending = pool.submit(administration_change, operator, "create_user", **denied)
                assert started.wait(5)
                assert not pending.done()
            assert pending.result(timeout=5).json()["code"] == "administration_denied"

        assert scalar(engine, "SELECT count(*) FROM local_users WHERE login = :login", login=denied["login"]) == 0
        assert scalar(engine, "SELECT count(*) FROM security_audit WHERE operation_id = :id",
                      id=denied["operation_id"]) == 0
        assert administration_change(operator, "create_user", **recorded).status_code == 403
        assert administration_change(operator, "create_user", **(recorded | {"grant_app_access": False})).status_code == 403
        assert operator.get(f"{ADMINISTRATION}/operations/{recorded['operation_id']}").json()["status"] == "unknown"

        blocked = create_payload("fn063-no-access", False)
        outcome = applied(operator, "create_user", **blocked)
        assert scalar(engine, "SELECT count(*) FROM app_role_assignments WHERE group_id = :group",
                      group=UUID(outcome["group_id"])) == 0
        rejected = login(new_user, INITIAL_LOCAL_PASSWORD, blocked["login"])
        assert rejected.status_code == 401
        assert rejected.json() == {"code": "invalid_credentials"}
        legacy_id = uuid4()
        execute(engine, """
            INSERT INTO security_audit (id, at, kind, actor_id, subject_id, operation_id, administration_change)
            SELECT :id, at, kind, actor_id, subject_id, :id, administration_change
                #- '{intent,grant_app_access}' #- '{after,app_access}'
            FROM security_audit WHERE operation_id = :current
        """, id=legacy_id, current=blocked["operation_id"])
        old_request = {"operation_id": legacy_id, "login": blocked["login"], "initial_password": INITIAL_LOCAL_PASSWORD}
        assert applied(operator, "create_user", **old_request) == outcome
        assert applied(operator, "create_user", **old_request, grant_app_access=False) == outcome
        assert operator.get(f"{ADMINISTRATION}/operations/{legacy_id}").json() == outcome
        grant(MANAGE_ASSIGNMENTS)
        assert administration_change(operator, "create_user", **old_request, grant_app_access=True).json()[
            "status"] == "intent_conflict"


def assignment_command(client, workspace, group, role, revision=None, operation=None):
    return client.post(f"{WORKSPACES}/{workspace}/access", json={
        "group_id": group, "role": role, "expected_revision": revision,
        "operation_id": str(operation or uuid4()), "confirmed": True,
    })


def test_workspace_background_checks_respect_session_idle(engine, monkeypatch):
    with browser() as client:
        assert login(client).status_code == 200
        assert change(client, LOCAL_PASSWORD).status_code == 200
        bind_administration(client)
        workspace = workspace_command(client, "Idle policy workspace").json()["workspace_id"]
        digest = sha256(client.cookies[COOKIE].encode()).digest()
        statement = "SELECT last_seen_at FROM local_sessions WHERE token_hash = :digest"
        baseline = scalar(engine, statement, digest=digest)
        current = baseline
        monkeypatch.setattr(auth_service, "now", lambda: current)
        monkeypatch.setattr(auth_routes, "now", lambda: current)
        endpoint = f"{WORKSPACES}/effective?id={workspace}"
        idle = timedelta(minutes=60)
        tick = timedelta(seconds=15)
        for elapsed in (tick, tick * 2):
            current = baseline + elapsed
            assert client.get(endpoint).json()[0]["role"] == "owner"
            assert scalar(engine, statement, digest=digest) == baseline
        current = baseline + idle - tick
        assert client.get(f"{WORKSPACES}/{workspace}").status_code == 200
        activity = scalar(engine, statement, digest=digest)
        assert activity == current
        for current in (baseline + idle, activity + idle - tick, activity + idle):
            response = client.get(endpoint)
            if current < activity + idle:
                assert response.json()[0]["role"] == "owner"
            else:
                assert response.status_code == 401
                assert response.json() == {"code": "no_session"}
            assert scalar(engine, statement, digest=digest) == activity


def assignment_revision(client, workspace, group):
    rows = client.get(f"{WORKSPACES}/{workspace}/access").json()
    return next(row["revision"] for row in rows if row["group"]["id"] == group)


def lifecycle_command(client, workspace, action, revision, operation=None, *, confirmed=True):
    return client.post(WORKSPACES, json={
        "operation_id": str(operation or uuid4()), "confirmed": confirmed,
        "action": action, "workspace_id": str(workspace), "expected_lifecycle_revision": revision,
    })


def check_engineering_write(engine, client, workspace, denial=None):
    # Construct the request context for the real transaction guard without adding an HTTP operation.
    request = Request({
        "type": "http",
        "headers": [
            (b"cookie", f"{COOKIE}={client.cookies[COOKIE]}".encode()),
            (b"x-netmap-settings-context", client.headers["X-NetMap-Settings-Context"].encode()),
        ],
        "app": app,
    })
    with Session(engine) as db, db.begin():
        if denial:
            with pytest.raises(auth_routes.Denied) as denied:
                workspaces.require_engineering_write(db, request, UUID(workspace))
            assert denied.value.code == denial
        else:
            assert workspaces.require_engineering_write(db, request, UUID(workspace)).id == UUID(workspace)


def test_workspace_lifecycle_preserves_identity_authority_and_receipt(engine):
    with browser() as owner, browser("127.0.0.2") as participant:
        assert login(owner).status_code == 200
        assert change(owner, LOCAL_PASSWORD).status_code == 200
        bind_administration(owner)
        member = local_workspace_user(owner, participant, "r0107-participant")
        created = workspace_command(owner, "R01-07 Lifecycle visible", description="Preserved").json()
        workspace = created["workspace_id"]
        endpoint = f"{WORKSPACES}/{workspace}"
        initial_map = owner.get(endpoint + "/system-map").json()
        initial = initial_map["workspace"]
        revision = initial["lifecycle_revision"]
        assert initial["active"] and initial["can_write"]
        check_engineering_write(engine, owner, workspace)
        assert assignment_command(owner, workspace, member["group_id"], "reader").json()["status"] == "applied"
        assert lifecycle_command(participant, workspace, "archive", revision).json() == {
            "code": "workspace_lifecycle_denied",
        }
        check_engineering_write(engine, participant, workspace, "workspace_write_denied")
        reader_revision = assignment_revision(owner, workspace, member["group_id"])
        assert assignment_command(owner, workspace, member["group_id"], "editor",
                                  reader_revision).json()["status"] == "applied"
        check_engineering_write(engine, participant, workspace)
        assignments = owner.get(endpoint + "/access").json()

        assert lifecycle_command(owner, workspace, "archive", revision, confirmed=False).status_code == 422
        operation = uuid4()
        receipt = f"{WORKSPACES}/operations/{operation}"
        with failing_audit(engine, "workspace_lifecycle"):
            assert lifecycle_command(owner, workspace, "archive", revision, operation).status_code == 503
        assert owner.get(receipt).json()["status"] == "unknown"
        assert owner.get(endpoint + "/system-map").json() == initial_map
        archived_outcome = lifecycle_command(owner, workspace, "archive", revision, operation).json()
        assert archived_outcome == {"status": "applied", "action": "archive", "workspace_id": workspace}
        assert owner.get(receipt).json() == archived_outcome
        assert participant.get(receipt).json()["status"] == "unknown"
        assert lifecycle_command(owner, workspace, "archive", revision, operation).json() == archived_outcome
        assert lifecycle_command(owner, workspace, "restore", revision, operation).json()["status"] == "intent_conflict"

        archived = owner.get(endpoint).json()
        assert archived["lifecycle_revision"] != revision
        assert archived["metadata_revision"] == initial["metadata_revision"]
        assert not archived["active"] and archived["can_read"] and not archived["can_write"]
        assert archived["can_manage_access"] and archived["can_edit_metadata"]
        assert archived["description"] == "Preserved"
        assert owner.get(endpoint + "/access").json() == assignments
        shared_map = participant.get(endpoint + "/system-map").json()
        assert shared_map["id"] == initial_map["id"]
        assert shared_map["workspace"]["id"] == workspace
        assert shared_map["workspace"]["role"] == "editor"
        assert not shared_map["workspace"]["can_write"]
        for client in (owner, participant):
            check_engineering_write(engine, client, workspace, "workspace_write_denied")
        event = scalar(engine, "SELECT workspace_change FROM security_audit WHERE workspace_operation_id = :id",
                       id=operation)
        assert event["before"] == {"active": True, "lifecycle_revision": revision}
        assert event["after"] == {"active": False, "lifecycle_revision": archived["lifecycle_revision"]}
        assert event["outcome"] == archived_outcome

        hidden = workspace_command(owner, "R01-07 Lifecycle hidden").json()["workspace_id"]
        hidden_revision = owner.get(f"{WORKSPACES}/{hidden}").json()["lifecycle_revision"]
        assert lifecycle_command(owner, hidden, "archive", hidden_revision).json()["status"] == "applied"
        assert lifecycle_command(owner, hidden, "archive", hidden_revision, operation).json()["status"] == "intent_conflict"
        for state, expected in (("active", []), ("archived", [workspace]), ("all", [workspace])):
            rows = participant.get(WORKSPACES, params={"q": "R01-07 Lifecycle", "state": state}).json()["items"]
            assert [row["id"] for row in rows] == expected
        assert participant.get(WORKSPACES).json()["items"] == []
        assert participant.get(WORKSPACES, params={"state": "invalid"}).status_code == 422
        batch = participant.get(f"{WORKSPACES}/effective", params=[("id", workspace), ("id", hidden)]).json()
        assert batch == [shared_map["workspace"]]
        check_engineering_write(engine, participant, hidden, "workspace_unavailable")
        for suffix in ("", "/system-map", "/access"):
            assert participant.get(f"{WORKSPACES}/{hidden}{suffix}").json() == {"code": "workspace_unavailable"}
        assert lifecycle_command(participant, hidden, "restore", hidden_revision).status_code == 404
        assert lifecycle_command(participant, workspace, "restore", archived["lifecycle_revision"]).status_code == 403

        assert workspace_command(owner, "Edited in archive", workspace=workspace,
                                 revision=initial["metadata_revision"]).json()["status"] == "applied"
        access_operation = uuid4()
        member_revision = assignment_revision(owner, workspace, member["group_id"])
        assert assignment_command(owner, workspace, member["group_id"], "reader",
                                  member_revision, access_operation).json()["status"] == "applied"
        assert owner.get(f"{endpoint}/access/operations/{access_operation}").json()["status"] == "applied"
        assert participant.get(WORKSPACES, params={"state": "archived"}).json()["items"][0]["role"] == "reader"
        assert participant.get(endpoint + "/system-map").json()["id"] == initial_map["id"]
        owner_revision = assignment_revision(owner, workspace, str(ADMIN_GROUP_ID))
        assert assignment_command(owner, workspace, str(ADMIN_GROUP_ID), None,
                                  owner_revision).json()["status"] == "protected_target"
        updated = owner.get(endpoint).json()
        assert updated["metadata_revision"] != initial["metadata_revision"]
        assert updated["lifecycle_revision"] == archived["lifecycle_revision"]
        assert lifecycle_command(owner, workspace, "restore", archived["lifecycle_revision"]).json()["status"] == "applied"
        assert lifecycle_command(owner, workspace, "archive", revision).json()["status"] == "revision_conflict"
        assert lifecycle_command(owner, workspace, "archive", revision, operation).json() == archived_outcome
        restored = owner.get(endpoint).json()
        assert restored["active"] and restored["can_write"]
        assert restored["metadata_revision"] == updated["metadata_revision"]
        assert restored["lifecycle_revision"] not in (archived["lifecycle_revision"], revision)


def test_workspace_lifecycle_concurrent_transitions_and_receipt_authority(engine, monkeypatch):
    with browser() as owner, browser("127.0.0.2") as other:
        assert login(owner).status_code == 200
        assert change(owner, LOCAL_PASSWORD).status_code == 200
        bind_administration(owner)
        member = local_workspace_user(owner, other, "r0107-concurrent-owner")
        workspace = workspace_command(owner, "R01-07 Concurrent archive").json()["workspace_id"]
        assert assignment_command(owner, workspace, member["group_id"], "owner").json()["status"] == "applied"
        revision = owner.get(f"{WORKSPACES}/{workspace}").json()["lifecycle_revision"]
        def archive(client):
            return lifecycle_command(client, workspace, "archive", revision).json()["status"]

        with ThreadPoolExecutor(max_workers=2) as pool:
            assert sorted(pool.map(archive, (owner, other))) == ["applied", "revision_conflict"]
        archived = other.get(f"{WORKSPACES}/{workspace}").json()
        operation = uuid4()
        outcome = lifecycle_command(other, workspace, "restore", archived["lifecycle_revision"], operation).json()
        assert outcome["status"] == "applied"
        assert other.get(f"{WORKSPACES}/operations/{operation}").json() == outcome
        current = other.get(f"{WORKSPACES}/{workspace}").json()
        locked, check_started, release = Event(), Event(), Event()
        get_workspace = workspaces.get_workspace

        def held_workspace(*args, write=None):
            if write == "engineering":
                check_started.set()
            result = get_workspace(*args, write=write)
            if write == "lifecycle":
                locked.set()
                assert release.wait(5)
            return result

        monkeypatch.setattr(workspaces, "get_workspace", held_workspace)
        with ThreadPoolExecutor(max_workers=2) as pool:
            transition = pool.submit(lifecycle_command, other, workspace, "archive", current["lifecycle_revision"])
            try:
                assert locked.wait(5)
                engineering = pool.submit(check_engineering_write, engine, owner, workspace, "workspace_write_denied")
                assert check_started.wait(5)
                assert not engineering.done()
            finally:
                release.set()
            assert transition.result().json()["status"] == "applied"
            engineering.result()
        assert assignment_command(owner, workspace, member["group_id"], "editor",
                                  assignment_revision(owner, workspace, member["group_id"])).json()["status"] == "applied"
        assert other.get(f"{WORKSPACES}/operations/{operation}").json()["status"] == "unknown"


def test_workspace_access_roles_intents_and_owner_transfer(engine):
    with browser() as admin_client, browser("127.0.0.2") as first, browser("127.0.0.3") as second:
        assert login(admin_client).status_code == 200
        assert change(admin_client, LOCAL_PASSWORD).status_code == 200
        bind_administration(admin_client)
        a = local_workspace_user(admin_client, first, "r0106-reader-editor")
        b = local_workspace_user(admin_client, second, "r0106-owner-transfer")
        for user in (a, b):
            applied(admin_client, "set_workspace_create", group_id=user["group_id"], granted=True)
        workspace = workspace_command(first, "R01-06 Transfer").json()["workspace_id"]
        private = workspace_command(second, "R01-06 Private").json()["workspace_id"]
        a_group, b_group = a["group_id"], b["group_id"]
        team = applied(admin_client, "create_group", name="R01-06 Overlap")["group_id"]
        applied(admin_client, "set_membership", group_id=team, user_id=b["user_id"], member=True)
        endpoint = f"{WORKSPACES}/{workspace}/access"
        absent = uuid4()
        for client, hidden in ((admin_client, workspace), (second, workspace), (first, private)):
            for suffix in ("", "/groups?q=r01", f"/operations/{absent}"):
                assert client.get(f"{WORKSPACES}/{hidden}/access{suffix}").json() == client.get(
                    f"{WORKSPACES}/{absent}/access{suffix}").json() == {"code": "workspace_unavailable"}
        groups = first.get(endpoint + "/groups?q=r0106").json()["items"]
        assert groups and all(set(group) == {"id", "name", "personal"} for group in groups)
        assert b_group in {group["id"] for group in groups}
        assert first.get(endpoint + "/groups?q=r01-06").json()["items"] == [{
            "id": team, "name": "R01-06 Overlap", "personal": False,
        }]
        assert a_group not in {group["id"] for group in groups}
        assert first.get(endpoint + "/groups?q=%25").json() == {"items": [], "next_cursor": None}
        execute(engine, """
            INSERT INTO app_groups (id, name)
            SELECT gen_random_uuid(), 'selector-page-' || lpad(CAST(i AS text), 2, '0') FROM generate_series(1, 26) i
        """)
        first_page = first.get(endpoint + "/groups", params={"q": "selector-page-"}).json()
        assert len(first_page["items"]) == 25 and first_page["next_cursor"]
        second_page = first.get(endpoint + "/groups", params={
            "q": "selector-page-", "cursor": first_page["next_cursor"],
        }).json()
        assert second_page["next_cursor"] is None
        assert [row["name"] for row in first_page["items"] + second_page["items"]] == [
            f"selector-page-{index:02}" for index in range(1, 27)
        ]
        empty_query_page = first.get(endpoint + "/groups").json()
        assert len(empty_query_page["items"]) == 25
        assert a_group not in {row["id"] for row in empty_query_page["items"]}
        assert first.get(endpoint + "/groups", params={"cursor": "malformed"}).status_code == 422
        assert assignment_command(first, workspace, a_group, "editor",
                                  assignment_revision(first, workspace, a_group)).json()["status"] == "protected_target"
        assert assignment_command(first, workspace, team, "reader").json()["status"] == "applied"
        summary = second.get(f"{WORKSPACES}/{workspace}").json()
        assert (summary["role"], summary["can_read"], summary["can_write"], summary["can_edit_metadata"],
                summary["can_manage_access"]) == ("reader", True, False, False, False)
        assert second.get(endpoint).status_code == 403
        intent = uuid4()
        with failing_audit(engine, "workspace_access"):
            assert assignment_command(first, workspace, b_group, "editor", operation=intent).status_code == 503
        assert first.get(f"{endpoint}/operations/{intent}").json() == {"status": "unknown"}
        assert assignment_command(first, workspace, b_group, "editor", operation=intent).json() == {"status": "applied"}
        assert assignment_command(first, workspace, b_group, "editor", operation=intent).json() == {"status": "applied"}
        assert assignment_command(first, workspace, b_group, "owner", operation=intent).json() == {"status": "intent_conflict"}
        assert first.get(f"{endpoint}/operations/{intent}").json() == {"status": "applied"}
        assert second.get(f"{WORKSPACES}/{private}/access/operations/{intent}").json() == {"status": "unknown"}
        assert scalar(engine, "SELECT count(*) FROM security_audit WHERE workspace_operation_id = :id", id=intent) == 1
        b_revision = assignment_revision(first, workspace, b_group)
        event = scalar(engine, "SELECT workspace_change FROM security_audit WHERE workspace_operation_id = :id", id=intent)
        assert (event["group_id"], event["before"], event["after"]) == (
            b_group, None, {"role": "editor", "revision": b_revision},
        )
        summary = second.get(f"{WORKSPACES}/{workspace}/system-map").json()["workspace"]
        assert summary["role"] == "editor" and summary["can_write"] and not summary["can_edit_metadata"]
        assert workspace_command(second, "Denied", workspace=workspace,
                                 revision=summary["metadata_revision"]).status_code == 403
        batch = second.get(f"{WORKSPACES}/effective", params=[("id", workspace), ("id", private), ("id", str(absent))]).json()
        assert {row["id"]: row["role"] for row in batch} == {workspace: "editor", private: "owner"}
        assert assignment_command(first, workspace, team, None,
                                  assignment_revision(first, workspace, team)).json()["status"] == "applied"
        assert second.get(f"{WORKSPACES}/{workspace}").json()["role"] == "editor"
        assert assignment_command(first, workspace, b_group, "owner", b_revision).json()["status"] == "applied"
        assert assignment_command(first, workspace, b_group, "reader", b_revision).json()["status"] == "revision_conflict"
        self_change = uuid4()
        previous = assignment_revision(first, workspace, a_group)
        response = assignment_command(first, workspace, a_group, "editor", previous, self_change)
        assert response.status_code == 403
        assert response.json() == {"code": "workspace_access_denied"}
        assert first.get(f"{WORKSPACES}/{workspace}").json()["role"] == "editor"
        assert first.get(f"{endpoint}/operations/{self_change}").status_code == 403
        assert assignment_command(first, workspace, a_group, "editor", previous, self_change).status_code == 403
        for role in ("reader", None):
            assert assignment_command(second, workspace, a_group, role,
                                      assignment_revision(second, workspace, a_group)).json()["status"] == "applied"
            response = first.get(f"{WORKSPACES}/{workspace}")
            assert response.json().get("role") == role
            assert response.status_code == (200 if role else 404)
        assert administration_change(admin_client, "set_user_enabled", user_id=b["user_id"],
                                     enabled=False).json()["status"] == "protected_target"
        assert administration_change(admin_client, "set_app_access", group_id=b_group,
                                     granted=False).json()["status"] == "protected_target"
        assert assignment_command(second, workspace, a_group, "owner").json()["status"] == "applied"
        self_revoke = uuid4()
        b_revision = assignment_revision(second, workspace, b_group)
        response = assignment_command(second, workspace, b_group, None, b_revision, self_revoke)
        assert response.status_code == 404
        assert response.json() == {"code": "workspace_unavailable"}
        assert second.get(f"{endpoint}/operations/{self_revoke}").status_code == 404
        assert assignment_command(second, workspace, b_group, None, b_revision, self_revoke).status_code == 404
        assert second.get(f"{WORKSPACES}/{private}").json()["role"] == "owner"


@pytest.mark.parametrize("archived", [False, True])
def test_workspace_access_global_grants_and_membership(engine, archived):
    with browser() as admin_client, browser("127.0.0.2") as owner, browser("127.0.0.3") as member:
        assert login(admin_client).status_code == 200
        assert change(admin_client, LOCAL_PASSWORD).status_code == 200
        bind_administration(admin_client)
        suffix = "-archive" if archived else ""
        a = local_workspace_user(admin_client, owner, "r0106-membership-owner" + suffix)
        b = local_workspace_user(admin_client, member, "r0106-membership-member" + suffix)
        dormant = create_local_user(admin_client, "r0106-membership-dormant" + suffix)
        applied(admin_client, "set_workspace_create", group_id=a["group_id"], granted=True)
        workspace = workspace_command(owner, "R01-06 Scoped membership").json()["workspace_id"]
        if archived:
            revision = owner.get(f"{WORKSPACES}/{workspace}").json()["lifecycle_revision"]
            assert lifecycle_command(owner, workspace, "archive", revision).json()["status"] == "applied"
        group = applied(admin_client, "create_group", name="R01-06 Regular owners" + suffix)["group_id"]
        applied(admin_client, "set_membership", group_id=group, user_id=dormant["user_id"], member=True)
        assert assignment_command(owner, workspace, group, "owner").json()["status"] == "applied"
        for user in (str(ADMIN_ID), b["user_id"]):
            denied = administration_change(admin_client, "set_membership", group_id=group, user_id=user, member=True)
            assert denied.json() == {"status": "protected_target", "user_id": None, "group_id": None}
        app_group = applied(admin_client, "create_group", name="R01-06 Dormant application access" + suffix)["group_id"]
        applied(admin_client, "set_app_access", group_id=app_group, granted=True)
        denied = administration_change(admin_client, "set_membership", group_id=app_group,
                                       user_id=dormant["user_id"], member=True)
        assert denied.json()["status"] == "protected_target"
        for target in (group, dormant["group_id"]):
            assert administration_change(admin_client, "set_app_access", group_id=target,
                                         granted=True).json()["status"] == "protected_target"
        assert assignment_command(owner, workspace, b["group_id"], "owner").json()["status"] == "applied"
        # An alternative assignment already gives the same role.
        applied(admin_client, "set_membership", group_id=group, user_id=b["user_id"], member=True)
        applied(admin_client, "set_user_enabled", user_id=b["user_id"], enabled=False)
        assert administration_change(admin_client, "set_user_enabled", user_id=b["user_id"],
                                     enabled=True).json()["status"] == "protected_target"
        assert assignment_command(owner, workspace, str(ADMIN_GROUP_ID), "owner").json()["status"] == "applied"
        applied(admin_client, "set_user_enabled", user_id=b["user_id"], enabled=True)
        applied(admin_client, "set_app_access", group_id=dormant["group_id"], granted=True)
        applied(admin_client, "set_membership", group_id=group, user_id=b["user_id"], member=False)
        assert login(member, LOCAL_PASSWORD, "r0106-membership-member" + suffix).status_code == 200
        bind_administration(member)
        assert member.get(f"{WORKSPACES}/{workspace}").json()["role"] == "owner"
        assert administration_change(member, "set_membership", group_id=group, user_id=b["user_id"],
                                     member=True).status_code == 403
        # A local administrator with the delegated administrative capabilities cannot grant itself creation.
        for permission in (MANAGE_MEMBERSHIP, MANAGE_ASSIGNMENTS):
            role = uuid4()
            execute(engine, "INSERT INTO app_roles VALUES (:id, :key, :permission)",
                    id=role, key="r0106-fixture-" + permission + suffix, permission=permission)
            execute(engine, "INSERT INTO app_role_assignments VALUES (:group, :role)",
                    group=UUID(b["group_id"]), role=role)
        creators = applied(admin_client, "create_group", name="R01-06 Creation group" + suffix)["group_id"]
        applied(admin_client, "set_workspace_create", group_id=creators, granted=True)
        assert administration_change(member, "set_membership", group_id=creators, user_id=b["user_id"],
                                     member=True).json()["status"] == "protected_target"
        applied(member, "set_workspace_create", group_id=creators, granted=False)
        own = applied(admin_client, "create_group", name="R01-06 Limited admin group" + suffix)["group_id"]
        applied(admin_client, "set_membership", group_id=own, user_id=b["user_id"], member=True)
        assert administration_change(member, "set_workspace_create", group_id=own, granted=True).json()[
            "status"] == "protected_target"
        # Leave one effective ordinary-group owner with both app access paths tested.
        assert assignment_command(owner, workspace, b["group_id"], None,
                                  assignment_revision(owner, workspace, b["group_id"])).json()["status"] == "applied"
        assert assignment_command(owner, workspace, str(ADMIN_GROUP_ID), None,
                                  assignment_revision(owner, workspace, str(ADMIN_GROUP_ID))).json()["status"] == "applied"
        assert assignment_command(owner, workspace, a["group_id"], "reader",
                                  assignment_revision(owner, workspace, a["group_id"])).status_code == 403
        assert administration_change(admin_client, "set_membership", group_id=group,
                                     user_id=dormant["user_id"], member=False).json()["status"] == "protected_target"
        assert administration_change(admin_client, "set_app_access", group_id=dormant["group_id"],
                                     granted=False).json()["status"] == "protected_target"
        assert administration_change(admin_client, "set_user_enabled", user_id=dormant["user_id"],
                                     enabled=False).json()["status"] == "protected_target"


@pytest.mark.parametrize("lifecycle", [False, True])
def test_workspace_revoke_precedes_concurrent_write(engine, monkeypatch, lifecycle):
    with browser() as admin_client, browser("127.0.0.2") as owner, browser("127.0.0.3") as other:
        assert login(admin_client).status_code == 200
        assert change(admin_client, LOCAL_PASSWORD).status_code == 200
        bind_administration(admin_client)
        suffix = "-lifecycle" if lifecycle else ""
        a = local_workspace_user(admin_client, owner, "r0106-race-a" + suffix)
        b = local_workspace_user(admin_client, other, "r0106-race-b" + suffix)
        applied(admin_client, "set_workspace_create", group_id=a["group_id"], granted=True)
        workspace = workspace_command(owner, "R01-06 Revocation wins").json()["workspace_id"]
        assert assignment_command(owner, workspace, b["group_id"], "owner").json()["status"] == "applied"
        revision = assignment_revision(owner, workspace, b["group_id"])
        summary = other.get(f"{WORKSPACES}/{workspace}").json()
        inside, release, write_entered = Event(), Event(), Event()
        apply = workspace_assignments.apply_assignment
        context_actor = workspaces.context_actor

        def held_assignment(*args):
            result = apply(*args)
            inside.set()
            assert release.wait(5)
            return result

        def competing_writer(*args, **kwargs):
            write_entered.set()
            return context_actor(*args, **kwargs)

        monkeypatch.setattr(workspace_assignments, "apply_assignment", held_assignment)
        monkeypatch.setattr(workspaces, "context_actor", competing_writer)
        with ThreadPoolExecutor(max_workers=2) as pool:
            revoke = pool.submit(assignment_command, owner, workspace, b["group_id"], "editor", revision)
            try:
                assert inside.wait(5)
                if lifecycle:
                    write = pool.submit(lifecycle_command, other, workspace, "archive", summary["lifecycle_revision"])
                else:
                    write = pool.submit(workspace_command, other, "Late write", workspace=workspace,
                                        revision=summary["metadata_revision"])
                assert write_entered.wait(5)
                assert not write.done()
            finally:
                release.set()
            assert revoke.result().json()["status"] == "applied"
            assert write.result().status_code == 403


def test_workspace_roles_and_lifecycle_migrate_existing_identity(deployed):
    database = "netmap_r0106_upgrade"
    with deployed.connect().execution_options(isolation_level="AUTOCOMMIT") as conn:
        conn.execute(text("CREATE DATABASE netmap_r0106_upgrade"))
    historic = create_engine(deployed.url.set(database=database), hide_parameters=True)
    env = {"POSTGRES_DB": database}
    try:
        assert command("alembic", "upgrade", "g2_0007", changes=env).returncode == 0
        execute(historic, """
            INSERT INTO local_users (id, login, password_hash, enabled, must_change_password)
            VALUES (:admin, 'existing-admin', 'existing-hash', true, true)
        """, admin=ADMIN_ID)
        execute(historic, "INSERT INTO app_groups (id, member_id) VALUES (:group, :admin)",
                group=ADMIN_GROUP_ID, admin=ADMIN_ID)
        workspace, map_id, revision = uuid4(), uuid4(), uuid4()
        with historic.begin() as conn:
            conn.execute(text("INSERT INTO network_workspaces VALUES (:id, 'Existing', 'Metadata', true, :rev)"),
                         {"id": workspace, "rev": revision})
            conn.execute(text("INSERT INTO workspace_system_maps VALUES (:workspace, :map)"),
                         {"workspace": workspace, "map": map_id})
            conn.execute(text("INSERT INTO workspace_role_assignments VALUES (:workspace, :group, 'owner')"),
                         {"workspace": workspace, "group": ADMIN_GROUP_ID})
        result = command("alembic", "upgrade", "g2_0008", changes=env)
        assert result.returncode == 0, result.stderr
        assignment = scalar(historic, "SELECT revision FROM workspace_role_assignments")
        execute(historic, "UPDATE network_workspaces SET active = false")
        assert command("alembic", "upgrade", "g2_0009", changes=env).returncode == 0
        lifecycle_revision = scalar(historic, "SELECT lifecycle_revision FROM network_workspaces")
        result = command("alembic", "upgrade", "head", changes=env)
        assert result.returncode == 0, result.stderr
        assert command("alembic", "check", changes=env).returncode == 0
        with historic.connect() as conn:
            row = conn.execute(text("""
                SELECT w.id, w.metadata_revision, w.name, w.description, m.id, a.group_id, g.member_id, a.role,
                       a.revision, w.active, w.lifecycle_revision
                FROM network_workspaces w JOIN workspace_system_maps m ON m.workspace_id = w.id
                JOIN workspace_role_assignments a ON a.workspace_id = w.id JOIN app_groups g ON g.id = a.group_id
            """)).one()
        assert tuple(row[:-1]) == (
            workspace, revision, "Existing", "Metadata", map_id, ADMIN_GROUP_ID, ADMIN_ID, "owner", assignment, False,
        )
        assert row.lifecycle_revision == lifecycle_revision
        assert scalar(historic, "SELECT role FROM library_assignments WHERE group_id = :group",
                      group=ADMIN_GROUP_ID) == "administrator"
        assert scalar(historic, "SELECT count(*) FROM port_types") == 77
    finally:
        historic.dispose()
        with deployed.connect().execution_options(isolation_level="AUTOCOMMIT") as conn:
            conn.execute(text("DROP DATABASE netmap_r0106_upgrade"))


LIBRARY = "/auth/library"
PORT_LIST = LIBRARY + "/port-types"
PORT_DATA = {"name": "LC Duplex", "color": "#a0b1c2", "medium": "FIBER", "members": ["A", "B"]}


def port_rows(client, **query):
    return client.post(PORT_LIST + "/query", json=query)


def port_options(client, column, **query):
    return client.post(PORT_LIST + "/options", json={"column": column, **query})


def include(*values):
    return {"mode": "include", "values": values}


def library_change(client, action, *, operation=None, **fields):
    return client.post(LIBRARY + "/operations", json={
        "action": action, "operation_id": str(operation or uuid4()), "confirmed": True, **fields,
    })


def assign_library(client, group, role, revision=None):
    return library_change(client, "assign", group_id=group, role=role, expected_revision=revision)


def library_administrator(client):
    assert login(client).status_code == 200
    assert change(client, LOCAL_PASSWORD).status_code == 200
    bind_administration(client)
    assert client.get(LIBRARY + "/authority").json() == "administrator"


def applicability_target(row):
    return {field: row[field] for field in ("id", "revision")}


def applicability_read(client, catalog, **query):
    return client.post(f"{LIBRARY}/{catalog}/applicability/query", json=query)


def new_applicability_types(client, suffix=""):
    data = PORT_DATA | {"name": "Applicability termination " + suffix}
    cable = CABLE_DATA | {"name": "Applicability cable " + suffix}
    port_id = library_change(client, "create", data=data).json()["id"]
    port = client.get(f"{PORT_LIST}/{port_id}").json()
    return data, port, cable, physical_create(client, CABLES, cable)


def test_r0202d_intersection_and_media_invariants(engine):
    with browser() as client:
        library_administrator(client)
        data, a, _, x = new_applicability_types(client, "A")
        _, b, _, y = new_applicability_types(client, "B")
        _, c, cable_data, _ = new_applicability_types(client, "C")
        unknown = physical_create(client, CABLES, cable_data | {"fiber_type": None})
        fresh = lambda row: client.get(f"{LIBRARY}/{CABLES}/{row['id']}").json()
        for port, peers in ((a, [x]), (b, [x, y]), (c, [y])):
            selected = [applicability_target(fresh(peer)) for peer in peers]
            result = library_change(client, "edit", data=data, applicability=selected, **physical_target(port))
            assert result.json()["status"] == "applied", result.text
        identities = [UUID(row["id"]) for row in (a, b, c, x, y, unknown)]
        first, middle, last, cable_x, cable_y, other = identities
        with Session(engine) as db:
            assert common_cable_types(db, first, middle) == common_cable_types(db, middle, first) == [cable_x]
            assert common_cable_types(db, middle, last) == [cable_y]
            assert common_cable_types(db, first, last) == []
            assert set(common_cable_types(db, middle, middle)) == {cable_x, cable_y}
            assert cable_type_applies(db, first, middle, cable_x)
            assert not cable_type_applies(db, first, middle, other)
        current_c = client.get(f"{PORT_LIST}/{c['id']}").json()
        assert library_change(client, "edit", data=data, **physical_target(current_c),
                              applicability=list(map(applicability_target, [fresh(y), unknown]))).json()["status"] == "applied"
        with Session(engine) as db:
            assert cable_type_applies(db, last, last, other)
            assert not cable_type_applies(db, middle, last, other)
        assert mount_change(client, CABLES, "archive", **physical_target(fresh(x))).json()["status"] == "applied"
        with Session(engine) as db:
            assert not cable_type_applies(db, first, middle, cable_x)
        assert mount_change(client, CABLES, "edit", data=cable_data | {"fiber_type": None},
                            **physical_target(fresh(y))).json()["status"] == "applicability_review_required"
        copper = physical_create(client, CABLES, cable_data | {"medium": "COPPER", "fiber_type": None})
        before = client.get(f"{PORT_LIST}/{a['id']}").json()
        assert library_change(client, "edit", data=data, applicability=[applicability_target(copper)],
                              **physical_target(before)).json()["status"] == "applicability_unavailable"
        assert client.get(f"{PORT_LIST}/{a['id']}").json() == before
        for statement, params, constraint in (
            ("INSERT INTO port_type_cable_types VALUES (:port, :cable)",
             {"port": first, "cable": copper["id"]}, "ck_applicability_medium"),
            ("INSERT INTO port_type_cable_types VALUES (:port, :cable)",
             {"port": first, "cable": cable_x}, "port_type_cable_types_pkey"),
            ("UPDATE port_types SET medium = 'COPPER' WHERE id = :port",
             {"port": first}, "ck_applicability_medium"),
        ):
            with pytest.raises(IntegrityError) as failure:
                execute(engine, statement, **params)
            assert failure.value.orig.diag.constraint_name == constraint
        assert library_change(client, "edit", data=data | {"medium": "COPPER"},
                              applicability=[applicability_target(copper)], **physical_target(before)).json()["status"] == "applied"
        assert [row["id"] for row in applicability_read(
            client, "port-types", view="assigned", source_id=a["id"],
        ).json()["items"]] == [copper["id"]]


@pytest.mark.parametrize("opposite_action", ["edit", "structure", "archive", "delete"])
@pytest.mark.parametrize("port_first", [False, True])
def test_r0202d_opposite_write_orders(engine, monkeypatch, opposite_action, port_first):
    with browser() as client:
        library_administrator(client)
        data, port, cable_data, cable = new_applicability_types(client)
        started, queued, release = Event(), Event(), Event()
        apply = library.apply_applicable_type_change
        current_actor = library.context_actor

        def watch_actor(*args, **kwargs):
            if started.is_set():
                queued.set()
            return current_actor(*args, **kwargs)

        def watch_apply(db, model, operation):
            result = apply(db, model, operation)
            if not started.is_set():
                started.set()
                assert release.wait(5)
            return result

        monkeypatch.setattr(library, "context_actor", watch_actor)
        monkeypatch.setattr(library, "apply_applicable_type_change", watch_apply)

        def from_port():
            return library_change(client, "edit", data=data, applicability=[applicability_target(cable)],
                                  **physical_target(port)).json()

        def from_cable():
            fields = {}
            if opposite_action == "edit":
                fields = {"data": cable_data, "applicability": [applicability_target(port)]}
            elif opposite_action == "structure":
                fields = {"data": cable_data | {"medium": "COPPER", "fiber_type": None}, "applicability": []}
            action = "edit" if opposite_action == "structure" else opposite_action
            return mount_change(client, CABLES, action, **physical_target(cable), **fields).json()

        first, second = (from_port, from_cable) if port_first else (from_cable, from_port)
        with ThreadPoolExecutor(max_workers=2) as pool:
            lead = pool.submit(first)
            try:
                assert started.wait(5)
                follow = pool.submit(second)
                assert queued.wait(5) and not follow.done()
            finally:
                release.set()
            assert lead.result(timeout=5)["status"] == "applied"
            assert follow.result(timeout=5)["status"] == "revision_conflict"
        linked = port_first or opposite_action == "edit"
        assert scalar(engine, """
            SELECT EXISTS (SELECT 1 FROM port_type_cable_types WHERE port_type_id = :port AND cable_type_id = :cable)
        """, port=port["id"], cable=cable["id"]) is linked
        assert (client.get(f"{PORT_LIST}/{port['id']}").json()["revision"] != port["revision"]) is linked


def test_r0202d_create_receipts_archive_and_paged_references(engine):
    with browser() as client:
        library_administrator(client)
        _, port, cable_data, cable = new_applicability_types(client)
        intent = uuid4()
        create = {"data": cable_data | {"name": "R0202D receipt"},
                  "applicability": [applicability_target(port)]}
        with failing_audit(engine, "library_change"):
            assert mount_change(client, CABLES, "create", operation=intent, **create).status_code == 503
        assert client.get(f"{LIBRARY}/operations/{intent}").json()["status"] == "unknown"
        assert client.get(f"{PORT_LIST}/{port['id']}").json()["revision"] == port["revision"]
        response = mount_change(client, CABLES, "create", operation=intent, **create)
        receipt = response.json()
        assert receipt["status"] == "applied", response.text
        assert client.get(f"{LIBRARY}/operations/{intent}").json() == receipt
        assert mount_change(client, CABLES, "create", operation=intent, **create).json() == receipt
        assert mount_change(client, CABLES, "create", operation=intent,
                            **(create | {"applicability": []})).status_code == 409
        audit = scalar(engine, "SELECT library_change->'applicability' FROM security_audit WHERE library_operation_id = :id",
                       id=intent)
        assert audit["added"] == [{"port_type_id": port["id"], "cable_type_id": receipt["id"]}]
        assert audit["opposite_revisions"][0]["before"] == port["revision"]
        current = client.get(f"{LIBRARY}/{CABLES}/{receipt['id']}").json()
        assert mount_change(client, CABLES, "archive", **physical_target(current)).json()["status"] == "applied"
        assigned = applicability_read(client, "port-types", view="assigned", source_id=port["id"]).json()
        assert [row["id"] for row in assigned["items"]] == [receipt["id"]]
        assert not assigned["items"][0]["active"]
        available = applicability_read(client, "port-types", view="available", medium="FIBER", q="R0202D receipt")
        assert available.json()["items"] == []
        assert applicability_read(client, "port-types", view="references", ids=[receipt["id"], receipt["id"]]
                                  ).json()["items"] == assigned["items"]
        assert mount_change(client, CABLES, "create", data=cable_data,
                            applicability=[applicability_target(port)] * 2).status_code == 422
        execute(engine, """
            INSERT INTO port_types (id, name, description, color, medium, members, active, revision)
            SELECT gen_random_uuid(), 'R0202D page ' || lpad(n::text, 2, '0'), NULL, '#112233', 'FIBER',
                   ARRAY['1'], true, gen_random_uuid()
            FROM generate_series(1, 53) AS n
        """)
        cursor = None
        targets = []
        for count in (25, 25, 3):
            page = applicability_read(client, CABLES, view="available", medium="FIBER", cursor=cursor,
                                      q="R0202D page").json()
            assert len(page["items"]) == count
            cursor = page["next_cursor"]
            targets += list(map(applicability_target, page["items"]))
        assert cursor is None and len({row["id"] for row in targets}) == 53
        assert mount_change(client, CABLES, "edit", data=cable_data, applicability=targets,
                            **physical_target(cable)).json()["status"] == "applied"
        cursor = None
        linked = []
        for count in (25, 25, 3):
            page = applicability_read(client, CABLES, view="assigned", source_id=cable["id"], cursor=cursor).json()
            assert len(page["items"]) == count
            linked += [row["id"] for row in page["items"]]
            cursor = page["next_cursor"]
        assert set(linked) == {row["id"] for row in targets}
        current = client.get(f"{LIBRARY}/{CABLES}/{cable['id']}").json()
        assert mount_change(client, CABLES, "delete", **physical_target(current)).json()["status"] == "applied"
        assert scalar(engine, "SELECT count(*) FROM port_type_cable_types WHERE cable_type_id = :id", id=cable["id"]) == 0
        assert scalar(engine, "SELECT count(*) FROM port_types WHERE name LIKE 'R0202D page %'") == 53


def test_r0202d_applicability_authority_and_idle(engine):
    with browser() as owner, browser("127.0.0.2") as reader:
        library_administrator(owner)
        username = "r0202d-reader"
        group = create_local_user(owner, username)["group_id"]
        applied(owner, "set_app_access", group_id=group, granted=True)
        assert assign_library(owner, group, "auditor").json()["status"] == "applied"
        assert login(reader, username=username, password=INITIAL_LOCAL_PASSWORD).status_code == 200
        assert change(reader, LOCAL_PASSWORD, current=INITIAL_LOCAL_PASSWORD).status_code == 200
        bind_administration(reader)
        _, port, cable_data, cable = new_applicability_types(owner)
        before = scalar(engine, """
            SELECT s.last_seen_at FROM local_sessions s JOIN local_users u ON u.id = s.user_id WHERE u.login = :login
        """, login=username)
        for catalog, source in (("port-types", port), (CABLES, cable)):
            assert applicability_read(reader, catalog, view="assigned", source_id=source["id"]).status_code == 200
            assert applicability_read(reader, catalog, view="available", medium="FIBER").status_code == 200
        assert scalar(engine, """
            SELECT s.last_seen_at FROM local_sessions s JOIN local_users u ON u.id = s.user_id WHERE u.login = :login
        """, login=username) == before
        assert mount_change(reader, CABLES, "create", data=cable_data,
                            applicability=[applicability_target(port)]).status_code == 403
        rev = scalar(engine, "SELECT revision FROM library_assignments WHERE group_id = :group", group=group)
        assert assign_library(owner, group, None, str(rev)).json()["status"] == "applied"
        assert applicability_read(reader, CABLES, view="references", ids=[port["id"]]).status_code == 403


def test_r0202d_upgrade_preserves_changed_deleted_and_archived_presets(deployed):
    database = "netmap_r0202d_upgrade"
    with deployed.connect().execution_options(isolation_level="AUTOCOMMIT") as conn:
        conn.execute(text("CREATE DATABASE netmap_r0202d_upgrade"))
    historic = create_engine(deployed.url.set(database=database), hide_parameters=True)
    env = {"POSTGRES_DB": database}
    try:
        report = command("alembic", "upgrade", "g2_0014", changes=env)
        assert report.returncode == 0, report.stderr
        execute(historic, """
            DELETE FROM port_types WHERE name = 'N 50 Ω';
            DELETE FROM cable_types WHERE name = 'Оптический кабель ITU-T G.652';
            UPDATE port_types SET members = ARRAY['A', 'B'] WHERE name = 'RJ45';
            UPDATE cable_types SET fiber_type = 'MM' WHERE name = 'Оптический кабель ITU-T G.657';
            UPDATE port_types SET name = 'Changed name', active = false WHERE name = 'BNC 75 Ω';
            UPDATE cable_types SET description = 'Changed description', color = '#ABCDEF', active = false
                WHERE name = 'Коаксиальный кабель 75 Ω';
        """)
        user_port = uuid4()
        user_cable = uuid4()
        execute(historic, """
            INSERT INTO port_types (id, name, medium, members, color, active, revision)
            VALUES (:port, 'BNC 75 Ω', 'COPPER', ARRAY['1'], '#112233', true, gen_random_uuid())
        """, port=user_port)
        execute(historic, """
            INSERT INTO cable_types (id, name, medium, color, active, revision)
            VALUES (:cable, 'Коаксиальный кабель 75 Ω', 'COPPER', '#332211', true, gen_random_uuid())
        """, cable=user_cable)

        def snapshot(table):
            with historic.connect() as conn:
                return dict(conn.execute(text(f"SELECT id, to_jsonb(t) FROM {table} AS t")).all())

        before_ports = snapshot("port_types")
        before_cables = snapshot("cable_types")
        with failing_audit(historic, "library_seeded"):
            assert command("alembic", "upgrade", "head", changes=env).returncode != 0
        assert scalar(historic, "SELECT version_num FROM alembic_version") == "g2_0014"
        assert scalar(historic, "SELECT to_regclass('port_type_cable_types')") is None
        assert snapshot("port_types") == before_ports and snapshot("cable_types") == before_cables
        report = command("alembic", "upgrade", "head", changes=env)
        assert report.returncode == 0, report.stderr
        assert scalar(historic, "SELECT version_num FROM alembic_version") == "g2_0015"
        audit = scalar(historic, """
            SELECT library_change FROM security_audit WHERE library_change->>'migration' = 'g2_0015'
        """)
        assert len(audit["added"]) == 57
        for table, rows, key, revision_key in (
            ("port_types", before_ports, "port_type_id", "port_revisions"),
            ("cable_types", before_cables, "cable_type_id", "cable_revisions"),
        ):
            after = snapshot(table)
            assert after.keys() == rows.keys()
            changed = {str(identity) for identity, original in rows.items()
                       if after[identity]["revision"] != original["revision"]}
            assert changed == {pair[key] for pair in audit["added"]} == {item["id"] for item in audit[revision_key]}
            assert all(after[identity] | {"revision": original["revision"]} == original
                       for identity, original in rows.items())
        assert scalar(historic, """
            SELECT count(*) FROM port_type_cable_types edges
            JOIN port_types p ON p.id = edges.port_type_id JOIN cable_types c ON c.id = edges.cable_type_id
            WHERE NOT p.active AND NOT c.active
        """) == 1
        assert command("alembic", "check", changes=env).returncode == 0
        assert command("alembic", "upgrade", "head", changes=env).returncode == 0
        assert admin("bootstrap", changes=env) == "ready"
        assert scalar(historic, "SELECT count(*) FROM port_type_cable_types") == len(audit["added"])
    finally:
        historic.dispose()
        with deployed.connect().execution_options(isolation_level="AUTOCOMMIT") as conn:
            conn.execute(text("DROP DATABASE netmap_r0202d_upgrade"))


def test_library_presets_migrate_once_and_preserve_existing_port_types(deployed):
    database = "netmap_r0201_presets_upgrade"
    with deployed.connect().execution_options(isolation_level="AUTOCOMMIT") as conn:
        conn.execute(text("CREATE DATABASE netmap_r0201_presets_upgrade"))
    historic = create_engine(deployed.url.set(database=database), hide_parameters=True)
    env = {"POSTGRES_DB": database}
    try:
        assert command("alembic", "upgrade", "g2_0010", changes=env).returncode == 0
        identity, revision = uuid4(), uuid4()
        execute(historic, """
            INSERT INTO port_types (id, name, medium, members, description, color, active, revision)
            VALUES (:id, 'RJ45', 'COPPER', ARRAY['Existing'], 'User definition', '#112233', false, :revision)
        """, id=identity, revision=revision)
        with failing_audit(historic, "library_seeded"):
            assert command("alembic", "upgrade", "head", changes=env).returncode != 0
        assert scalar(historic, "SELECT version_num FROM alembic_version") == "g2_0010"
        assert scalar(historic, "SELECT count(*) FROM port_types") == 1

        assert command("alembic", "upgrade", "head", changes=env).returncode == 0
        with historic.connect() as conn:
            row = conn.execute(text("""
                SELECT id, revision, name, medium, members, description, color, active
                FROM port_types WHERE id = :id
            """), {"id": identity}).one()
        assert tuple(row) == (identity, revision, "RJ45", "COPPER", ["Existing"], "User definition", "#112233", False)
        assert scalar(historic, "SELECT count(*) FROM port_types WHERE name = 'RJ45'") == 2
        assert scalar(historic, "SELECT count(*) FROM port_types") == 78
        assert scalar(historic, """
            SELECT library_change FROM security_audit
            WHERE kind = 'library_seeded' AND actor_id IS NULL AND library_operation_id IS NULL
                AND library_change->>'migration' = 'g2_0011'
        """) == {"scope": "library", "migration": "g2_0011", "count": 77}
        assert command("alembic", "check", changes=env).returncode == 0
    finally:
        historic.dispose()
        with deployed.connect().execution_options(isolation_level="AUTOCOMMIT") as conn:
            conn.execute(text("DROP DATABASE netmap_r0201_presets_upgrade"))


def test_library_presets_support_normal_lifecycle_and_do_not_reappear(engine):
    with browser() as client:
        library_administrator(client)
        rows = port_rows(client, size=100).json()["items"]
        rows = {row["name"]: row for row in rows}
        assert rows["MPO 8 (4+4)"]["members"] == ["1", "2", "3", "4", "9", "10", "11", "12"]
        assert rows["MPO 72"]["cardinality"] == 72
        row = client.get(f"{PORT_LIST}/f99f45aa-6ebe-47cd-9721-0179348ecc35").json()
        assert row["id"] == "f99f45aa-6ebe-47cd-9721-0179348ecc35"
        assert row["members"] == ["1"] and row["medium"] == "COPPER"
        path = f"{PORT_LIST}/{row['id']}"
        data = {field: row[field] for field in ("name", "medium", "members", "description", "color")}
        data.update(name="Edited preset", color="#123ABC")
        for action in ("edit", "archive", "restore", "delete"):
            args = {"data": data} if action == "edit" else {}
            result = library_change(client, action, id=row["id"], expected_revision=row["revision"], **args)
            assert result.json()["status"] == "applied"
            if action != "delete":
                current = client.get(path).json()
                assert current["id"] == row["id"] and current["revision"] != row["revision"]
                assert current["active"] == (action != "archive")
                assert current["name"] == data["name"] and current["color"] == data["color"]
                row = current
        assert client.get(path).status_code == 404
        assert command("alembic", "upgrade", "head").returncode == 0
        assert admin("bootstrap") == "ready"
        assert admin("bootstrap") == "ready"
        assert client.get(path).status_code == 404
        assert event_count(engine, "library_seeded") == 2


def test_library_port_types_identity_structure_lifecycle_and_receipts(engine):
    with browser() as client:
        library_administrator(client)
        for override in ({"members": []}, {"members": [" "]}, {"members": ["A", " a "]},
                         {"members": ["ß", "SS"]}, {"members": ["A\nB"]}, {"members": ["a\x00b"]},
                         {"name": " \t\u00a0"}, {"color": "#123"}, {"color": "#XYZ123"},
                         {"medium": "SC"}, {"cardinality": 99}):
            assert library_change(client, "create", data=PORT_DATA | override).status_code == 422

        examples = (
            ("RJ45", "COPPER", ["1"]), ("LC Simplex", "FIBER", ["1"]), ("LC Duplex", "FIBER", ["A", "B"]),
            ("Оптическое окончание 12", "FIBER", list(map(str, range(1, 13)))),
        )
        for name, medium, members in examples:
            data = PORT_DATA | {"name": name, "medium": medium, "members": members}
            result = library_change(client, "create", data=data).json()
            assert result["status"] == "applied"
            row = client.get(f"{PORT_LIST}/{result['id']}").json()
            assert row["members"] == members and row["cardinality"] == len(members)
            assert row["medium"] == medium and row["color"] == "#A0B1C2"

        intent = uuid4()
        with ThreadPoolExecutor(max_workers=2) as pool:
            responses = list(pool.map(lambda _: library_change(client, "create", operation=intent, data=PORT_DATA),
                                      range(2)))
        assert all(response.status_code == 200 for response in responses)
        result = responses[0].json()
        assert responses[1].json() == result
        assert scalar(engine, "SELECT count(*) FROM security_audit WHERE library_operation_id = :id", id=intent) == 1
        assert library_change(client, "create", operation=intent, data=PORT_DATA | {"members": ["B", "A"]}).status_code == 409
        assert client.get(LIBRARY + f"/operations/{uuid4()}").json()["status"] == "unknown"
        assert client.post("/auth/logout").status_code == 204
        assert login(client, LOCAL_PASSWORD).json()["state"] == "authenticated"
        bind_administration(client)
        assert client.get(LIBRARY + f"/operations/{intent}").json() == result
        identifier = result["id"]
        path = f"{PORT_LIST}/{identifier}"
        row = client.get(path).json()
        duplicates = port_rows(client, q="lc duplex").json()["items"]
        assert len(duplicates) == 3 and len({item["id"] for item in duplicates}) == 3
        assert {item["color"] for item in duplicates} == {"#A34875", "#A0B1C2"}
        edits = dict(id=identifier, expected_revision=row["revision"], data=PORT_DATA)
        with ThreadPoolExecutor(max_workers=2) as pool:
            statuses = list(pool.map(lambda value: library_change(client, "edit", **(edits | {
                "data": PORT_DATA | {"description": value, "members": ["B", "A"]},
            })).json()["status"], ("First", "Second")))
        assert sorted(statuses) == ["applied", "revision_conflict"]
        updated = client.get(path).json()
        assert updated["id"] == identifier and updated["members"] == ["B", "A"]
        assert updated["description"] in {"First", "Second"}
        assert updated["revision"] != row["revision"]

        failed = uuid4()
        with failing_audit(engine, "library_change"):
            response = library_change(client, "archive", operation=failed, id=identifier,
                                      expected_revision=updated["revision"])
            assert response.status_code == 503
        assert client.get(path).json() == updated
        assert client.get(LIBRARY + f"/operations/{failed}").json()["status"] == "unknown"
        assert library_change(client, "archive", operation=failed, id=identifier,
                              expected_revision=updated["revision"]).json()["status"] == "applied"
        archived = client.get(path).json()
        assert not archived["active"] and archived["revision"] != updated["revision"]
        assert all(row["id"] != identifier for row in port_rows(client, q="LC Duplex").json()["items"])
        assert [row["id"] for row in port_rows(client, filters={"state": include("archived")}).json()["items"]] == [identifier]
        assert library_change(client, "archive", id=identifier,
                              expected_revision=archived["revision"]).json()["status"] == "invalid_state"
        assert library_change(client, "restore", id=identifier,
                              expected_revision=archived["revision"]).json()["status"] == "applied"
        restored = client.get(path).json()
        assert restored["active"]
        assert library_change(client, "delete", id=identifier,
                              expected_revision=restored["revision"]).json()["status"] == "applied"
        assert client.get(path).status_code == 404


def test_library_delegation_and_no_implicit_authority(engine):
    with browser() as admin_client, browser("127.0.0.2") as local_admin, browser("127.0.0.3") as member:
        library_administrator(admin_client)
        delegate = local_workspace_user(admin_client, local_admin, "r0201-local-admin")
        target = local_workspace_user(admin_client, member, "r0201-library-user")
        for permission in (MANAGE_MEMBERSHIP, MANAGE_ASSIGNMENTS, MANAGE_USERS):
            role = uuid4()
            execute(engine, "INSERT INTO app_roles VALUES (:id, :key, :permission)",
                    id=role, key="r0201-fixture-" + permission, permission=permission)
            execute(engine, "INSERT INTO app_role_assignments VALUES (:group, :role)",
                    group=UUID(delegate["group_id"]), role=role)
        assert local_admin.get(LIBRARY + "/authority").json() is None
        assert port_rows(local_admin).status_code == port_options(local_admin, "name").status_code == 403
        assert member.get(WORKSPACES).json()["items"] == []
        assert assign_library(local_admin, delegate["group_id"], "administrator").status_code == 403
        assert assign_library(admin_client, target["group_id"], "auditor").json()["status"] == "applied"
        assert port_rows(member).status_code == port_options(member, "name").status_code == 200
        assert library_change(member, "create", data=PORT_DATA).status_code == 403
        assert member.get(LIBRARY + "/groups").status_code == 403

        group = applied(admin_client, "create_group", name="R02 Library operators")["group_id"]
        with failing_audit(engine, "library_change"):
            assert assign_library(admin_client, group, "operator").status_code == 503
        assert scalar(engine, "SELECT count(*) FROM library_assignments WHERE group_id = :group", group=group) == 0
        assert assign_library(admin_client, group, "operator").json()["status"] == "applied"
        assert administration_change(local_admin, "set_membership", group_id=group, user_id=delegate["user_id"],
                                     member=True).json()["code"] == "library_delegation_denied"
        applied(admin_client, "set_membership", group_id=group, user_id=target["user_id"], member=True)
        assert member.get(LIBRARY + "/authority").json() == "operator"
        intent = uuid4()
        created = library_change(member, "create", operation=intent, data=PORT_DATA).json()
        assert created["status"] == "applied"
        assert admin_client.get(LIBRARY + f"/operations/{intent}").json()["status"] == "unknown"
        current = member.get(f"{PORT_LIST}/{created['id']}").json()
        assert library_change(member, "delete", id=created["id"], expected_revision=current["revision"]).status_code == 403

        dormant = create_local_user(admin_client, "r0201-dormant-library")
        applied(admin_client, "set_membership", group_id=group, user_id=dormant["user_id"], member=True)
        admission = applied(admin_client, "create_group", name="R02 Application access")["group_id"]
        applied(admin_client, "set_app_access", group_id=admission, granted=True)
        assert administration_change(local_admin, "set_membership", group_id=admission, user_id=dormant["user_id"],
                                     member=True).json()["code"] == "library_delegation_denied"
        assert administration_change(local_admin, "set_app_access", group_id=dormant["group_id"],
                                     granted=True).json()["code"] == "library_delegation_denied"
        applied(admin_client, "set_app_access", group_id=dormant["group_id"], granted=True)
        applied(admin_client, "set_user_enabled", user_id=dormant["user_id"], enabled=False)
        assert administration_change(local_admin, "set_user_enabled", user_id=dormant["user_id"],
                                     enabled=True).json()["code"] == "library_delegation_denied"

        applied(admin_client, "set_membership", group_id=group, user_id=target["user_id"], member=False)
        assert port_rows(member).status_code == 200
        assert member.get(LIBRARY + f"/operations/{intent}").status_code == 403
        assert library_change(member, "create", operation=intent, data=PORT_DATA).status_code == 403
        revision = next(row["revision"] for row in admin_client.get(LIBRARY + "/groups").json()["items"]
                        if row["group_id"] == target["group_id"])
        assert assign_library(admin_client, target["group_id"], "administrator", revision).json()["status"] == "applied"
        assert member.get(LIBRARY + "/groups").status_code == 200
        assert member.get(ADMINISTRATION).status_code == 403
        assert member.get(WORKSPACES).json()["items"] == []


def test_library_revocation_precedes_waiting_write_and_outcome(engine, monkeypatch):
    with browser() as admin_client, browser("127.0.0.2") as client:
        library_administrator(admin_client)
        user = local_workspace_user(admin_client, client, "r0201-concurrent-revocation")
        group = user["group_id"]
        assert assign_library(admin_client, group, "operator").json()["status"] == "applied"
        receipt = uuid4()
        assert library_change(client, "create", data=PORT_DATA, operation=receipt).json()["status"] == "applied"
        revision = next(row["revision"] for row in admin_client.get(LIBRARY + "/groups").json()["items"]
                        if row["group_id"] == group)
        inside, release, writer, reader = Event(), Event(), Event(), Event()
        apply_assignment = library.apply_assignment
        context_actor = library.context_actor

        def hold_revoke(*args):
            result = apply_assignment(*args)
            inside.set()
            assert release.wait(5)
            return result

        def observe_request(db, request, **kwargs):
            if request.url.path.endswith(str(receipt)):
                reader.set()
            if request.url.path == LIBRARY + "/operations" and inside.is_set():
                writer.set()
            return context_actor(db, request, **kwargs)

        monkeypatch.setattr(library, "apply_assignment", hold_revoke)
        monkeypatch.setattr(library, "context_actor", observe_request)
        before = scalar(engine, "SELECT count(*) FROM port_types")
        with ThreadPoolExecutor(max_workers=3) as pool:
            revoke = pool.submit(assign_library, admin_client, group, "auditor", revision)
            try:
                assert inside.wait(5)
                write = pool.submit(library_change, client, "create", data=PORT_DATA)
                read = pool.submit(client.get, LIBRARY + f"/operations/{receipt}")
                assert writer.wait(5) and reader.wait(5)
                assert not write.done() and not read.done()
            finally:
                release.set()
            assert revoke.result().json()["status"] == "applied"
            assert write.result().status_code == read.result().status_code == 403
        assert scalar(engine, "SELECT count(*) FROM port_types") == before
        assert port_rows(client).status_code == 200


def test_library_background_authority_does_not_extend_idle(engine):
    with browser() as client:
        library_administrator(client)
        query = "SELECT last_seen_at FROM local_sessions WHERE token_hash = :digest"
        digest = sha256(client.cookies.get(COOKIE).encode("ascii")).digest()
        at = scalar(engine, query, digest=digest)
        assert client.get(LIBRARY + "/authority").json() == "administrator"
        assert port_rows(client).status_code == 200
        assert port_options(client, "name").status_code == 200
        assert client.get(LIBRARY + f"/operations/{uuid4()}").status_code == 200
        assert scalar(engine, query, digest=digest) == at


def test_library_search_state_and_numbered_pagination(engine):
    execute(engine, """
        INSERT INTO port_types (id, name, color, medium, members, active, revision)
        SELECT gen_random_uuid(), 'R02 page %', '#112233', 'FIBER', ARRAY['A', 'B'], n <= 102, gen_random_uuid()
        FROM generate_series(1, 103) n
    """)
    with browser() as client:
        library_administrator(client)
        query = {"q": "page %", "size": 100}
        first = port_rows(client, **query).json()
        second = port_rows(client, **query, page=2).json()
        ids = [row["id"] for row in first["items"] + second["items"]]
        assert len(first["items"]) == 100 and second["page"] == 2
        assert first["total"] == second["total"] == 102
        assert first["page_sizes"] == [25, 50, 100]
        assert first["duplicate_names"] == second["duplicate_names"] == ["R02 page %"]
        assert len(set(ids)) == 102 and ids == sorted(ids)
        reverse = port_rows(client, **query, direction="desc").json()
        assert [row["id"] for row in reverse["items"]] == ids[::-1][:100]
        archived = port_rows(client, **query, filters={"state": include("archived")}).json()
        assert len(archived["items"]) == 1 and not archived["items"][0]["active"]
        assert [row["id"] for row in port_rows(client, q=query["q"], page=5).json()["items"]] == ids[100:]
        assert [row["id"] for row in port_rows(client, q=query["q"], page=2, size=50).json()["items"]] == ids[50:100]


def test_library_facets_apply_other_filters_and_return_bounded_options(engine):
    execute(engine, """
        INSERT INTO port_types (id, name, color, medium, members, active, revision)
        SELECT gen_random_uuid(), 'R02 facet ' || n, '#112233', CASE WHEN n % 2 = 0 THEN 'FIBER' ELSE 'COPPER' END,
            ARRAY(SELECT s::text FROM generate_series(1, n) s ORDER BY s DESC), n <= 55, gen_random_uuid()
        FROM generate_series(1, 60) n
    """)
    with browser() as client:
        library_administrator(client)
        q = "facet"
        filters = {"medium": include("FIBER"), "cardinality": include("2", "10", "60")}
        rows = port_rows(client, q=q, filters=filters, sort="cardinality").json()
        assert rows["total"] == 3 and [row["cardinality"] for row in rows["items"]] == [2, 10, 60]
        assert [row["name"] for row in rows["items"]] == ["R02 facet 2", "R02 facet 10", "R02 facet 60"]
        assert rows["items"][0]["members"] == ["2", "1"]
        assert [row["cardinality"] for row in port_rows(client, q=q, filters=filters, sort="cardinality",
                                                       direction="desc").json()["items"]] == [60, 10, 2]
        assert port_options(client, "state", q=q, filters=filters).json()["values"] == ["archived", "active"]
        assert port_options(client, "name", q=q, filters=filters).json()["values"] == [
            "R02 facet 10", "R02 facet 2", "R02 facet 60",
        ]
        assert port_options(client, "medium", q=q, filters={"medium": include("FIBER")}).json()["values"] == [
            "COPPER", "FIBER",
        ]
        first = port_options(client, "cardinality", q=q, filters=filters).json()
        assert first == {"values": [str(n) for n in range(2, 51, 2)], "next_cursor": "50"}
        after = port_options(client, "cardinality", q=q, filters=filters, after="50").json()
        assert after["values"] == ["52", "54", "56", "58", "60"] and after["next_cursor"] is None
        search = port_options(client, "name", q=q, filters={"medium": include("COPPER")}, search="facet 5").json()
        assert set(search["values"]) == {"R02 facet " + str(n) for n in (5, 51, 53, 55, 57, 59)}
        assert port_rows(client, q=q, filters={"name": include()}).json() == {
            "items": [], "total": 0, "page": 1, "size": 25, "page_sizes": [25, 50, 100],
            "has_any": True, "duplicate_names": [],
        }
        all_rows = port_rows(client, q=q, filters={}, size=100).json()
        assert len(all_rows["items"]) == all_rows["total"] == 60
        assert [row["name"] for row in all_rows["items"]] == ["R02 facet " + str(n) for n in range(1, 61)]
        assert port_rows(client, q=q, filters={"state": {"mode": "exclude", "values": ["active"]}}).json()["total"] == 5
        assert port_rows(client, filters={"state": include("invalid")}).status_code == 422
        assert port_options(client, "cardinality", after="invalid").status_code == 422
        last = port_rows(client, q=q, filters={"cardinality": include("26"), "medium": include("FIBER")}).json()["items"][0]
        last_page = port_rows(client, q=q, filters={"cardinality": include(*(str(n) for n in range(1, 27)))},
                              page=2).json()
        assert last_page["total"] == 26 and last_page["items"] == [last]
        assert library_change(client, "delete", id=last["id"], expected_revision=last["revision"]).json()["status"] == "applied"
        clamped = port_rows(client, q=q, filters={"cardinality": include(*(str(n) for n in range(1, 27)))},
                            page=2).json()
        assert clamped["page"] == 1 and len(clamped["items"]) == clamped["total"] == 25


def test_library_catalog_reads_check_revocation_and_session_context(engine):
    with browser() as admin_client, browser("127.0.0.2") as reader:
        library_administrator(admin_client)
        user = local_workspace_user(admin_client, reader, "r0201-query-reader")
        group = user["group_id"]
        assert assign_library(admin_client, group, "auditor").json()["status"] == "applied"
        assert port_rows(reader).status_code == port_options(reader, "name").status_code == 200
        assert reader.post(PORT_LIST + "/query", json={}, headers={"X-NetMap-Settings-Context": "stale"}).status_code == 409
        assert reader.post(PORT_LIST + "/options", json={"column": "name"},
                           headers={"X-NetMap-Settings-Context": "stale"}).status_code == 409
        revision = next(row["revision"] for row in admin_client.get(LIBRARY + "/groups").json()["items"]
                        if row["group_id"] == group)
        assert assign_library(admin_client, group, None, revision).json()["status"] == "applied"
        assert port_rows(reader).status_code == port_options(reader, "name").status_code == 403

MOUNT_CATALOGS = ("module-port-types", "module-bay-types")
MOUNT_DATA = {"name": "R0202A fixture", "description": "Mechanical mount", "color": "#def012"}
LOCATIONS = "location-types"
CABLES = "cable-types"
LOCATION_DATA = {"name": "R0202C location", "description": "Classification", "color": "#def012"}
CABLE_DATA = {"name": "R0202C cable", "description": "Optical line", "color": "#def012",
              "medium": "FIBER", "fiber_type": "SM"}
COLOR_CATALOG_CASES = [(catalog, MOUNT_DATA) for catalog in MOUNT_CATALOGS] + [
    (LOCATIONS, LOCATION_DATA), (CABLES, CABLE_DATA),
]


def mount_change(client, catalog, action, *, operation=None, confirmed=True, **fields):
    return client.post(f"{LIBRARY}/{catalog}/operations", json={
        "action": action, "operation_id": str(operation or uuid4()), "confirmed": confirmed, **fields,
    })


@pytest.mark.parametrize("catalog,data", COLOR_CATALOG_CASES)
def test_color_catalog_lifecycle_atomic_receipts_and_exact_identity(engine, catalog, data):
    endpoint = f"{LIBRARY}/{catalog}"
    other, other_data = next(pair for pair in COLOR_CATALOG_CASES if pair[0] != catalog)
    with browser() as client:
        library_administrator(client)
        assert mount_change(client, catalog, "create", data=data, confirmed=False).status_code == 422
        assert mount_change(client, catalog, "create", data=data | {"medium": "invalid"}).status_code == 422
        assert mount_change(client, catalog, "create", data=data | {"color": "red"}).status_code == 422
        intent = uuid4()
        with ThreadPoolExecutor(max_workers=2) as pool:
            outcomes = list(pool.map(lambda _: mount_change(client, catalog, "create", operation=intent,
                                                             data=data).json(), range(2)))
        assert outcomes[0] == outcomes[1]
        assert outcomes[0]["status"] == "applied"
        identifier = outcomes[0]["id"]
        assert client.get(f"{LIBRARY}/operations/{intent}").json() == outcomes[0]
        assert mount_change(client, catalog, "create", operation=intent,
                            data=data | {"color": "#000000"}).status_code == 409
        assert mount_change(client, other, "create", operation=intent, data=other_data).status_code == 409
        assert client.get(f"{LIBRARY}/{other}/{identifier}").status_code == 404
        assert client.get(f"{PORT_LIST}/{identifier}").status_code == 404
        assert scalar(engine, "SELECT count(*) FROM security_audit WHERE library_operation_id = :id", id=intent) == 1
        assert scalar(engine, """
            SELECT library_change->'intent'->>'catalog' FROM security_audit WHERE library_operation_id = :id
        """, id=intent) == catalog

        duplicate = mount_change(client, catalog, "create", data=data).json()["id"]
        assert duplicate != identifier
        row = client.get(f"{endpoint}/{identifier}").json()
        expected = data | {"color": "#DEF012", "id": identifier, "active": True, "revision": row["revision"]}
        if catalog in (LOCATIONS, CABLES):
            expected["display_identifier"] = identifier[:8]
        assert row == expected
        target = {"id": identifier, "expected_revision": row["revision"]}
        with ThreadPoolExecutor(max_workers=2) as pool:
            statuses = list(pool.map(lambda name: mount_change(client, catalog, "edit", **target,
                data=data | {"name": name}).json()["status"], ("First edit", "Second edit")))
        assert sorted(statuses) == ["applied", "revision_conflict"]
        edited = client.get(f"{endpoint}/{identifier}").json()
        assert edited["id"] == identifier and edited["revision"] != row["revision"]
        target["expected_revision"] = edited["revision"]
        failed = uuid4()
        with failing_audit(engine, "library_change"):
            response = mount_change(client, catalog, "archive", operation=failed, **target)
        assert response.status_code == 503
        assert client.get(f"{endpoint}/{identifier}").json() == edited
        assert client.get(f"{LIBRARY}/operations/{failed}").json()["status"] == "unknown"
        assert mount_change(client, catalog, "archive", operation=failed, **target).json()["status"] == "applied"
        archived = client.get(f"{endpoint}/{identifier}").json()
        assert not archived["active"] and archived["revision"] != edited["revision"]
        assert client.post(endpoint + "/query", json={"q": edited["name"]}).json()["total"] == 0
        target["expected_revision"] = archived["revision"]
        assert mount_change(client, catalog, "archive", **target).json()["status"] == "invalid_state"
        assert mount_change(client, catalog, "restore", **target).json()["status"] == "applied"
        restored = client.get(f"{endpoint}/{identifier}").json()
        assert restored["active"] and restored["revision"] != archived["revision"]
        target["expected_revision"] = restored["revision"]
        assert mount_change(client, catalog, "delete", **target).json()["status"] == "applied"
        assert client.get(f"{endpoint}/{identifier}").status_code == 404
        assert client.get(f"{endpoint}/{duplicate}").json()["id"] == duplicate


@pytest.mark.parametrize("catalog", (*MOUNT_CATALOGS, LOCATIONS))
def test_mount_reads_facets_and_revocation(engine, catalog):
    table = catalog.replace("-", "_")
    endpoint = f"{LIBRARY}/{catalog}"
    # Use a distinct fixture prefix from the presets and the other integration tests.
    execute(engine, f"""
        INSERT INTO {table} (id, name, color, active, revision)
        SELECT gen_random_uuid(), 'R02 query ' || n, '#123456', n % 17 <> 0, gen_random_uuid()
        FROM generate_series(1, 53) AS n
        UNION ALL SELECT gen_random_uuid(), 'R02 query 2', '#123456', true, gen_random_uuid()
    """)
    with browser() as admin_client, browser("127.0.0.9") as member:
        library_administrator(admin_client)
        group = local_workspace_user(admin_client, member, "mount-acl-" + catalog)["group_id"]
        assert member.post(endpoint + "/query", json={}).status_code == 403
        assert assign_library(admin_client, group, "auditor").json()["status"] == "applied"
        assert mount_change(member, catalog, "create", data=MOUNT_DATA).status_code == 403
        base = {"q": "R02 query"}
        first = member.post(endpoint + "/query", json=base).json()
        assert first["total"] == 51 and first["page_sizes"] == [25, 50, 100] and first["size"] == 25
        assert first["duplicate_names"] == ["R02 query 2"]
        assert [row["name"] for row in first["items"][:5]] == [f"R02 query {n}" for n in (1, 2, 2, 3, 4)]
        equal_ids = [row["id"] for row in first["items"][1:3]]
        assert equal_ids == sorted(equal_ids)
        selected = base | {"filters": {"name": include("R02 query 2", "R02 query 17"), "state": include("active")}}
        assert member.post(endpoint + "/query", json=selected).json()["total"] == 2
        selected["filters"]["state"] = include()
        assert member.post(endpoint + "/query", json=selected).json()["total"] == 0
        assert member.post(endpoint + "/query", json=base | {"filters": {}}).json()["total"] == 54
        assert member.post(endpoint + "/query", json={"sort": "medium"}).status_code == 422
        query = base | {"column": "name", "filters": {"name": include("R02 query 1"), "state": include("active")}}
        options = member.post(endpoint + "/options", json=query).json()
        assert len(options["values"]) == 25 and options["next_cursor"]
        second = member.post(endpoint + "/options", json=query | {"after": options["next_cursor"]}).json()
        assert len(second["values"]) == 25 and second["next_cursor"] is None
        assert set(options["values"]).isdisjoint(second["values"])
        assert member.post(endpoint + "/options", json=query | {"search": "53"}).json()["values"] == ["R02 query 53"]
        states = member.post(endpoint + "/options", json=selected | {"column": "state"}).json()
        assert set(states["values"]) == {"active", "archived"}
        last = member.post(endpoint + "/query", json=base | {"page": 99, "size": 50}).json()
        assert last["page"] == 2 and len(last["items"]) == 1
        target = last["items"][0]
        assert mount_change(admin_client, catalog, "delete", id=target["id"],
                            expected_revision=target["revision"]).json()["status"] == "applied"
        last = member.post(endpoint + "/query", json=base | {"page": 2, "size": 50}).json()
        assert last["page"] == 1 and last["total"] == 50

        current = scalar(engine, "SELECT revision FROM library_assignments WHERE group_id = :id", id=group)
        assert assign_library(admin_client, group, "operator", str(current)).json()["status"] == "applied"
        operation = uuid4()
        created = mount_change(member, catalog, "create", operation=operation, data=MOUNT_DATA).json()
        assert created["status"] == "applied"
        row = member.get(f"{endpoint}/{created['id']}").json()
        assert mount_change(member, catalog, "delete", id=row["id"], expected_revision=row["revision"]).status_code == 403
        current = scalar(engine, "SELECT revision FROM library_assignments WHERE group_id = :id", id=group)
        assert assign_library(admin_client, group, None, str(current)).json()["status"] == "applied"
        assert member.post(endpoint + "/query", json=base).status_code == 403
        assert member.post(endpoint + "/options", json=query).status_code == 403
        assert member.get(f"{endpoint}/{row['id']}").status_code == 403
        assert member.get(f"{LIBRARY}/operations/{operation}").status_code == 403
        assert mount_change(member, catalog, "create", operation=operation, data=MOUNT_DATA).status_code == 403


def test_mount_migration_clean_and_upgrade_seed_once(deployed):
    # Compare both catalog snapshots across two independent database histories.
    snapshots = []
    for database, upgrade in (("netmap_r0202a_clean", False), ("netmap_r0202a_upgrade", True)):
        with deployed.connect().execution_options(isolation_level="AUTOCOMMIT") as conn:
            conn.execute(text(f"CREATE DATABASE {database}"))
        isolated = create_engine(deployed.url.set(database=database), hide_parameters=True)
        changes = {"POSTGRES_DB": database}
        try:
            if upgrade:
                report = command("alembic", "upgrade", "g2_0011", changes=changes)
                assert report.returncode == 0, report.stderr
                identity, revision = uuid4(), uuid4()
                execute(isolated, """
                    INSERT INTO port_types (id, name, medium, members, description, color, active, revision)
                    VALUES (:id, 'SFP', 'FIBER', ARRAY['A'], 'Existing PortType', '#112233', false, :revision)
                """, id=identity, revision=revision)
            report = command("alembic", "upgrade", "head", changes=changes)
            assert report.returncode == 0, report.stderr
            assert scalar(isolated, "SELECT version_num FROM alembic_version") == "g2_0015"
            assert command("alembic", "check", changes=changes).returncode == 0
            assert event_count(isolated, "library_seeded") == 2
            assert event_count(isolated, "library_change") == 0
            if upgrade:
                with isolated.connect() as conn:
                    assert conn.execute(text("""
                        SELECT id, revision, name, description, color, medium, members, active
                        FROM port_types WHERE id = :id
                    """), {"id": identity}).one() == (
                        identity, revision, "SFP", "Existing PortType", "#112233", "FIBER", ["A"], False,
                    )
            snapshot = {}
            changed = {}
            for catalog, count in zip(MOUNT_CATALOGS, (20, 44), strict=True):
                table = catalog.replace("-", "_")
                with isolated.connect() as conn:
                    rows = conn.execute(text(f"""
                        SELECT id, name, description, color FROM {table} WHERE active ORDER BY id
                    """)).all()
                assert len(rows) == count and len({row.name for row in rows}) == count
                assert all(row.description and len(row.color) == 7 for row in rows)
                snapshot[catalog] = rows
                preserved, removed = rows[:2]
                revision = uuid4()
                execute(isolated, f"""
                    UPDATE {table} SET name = :name, description = 'Edited', active = false, revision = :revision
                    WHERE id = :id
                """, name=removed.name, revision=revision, id=preserved.id)
                execute(isolated, f"DELETE FROM {table} WHERE id = :id", id=removed.id)
                changed[table] = preserved.id, removed.id, removed.name, revision
            assert command("alembic", "upgrade", "head", changes=changes).returncode == 0
            assert admin("bootstrap", changes=changes) == admin("bootstrap", changes=changes) == "ready"
            for table, (preserved, removed, name, revision) in changed.items():
                with isolated.connect() as conn:
                    assert conn.execute(text(f"""
                        SELECT id, revision, name, description, active FROM {table} WHERE id = :id
                    """), {"id": preserved}).one() == (preserved, revision, name, "Edited", False)
                assert scalar(isolated, f"SELECT count(*) FROM {table} WHERE id = :id", id=removed) == 0
            snapshots.append(snapshot)
        finally:
            isolated.dispose()
            with deployed.connect().execution_options(isolation_level="AUTOCOMMIT") as conn:
                conn.execute(text(f"DROP DATABASE {database}"))
    assert snapshots[0] == snapshots[1]


@pytest.mark.parametrize("catalog", (LOCATIONS, CABLES))
def test_r0202c_identifiers_include_archived_collisions_outside_page(engine, catalog):
    table = catalog.replace("-", "_")
    extra_columns, extra_values = (", medium", ", 'COPPER'") if catalog == CABLES else ("", "")
    ids = ("9259f724-b91f-4ba7-92a1-8c6066539c10", "9259f724-7a50-41e3-8684-e0f5096f694b", str(uuid4()))
    for identity, active in zip(ids, (True, False, False), strict=True):
        execute(engine, f"""
            INSERT INTO {table} (id, name, color, revision, active{extra_columns})
            VALUES (:id, 'R02C hidden peers', '#123456', gen_random_uuid(), :active{extra_values})
        """, id=identity, active=active)
    with browser() as client:
        library_administrator(client)
        endpoint = f"{LIBRARY}/{catalog}"
        page = client.post(endpoint + "/query", json={"q": "R02C hidden peers"}).json()
        assert page["total"] == 1
        assert page["items"][0]["id"] == page["items"][0]["display_identifier"] == ids[0]
        assert physical_record(client, catalog, ids[1])["display_identifier"] == ids[1]
        assert physical_record(client, catalog, ids[2])["display_identifier"] == ids[2][:8]
        unique = physical_create(client, catalog, (CABLE_DATA if catalog == CABLES else LOCATION_DATA)
                                 | {"name": "R02C unique " + uuid4().hex})
        assert unique["display_identifier"] is None


def test_r0202c_cable_validation_and_optical_facets(engine):
    with browser() as client:
        library_administrator(client)
        endpoint = f"{LIBRARY}/{CABLES}"
        data = CABLE_DATA | {"name": "R02C mode "}
        choices = [("COPPER", None), ("FIBER", None), ("FIBER", "SM"), ("FIBER", "MM")]
        rows = [physical_create(client, CABLES, data | {"name": data["name"] + str(index),
                                "medium": medium, "fiber_type": mode})
                for index, (medium, mode) in enumerate(choices)]
        for medium, mode in (("COPPER", "SM"), ("FIBER", "XX"), ("WIRE", None)):
            invalid = data | {"medium": medium, "fiber_type": mode}
            assert mount_change(client, CABLES, "create", data=invalid).status_code == 422
            assert mount_change(client, CABLES, "edit", data=invalid, **physical_target(rows[0])).status_code == 422
            with pytest.raises(IntegrityError):
                execute(engine, "UPDATE cable_types SET medium = :medium, fiber_type = :mode WHERE id = :id",
                        medium=medium, mode=mode, id=rows[0]["id"])
        assert mount_change(client, CABLES, "create", data=data | {"fiber_type": "NO_FIBER"}).status_code == 422
        q = {"q": data["name"]}
        assert client.post(endpoint + "/query", json=q | {"filters": {"fiber_type": include()}}).json()["total"] == 0
        assert client.post(endpoint + "/query", json=q | {"filters": {"fiber_type": include("NO_FIBER")}}).status_code == 422
        ids = [row["id"] for row in rows]
        for direction, order in (("asc", [3, 0, 2, 1]), ("desc", [1, 2, 0, 3])):
            page = client.post(endpoint + "/query", json=q | {"sort": "fiber_type", "direction": direction}).json()
            assert [row["id"] for row in page["items"]] == [ids[index] for index in order]
        filters = {"medium": include("FIBER"), "fiber_type": include("UNKNOWN", "NOT_APPLICABLE")}
        page = client.post(endpoint + "/query", json=q | {"filters": filters}).json()
        assert [row["id"] for row in page["items"]] == [ids[1]]
        options = client.post(endpoint + "/options", json=q | {"column": "fiber_type", "filters": filters}).json()
        assert options == {"values": ["MM", "SM", "UNKNOWN"], "next_cursor": None}
        options = client.post(endpoint + "/options", json=q | {"column": "medium", "filters": filters}).json()
        assert options["values"] == ["COPPER", "FIBER"]
        exclude = {"fiber_type": {"mode": "exclude", "values": ["UNKNOWN", "NOT_APPLICABLE"]}}
        assert client.post(endpoint + "/query", json=q | {"filters": exclude}).json()["total"] == 2
        assert mount_change(client, CABLES, "edit", data=data | {"medium": "COPPER", "fiber_type": None},
                            **physical_target(rows[2])).json()["status"] == "applied"
        assert physical_record(client, CABLES, ids[2])["fiber_type"] is None


def test_r0202c_migration_clean_upgrade_and_seed_once(deployed):
    snapshots = []
    preexisting = ("port_types", "module_port_types", "module_bay_types", "mount_families", "form_factors",
                   "local_users", "library_assignments", "security_audit")
    for history in ("clean", "upgrade"):
        database = "netmap_r0202c_" + history
        changes = {"POSTGRES_DB": database}
        with deployed.connect().execution_options(isolation_level="AUTOCOMMIT") as conn:
            conn.execute(text(f"CREATE DATABASE {database}"))
        isolated = create_engine(deployed.url.set(database=database), hide_parameters=True)
        try:
            def upgrade(revision):
                result = command("alembic", "upgrade", revision, changes=changes)
                assert result.returncode == 0, result.stderr

            existing = {}
            if history == "upgrade":
                upgrade("g2_0013")
                assert admin("bootstrap", changes=changes) == "ready"
                with isolated.begin() as conn:
                    for table in preexisting[:5]:
                        conn.execute(text(f"UPDATE {table} SET active = false, revision = gen_random_uuid()"))
                    for table in preexisting:
                        existing[table] = conn.execute(text(f"SELECT * FROM {table} ORDER BY 1")).all()
            upgrade("g2_0014")
            assert scalar(isolated, "SELECT version_num FROM alembic_version") == "g2_0014"
            assert event_count(isolated, "library_change") == 0
            revision = uuid4()
            seeded = {}
            with isolated.begin() as conn:
                for table, rows in existing.items():
                    assert conn.execute(text(f"SELECT * FROM {table} ORDER BY 1")).all() == rows
                assert scalar(isolated, "SELECT count(*) FROM form_factors JOIN mount_families "
                                        "ON form_factors.mount_family_id = mount_families.id") == 53
                for table, count, fields in (("location_types", 24, ""), ("cable_types", 29, ", medium, fiber_type")):
                    records = conn.execute(text(
                        f"SELECT id, name, description, color, active{fields} FROM {table} ORDER BY id"
                    )).all()
                    assert len(records) == count and all(row.active for row in records)
                    kept, removed = records[:2]
                    seeded[table] = (records, kept.id, removed.id)
                    conn.execute(text(f"UPDATE {table} SET name = :name, active = false, revision = :revision "
                                      "WHERE id = :id"), {"name": removed.name, "revision": revision, "id": kept.id})
                    conn.execute(text(f"DELETE FROM {table} WHERE id = :id"), {"id": removed.id})
            snapshots.append([records for records, _, _ in seeded.values()])
            upgrade("head")
            assert command("alembic", "check", changes=changes).returncode == 0
            assert admin("bootstrap", changes=changes) == admin("bootstrap", changes=changes) == "ready"
            for table, (_, kept, removed) in seeded.items():
                assert scalar(isolated, f"SELECT count(*) FROM {table} WHERE id = :id", id=removed) == 0
                assert scalar(isolated, f"SELECT revision FROM {table} WHERE id = :id", id=kept) == revision
        finally:
            isolated.dispose()
            with deployed.connect().execution_options(isolation_level="AUTOCOMMIT") as conn:
                conn.execute(text(f"DROP DATABASE {database}"))
    assert snapshots[0] == snapshots[1]


FAMILIES = "mount-families"
FACTORS = "form-factors"
FAMILY_DATA = {"name": "R0202B family", "description": "Fixture interface"}
FACTOR_DATA = {"name": "R0202B factor", "width_mm": "482.600", "height_mm": "44.450", "mount_family_id": None}


def physical_record(client, catalog, identity):
    response = client.get(f"{LIBRARY}/{catalog}/{identity}")
    assert response.status_code == 200
    return response.json()


def physical_target(row):
    return {"id": row["id"], "expected_revision": row["revision"]}


def physical_create(client, catalog, data):
    created = mount_change(client, catalog, "create", data=data)
    assert created.json()["status"] == "applied", created.json()
    return physical_record(client, catalog, created.json()["id"])


def test_form_factor_dimensions_dependencies_and_filters(engine):
    with browser() as client:
        library_administrator(client)
        family = physical_create(client, FAMILIES, FAMILY_DATA)
        duplicate = physical_create(client, FAMILIES, FAMILY_DATA)
        assert family["id"] != duplicate["id"]
        factor_data = FACTOR_DATA | {"mount_family_id": family["id"]}
        factor = physical_create(client, FACTORS, factor_data)
        assert factor["width_mm"] == "482.6" and factor["height_mm"] == "44.45"
        assert factor["mount_family"] == {
            "id": family["id"], "name": family["name"], "active": True, "display_identifier": family["id"][:8],
        }
        assert mount_change(client, FACTORS, "edit", data={key: value for key, value in FACTOR_DATA.items()
                            if key != "mount_family_id"}, **physical_target(factor)).status_code == 422
        solo = physical_create(client, FACTORS, FACTOR_DATA | {"width_mm": "2", "height_mm": "0.001"})
        wide = physical_create(client, FACTORS, factor_data | {"mount_family_id": duplicate["id"],
                                "width_mm": "999999999.999", "height_mm": "10"})
        assert solo["mount_family"] is None and wide["width_mm"] == "999999999.999"
        for value in ("0", "-1", "1.0001", "1.0000", "1000000000", "NaN", "Infinity", "1e2", "1,5", 1.5, None):
            assert mount_change(client, FACTORS, "create", data=FACTOR_DATA | {"width_mm": value}).status_code == 422
        assert mount_change(client, FAMILIES, "create", data=FAMILY_DATA | {"color": "#001122"}).status_code == 422
        with pytest.raises(IntegrityError):
            execute(engine, "UPDATE form_factors SET width_mm = 1.0001 WHERE id = :id", id=factor["id"])
        with pytest.raises(IntegrityError):
            execute(engine, "DELETE FROM mount_families WHERE id = :id", id=family["id"])

        base = f"{LIBRARY}/{FACTORS}"
        query = {"q": FACTOR_DATA["name"], "sort": "height_mm"}
        items = client.post(base + "/query", json=query).json()["items"]
        assert [item["id"] for item in items] == [solo["id"], wide["id"], factor["id"]]
        for direction in ("asc", "desc"):
            linked = sorted([factor["id"], wide["id"]], reverse=direction == "desc")
            expected = linked + [solo["id"]] if direction == "asc" else [solo["id"]] + linked
            items = client.post(base + "/query", json=query | {"sort": "mount_family_id", "direction": direction}).json()["items"]
            assert [item["id"] for item in items] == expected
        filters = {"mount_family_id": include(family["id"], "-"), "height_mm": include("0.001", "44.450")}
        rows = client.post(base + "/query", json=query | {"filters": filters}).json()
        assert rows["total"] == 2 and rows["size"] == 25
        options = client.post(base + "/options", json={"q": query["q"], "column": "mount_family_id", "filters": filters}).json()
        assert options["values"] == ["-", family["id"]] and options["families"] == [factor["mount_family"]]
        for selection, expected in ((include(), 0), (include("-"), 1), ({"mode": "exclude", "values": ["-"]}, 2)):
            assert client.post(base + "/query", json=query | {"filters": {"mount_family_id": selection}}).json()["total"] == expected
        sizes = client.post(base + "/options", json={"q": query["q"], "column": "height_mm",
                            "filters": {"height_mm": include("0.001")}}).json()
        assert sizes["values"] == ["0.001", "10", "44.45"]
        page = client.post(base + "/query", json=query | {"page": 99, "size": 100}).json()
        assert page["page"] == 1 and page["size"] == 100

        assert mount_change(client, FAMILIES, "archive", **physical_target(family)).json()["status"] == "applied"
        archived = physical_record(client, FAMILIES, family["id"])
        selector = client.get(f"{LIBRARY}/{FAMILIES}/selector", params={"q": family["name"]}).json()
        assert [row["id"] for row in selector["items"]] == [duplicate["id"]]
        assert mount_change(client, FACTORS, "create", data=factor_data).json()["status"] == "family_unavailable"
        assert mount_change(client, FACTORS, "edit", data=factor_data,
                            **physical_target(solo)).json()["status"] == "family_unavailable"
        assert mount_change(client, FACTORS, "edit", data=factor_data | {"description": "Kept link"},
                            **physical_target(factor)).json()["status"] == "applied"
        factor = physical_record(client, FACTORS, factor["id"])
        assert factor["mount_family"]["active"] is False
        assert mount_change(client, FACTORS, "archive", **physical_target(factor)).json()["status"] == "applied"
        assert mount_change(client, FAMILIES, "delete", **physical_target(archived)).json()["status"] == "family_in_use"
        factor = physical_record(client, FACTORS, factor["id"])
        assert mount_change(client, FACTORS, "restore", **physical_target(factor)).json()["status"] == "applied"
        factor = physical_record(client, FACTORS, factor["id"])
        assert mount_change(client, FACTORS, "edit", data=FACTOR_DATA,
                            **physical_target(factor)).json()["status"] == "applied"
        assert mount_change(client, FAMILIES, "restore", **physical_target(archived)).json()["status"] == "applied"
        family = physical_record(client, FAMILIES, family["id"])
        assert mount_change(client, FAMILIES, "delete", **physical_target(family)).json()["status"] == "applied"
        factor = physical_record(client, FACTORS, factor["id"])
        assert factor["mount_family"] is None
        assert mount_change(client, FACTORS, "delete", **physical_target(factor)).json()["status"] == "applied"


def test_form_factor_facets_and_family_selector_return_bounded_pages(engine):
    execute(engine, """
        INSERT INTO mount_families
        SELECT gen_random_uuid(), 'R02B Page ' || n, NULL, n <> 53, gen_random_uuid()
        FROM generate_series(1, 53) AS n;
        INSERT INTO form_factors (id, name, revision, active, width_mm, height_mm, mount_family_id)
        SELECT gen_random_uuid(), name, gen_random_uuid(), true, 1, split_part(name, ' ', 3)::integer, id
        FROM mount_families WHERE name LIKE 'R02B Page %';
    """)
    with browser() as client:
        library_administrator(client)
        selector = f"{LIBRARY}/{FAMILIES}/selector"
        endpoint = f"{LIBRARY}/{FACTORS}/options"
        ids = []
        cursor = None
        for size in (25, 25, 2):
            params = {"q": "R02B Page"}
            if cursor:
                params["cursor"] = cursor
            page = client.get(selector, params=params).json()
            assert len(page["items"]) == size and all(row["active"] for row in page["items"])
            cursor = page["next_cursor"]
            ids.extend(row["id"] for row in page["items"])
        assert cursor is None and len(set(ids)) == 52
        query = {"q": "R02B Page", "column": "height_mm"}
        first = client.post(endpoint, json=query).json()
        second = client.post(endpoint, json=query | {"after": first["next_cursor"]}).json()
        last = client.post(endpoint, json=query | {"after": second["next_cursor"]}).json()
        assert first["values"] + second["values"] + last["values"] == [str(n) for n in range(1, 54)]
        assert last["next_cursor"] is None
        options = client.post(endpoint, json={"q": "R02B Page", "column": "mount_family_id", "search": "Page 53"}).json()
        assert len(options["values"]) == 1
        assert options["families"] == [{
            "id": options["values"][0], "name": "R02B Page 53", "active": False, "display_identifier": None,
        }]


def test_form_factor_family_names_disambiguate_across_pages_search_and_archive(engine):
    family_ids = [
        "deadbeef-0000-4000-8000-000000000001", "deadbeef-0000-4000-8000-000000000002",
        "01020304-0000-4000-8000-000000000003", "abcd1234-0000-4000-8000-000000000004",
    ]
    execute(engine, """
        INSERT INTO mount_families
        SELECT id, name, NULL, active, gen_random_uuid()
        FROM (VALUES (CAST(:one AS uuid), 'Corrective duplicate', true),
                     (CAST(:two AS uuid), 'Corrective duplicate', false),
                     (CAST(:three AS uuid), 'Corrective duplicate', true),
                     (CAST(:four AS uuid), 'Corrective unique', true)) AS data(id, name, active)
    """, **dict(zip(("one", "two", "three", "four"), family_ids, strict=True)))
    with browser() as client:
        library_administrator(client)
        selector = f"{LIBRARY}/{FAMILIES}/selector"
        # A cursor excludes the first active duplicate; the colliding peer is archived.
        result = client.get(selector, params={"q": "Corrective duplicate",
                            "cursor": f"{family_ids[2]}:Corrective duplicate"}).json()
        assert [(row["id"], row["display_identifier"]) for row in result["items"]] == [(family_ids[0], family_ids[0])]
        first = client.get(selector, params={"q": "Corrective duplicate"}).json()["items"][0]
        assert first["id"] == family_ids[2] and first["display_identifier"] == family_ids[2][:8]
        assert client.get(selector, params={"q": "Corrective unique"}).json()["items"][0]["display_identifier"] is None

        linked = physical_create(client, FACTORS, FACTOR_DATA | {
            "name": "Corrective linked factor", "mount_family_id": family_ids[0],
        })
        assert linked["mount_family"]["display_identifier"] == family_ids[0]
        base = f"{LIBRARY}/{FACTORS}"
        same = {"q": linked["name"]}
        assert client.post(base + "/query", json=same).json()["items"][0]["mount_family"] == linked["mount_family"]
        facet = client.post(base + "/options", json=same | {"column": "mount_family_id", "search": "duplicate"}).json()
        assert facet["values"] == family_ids[:1] and facet["families"] == [linked["mount_family"]]
        off_page = client.post(base + "/options", json=same | {
            "column": "mount_family_id", "search": "excluded",
            "filters": {"mount_family_id": include(family_ids[0], family_ids[1])},
        }).json()
        assert off_page["values"] == []
        assert {row["id"]: (row["display_identifier"], row["active"]) for row in off_page["families"]} == {
            family_ids[0]: (family_ids[0], True), family_ids[1]: (family_ids[1], False),
        }
        family = physical_record(client, FAMILIES, family_ids[0])
        assert mount_change(client, FAMILIES, "archive", **physical_target(family)).json()["status"] == "applied"
        archived = physical_record(client, FACTORS, linked["id"])["mount_family"]
        assert not archived["active"] and archived["id"] == archived["display_identifier"] == family_ids[0]


@pytest.mark.parametrize("lifecycle,first", [("archive", "assign"), ("archive", "lifecycle"),
                                             ("delete", "assign"), ("delete", "lifecycle")])
@pytest.mark.parametrize("action", ["create", "edit"])
def test_form_factor_assignment_races_family_lifecycle(engine, monkeypatch, lifecycle, first, action):
    with browser() as client:
        library_administrator(client)
        family = physical_create(client, FAMILIES, FAMILY_DATA)
        assigning_first = first == "assign"
        factor = physical_create(client, FACTORS, FACTOR_DATA) if action == "edit" else None
        first_applied, second_entered, release = Event(), Event(), Event()
        name = "apply_form_change" if assigning_first else "apply_family_change"
        original = getattr(library, name)
        original_context = library.context_actor

        def watch_context(*args, **kwargs):
            if first_applied.is_set():
                second_entered.set()
            return original_context(*args, **kwargs)

        def held(db, operation):
            result = original(db, operation)
            first_applied.set()
            assert release.wait(5)
            return result

        monkeypatch.setattr(library, name, held)
        monkeypatch.setattr(library, "context_actor", watch_context)
        data = FACTOR_DATA | {"mount_family_id": family["id"]}

        def assign():
            return mount_change(client, FACTORS, action,
                                data=data, **(physical_target(factor) if factor else {})).json()

        def change_family():
            return mount_change(client, FAMILIES, lifecycle, **physical_target(family)).json()

        with ThreadPoolExecutor(max_workers=2) as pool:
            order = (assign, change_family) if assigning_first else (change_family, assign)
            lead = pool.submit(order[0])
            try:
                assert first_applied.wait(5)
                follow = pool.submit(order[1])
                assert second_entered.wait(5)
                assert not follow.done()
            finally:
                release.set()
            lead_result, follow_result = lead.result(), follow.result()
        assert lead_result["status"] == "applied"
        if assigning_first:
            assert follow_result["status"] == ("applied" if lifecycle == "archive" else "family_in_use")
            linked = physical_record(client, FACTORS, lead_result["id"])
            assert linked["mount_family_id"] == family["id"]
            assert linked["mount_family"]["active"] == (lifecycle == "delete")
        else:
            assert follow_result["status"] == "family_unavailable"
            assert follow_result["id"] is None
            if factor:
                assert physical_record(client, FACTORS, factor["id"])["mount_family_id"] is None


@pytest.mark.parametrize("catalog,data", [
    (FAMILIES, FAMILY_DATA), (FACTORS, FACTOR_DATA), (LOCATIONS, LOCATION_DATA), (CABLES, CABLE_DATA),
])
def test_physical_catalog_receipts_roles_and_revocation(engine, catalog, data):
    endpoint = f"{LIBRARY}/{catalog}"
    with browser() as owner, browser("127.0.0.19") as member:
        library_administrator(owner)
        group = local_workspace_user(owner, member, "r0202b-" + catalog)["group_id"]
        established = physical_create(owner, catalog, data)
        reads = [
            lambda: member.post(endpoint + "/query", json={}),
            lambda: member.post(endpoint + "/options", json={"column": "name"}),
            lambda: member.get(endpoint + "/" + established["id"]),
            lambda: member.get(f"{LIBRARY}/{FAMILIES}/selector"),
        ]
        assert all(read().status_code == 403 for read in reads)
        assert assign_library(owner, group, "auditor").json()["status"] == "applied"
        assert all(read().status_code == 200 for read in reads)
        assert mount_change(member, catalog, "create", data=data).status_code == 403
        rev = scalar(engine, "SELECT revision FROM library_assignments WHERE group_id = :id", id=group)
        assert assign_library(owner, group, "operator", str(rev)).json()["status"] == "applied"
        assert mount_change(member, catalog, "create", data=data, confirmed=False).status_code == 422
        assert mount_change(member, catalog, "delete", **physical_target(established)).status_code == 403

        operation = uuid4()
        total = member.post(endpoint + "/query", json={"q": data["name"]}).json()["total"]
        with failing_audit(engine, "library_change"):
            assert mount_change(member, catalog, "create", data=data, operation=operation).status_code == 503
        receipt = f"{LIBRARY}/operations/{operation}"
        assert member.get(receipt).json()["status"] == "unknown"
        assert member.post(endpoint + "/query", json={"q": data["name"]}).json()["total"] == total
        with ThreadPoolExecutor(max_workers=2) as pool:
            outcomes = list(pool.map(lambda _: mount_change(member, catalog, "create", data=data,
                                                             operation=operation).json(), range(2)))
        assert outcomes[0] == outcomes[1] == member.get(receipt).json()
        assert outcomes[0]["status"] == "applied"
        assert mount_change(member, catalog, "create", data=data | {"name": "Different"},
                            operation=operation).status_code == 409
        other = FACTORS if catalog == FAMILIES else FAMILIES
        other_data = FACTOR_DATA if other == FACTORS else FAMILY_DATA
        assert mount_change(member, other, "create", data=other_data, operation=operation).status_code == 409
        change = scalar(engine, "SELECT library_change FROM security_audit WHERE library_operation_id = :operation",
                        operation=operation)
        assert change["intent"]["catalog"] == catalog and change["after"]["id"] == outcomes[0]["id"]
        if catalog == FACTORS:
            assert change["after"]["width_mm"] == "482.6" and change["after"]["height_mm"] == "44.45"
        if catalog == CABLES:
            assert change["after"]["medium"] == "FIBER" and change["after"]["fiber_type"] == "SM"
        row = physical_record(member, catalog, outcomes[0]["id"])
        with ThreadPoolExecutor(max_workers=2) as pool:
            outcomes = list(pool.map(lambda name: mount_change(member, catalog, "edit", data=data | {"name": name},
                                                                 **physical_target(row)).json(),
                                     ("Concurrent edit 1", "Concurrent edit 2")))
        assert sorted(result["status"] for result in outcomes) == ["applied", "revision_conflict"]
        rev = scalar(engine, "SELECT revision FROM library_assignments WHERE group_id = :id", id=group)
        assert assign_library(owner, group, None, str(rev)).json()["status"] == "applied"
        assert all(read().status_code == 403 for read in reads)
        assert member.get(receipt).status_code == 403
        assert mount_change(member, catalog, "create", data=data, operation=operation).status_code == 403


def test_physical_catalog_migration_clean_upgrade_and_seed_once(deployed):
    snapshots = []
    for database, upgrade in (("netmap_r0202b_clean", False), ("netmap_r0202b_upgrade", True)):
        with deployed.connect().execution_options(isolation_level="AUTOCOMMIT") as conn:
            conn.execute(text(f"CREATE DATABASE {database}"))
        isolated = create_engine(deployed.url.set(database=database), hide_parameters=True)
        changes = {"POSTGRES_DB": database}
        try:
            existing = {}
            tables = ("port_types", "module_port_types", "module_bay_types")
            if upgrade:
                report = command("alembic", "upgrade", "g2_0012", changes=changes)
                assert report.returncode == 0, report.stderr
                with isolated.begin() as conn:
                    for table in tables:
                        conn.execute(text(f"UPDATE {table} SET active = false, revision = gen_random_uuid()"))
                        existing[table] = conn.execute(text(f"SELECT * FROM {table} ORDER BY id")).all()
            report = command("alembic", "upgrade", "g2_0014", changes=changes)
            assert report.returncode == 0, report.stderr
            assert scalar(isolated, "SELECT version_num FROM alembic_version") == "g2_0014"
            assert event_count(isolated, "library_change") == 0
            with isolated.begin() as conn:
                for table, rows in existing.items():
                    assert conn.execute(text(f"SELECT * FROM {table} ORDER BY id")).all() == rows
                families = conn.execute(text("SELECT id, name, description FROM mount_families ORDER BY id")).all()
                factors = conn.execute(text("""
                    SELECT id, name, mount_family_id, width_mm, height_mm FROM form_factors ORDER BY id
                """)).all()
                assert len(families) == 6 and len(factors) == 53
                assert {row.mount_family_id for row in factors} == {row.id for row in families}
                snapshots.append((families, factors))
                kept, removed = families[:2]
                revision = uuid4()
                conn.execute(text("UPDATE mount_families SET name = :name, revision = :rev, active = false WHERE id = :id"),
                             {"name": removed.name, "rev": revision, "id": kept.id})
                conn.execute(text("DELETE FROM form_factors WHERE mount_family_id = :id"), {"id": removed.id})
                conn.execute(text("DELETE FROM mount_families WHERE id = :id"), {"id": removed.id})
            assert command("alembic", "upgrade", "head", changes=changes).returncode == 0
            assert command("alembic", "check", changes=changes).returncode == 0
            assert admin("bootstrap", changes=changes) == admin("bootstrap", changes=changes) == "ready"
            assert scalar(isolated, "SELECT count(*) FROM mount_families WHERE id = :id", id=removed.id) == 0
            assert scalar(isolated, "SELECT revision FROM mount_families WHERE id = :id", id=kept.id) == revision
            assert scalar(isolated, "SELECT count(*) FROM form_factors WHERE mount_family_id = :id", id=removed.id) == 0
        finally:
            isolated.dispose()
            with deployed.connect().execution_options(isolation_level="AUTOCOMMIT") as conn:
                conn.execute(text(f"DROP DATABASE {database}"))
    assert snapshots[0] == snapshots[1]
