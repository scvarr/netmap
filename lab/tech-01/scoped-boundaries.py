"""Probe empty and invalid scoped reads, plus the LARGE global limit."""

import json
import re
import time
import uuid

from fastapi.testclient import TestClient
from sqlalchemy.exc import DBAPIError

from app.database import SessionLocal, engine
from app.errors import ModelError
from app.main import app
from app.models import Connection, ConnectionPoint, PhysicalObject
from app.repository import CanonicalRepository
from perf.safety import require_confirmed_perf_database


def verify_empty_and_invalid():
    with SessionLocal() as session:
        repository = CanonicalRepository(session)
        assert repository.get_physical_read_owners(()) == ()
        assert repository.get_physical_read_points(()) == ()
        assert repository.get_physical_connection_member_records(object_ids=()) == ()
        a, b, isolated, point_a, point_b, connection = (uuid.uuid4() for _ in range(6))
        session.add_all(PhysicalObject(id=oid) for oid in (a, b, isolated))
        session.flush()
        session.add_all((ConnectionPoint(id=point_a, physical_object_id=a, cardinality=1),
                         ConnectionPoint(id=point_b, physical_object_id=b, cardinality=1)))
        session.flush()
        session.add(Connection(id=connection, point_a_id=point_a, point_b_id=point_b, cardinality=1))
        session.flush()
        assert repository.get_physical_connection_member_records(object_ids=(isolated,)) == ()
        for owner in (a, b):
            try:
                repository.get_physical_connection_member_records(object_ids=(owner,))
            except ModelError as error:
                assert "cardinality does not equal" in str(error)
            else:
                raise AssertionError("Missing members on an incident connection were accepted")
        # Closing the session rolls back the probe rows in the lab database.


def global_limit():
    query = {"layer": "L1", "detail_level": "PHYSICAL_OBJECT",
             "scope": {"include_entities": [], "include_location_subtrees": []}}
    with TestClient(app) as client:
        start = time.perf_counter()
        try:
            response = client.post("/v1/topology/projection", json=query)
        except DBAPIError as error:
            reason = str(error.orig).splitlines()[0]
            assert re.search(r"65535.*parameters|parameters.*65535", reason)
            return {"expected_limit": reason, "sql_prefix": error.statement[:160],
                    "elapsed_ms": (time.perf_counter() - start) * 1000}
        response.raise_for_status()
        return {"status": response.status_code, "bytes": len(response.content),
                "elapsed_ms": (time.perf_counter() - start) * 1000}


if __name__ == "__main__":
    require_confirmed_perf_database()
    if engine.url.host != "perf-db":
        raise SystemExit("Require the isolated perf-db service")
    verify_empty_and_invalid()
    print(json.dumps({"empty_and_invalid": "passed", "large_global": global_limit()}, indent=2))
