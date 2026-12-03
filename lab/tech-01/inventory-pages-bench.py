"""Separate HTTP, diagnostics and semantic verification for LAB-02B.2."""
import argparse
import json
import logging
from pathlib import Path
from uuid import UUID

import httpx
from sqlalchemy import select

from catalog_pages import PREFIX, InventoryPages, PAGE_SIZE
from inventory_oracle import verify_large
from app.database import engine
from app.models import Cable
from server import diagnostic, stable_artifact
from inventory_bench import INVENTORY, measure


KEYS = {"equipment": "physical_object_ref", "cables": "cable_ref"}
LAST_UUID = str(UUID(int=2**128 - 1))


def cases(fixture):
    scope = {"object_ids": fixture["focus_objects"]}
    return {
        "equipment": ("equipment", {}),
        "cables": ("cables", {}),
        "equipment-search": ("equipment", {"q": "lab-", "object_class": "patch_panel"}),
        "cable-search": ("cables", {"q": "lab-42-c000", "fiber_type": "SM"}),
        "local-equipment": ("equipment", scope),
        "local-cables": ("cables", scope),
        "occupancy-two": ("occupancy", scope),
    }


def request(client, kind, query):
    return client.post(f"{PREFIX}/{kind}", json=query).raise_for_status().json()


def traverse(client, kind, query, expected):
    key = KEYS[kind]
    steps = 0
    after = None
    for start in range(0, max(1, len(expected)), PAGE_SIZE):
        body = query if after is None else {**query, "after": after}
        page = request(client, kind, body)
        rows = expected[start:start + PAGE_SIZE]
        assert page["items"] == rows, (kind, body, start)
        after = page.get("next_after")
        assert after == (rows[-1][key]["entity_id"] if len(expected) > start + PAGE_SIZE else None)
        steps += 1
    return steps


def object_ref(item):
    return item["physical_object_ref"]["entity_id"]


def cable_owners(item):
    return {item[side]["remote_physical_object_ref"]["entity_id"] for side in ("endpoint_a", "endpoint_b")}


