"""Capture full responses for the LAB-02A comparisons."""

import json
import sys
from pathlib import Path
from uuid import UUID

import httpx

from server import cases


def requests(fixture, profile):
    if profile == "CONTROL":
        return {
            f"details-{object_id}": ("GET", f"/v1/topology/physical-objects/{object_id}", None)
            for object_id in fixture["maps"]["ABCD"]["members"]
        }
    all_cases = cases(fixture)
    selected = {name: all_cases[name] for name in ("object-a", "projection-focus", "map-focus")}
    if profile == "SMALL":
        _, path, query = selected["projection-focus"]
        empty_scope = {"include_entities": [], "include_location_subtrees": []}
        missing_ref = {**query["scope"]["include_entities"][0], "entity_id": str(UUID(int=0))}
        selected.update({
            "unbounded": ("POST", path, {**query, "scope": empty_scope}),
            "no-continuations": ("POST", path, {**query, "include_cable_continuations": False}),
            "l2": ("POST", path, {**query, "layer": "L2", "detail_level": "DEVICE", "include_cable_continuations": False}),
            "missing-projection": ("POST", path, {**query, "scope": {**empty_scope, "include_entities": [missing_ref]}}),
            "missing-details": ("GET", f"/v1/topology/physical-objects/{UUID(int=0)}", None),
        })
    return selected


if __name__ == "__main__":
    fixture_path, profile = sys.argv[1:]
    fixture = json.loads(Path(fixture_path).read_text(encoding="utf-8-sig"))
    evidence = {}
    with httpx.Client(base_url="http://127.0.0.1:8000", timeout=30, trust_env=False) as client:
        for name, (method, path, body) in requests(fixture, profile).items():
            response = client.request(method, path, json=body)
            evidence[name] = {"status": response.status_code, "body": response.json()}
    print(json.dumps(evidence, sort_keys=True))
