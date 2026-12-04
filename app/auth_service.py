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
    APP_ACCESS, AppRole, AppRoleAssignment, LocalSession, LocalUser, LoginThrottle, PersonalGroup,
    SecurityEvent,
)
from app.auth_policy import POLICY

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
    return db.scalar(
        select(AppRole.id)
        .join(AppRoleAssignment, AppRoleAssignment.role_id == AppRole.id)
        .join(PersonalGroup, PersonalGroup.id == AppRoleAssignment.group_id)
        .where(PersonalGroup.member_id == user_id, AppRole.permission == APP_ACCESS)
        .with_for_update(read=True, of=(AppRole, AppRoleAssignment, PersonalGroup))
        .limit(1)
    ) is not None


@dataclass(frozen=True)
class SignedIn:
    user: LocalUser
    session: LocalSession


def current_session(db: Session, token: str | None) -> SignedIn | None:
    if token is None or TOKEN_PATTERN.fullmatch(token) is None:
        return None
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
    if session.expires_at <= at or session.last_seen_at + POLICY.session_idle <= at:
        return None
    return SignedIn(user, session)


def issue_session(db: Session, user_id: UUID) -> str:
    at = now()
    token = secrets.token_urlsafe(32)
    db.add(LocalSession(token_hash=sha256(token.encode("ascii")).digest(), user_id=user_id,
                        expires_at=at + POLICY.session_absolute, last_seen_at=at))
    return token


def revoke_all(db: Session, user_id: UUID) -> None:
    db.execute(delete(LocalSession).where(LocalSession.user_id == user_id))


def remove_expired_sessions(db: Session, user_id: UUID) -> None:
    at = now()
    db.execute(delete(LocalSession).where(
        LocalSession.user_id == user_id,
        or_(LocalSession.expires_at <= at, LocalSession.last_seen_at <= at - POLICY.session_idle),
    ))


def lock_throttle(db: Session, source: str) -> LoginThrottle:
    at = now()
    expired = (select(LoginThrottle.source)
               .where(LoginThrottle.until <= at, LoginThrottle.source != source)
               .limit(16).with_for_update(skip_locked=True))
    db.execute(delete(LoginThrottle).where(LoginThrottle.source.in_(expired)))
    db.execute(insert(LoginThrottle).values(source=source, failures=0, until=at)
               .on_conflict_do_nothing(index_elements=[LoginThrottle.source]))
    throttle = db.get_one(LoginThrottle, source, with_for_update=True)
    at = now()
    if throttle.until <= at:
        throttle.failures = 0
        throttle.until = at + POLICY.login_cooldown
    return throttle


def apply_failure(throttle: LoginThrottle) -> None:
    throttle.failures += 1
    if throttle.failures == POLICY.login_failure_limit:
        throttle.until = now() + POLICY.login_cooldown
