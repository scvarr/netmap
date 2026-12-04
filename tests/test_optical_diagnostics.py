import pytest

from app.optical_diagnostics import OpticalConflict, OpticalDiagnostic, OpticalFact, diagnose


@pytest.mark.parametrize(("values", "status", "conflicts"), [
    (("SM", "SM", "SM"), "CONSISTENT", ()),
    (("MM", "MM", "MM"), "CONSISTENT", ()),
    (("SM", "MM", "SM"), "CONFLICT", (
        OpticalConflict("LOCAL", 0, 1, ()), OpticalConflict("LOCAL", 1, 2, ()),
    )),
    (("SM", "NO_FIBER", "MM"), "CONFLICT", (OpticalConflict("LOCAL", 0, 2, ()),)),
    (("SM", None, "MM"), "CONFLICT", (OpticalConflict("END_TO_END", 0, 2, (1,)),)),
    (("SM", None, "SM"), "UNKNOWN", ()),
    (("SM", "NO_FIBER", "SM"), "CONSISTENT", ()),
    (("COPPER", "COPPER"), "NOT_APPLICABLE", ()),
    (("SM", "COPPER", "MM"), "UNKNOWN", ()),
])
def test_ordered_optical_facts(values, status, conflicts):
    result = diagnose([OpticalFact(value) for value in values])
    assert (result.status, result.conflicts) == (status, conflicts)


def test_incomplete_path_preserves_proven_conflict():
    result = diagnose([OpticalFact("SM"), OpticalFact("MM")], incomplete=True)
    assert result == OpticalDiagnostic(
        "CONFLICT", (OpticalConflict("LOCAL", 0, 1, ()),), "INCOMPLETE_PATH",
    )


def test_ending_without_segments_does_not_establish_path():
    assert diagnose([OpticalFact("SM", active_ending=True)]) == OpticalDiagnostic(
        "UNKNOWN", reason="NO_SEGMENTS",
    )


def test_cycle_compares_across_path_boundary():
    result = diagnose([OpticalFact("SM"), OpticalFact("COPPER"), OpticalFact("MM"),
                       OpticalFact("SM", unknown=True)], cycle=True)
    assert result.conflicts == (OpticalConflict("END_TO_END", 2, 0, (3,)),)
