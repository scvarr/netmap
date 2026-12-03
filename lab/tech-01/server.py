"""LAB-01 HTTP timings plus diagnostic profiles of the same routes in-process."""

import argparse
import cProfile
import hashlib
import io
import json
import logging
import pstats
import sys
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
from functools import wraps
from pathlib import Path
from unittest.mock import patch

import httpx
import fastapi.routing
from fastapi.testclient import TestClient
from sqlalchemy import event
from starlette.responses import JSONResponse

from app.catalog_inventory_resolver import CatalogInventoryResolver
from app.database import engine
from app.main import app
from app.perf_instrumentation import PERF_REQUEST_HEADER, PERF_RESPONSE_HEADER
from app.physical_connections import PhysicalConnectionCatalog
from app.physical_object_details_resolver import ConfiguredPhysicalObjectDetailsResolver
from app.repository import CanonicalRepository
from app.topology_projection_resolver import ConfiguredTopologyProjectionResolver
from perf.l1_trace import profile
from perf.metrics import percentile
from perf.safety import require_confirmed_perf_database


def cases(fixture):
    a, b = fixture["focus_objects"]
    result = {
        "object-a": ("GET", f"/v1/topology/physical-objects/{a}", None),
        "object-b": ("GET", f"/v1/topology/physical-objects/{b}", None),
        "cable": ("GET", f"/v1/cables/{fixture['first_cable']}/reconnect", None),
        "inventory": ("GET", "/v1/catalog/inventory", None),
        "locations": ("GET", "/v1/locations", None),
        "projection-focus": ("POST", "/v1/topology/projection", {
            "layer": "L1", "detail_level": "PHYSICAL_OBJECT", "include_cable_continuations": True,
            "scope": {"include_entities": [{"ref_type": "CANONICAL_FACT", "entity_type": "PhysicalObject", "entity_id": oid}
                                           for oid in (a, b)], "include_location_subtrees": []},
        }),
        "exact": ("POST", "/v1/traces/l1", fixture["pairs"][0]),
        "group": ("POST", "/v1/traces/l1/group", {"expected_pairs": fixture["pairs"]}),
    }
    for scope, map_id in fixture["maps"].items():
        if scope in ("FOCUS", "AREA", "OVERVIEW"):
            result[f"map-{scope.lower()}"] = ("GET", f"/v1/maps/{map_id}", None)
    if fixture.get("bulk_preview_pairs"):
        result["bulk-preview"] = ("POST", "/v1/topology/physical-connections/bulk?preview=true",
                                  {"pairs": fixture["bulk_preview_pairs"]})
        result["bulk-write"] = ("POST", "/v1/topology/physical-connections/bulk", {"pairs": fixture["bulk_preview_pairs"]})
    return result


def stable_artifact(data):
    return hashlib.sha256(json.dumps(data, sort_keys=True).encode()).hexdigest()


def compact_plan(value):
    if isinstance(value, dict):
        return {key: compact_plan(item) for key, item in value.items()}
    if isinstance(value, list):
        return [compact_plan(item) for item in value]
    if isinstance(value, str) and len(value) > 2000:
        return {"prefix": value[:500], "characters": len(value), "sha256": hashlib.sha256(value.encode()).hexdigest()}
    return value


def trial(client, case, instrument):
    method, path, body = case
    start = time.perf_counter()
    try:
        with client.stream(method, path, json=body, headers={PERF_REQUEST_HEADER: "1"} if instrument else {}) as response:
            headers_ms = (time.perf_counter() - start) * 1000
            chunks = response.iter_bytes()
            first = next(chunks, b"")
            ttfb = (time.perf_counter() - start) * 1000
            content = first + b"".join(chunks)
            end = time.perf_counter()
            return {"status": response.status_code, "headers_ms": headers_ms, "ttfb_ms": ttfb,
                    "total_ms": (end - start) * 1000, "body_ms": (end - start) * 1000 - ttfb,
                    "bytes": len(content), "sql_queries": response.headers.get(PERF_RESPONSE_HEADER),
                    **({"error": content[:1000].decode(errors="replace")} if response.status_code != 200 else {})}
    except httpx.HTTPError as error:
        return {"error": str(error), "total_ms": (time.perf_counter() - start) * 1000}


