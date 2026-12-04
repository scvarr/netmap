"""Classify ordered optical facts from a resolved path."""

from dataclasses import dataclass
from itertools import pairwise
from typing import Literal


@dataclass(frozen=True)
class OpticalFact:
    value: Literal["SM", "MM", "NO_FIBER", "COPPER"] | None
    active_ending: bool = False
    unknown: bool = False


@dataclass(frozen=True)
class OpticalConflict:
    kind: Literal["LOCAL", "END_TO_END"]
    left_fact: int
    right_fact: int
    unknown_facts: tuple[int, ...]


@dataclass(frozen=True)
class OpticalDiagnostic:
    status: Literal["CONSISTENT", "CONFLICT", "UNKNOWN", "NOT_APPLICABLE"]
    conflicts: tuple[OpticalConflict, ...] = ()
    reason: Literal["INCOMPLETE_PATH", "NO_SEGMENTS", "OPTICAL_MODE_UNESTABLISHED"] | None = None


def diagnose(
    facts: list[OpticalFact], *, incomplete: bool = False, cycle: bool = False,
) -> OpticalDiagnostic:
    modes = [
        index for index, fact in enumerate(facts)
        if fact.value in ("SM", "MM") and not fact.unknown
    ]
    comparisons = list(pairwise(modes))
    if cycle and len(modes) > 1:
        comparisons.append((modes[-1], modes[0]))

    conflicts = []
    for left, right in comparisons:
        if facts[left].value == facts[right].value:
            continue
        between = range(left + 1, right) if left < right else [
            *range(left + 1, len(facts)), *range(right),
        ]
        if any(facts[index].value == "COPPER" for index in between):
            continue
        unknown = tuple(
            index for index in between if facts[index].value is None or facts[index].unknown
        )
        conflicts.append(OpticalConflict(
            kind="END_TO_END" if unknown else "LOCAL",
            left_fact=left,
            right_fact=right,
            unknown_facts=unknown,
        ))

    reason = None
    if incomplete:
        reason = "INCOMPLETE_PATH"
    elif all(fact.active_ending for fact in facts):
        reason = "NO_SEGMENTS"
    elif not modes and all(fact.value == "NO_FIBER" for fact in facts):
        reason = "OPTICAL_MODE_UNESTABLISHED"

    if conflicts:
        return OpticalDiagnostic("CONFLICT", tuple(conflicts), reason)
    if reason or any(fact.value is None or fact.unknown for fact in facts):
        return OpticalDiagnostic("UNKNOWN", reason=reason)
    if all(fact.value == "COPPER" for fact in facts):
        return OpticalDiagnostic("NOT_APPLICABLE")
    if modes and all(fact.value != "COPPER" for fact in facts):
        return OpticalDiagnostic("CONSISTENT")
    return OpticalDiagnostic("UNKNOWN", reason="OPTICAL_MODE_UNESTABLISHED")