def verify(client, fixture, oracle_path):
    current = client.request(*INVENTORY[:2]).raise_for_status().json()
    digest = stable_artifact(current)
    if oracle_path:
        oracle = json.loads(oracle_path.read_text(encoding="utf-8-sig"))
        assert digest == oracle["oracle"]["sha256"]
    result = {"legacy_sha256": digest, "counts": {}, "pagination": {}}
    scope = (fixture["maps"]["AB"]["members"] if "focus_objects" not in fixture else fixture["focus_objects"])
    query = {"object_ids": scope}
    for kind in KEYS:
        items = current[kind]
        result["counts"][kind] = len(items)
        result["pagination"][kind] = traverse(client, kind, {}, items)
        assert request(client, kind, {"object_ids": []}) == {"items": []}
        assert request(client, kind, {"after": LAST_UUID}) == {"items": []}
        assert request(client, kind, {"object_ids": [str(UUID(int=0))]}) == {"items": []}
        assert request(client, kind, {"q": "%_"}) == {"items": []}
        assert client.post(f"{PREFIX}/{kind}", json={"object_ids": [scope[0]] * 101}).status_code == 422

    equipment = current["equipment"]
    cables = current["cables"]
    local_objects = [item for item in equipment if object_ref(item) in scope]
    local_cables = [item for item in cables if cable_owners(item).intersection(scope)]
    assert local_objects and local_cables
    traverse(client, "equipment", query, local_objects)
    traverse(client, "cables", query, local_cables)
    traverse(client, "equipment", {"object_ids": list(reversed(scope)) + scope}, local_objects)
    traverse(client, "cables", {"object_ids": list(reversed(scope)) + scope}, local_cables)
    assert request(client, "occupancy", {"object_ids": []}) == []
    assert request(client, "occupancy", {"object_ids": [str(UUID(int=0))]}) == []
    assert client.post(f"{PREFIX}/occupancy", json={"object_ids": [scope[0]] * 3}).status_code == 422
    assert request(client, "occupancy", query) == [
        {key: value for key, value in item.items() if key in ("physical_object_ref", "occupancy")}
        for item in local_objects
    ]
    assert request(client, "occupancy", {"object_ids": [scope[0], scope[0]]}) == [
        {key: value for key, value in item.items() if key in ("physical_object_ref", "occupancy")}
        for item in local_objects if object_ref(item) == scope[0]
    ]
    if "focus_objects" in fixture:
        expected = [item for item in equipment if "lab-" in item["label"].lower() and item.get("class") == "patch_panel"]
        result["pagination"]["equipment-search"] = traverse(
            client, "equipment", {"q": "LaB-", "object_class": "patch_panel"}, expected,
        )
        traverse(client, "equipment", {**query, "q": "LaB-", "object_class": "patch_panel"},
                 [item for item in expected if object_ref(item) in scope])
        with engine.connect() as conn:
            sm_ids = set(map(str, conn.scalars(select(Cable.id).where(Cable.fiber_type == "SM"))))
        expected = [item for item in cables if "lab-42-c000" in item["label"].lower()
                    and item["cable_ref"]["entity_id"] in sm_ids]
        result["pagination"]["cable-search"] = traverse(
            client, "cables", {"q": "LAB-42-C000", "fiber_type": "SM"}, expected,
        )
        traverse(client, "cables", {**query, "q": "LAB-42-C000", "fiber_type": "SM"},
                 [item for item in expected if cable_owners(item).intersection(scope)])
        assert request(client, "equipment", {"object_class": "NO_SUCH_CLASS"}) == {"items": []}
        assert request(client, "cables", {"fiber_type": "MM"}) == {"items": []}
    else:
        boundary_id = fixture["maps"]["AB"]["boundary"]["cable"]
        boundary, = [item for item in local_cables if item["cable_ref"]["entity_id"] == boundary_id]
        assert set(scope).intersection(cable_owners(boundary)) and fixture["maps"]["AB"]["remote_object"] in cable_owners(boundary)
        assert boundary_id in {item["cable_ref"]["entity_id"] for item in request(client, "cables", {
            "object_ids": [fixture["maps"]["AB"]["remote_object"]]
        })["items"]}
        result["boundary_cable"] = boundary
        for kind in KEYS:
            fallback = [item for item in current[kind] if item.get("label_source") == "TECHNICAL_FALLBACK"]
            if fallback:
                q = fallback[0]["label"]
                traverse(client, kind, {"q": q}, [item for item in current[kind] if q.lower() in item["label"].lower()])
    result["scope_sha256"] = stable_artifact({"equipment": local_objects, "cables": local_cables})
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("fixture", type=Path)
    parser.add_argument("mode", choices=("http", "diagnostic", "verify"))
    parser.add_argument("--full-oracle", type=Path)
    args = parser.parse_args()
    logging.getLogger("httpx").setLevel(logging.WARNING)
    fixture = json.loads(args.fixture.read_text(encoding="utf-8-sig"))
    provenance = {"profile": fixture.get("profile", "CONTROL"), "copies": fixture.get("copies", 1),
                  "fixture_sha256": fixture["fixture_rows_sha256"]}
    with httpx.Client(base_url="http://127.0.0.1:8000", timeout=90, trust_env=False) as client:
        if args.mode == "verify":
            print(json.dumps({**provenance, **verify(client, fixture, args.full_oracle)}))
            return
        for name, (kind, query) in cases(fixture).items():
            case = "POST", f"{PREFIX}/{kind}", query
            if args.mode == "http":
                result = measure(client, case, 5, 50, None)
            else:
                result = {"diagnostic": diagnostic(case, name, fixture, extended=True,
                                                   resolver_target=(InventoryPages, kind))}
            print(json.dumps({**provenance, "case": name, "request": query, **result}, default=str), flush=True)


if __name__ == "__main__":
    main()
