from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth_models import AuthPolicyState
from app.auth_policy import AuthPolicy, PolicyId

AUTH_POLICY_STATE_ID = 1


def lock_policy(db: Session, *, write: bool = False) -> AuthPolicyState:
    # Acquire before any account/session lock. The writer holds this through revocation.
    return db.scalars(
        select(AuthPolicyState).where(AuthPolicyState.id == AUTH_POLICY_STATE_ID)
        .with_for_update(read=not write)
    ).one()


def effective_policy(state: AuthPolicyState) -> AuthPolicy:
    return AuthPolicy({PolicyId(key): value for key, value in state.overrides.items()})