def summarize(samples):
    good = [item["total_ms"] for item in samples if item.get("status") in (200, 201) and "error" not in item]
    return {"ok": len(good), "failed": len(samples) - len(good),
            "p50_ms": percentile(good, .5) if good else None,
            "p95_ms": percentile(good, .95) if len(good) >= 50 else None,
            "max_ms": max(good, default=None)}


def bulk_write(client, case, fixture):
    method, path, body = case
    object_a, object_b = fixture["bulk_objects"]
    endpoints = {"source_object_id": object_a, "target_object_id": object_b}
    started = time.perf_counter()
    result = {}
    try:
        preview = client.post(path, params={"preview": "true"}, json=body)
        preview.raise_for_status()
        token = preview.json()["token"]
        if not token:
            raise ValueError(f"No preview token: {preview.json()['verdict']}")
        started = time.perf_counter()
        response = client.request(method, path, json={**body, "compatibility": {"token": token, "accept_unknown": True}},
                                  headers={PERF_REQUEST_HEADER: "1"})
        result = {"total_ms": (time.perf_counter() - started) * 1000, "status": response.status_code,
                  "bytes": len(response.content), "sql_queries": response.headers.get(PERF_RESPONSE_HEADER)}
        response.raise_for_status()
        created = response.json()["created"]
        ids = {row["cable_id"] for row in created}
        matches = len(created) == len(body["pairs"]) and all(
            row["source_connection_point_id"] == pair["source"]["connection_point_id"]
            and row["target_connection_point_id"] == pair["target"]["connection_point_id"]
            and row["source_member_index"] == pair["source"]["member_index"]
            and row["target_member_index"] == pair["target"]["member_index"]
            for row, pair in zip(created, body["pairs"])
        )
        snapshot = client.get("/v1/cables/bulk-delete-preview", params=endpoints)
        snapshot.raise_for_status()
        cleanup = [line["expected"] for line in snapshot.json()["cables"] if line["expected"]["cable_id"] in ids]
        if len(cleanup) != len(ids):
            raise ValueError("Created cables are missing from the exact cleanup preview")
        deletion = client.post("/v1/cables/bulk-delete", json={**endpoints, "cables": cleanup})
        deletion.raise_for_status()
        result.update(created_lines=len(ids), exact_order=matches, cleanup_status=deletion.status_code)
        if len(ids) != 48 or not matches:
            raise ValueError("Bulk write did not preserve the 48 exact mappings")
    except (httpx.HTTPError, KeyError, ValueError) as error:
        result.setdefault("total_ms", (time.perf_counter() - started) * 1000)
        result["error"] = str(error)
        result["fatal"] = True
    return result


