"""Capture scoped L1 and verify membership, exact members and cables against SQL."""
import hashlib
import json
import sys
import time
from pathlib import Path

import httpx
from sqlalchemy import text

from app.database import engine
from perf.safety import require_confirmed_perf_database

require_confirmed_perf_database()
root, profile, seed, scope = sys.argv[1:]
root = Path(root)
fixture = json.loads((root / f"{profile}-{seed}.json").read_text(encoding="utf-8-sig"))
map_id = fixture["maps"][scope]


def ref(kind, identity):
    return {"ref_type": "CANONICAL_FACT", "entity_type": kind, "entity_id": identity}


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


with engine.connect() as db:
    members = sorted(db.execute(text("""
        SELECT physical_object_id::text FROM map_placements WHERE map_id = :map
    """), {"map": map_id}).scalars())
    assert len(members) == fixture["memberships"][scope] == len(set(members))
    points = dict(db.execute(text("""
        SELECT id::text, cardinality FROM connection_points WHERE physical_object_id = ANY(CAST(:owners AS uuid[]))
    """), {"owners": members}).all())
    rows = db.execute(text("""
        SELECT cm.id::text, c.id::text, c.point_a_id::text, cm.point_a_member,
               c.point_b_id::text, cm.point_b_member, cable.id::text,
               pa.physical_object_id::text, pb.physical_object_id::text,
               pa.cardinality, pb.cardinality
        FROM connections c JOIN connection_members cm ON cm.connection_id = c.id
        JOIN connection_points pa ON pa.id = c.point_a_id
        JOIN connection_points pb ON pb.id = c.point_b_id
        LEFT JOIN cables cable ON cable.connection_id = c.id
        WHERE pa.physical_object_id = ANY(CAST(:owners AS uuid[]))
           OR pb.physical_object_id = ANY(CAST(:owners AS uuid[]))
        ORDER BY cm.id
    """), {"owners": members}).all()
    # Split complete connected components so all cross-location links are retained.
    groups = {owner: {owner} for owner in members}
    for _, _, _, ia, _, ib, _, a, b, ca, cb in rows:
        assert 1 <= ia <= ca and 1 <= ib <= cb
        if a in groups and b in groups and groups[a] is not groups[b]:
            merged = groups[a] | groups[b]
            for owner in merged:
                groups[owner] = merged
    components = sorted({tuple(sorted(group)) for group in groups.values()})
    batches = [[]]
    for component in components:
        if len(batches[-1]) + len(component) > 64:
            batches.append([])
        batches[-1].extend(component)
    assert all(0 < len(batch) <= 64 for batch in batches)


def query(owners):
    return {"layer": "L1", "detail_level": "PHYSICAL_OBJECT", "include_cable_continuations": True,
            "scope": {"include_entities": [ref("PhysicalObject", owner) for owner in sorted(owners)],
                      "include_location_subtrees": []}}


scoped = query(members)
samples = []
with httpx.Client(base_url="http://127.0.0.1:8000", timeout=60, trust_env=False) as client:
    responses = []
    for batch in batches:
        start = time.perf_counter()
        response = client.post("/v1/topology/projection", json=query(batch))
        samples.append({"owners": sorted(batch), "httpStatus": response.status_code,
                        "ms": (time.perf_counter() - start) * 1000, "bytes": len(response.content),
                        "sha256": hashlib.sha256(response.content).hexdigest()})
        responses.append(response.raise_for_status().json())

arrays = ("nodes", "edges", "l1_off_map_continuations", "warnings", "gaps")
envelope = [{key: value for key, value in body.items() if key not in arrays} for body in responses]
assert all(item == envelope[0] for item in envelope)
body = envelope[0] | {key: [item for response in responses for item in response[key]] for key in arrays}
assert not body["gaps"] and not body["warnings"]
nodes = body["nodes"]
assert sorted(r["entity_id"] for node in nodes for r in node["source_refs"] if r["entity_type"] == "PhysicalObject") == members
observed_points = {p["connection_point_id"]: p["cardinality"]
                   for node in nodes for p in node["attributes"]["connection_points"]}
assert observed_points == points
assert all([m["index"] for m in p["members"]] == list(range(1, p["cardinality"] + 1))
           for node in nodes for p in node["attributes"]["connection_points"])
internal = {mid: (cid, sorted([(pa, ia), (pb, ib)]), cable)
            for mid, cid, pa, ia, pb, ib, cable, a, b, _, _ in rows if a in groups and b in groups and cable}
pairs = [pair for edge in body["edges"] for pair in edge["attributes"]["endpoint_pairs"] if pair.get("cable_ref")]
assert len(pairs) == len(internal)
for pair in pairs:
    assert internal.pop(pair["connection_member_id"]) == (
        pair["connection_id"], sorted([(pair["from_connection_point_id"], pair["from_member_index"]),
                                       (pair["to_connection_point_id"], pair["to_member_index"])]),
        pair["cable_ref"]["entity_id"])
boundary = {mid: (cid, cable, pa, pb, b) if a in groups else (cid, cable, pb, pa, a)
            for mid, cid, pa, _, pb, _, cable, a, b, _, _ in rows if cable and ((a in groups) != (b in groups))}
assert len(boundary) == len(body["l1_off_map_continuations"])
for portal in body["l1_off_map_continuations"]:
    refs = {item["entity_type"]: item["entity_id"] for item in portal["source_refs"]}
    assert boundary.pop(refs["ConnectionMember"]) == (
        refs["Connection"], refs["Cable"], portal["local_connection_point_ref"]["entity_id"],
        portal["remote_connection_point_ref"]["entity_id"], portal["remote_physical_object_ref"]["entity_id"])
print(json.dumps({"fixture": fixture["fixture_rows_sha256"], "seed": fixture["seed"], "map": map_id,
                  "scope": scope, "query": scoped, "response": body, "provenance": {
                      "snapshot": len(batches) > 1, "requests": samples, "members": len(members),
                      "points": len(points), "rows": len(rows), "canonicalRowsSha256": digest([list(r) for r in rows]),
                      "cablePairs": len(pairs), "bodySha256": digest(body)}}, sort_keys=True, separators=(",", ":")))
