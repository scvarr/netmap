"""Verify LAB-02A documents against CURRENT and reconstructed LARGE fixture rows."""

import hashlib
import json
import sys
from collections import defaultdict
from pathlib import Path

from fixture import PROFILES, build


def load(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def ref(document, key):
    return document[key]["entity_id"]

def node_object(node):
    object_ref, = [item for item in node["source_refs"] if item["entity_type"] == "PhysicalObject"]
    return object_ref["entity_id"]


def control_responses(document):
    return {name: sample["response"] for name, sample in document["maps"].items()} | {
        "exact": document["exact"]["response"],
    }


def compare(root):
    for profile in ("SMALL", "SCOPED", "PORT_HEAVY", "CONTROL"):
        before, after = [load(root / phase / f"oracle-{profile}.json") for phase in ("current", "scoped")]
        if "map-focus" in before:
            for record in (before, after):
                for key in ("created_at", "updated_at"):
                    del record["map-focus"]["body"][key]
        assert before.keys() == after.keys()
        for case in before:
            assert before[case] == after[case], (profile, case)
            expected_status = 422 if case.startswith("missing-") else 200
            assert after[case]["status"] == expected_status, (profile, case)
        print(profile, "exact JSON:", ", ".join(sorted(after)))
    control = control_responses(load(root / "scoped/control-api.json"))
    assert control == control_responses(load(root / "current/control-api.json"))
    assert control == control_responses(load(root.parent / "LAB-01/corrective/control-api.json"))
    print("CONTROL exact JSON: AB, ABC, ABCD and 32 ordered trace transitions")


class FixtureRows:
    def __init__(self):
        self.tables = defaultdict(list)

    def execute(self, statement, rows):
        if statement.table.name in {
            "connection_points", "connections", "connection_members", "cables",
            "built_in_endpoint_definitions", "built_in_endpoint_mappings",
        }:
            self.tables[statement.table.name].extend(
                json.loads(json.dumps(row, default=str)) for row in rows
            )


def member_key(row):
    return row["connection_id"], row["connection_member_id"], (
        row["from_connection_point_id"], row["from_member_index"]
    ), (row["to_connection_point_id"], row["to_member_index"])


def verify_large(root):
    fixture = load(root / "scoped/fixture-LARGE.json")
    evidence = load(root / "scoped/oracle-LARGE.json")
    assert all(sample["status"] == 200 for sample in evidence.values())
    rows = FixtureRows()
    digest = hashlib.sha256()
    build(rows, "LARGE", PROFILES["LARGE"], fixture["seed"], digest)
    assert digest.hexdigest() == fixture["fixture_rows_sha256"]
    points = {row["id"]: row for row in rows.tables["connection_points"]}
    connections = {row["id"]: row for row in rows.tables["connections"]}
    cables = {row["connection_id"]: row for row in rows.tables["cables"]}
    definitions = {row["id"]: row for row in rows.tables["built_in_endpoint_definitions"]}
    anchors = {row["connection_point_id"]: definitions[row["definition_id"]]
               for row in rows.tables["built_in_endpoint_mappings"]}
    object_a, object_b = fixture["focus_objects"]
    focus = {object_a, object_b}
    external, internal, occupied = {}, defaultdict(list), defaultdict(set)
    for member in sorted(rows.tables["connection_members"], key=lambda row: (row["connection_id"], row["index"])):
        cid = member["connection_id"]
        connection = connections[cid]
        a = connection["point_a_id"], member["point_a_member"]
        b = connection["point_b_id"], member["point_b_member"]
        owner_a, owner_b = (points[end[0]]["physical_object_id"] for end in (a, b))
        if not ({owner_a, owner_b} & focus):
            continue
        if owner_a == owner_b:
            internal[owner_a].append((cid, member["id"], a, b))
        else:
            assert {owner_a, owner_b} == focus
            occupied[a[0]].add(a[1])
            occupied[b[0]].add(b[1])
            oriented = (a, b) if owner_a < owner_b else (b, a)
            external[cid, member["id"], *oriented] = cables[cid]

    projection = evidence["projection-focus"]["body"]
    assert projection["l1_off_map_continuations"] == []
    assert [node_object(node) for node in projection["nodes"]] == sorted(focus)
    edge, = projection["edges"]
    pairs = edge["attributes"]["endpoint_pairs"]
    assert list(map(member_key, pairs)) == list(external)
    for pair in pairs:
        cable = external[member_key(pair)]
        assert ref(pair, "cable_ref") == cable["id"]
        assert pair["cable_display_name"] == cable["label"]

    def check_members(document, point_id):
        expected = points[point_id]["cardinality"]
        assert document["cardinality"] == expected
        assert document["members"] == [
            {"index": i, "designation": str(i), "occupied": i in occupied[point_id]}
            for i in range(1, expected + 1)
        ]

    for node in projection["nodes"]:
        oid = node_object(node)
        attributes = node["attributes"]
        local = {pid for pid, row in points.items() if row["physical_object_id"] == oid}
        assert [p["connection_point_id"] for p in attributes["connection_points"]] == sorted(local)
        for point in attributes["connection_points"]:
            check_members(point, point["connection_point_id"])
        assert list(map(member_key, attributes["internal_l1_links"])) == sorted(internal[oid])
        slots = attributes["blueprint_presentation"]["slots"]
        assert {slot["connection_point_id"] for slot in slots} == local
        for slot in slots:
            definition = anchors[slot["connection_point_id"]]
            assert all(slot[key] == definition[key] for key in ("slot_key", "panel_key", "port_type_id"))
            assert slot["panel_local_position"] == {"x": definition["position_x"], "y": definition["position_y"]}

    local = {pid for pid, row in points.items() if row["physical_object_id"] == object_a}
    details = evidence["object-a"]["body"]
    assert ref(details["physical_object"], "source_ref") == object_a
    assert [ref(point, "connection_point_ref") for point in details["connection_points"]] == sorted(
        local, key=lambda pid: int(anchors[pid]["slot_key"][1:])
    )
    external_by_point = defaultdict(list)
    internal_by_point = defaultdict(list)
    for (cid, mid, a, b), cable in external.items():
        local_end, peer = (a, b) if a[0] in local else (b, a)
        external_by_point[local_end[0]].append((local_end[1], peer, cid, mid, cable["id"]))
    for cid, mid, a, b in internal[object_a]:
        internal_by_point[a[0]].append((b[0], cid, mid))
        internal_by_point[b[0]].append((a[0], cid, mid))
    for point in details["connection_points"]:
        pid = ref(point, "connection_point_ref")
        check_members(point, pid)
        actual = []
        for attachment in point["external_physical_attachments"]:
            assert ref(attachment, "remote_physical_object_ref") == object_b
            actual.append((attachment["local_member_index"],
                           (ref(attachment, "remote_connection_point_ref"), attachment["remote_member_index"]),
                           ref(attachment, "connection_ref"), ref(attachment["evidence_refs"], 1), ref(attachment, "cable_ref")))
        assert actual == external_by_point[pid]
        assert [(ref(peer, "connection_point_ref"), ref(peer, "connection_ref"), ref(peer["evidence_refs"], 1))
                for peer in point["internal_physical_counterparts"]] == internal_by_point[pid]
    placements = evidence["map-focus"]["body"]["placements"]
    assert {ref(placement, "physical_object_ref") for placement in placements} == focus
    print(f"LARGE fixture oracle: {len(local)} details points, {len(external)} exact cable pairs, "
          f"{sum(map(len, internal.values()))} internal members, FOCUS membership and definition anchors")


if __name__ == "__main__":
    root = Path(sys.argv[1])
    compare(root)
    verify_large(root)
