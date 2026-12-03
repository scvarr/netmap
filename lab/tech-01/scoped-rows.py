"""Count rows returned by each SQL shape in a separate in-process diagnosis."""

import json
import re
import sys
from pathlib import Path

from fastapi.testclient import TestClient
from sqlalchemy import event

from app.database import engine
from app.main import app
from perf.safety import require_confirmed_perf_database
from server import cases


def measure(client, case):
    shapes = {}

    def after_cursor(_connection, cursor, statement, _params, *_):
        shape = re.sub(r"%\([^)]+\)s(?:::[A-Z0-9_]+)?", "?", statement)
        shape = re.sub(r"\?(?:, \?)+", "?…", " ".join(shape.split()))
        series = shapes.setdefault(shape, {"calls": 0, "rows": []})
        series["calls"] += 1
        series["rows"].append(cursor.rowcount)

    event.listen(engine, "after_cursor_execute", after_cursor)
    try:
        method, path, body = case
        client.request(method, path, json=body).raise_for_status()
    finally:
        event.remove(engine, "after_cursor_execute", after_cursor)
    return {"calls": sum(item["calls"] for item in shapes.values()),
            "rows": sum(max(0, count) for item in shapes.values() for count in item["rows"]),
            "shapes": shapes}


if __name__ == "__main__":
    require_confirmed_perf_database()
    fixture = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8-sig"))
    requests = cases(fixture)
    focus = requests["projection-focus"]
    method, path, query = focus
    single = method, path, {**query, "scope": {**query["scope"], "include_entities": query["scope"]["include_entities"][:1]}}
    with TestClient(app) as client:
        evidence = {"fixture_rows_sha256": fixture["fixture_rows_sha256"],
                    "details": measure(client, requests["object-a"]),
                    "focus_one": measure(client, single), "focus_two": measure(client, focus)}
    print(json.dumps(evidence, indent=2))
