"""LAB-02B HTTP series with a full-response oracle from the same fixture."""
import argparse
import json
import logging
from pathlib import Path
import time

import httpx

from inventory_oracle import verify_large
from server import PERF_REQUEST_HEADER, PERF_RESPONSE_HEADER, diagnostic, stable_artifact, summarize
from perf.safety import require_confirmed_perf_database

INVENTORY = ("GET", "/v1/catalog/inventory", None)


def measure(client, case, warmups, trials, verify):
    method, path, body = case
    warm, measured = [], []
    oracle = None
    for index in range(warmups + trials):
        start = time.perf_counter()
        try:
            response = client.request(method, path, json=body, headers={PERF_REQUEST_HEADER: "1"})
            sample = {"status": response.status_code, "total_ms": (time.perf_counter() - start) * 1000,
                      "bytes": len(response.content), "sql_queries": response.headers.get(PERF_RESPONSE_HEADER)}
            if response.is_success and oracle is None:
                data = response.json()
                oracle = verify(data) if verify else {"sha256": stable_artifact(data)}
            if not response.is_success:
                sample["error"] = response.text[:1000]
        except httpx.HTTPError as error:
            sample = {"error": str(error), "total_ms": (time.perf_counter() - start) * 1000}
        (warm if index < warmups else measured).append(sample)
        if "error" in sample:
            break
    return {"protocol": {"warmups": warmups, "trials": trials, "timeout_s": client.timeout.read,
                         "abort_on_error": True},
            "warmups": warm, "trials": measured, "summary": summarize(measured), "oracle": oracle}


def inventory_oracle(data):
    return {"sha256": stable_artifact(data), "equipment": len(data["equipment"]), "cables": len(data["cables"])}


def main():
    logging.getLogger("httpx").setLevel(logging.WARNING)
    require_confirmed_perf_database()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("fixture", type=Path)
    parser.add_argument("--warmups", type=int, default=5)
    parser.add_argument("--trials", type=int, default=50)
    parser.add_argument("--diagnostic", action="store_true")
    args = parser.parse_args()
    fixture = json.loads(args.fixture.read_text(encoding="utf-8-sig"))
    provenance = {"profile": fixture.get("profile", "CONTROL"), "fixture_sha256": fixture["fixture_rows_sha256"]}
    if args.diagnostic:
        print(json.dumps({**provenance, "diagnostic": diagnostic(INVENTORY, "inventory", fixture, extended=True)}, default=str))
    else:
        def verify(data):
            oracle = inventory_oracle(data)
            if fixture.get("profile") == "LARGE":
                oracle["fixture_comparison"] = verify_large(data, fixture)
            return oracle

        with httpx.Client(base_url="http://127.0.0.1:8000", timeout=90, trust_env=False) as client:
            print(json.dumps({**provenance, **measure(client, INVENTORY, args.warmups, args.trials, verify)}))


if __name__ == "__main__":
    main()
