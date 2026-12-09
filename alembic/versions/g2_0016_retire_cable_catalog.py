"""Retire the cable catalog only when the obsolete data is verified seed."""

from pathlib import Path
from runpy import run_path

from alembic import context, op
from sqlalchemy import text

revision = "g2_0016"
down_revision = "g2_0015"
branch_labels = None
depends_on = None


def inspect_retired_data(connection):
    """Return counts and discrepancies without changing the database."""
    versions = Path(__file__).parent
    expected = {
        identity: (name, description, color, medium, fiber, True)
        for identity, name, description, color, medium, fiber in
        run_path(str(versions / "g2_0014_location_cable_types.py"))["CABLE_PRESETS"]
    }
    permitted_seed = {
        (port, cable)
        for port, _, _, cables in run_path(str(versions / "g2_0015_cable_applicability.py"))["PORTS"]
        for cable in cables
    }
    rows = connection.execute(text("""
        SELECT id::text, name, description, color, medium, fiber_type, active, revision::text FROM cable_types
    """)).all()
    actual = {row[0]: tuple(row[1:-1]) for row in rows}
    revisions = {row[0]: row[-1] for row in rows}
    edges = set(connection.execute(text("""
        SELECT port_type_id::text, cable_type_id::text FROM port_type_cable_types
    """)).tuples())
    seed = connection.execute(text("""
        SELECT kind, actor_id, library_operation_id, library_change FROM security_audit
        WHERE library_change->>'migration' = 'g2_0015'
    """)).all()
    changes = connection.execute(text("""
        SELECT count(*) FROM security_audit
        WHERE kind = 'library_change'
          AND (library_change->'intent'->>'catalog' = 'cable-types' OR library_change ? 'applicability')
          AND COALESCE(library_change->'outcome'->>'status', 'applied') = 'applied'
    """)).scalar_one()

    provenance_valid = False
    if len(seed) == 1 and tuple(seed[0][:3]) == ("library_seeded", None, None):
        try:
            payload = seed[0].library_change
            added = payload["added"]
            original_edges = {(item["port_type_id"], item["cable_type_id"]) for item in added}
            receipt = payload["cable_revisions"]
            original_revisions = {item["id"]: item["after"] for item in receipt}
            provenance_valid = (
                len(added) == len(original_edges)
                and len(receipt) == len(original_revisions)
                and original_edges == edges
                and original_edges <= permitted_seed
                and original_revisions.keys() == {cable for _, cable in original_edges}
                and all(revisions.get(identity) == after for identity, after in original_revisions.items())
            )
        except (KeyError, TypeError):
            pass

    report = {
        "catalog_rows": len(rows),
        "relation_rows": len(edges),
        "unexpected_ids": sorted(actual.keys() - expected.keys()),
        "missing_ids": sorted(expected.keys() - actual.keys()),
        "changed_ids": sorted(identity for identity in actual.keys() & expected.keys()
                              if actual[identity] != expected[identity]),
        "seed_provenance_valid": provenance_valid,
        "applied_or_ambiguous_audit_changes": changes,
    }
    return report


def upgrade():
    if context.is_offline_mode():
        raise RuntimeError("g2_0016 requires an online, transactional inspection of the retired catalog.")
    connection = op.get_bind()
    # Follow the normal library write order, then prevent direct table writes
    # between inspection and DROP. Keep both data and history on any error.
    connection.execute(text("SELECT id FROM auth_policy_state WHERE id = 1 FOR UPDATE"))
    op.execute("LOCK TABLE port_types, cable_types, port_type_cable_types IN ACCESS EXCLUSIVE MODE")
    op.execute("LOCK TABLE security_audit IN SHARE MODE")
    report = inspect_retired_data(connection)
    if (report["unexpected_ids"] or report["missing_ids"] or report["changed_ids"]
            or not report["seed_provenance_valid"] or report["applied_or_ambiguous_audit_changes"]):
        raise RuntimeError(f"g2_0016 stopped. Review retired library data before retrying: {report}")
    op.execute("DROP TRIGGER check_port_type_applicability_medium ON port_types")
    op.drop_table("port_type_cable_types")
    op.drop_table("cable_types")
    op.execute("DROP FUNCTION check_medium_change_with_applicability()")
    op.execute("DROP FUNCTION check_applicability_media()")


def downgrade():
    raise RuntimeError("g2_0016 retires the cable catalog. Use forward migrations.")
