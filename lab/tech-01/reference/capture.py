"""Capture the public scoped projection for a saved map in the isolated lab."""
import json
import sys
from pathlib import Path

import httpx

from perf.safety import require_confirmed_perf_database

require_confirmed_perf_database()
fixture_path, scope = sys.argv[1:]
fixture = json.loads(Path(fixture_path).read_text(encoding="utf-8-sig"))
map_id = fixture["maps"][scope]
with httpx.Client(base_url="http://127.0.0.1:8000", timeout=60, trust_env=False) as client:
    saved = client.get(f"/v1/maps/{map_id}").raise_for_status().json()
    members = sorted(
        (placement["physical_object_ref"] for placement in saved["placements"]),
        key=lambda ref: ref["entity_id"],
    )
    assert members and len(members) == fixture["memberships"][scope]
    query = {
        "layer": "L1", "detail_level": "PHYSICAL_OBJECT", "include_cable_continuations": True,
        "scope": {"include_entities": members, "include_location_subtrees": []},
    }
    response = client.post("/v1/topology/projection", json=query).raise_for_status().json()
    assert {ref["entity_id"] for node in response["nodes"] for ref in node["source_refs"]
            if ref["entity_type"] == "PhysicalObject"} == {ref["entity_id"] for ref in members}
    print(json.dumps({"fixture": fixture["fixture_rows_sha256"], "seed": fixture["seed"],
                      "map": map_id, "scope": scope, "query": query, "response": response},
                     sort_keys=True, separators=(",", ":")))
