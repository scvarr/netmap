"""Verify retained LAB-02A guarantees and the complete LAB-02B.1 responses."""
import json
from pathlib import Path
import runpy
import sys


def load(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def verify_full(root):
    for profile in ("SMALL", "MEDIUM", "PORT_HEAVY", "CONTROL"):
        before, after = [load(root / phase / f"http-{profile}.json") for phase in ("current", "full")]
        assert before["fixture_sha256"] == after["fixture_sha256"], profile
        assert before["oracle"] is not None and before["oracle"] == after["oracle"], profile
        print(f"{profile}: full JSON SHA-256 {after['oracle']['sha256']}")
    large = load(root / "full/http-LARGE.json")
    print("LARGE: fixture comparison", large["oracle"]["fixture_comparison"])


def verify_prior(root):
    old = root.parent / "LAB-02A"
    new = root / "regression"
    for profile in ("SMALL", "SCOPED", "PORT_HEAVY", "LARGE", "CONTROL"):
        name = f"oracle-{profile}.json"
        before, after = load(old / "scoped" / name), load(new / "scoped" / name)
        for record in (before, after):
            if "map-focus" in record:
                for key in ("created_at", "updated_at"):
                    del record["map-focus"]["body"][key]
        assert before == after, profile
        print(f"{profile}: LAB-02A response JSON matches ({', '.join(sorted(after))})")
    helpers = runpy.run_path(str(Path(__file__).with_name("verify-scoped.py")))
    control_responses = helpers["control_responses"]
    assert control_responses(load(old / "scoped/control-api.json")) == control_responses(load(new / "scoped/control-api.json"))
    print("CONTROL: AB/ABC/ABCD and ordered exact trace match LAB-02A")
    for profile in ("SMALL", "SCOPED", "PORT_HEAVY", "LARGE"):
        name = f"rows-{profile}.json"
        assert load(old / "reads" / name) == load(new / "reads" / name), profile
        print(f"{profile}: LAB-02A SQL shapes, counts and returned rows match")


def verify_bounded(root):
    results = root / "bounded"
    small, scoped = (load(results / f"semantic-{profile}.json") for profile in ("SMALL", "SCOPED"))
    assert small["scope_sha256"] == scoped["scope_sha256"]
    for kind in ("equipment", "cables"):
        assert scoped["counts"][kind] == 10 * small["counts"][kind]
    print(f"SMALL/SCOPED: identical local results {small['scope_sha256']}")
    expected_sql = {
        "equipment": 6, "equipment-search": 6, "cables": 7, "cable-search": 7,
        "local-equipment": 6, "local-cables": 7, "occupancy-two": 3,
    }
    local_oracles = {}
    for profile in ("SMALL", "MEDIUM", "PORT_HEAVY", "LARGE", "SCOPED"):
        rows = [json.loads(line) for line in (results / f"http-{profile}.jsonl").read_text(
            encoding="utf-8-sig").splitlines()]
        assert {row["case"] for row in rows} == expected_sql.keys()
        for row in rows:
            assert row["summary"]["ok"] == 50 and row["summary"]["failed"] == 0
            assert len(row["warmups"]) == 5
            assert {int(sample["sql_queries"]) for sample in row["warmups"] + row["trials"]} == {expected_sql[row["case"]]}
        local_oracles[profile] = {
            row["case"]: row["oracle"]["sha256"] for row in rows
            if row["case"] in {"local-equipment", "local-cables", "occupancy-two"}
        }
        verified = load(results / f"semantic-{profile}.json")
        print(f"{profile}: {len(rows)} HTTP series, fixed SQL counts and verified pages {verified['pagination']}")
    assert local_oracles["SMALL"] == local_oracles["SCOPED"]
    control = load(results / "semantic-CONTROL.json")
    print(f"CONTROL: exact boundary cable and both peer endpoints {control['boundary_cable']['cable_ref']['entity_id']}")


if __name__ == "__main__":
    root = Path(__file__).parent / "results" / (sys.argv[2] if len(sys.argv) > 2 else "LAB-02B")
    {"full": verify_full, "bounded": verify_bounded, "regression": verify_prior}[sys.argv[1]](root)
