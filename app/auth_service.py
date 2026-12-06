from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from hashlib import sha256
from threading import BoundedSemaphore
from uuid import UUID
import re
import secrets

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError
from sqlalchemy import delete, or_, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.auth_models import (
    APP_ACCESS, AppGroup, AppGroupMember, AppRole, AppRoleAssignment, LocalSession, LocalUser, LoginThrottle,
    SecurityEvent,
)
from app.auth_policy import AuthPolicy, PolicyId
from app.auth_policy_store import effective_policy, lock_policy

HASHER = PasswordHasher(time_cost=3, memory_cost=65536, parallelism=2)
HASH_SLOTS = BoundedSemaphore(4)
DUMMY_HASH = HASHER.hash(secrets.token_urlsafe(32))
TOKEN_PATTERN = re.compile(r"[a-zA-Z0-9_-]{43}", re.ASCII)


def now() -> datetime:
    return datetime.now(timezone.utc)


def password_hash(password: str) -> str:
    with HASH_SLOTS:
        return HASHER.hash(password)


def matches_password(encoded: str, password: str) -> bool:
    with HASH_SLOTS:
        try:
            return HASHER.verify(encoded, password)
        except (InvalidHashError, VerificationError, UnicodeError):
            return False


def audit(
    db: Session,
    kind: str,
    *,
    actor: UUID | None = None,
    subject: UUID | None = None,
    reason: str | None = None,
    operation: UUID | None = None,
) -> None:
    db.add(SecurityEvent(at=now(), kind=kind, actor_id=actor, subject_id=subject, reason=reason,
                         operation_id=operation))


def has_app_access(db: Session, user_id: UUID) -> bool:
    return has_permission(db, user_id, APP_ACCESS)


def has_permission(db: Session, user_id: UUID, permission: str) -> bool:
    memberships = select(AppGroupMember.group_id).where(AppGroupMember.user_id == user_id)
    return db.scalar(
        select(AppRole.id)
        .join(AppRoleAssignment, AppRoleAssignment.role_id == AppRole.id)
        .join(AppGroup, AppGroup.id == AppRoleAssignment.group_id)
        .where(
            or_(AppGroup.member_id == user_id, AppGroup.id.in_(memberships)),
            AppRole.permission == permission,
        )
        .with_for_update(read=True, of=(AppRole, AppRoleAssignment, AppGroup))
        .limit(1)
    ) is not None


@dataclass(frozen=True)
class SignedIn:
    user: LocalUser
    session: LocalSession
    policy: AuthPolicy


def current_session(db: Session, token: str | None, policy: AuthPolicy | None = None) -> SignedIn | None:
    if token is None or TOKEN_PATTERN.fullmatch(token) is None:
        return None
    if policy is None:
        policy = effective_policy(lock_policy(db))
    digest = sha256(token.encode("ascii")).digest()
    user_id = db.scalar(select(LocalSession.user_id).where(LocalSession.token_hash == digest))
    if user_id is None:
        return None
    # Every credential or session mutation locks the account before touching sessions.
    user = db.get(LocalUser, user_id, with_for_update=True)
    session = db.get(LocalSession, digest)
    at = now()
    if not user or not user.enabled or not session:
        return None
    if session.expires_at <= at or session.last_seen_at + policy.duration(PolicyId.SESSION_IDLE) <= at:
        return None
    return SignedIn(user, session, policy)


def issue_session(db: Session, user_id: UUID, policy: AuthPolicy) -> str:
    at = now()
    token = secrets.token_urlsafe(32)
    db.add(LocalSession(token_hash=sha256(token.encode("ascii")).digest(), user_id=user_id,
                        expires_at=at + policy.duration(PolicyId.SESSION_ABSOLUTE), last_seen_at=at))
    return token


def revoke_all(db: Session, user_id: UUID) -> None:
    db.execute(delete(LocalSession).where(LocalSession.user_id == user_id))


def remove_expired_sessions(db: Session, user_id: UUID, policy: AuthPolicy) -> None:
    at = now()
    db.execute(delete(LocalSession).where(
        LocalSession.user_id == user_id,
        or_(LocalSession.expires_at <= at, LocalSession.last_seen_at <= at - policy.duration(PolicyId.SESSION_IDLE)),
    ))


def lock_throttle(db: Session, source: str, policy: AuthPolicy) -> LoginThrottle:
    at = now()
    expired = (select(LoginThrottle.source)
               .where(LoginThrottle.until <= at, LoginThrottle.source != source)
               .limit(16).with_for_update(skip_locked=True))
    db.execute(delete(LoginThrottle).where(LoginThrottle.source.in_(expired)))
    window_limit = policy.value(PolicyId.LOGIN_FAILURE_LIMIT)
    window_cooldown = policy.value(PolicyId.LOGIN_COOLDOWN)
    row = insert(LoginThrottle).values(
        source=source, failures=0, until=at, window_limit=window_limit, window_cooldown=window_cooldown,
    )
    throttle = db.scalars(row.on_conflict_do_update(
        index_elements=[LoginThrottle.source], set_={"source": row.excluded.source},
    ).returning(LoginThrottle)).one()
    at = now()
    if throttle.until <= at:
        throttle.failures = 0
        throttle.window_limit = window_limit
        throttle.window_cooldown = window_cooldown
        throttle.until = at + timedelta(seconds=window_cooldown)
    return throttle


def apply_failure(throttle: LoginThrottle) -> None:
    throttle.failures += 1
    if throttle.failures == throttle.window_limit:
        throttle.until = now() + timedelta(seconds=throttle.window_cooldown)
