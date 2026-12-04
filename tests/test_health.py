from fastapi.testclient import TestClient
from sqlalchemy.exc import OperationalError

from app.main import app


def test_health_returns_ready_after_database_check(monkeypatch):
    monkeypatch.setenv("DATABASE_URL", "postgresql+psycopg://unused@db/unused")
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
    monkeypatch.setenv("DATABASE_URL", "postgresql+psycopg://unused@db/unused")

    async def unavailable(engine):
        raise OperationalError(None, None, Exception("private connection details"))

    monkeypatch.setattr("app.main.check_database", unavailable)

    with TestClient(app) as client:
        response = client.get("/health")

    assert response.status_code == 503
    assert response.json() == {"status": "unavailable"}