def diagnostic(case, name, fixture, *, extended=False, resolver_target=None):
    resolver_ms = []
    validation_ms = []
    render_ms = []
    member_reads = Counter()
    profiler = cProfile.Profile()
    sql_shapes = {}
    cursor_started = {}

    def before(_conn, cursor, statement, params, *_):
        cursor_started[id(cursor)] = (time.perf_counter(), statement, params)

    def after(_conn, cursor, *_):
        start, statement, params = cursor_started.pop(id(cursor))
        value = sql_shapes.setdefault(statement, {"count": 0, "cursor_ms": 0., "params": params})
        value["count"] += 1
        if extended:
            value["rows_returned"] = value.get("rows_returned", 0) + max(cursor.rowcount, 0)
        value["cursor_ms"] += (time.perf_counter() - start) * 1000

    def instrument(original, timings=resolver_ms, cpu=False):
        @wraps(original)
        def wrapped(*args, **kwargs):
            start = time.perf_counter()
            try:
                return profiler.runcall(original, *args, **kwargs) if cpu else original(*args, **kwargs)
            finally:
                timings.append((time.perf_counter() - start) * 1000)
        return wrapped

    original_serializer = fastapi.routing.serialize_response

    @wraps(original_serializer)
    async def serialize_response(*args, **kwargs):
        start = time.perf_counter()
        try:
            return await original_serializer(*args, **kwargs)
        finally:
            validation_ms.append((time.perf_counter() - start) * 1000)

    target = resolver_target or {
        "inventory": (CatalogInventoryResolver, "resolve"),
        "object-a": (ConfiguredPhysicalObjectDetailsResolver, "resolve"),
        "object-b": (ConfiguredPhysicalObjectDetailsResolver, "resolve"),
        "projection-focus": (ConfiguredTopologyProjectionResolver, "resolve"),
        "cable": (PhysicalConnectionCatalog, "preview_cable_reconnect"),
    }.get(name)
    method, path, body = case
    with TestClient(app) as client, ExitStack() as stack:
        counts, elapsed = stack.enter_context(profile())
        if name in ("exact", "group"):
            original_member_read = CanonicalRepository.get_l1_member_links

            @wraps(original_member_read)
            def record_member_read(repository, address):
                member_reads[(str(address.point_id), address.member_index)] += 1
                return original_member_read(repository, address)

            stack.enter_context(patch.object(CanonicalRepository, "get_l1_member_links", record_member_read))
        for event_name, listener in (("before_cursor_execute", before), ("after_cursor_execute", after)):
            event.listen(engine, event_name, listener)
            stack.callback(event.remove, engine, event_name, listener)
        if target:
            cls, attr = target
            stack.enter_context(patch.object(cls, attr, instrument(getattr(cls, attr))))
        stack.enter_context(patch.object(fastapi.routing, "serialize_response", serialize_response))
        stack.enter_context(patch.object(JSONResponse, "render", instrument(JSONResponse.render, timings=render_ms)))
        start = time.perf_counter()
        response = client.request(method, path, json=body)
        app_ms = (time.perf_counter() - start) * 1000
        data = response.json()
    top_sql = sorted(sql_shapes.items(), key=lambda row: row[1]["cursor_ms"], reverse=True)
    if not extended:
        top_sql = top_sql[:5]
    plans = []
    with engine.connect() as conn:
        for statement, info in top_sql:
            try:
                plan = conn.exec_driver_sql("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + statement, info["params"]).scalar()
                shape = {"sql": statement[:600], "count": info["count"], "cursor_ms": info["cursor_ms"], "plan": compact_plan(plan)}
                if extended:
                    shape.update(sql=compact_plan(statement), rows_returned=info["rows_returned"],
                                 parameter_count=len(info["params"]))
                plans.append(shape)
            except Exception as error:
                plans.append({"sql": statement[:600], "error": str(error)[:600]})
                conn.rollback()
    cpu_profile = None
    orm_profile = None
    if target and response.is_success and (extended or name != "inventory" or app_ms < 1500):
        cls, attr = target
        with TestClient(app) as client, patch.object(cls, attr, instrument(getattr(cls, attr), cpu=True)):
            client.request(method, path, json=body)
        output = io.StringIO()
        pstats.Stats(profiler, stream=output).strip_dirs().sort_stats("cumulative").print_stats(18)
        cpu_profile = output.getvalue()
        if extended:
            output = io.StringIO()
            pstats.Stats(profiler, stream=output).strip_dirs().sort_stats("cumulative").print_stats(r"loading\.py", 12)
            orm_profile = output.getvalue()
    evidence = data if name in ("exact", "group", "bulk-preview") else None
    if name == "bulk-preview":
        evidence = {key: value for key, value in data.items() if key != "token"}
    inventory = None
    if name == "inventory" and response.is_success:
        inventory = {"equipment": len(data["equipment"]), "cables": len(data["cables"]),
                     "focus_occupancy": [{"object": item["physical_object_ref"]["entity_id"], "occupancy": item.get("occupancy")}
                                         for item in data["equipment"] if item["physical_object_ref"]["entity_id"] in fixture["focus_objects"]]}
    return {"status": response.status_code, "app_ms": app_ms, "resolver_ms": resolver_ms[0] if resolver_ms else None,
            "response_validation_ms": sum(validation_ms) if validation_ms else None,
            "json_render_ms": sum(render_ms) if render_ms else None,
            "sql_shapes": len(sql_shapes), "counts": dict(counts),
            "diagnostic_ms": {key: value * 1000 for key, value in elapsed.items() if key != "sql_started"},
            "plans": plans, "cpu_profile": cpu_profile, "artifact_sha256": stable_artifact(data), "evidence": evidence,
            **({"orm_profile": orm_profile, "sql_rows_returned": sum(info["rows_returned"] for info in sql_shapes.values()),
                "bytes": len(response.content)} if extended else {}),
            "inventory": inventory,
            "distinct_single_members": len(member_reads) if name in ("exact", "group") else None,
            "repeated_single_member_reads": [{"id": point, "member": member, "reads": count}
                                             for (point, member), count in member_reads.items() if count > 1]}


def main():
    logging.getLogger("httpx").setLevel(logging.WARNING)
    require_confirmed_perf_database()
    if engine.url.host != "perf-db":
        raise SystemExit("LAB-01 requires the internal perf-db service")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("fixture", type=Path)
    parser.add_argument("--cases", nargs="+")
    parser.add_argument("--clients", type=int, default=1, choices=(1, 2, 4))
    parser.add_argument("--budget", type=float, default=12, help="Abort repeated trials for a case after any single trial reaches this many seconds")
    parser.add_argument("--case-budget", type=float, default=90, help="Series budget in seconds, checked between batches; 0 disables it")
    parser.add_argument("--plain", action="store_true")
    parser.add_argument("--diagnostic", action="store_true")
    args = parser.parse_args()
    fixture = json.loads(args.fixture.read_text(encoding="utf-8-sig"))
    available = cases(fixture)
    if "bulk-write" in (args.cases or ()) and (args.clients != 1 or args.plain):
        parser.error("bulk-write requires one instrumented client because it restores the same pairs after each trial")
    selected = args.cases or [name for name in available if name != "bulk-write"]
    with httpx.Client(base_url="http://127.0.0.1:8000", timeout=30, trust_env=False) as client:
        for name in selected:
            case = available[name]
            row = {"case": name, "clients": args.clients, "instrumented": not args.plain,
                   "profile": fixture["profile"], "fixture_sha256": fixture["fixture_rows_sha256"],
                   "protocol": {"warmups": 5, "trials": 50, "single_trial_budget_s": args.budget,
                                "series_budget_s": args.case_budget or None, "http_timeout_s": 30,
                                "diagnostic": args.diagnostic, "argv": sys.argv[1:]}}
            warm, measured = [], []
            started = time.perf_counter()
            print(f"{fixture['profile']} {name}", file=sys.stderr, flush=True)
            with ThreadPoolExecutor(max_workers=args.clients) as pool:
                for index in range(55):
                    count = min(args.clients, 5 - index if index < 5 else 55 - index)
                    if count <= 0 or index != len(warm) + len(measured):
                        continue
                    batch = ([bulk_write(client, case, fixture)] if name == "bulk-write"
                             else list(pool.map(lambda _: trial(client, case, not args.plain), range(count))))
                    (warm if index < 5 else measured).extend(batch)
                    if any(item.get("fatal") for item in batch):
                        row["cutoff"] = "bulk write or exact cleanup failed"
                        break
                    if any(item["total_ms"] >= args.budget * 1000 for item in batch):
                        row["cutoff"] = f"single trial >= {args.budget:g} seconds"
                        break
                    if args.case_budget and time.perf_counter() - started >= args.case_budget and len(warm) + len(measured) < 55:
                        row["cutoff"] = f"series time budget >= {args.case_budget:g} seconds"
                        break
            row.update(warmups=warm, trials=measured, summary=summarize(measured))
            print(json.dumps(row), flush=True)
            if args.diagnostic and args.clients == 1 and not row.get("cutoff") and row["summary"]["ok"] and name != "bulk-write":
                print(json.dumps({"case": name, "diagnostic": diagnostic(case, name, fixture)}, default=str), flush=True)


if __name__ == "__main__":
    main()
