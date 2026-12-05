from dataclasses import asdict
from typing import Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, Request
from pydantic import BaseModel, ConfigDict, StrictBool, StrictInt
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.auth_models import AUTH_POLICY_ADMIN, AuthPolicyState, LocalSession, SecurityEvent
from app.auth_policy import AuthPolicy, CATALOG, PolicyId
from app.auth_policy_store import effective_policy, lock_policy
from app.auth_routes import Denied, Source, authorise, settings_context
from app.auth_service import SignedIn, has_permission, now

router = APIRouter(prefix="/auth/security-policy")
AUDIT_KIND = "auth_policy_change"
SESSION_POLICIES = (PolicyId.SESSION_ABSOLUTE, PolicyId.SESSION_IDLE)


class PolicyChange(BaseModel):
    model_config = ConfigDict(extra="forbid")

    operation_id: UUID
    revision: UUID | None
    changes: dict[PolicyId, StrictInt | None]
    confirmed: StrictBool
    confirm_session_revocation: StrictBool


class Outcome(BaseModel):
    status: Literal[
        "applied", "revision_conflict", "invalid_policy", "confirmation_required", "intent_conflict", "unknown",
    ]
    sessions_revoked: bool = False


def policy_actor(db: Session, request: Request, policy: AuthPolicy) -> SignedIn:
    actor = authorise(db, request, full=True, policy=policy)
    if request.headers.getlist("x-netmap-settings-context") != [settings_context(actor)]:
        raise Denied("session_changed", 409, actor)
    if not has_permission(db, actor.user.id, AUTH_POLICY_ADMIN):
        raise Denied("policy_access_denied", 403, actor)
    actor.session.last_seen_at = now()
    return actor


def effective_values(policy: AuthPolicy) -> dict:
    return {
        key: {"value": policy.value(key), "source": "override" if key in policy.overrides else "default"}
        for key in CATALOG
    }


def policy_snapshot(state: AuthPolicyState, policy: AuthPolicy) -> dict:
    return {"revision": str(state.revision) if state.revision else None, "effective": effective_values(policy)}


@router.get("")
def read_auth_policy(request: Request, source: Source):
    with Session(request.app.state.auth_engine) as db, db.begin():
        state = lock_policy(db)
        policy = effective_policy(state)
        policy_actor(db, request, policy)
        return {
            **policy_snapshot(state, policy),
            "catalog": {key: asdict(definition) for key, definition in CATALOG.items()},
        }


@router.post("")
def change_auth_policy(request: Request, source: Source, change: PolicyChange) -> Outcome:
    with Session(request.app.state.auth_engine) as db, db.begin():
        state = lock_policy(db, write=True)
        policy = effective_policy(state)
        actor = policy_actor(db, request, policy)
        event = db.scalar(select(SecurityEvent).where(SecurityEvent.operation_id == change.operation_id))
        intent = change.model_dump(mode="json")
        if event is not None:
            if (event.kind == AUDIT_KIND and event.actor_id == actor.user.id
                    and event.policy_change["intent"] == intent):
                return Outcome.model_validate(event.policy_change["outcome"])
            return Outcome(status="intent_conflict")

        before = policy_snapshot(state, policy)
        overrides = policy.overrides | {key: value for key, value in change.changes.items() if value is not None}
        for key, value in change.changes.items():
            if value is None:
                overrides.pop(key, None)
        proposed = AuthPolicy(overrides)
        revoke = any(policy.value(key) != proposed.value(key) for key in SESSION_POLICIES)

        after = before
        if change.revision != state.revision:
            outcome = Outcome(status="revision_conflict")
        elif not change.changes or not proposed.valid():
            outcome = Outcome(status="invalid_policy")
        elif not change.confirmed or (revoke and not change.confirm_session_revocation):
            outcome = Outcome(status="confirmation_required")
        else:
            state.overrides = dict(overrides)
            state.revision = uuid4()
            if revoke:
                # Flush last_seen before removing all sessions, including the actor's.
                db.flush()
                db.execute(delete(LocalSession))
            after = policy_snapshot(state, proposed)
            outcome = Outcome(status="applied", sessions_revoked=revoke)

        db.add(SecurityEvent(
            at=now(), kind=AUDIT_KIND, actor_id=actor.user.id, operation_id=change.operation_id,
            policy_change={
                "scope": "application.security", "intent": intent, "before": before, "after": after,
                "outcome": outcome.model_dump(),
            },
        ))
    return outcome


@router.get("/operations/{operation_id}")
def auth_policy_outcome(request: Request, source: Source, operation_id: UUID) -> Outcome:
    with Session(request.app.state.auth_engine) as db, db.begin():
        policy = effective_policy(lock_policy(db))
        actor = policy_actor(db, request, policy)
        event = db.scalar(select(SecurityEvent).where(
            SecurityEvent.operation_id == operation_id, SecurityEvent.kind == AUDIT_KIND,
            SecurityEvent.actor_id == actor.user.id,
        ))
        return Outcome.model_validate(event.policy_change["outcome"]) if event else Outcome(status="unknown")
