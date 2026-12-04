import pytest
from fastapi.testclient import TestClient
from sqlalchemy.exc import OperationalError

from app.main import app


@pytest.fixture(autouse=True)
def config(monkeypatch):
    monkeypatch.setenv("POSTGRES_DB", "unused")
    monkeypatch.setenv("POSTGRES_USER", "unused")
    monkeypatch.setenv("POSTGRES_PASSWORD", "unused")
    monkeypatch.setenv("NETMAP_PUBLIC_ORIGIN", "http://localhost:5174")
    monkeypatch.setenv("NETMAP_LOCAL_HTTP", "1")


def test_health_returns_ready_after_database_check(monkeypatch):
    checked = []

    async def check(engine):
        checked.append(engine)

    monkeypatch.setattr("app.main.check_database", check)

    with TestClient(app) as client:
        response = client.get("/health")

    assert response.status_code == 200
    assert response.json() == {"status": "ok"}
    assert response.headers["cache-control"] == "no-store"
    assert checked == [app.state.engine]


def test_health_returns_unavailable_without_leaking_connection_details(monkeypatch):

    async def unavailable(engine):
        raise OperationalError(None, None, Exception("private connection details"))

    monkeypatch.setattr("app.main.check_database", unavailable)

    with TestClient(app) as client:
        response = client.get("/health")

    assert response.status_code == 503
    assert response.json() == {"status": "unavailable"}
