from datetime import timedelta
from hashlib import sha256
from ipaddress import ip_address
from math import ceil
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Body, Depends, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, SecretStr, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth_models import AUTH_POLICY_ADMIN, LOCAL_ADMIN_ROLES, MANAGE_USERS, LocalUser
from app.auth_policy import (
    AuthPolicy, LOGIN_PATTERN, PASSWORD_VERIFICATION_LIMIT, PolicyId, password_allowed,
)
from app.auth_policy_store import effective_policy, lock_policy
from app.auth_service import (
    DUMMY_HASH, SignedIn, apply_failure, audit, current_session, has_app_access, has_permission, issue_session,
    lock_throttle, matches_password, now, password_hash, remove_expired_sessions, revoke_all,
)

router = APIRouter(prefix="/auth")


class Login(BaseModel):
    login: str
    password: SecretStr


class PasswordChange(BaseModel):
    current_password: SecretStr
    new_password: SecretStr


class Confirmation(BaseModel):
    model_config = ConfigDict(extra="forbid")

    operation_id: UUID
    confirmed: Literal[True]

    @field_validator("confirmed", mode="before")
    @classmethod
    def explicit_confirmation(cls, value: object) -> object:
        if value is not True:
            raise ValueError("An explicit confirmation is required.")
        return value


class SessionState(BaseModel):
    state: Literal["anonymous", "password_change_required", "authenticated"]
    login: str | None = None
    password_min: int
    password_max: int


class ProtectedSessionState(SessionState):
    settings_context: str
    can_manage_auth_policy: bool
    can_manage_users: bool
    can_manage_groups: bool


def settings_context(signed_in: SignedIn) -> str:
    return sha256(b"netmap:settings:" + signed_in.session.token_hash).hexdigest()


class Denied(Exception):
    def __init__(self, code: str, status: int, signed_in: SignedIn | None = None):
        self.code = code
        self.status = status
        self.actor = signed_in.user.id if signed_in else None


def error_response(code: str, status: int, **headers: str) -> JSONResponse:
    return JSONResponse({"code": code}, status_code=status, headers={"Cache-Control": "no-store", **headers})


def ingress(request: Request) -> str:
    config = request.app.state.web_config
    headers = request.headers
    scheme = "https" if config.secure else "http"
    if (
        headers.getlist("host") != [config.authority]
        or headers.getlist("x-netmap-transport") != [scheme]
        or headers.get("sec-fetch-site") in {"cross-site", "same-site"}
    ):
        raise Denied("origin_denied", 403)
    origins = headers.getlist("origin")
    if (origins and origins != [config.origin]) or (
        request.method == "POST"
        and (origins != [config.origin] or headers.getlist("x-netmap-csrf") != ["1"])
    ):
        raise Denied("origin_denied", 403)
    try:
        sources = headers.getlist("x-netmap-client")
        if len(sources) != 1:
            raise ValueError
        source = ip_address(sources[0])
        if getattr(source, "scope_id", None) is not None:
            raise ValueError
    except ValueError:
        raise Denied("origin_denied", 403) from None
    return str(source)


Source = Annotated[str, Depends(ingress)]


def token_of(request: Request) -> str | None:
    return request.cookies.get(request.app.state.web_config.cookie)


def authorise(
    db: Session, request: Request, *, full: bool = False, policy: AuthPolicy | None = None,
) -> SignedIn:
    signed_in = current_session(db, token_of(request), policy)
    if signed_in is None:
        raise Denied("no_session", 401)
    if full and signed_in.user.must_change_password:
        raise Denied("password_change_required", 403, signed_in)
    if not has_app_access(db, signed_in.user.id):
        raise Denied("access_denied", 403, signed_in)
    return signed_in


def context_actor(db: Session, request: Request, *, lock_access: bool = False,
                  record_activity: bool = True) -> SignedIn:
    # Access writers take the policy lock exclusively before any account lock and hold it through commit.
    policy = effective_policy(lock_policy(db, write=lock_access))
    actor = authorise(db, request, full=True, policy=policy)
    if request.headers.getlist("x-netmap-settings-context") != [settings_context(actor)]:
        raise Denied("session_changed", 409, actor)
    if record_activity:
        actor.session.last_seen_at = now()
    return actor


def session_state(user: LocalUser | None, policy: AuthPolicy) -> SessionState:
    return SessionState(
        state="anonymous" if user is None else (
            "password_change_required" if user.must_change_password else "authenticated"
        ),
        login=user.login if user else None,
        password_min=policy.value(PolicyId.PASSWORD_MIN),
        password_max=policy.value(PolicyId.PASSWORD_MAX),
    )


def set_cookie(request: Request, response: Response, token: str, policy: AuthPolicy) -> None:
    config = request.app.state.web_config
    response.set_cookie(config.cookie, token, max_age=int(policy.duration(PolicyId.SESSION_ABSOLUTE).total_seconds()),
                        secure=config.secure, httponly=True, samesite="strict", path="/")


@router.get("/session")
def session(request: Request, response: Response, source: Source) -> SessionState:
    with Session(request.app.state.auth_engine) as db, db.begin():
        signed_in = current_session(db, token_of(request))
        if signed_in is None:
            return session_state(None, effective_policy(lock_policy(db)))
        if not has_app_access(db, signed_in.user.id):
            raise Denied("access_denied", 403, signed_in)
        signed_in.session.last_seen_at = now()
        return session_state(signed_in.user, signed_in.policy)


@router.post("/login")
def login(request: Request, response: Response, source: Source, form: Annotated[Login, Body()]):
    engine = request.app.state.auth_engine
    token = token_of(request)
    if token:
        with Session(engine) as db, db.begin():
            signed_in = current_session(db, token)
            if signed_in is not None and has_app_access(db, signed_in.user.id):
                code = "password_change_required" if signed_in.user.must_change_password else "already_signed_in"
                raise Denied(code, 403, signed_in)

    password = form.password.get_secret_value()
    with Session(engine) as db, db.begin():
        policy = effective_policy(lock_policy(db))
        throttle = lock_throttle(db, source, policy)
        if throttle.failures >= throttle.window_limit:
            audit(db, "login_failed", reason="rate_limited")
            retry = max(1, ceil((throttle.until - now()).total_seconds()))
            return error_response("rate_limited", 429, **{"Retry-After": str(retry)})

        user = None
        if LOGIN_PATTERN.fullmatch(form.login) and len(password) <= PASSWORD_VERIFICATION_LIMIT:
            user = db.scalar(select(LocalUser).where(LocalUser.login == form.login.lower()).with_for_update())
        encoded = user.password_hash if user and user.enabled else DUMMY_HASH
        verified = matches_password(encoded, password if len(password) <= PASSWORD_VERIFICATION_LIMIT else "")
        if not (verified and user and user.enabled and has_app_access(db, user.id)):
            apply_failure(throttle)
            audit(db, "login_failed", reason="invalid_credentials")
            return error_response("invalid_credentials", 401)

        db.delete(throttle)
        remove_expired_sessions(db, user.id, policy)
        token = issue_session(db, user.id, policy)
        result = session_state(user, policy)
        audit(db, "login_succeeded", actor=user.id, subject=user.id)
    set_cookie(request, response, token, policy)
    return result


@router.post("/password")
def change_password(
    request: Request, response: Response, source: Source, form: Annotated[PasswordChange, Body()],
):
    with Session(request.app.state.auth_engine) as db, db.begin():
        signed_in = authorise(db, request)
        user = signed_in.user
        policy = signed_in.policy
        current = form.current_password.get_secret_value()
        new = form.new_password.get_secret_value()
        if not password_allowed(new, policy.value(PolicyId.PASSWORD_MIN), policy.value(PolicyId.PASSWORD_MAX)):
            return error_response("password_policy", 422)

        # authorise() already holds the account row lock for session and credential changes.
        at = now()
        until = user.current_password_until
        if until is None or until <= at:
            user.current_password_failures = 0
            user.current_password_until = None
            user.current_password_window_limit = policy.value(PolicyId.CURRENT_PASSWORD_FAILURE_LIMIT)
            user.current_password_window_cooldown = policy.value(PolicyId.CURRENT_PASSWORD_COOLDOWN)
        elif user.current_password_failures >= user.current_password_window_limit:
            code = "current_password_rate_limited"
            audit(db, "access_denied", actor=user.id, reason=code)
            retry = max(1, ceil((until - at).total_seconds()))
            return error_response(code, 429, **{"Retry-After": str(retry)})

        if len(current) > PASSWORD_VERIFICATION_LIMIT or not matches_password(user.password_hash, current):
            user.current_password_failures += 1
            cooldown = timedelta(seconds=user.current_password_window_cooldown)
            if user.current_password_failures == user.current_password_window_limit:
                user.current_password_until = now() + cooldown
            elif user.current_password_until is None:
                user.current_password_until = at + cooldown
            # Commit the failed check and its audit without changing credentials or sessions.
            audit(db, "access_denied", actor=user.id, reason="current_password_invalid")
            return error_response("current_password_invalid", 403)
        if new == current:
            return error_response("password_unchanged", 422)

        user.current_password_failures = 0
        user.current_password_until = None
        user.current_password_window_limit = None
        user.current_password_window_cooldown = None
        user.password_hash = password_hash(new)
        user.must_change_password = False
        revoke_all(db, user.id)
        token = issue_session(db, user.id, policy)
        result = session_state(user, policy)
        audit(db, "password_changed", actor=user.id, subject=user.id)
    set_cookie(request, response, token, policy)
    return result


@router.post("/logout", status_code=204)
def logout(request: Request, source: Source) -> Response:
    with Session(request.app.state.auth_engine) as db, db.begin():
        signed_in = current_session(db, token_of(request))
        if signed_in is not None:
            db.delete(signed_in.session)
            audit(db, "logout", actor=signed_in.user.id, subject=signed_in.user.id)
    response = Response(status_code=204)
    config = request.app.state.web_config
    response.delete_cookie(config.cookie, path="/", secure=config.secure, httponly=True, samesite="strict")
    return response


@router.get("/protected")
def protected(request: Request, source: Source) -> ProtectedSessionState:
    with Session(request.app.state.auth_engine) as db, db.begin():
        signed_in = authorise(db, request, full=True)
        signed_in.session.last_seen_at = now()
        return ProtectedSessionState(
            **session_state(signed_in.user, signed_in.policy).model_dump(),
            settings_context=settings_context(signed_in),
            can_manage_auth_policy=has_permission(db, signed_in.user.id, AUTH_POLICY_ADMIN),
            can_manage_users=has_permission(db, signed_in.user.id, MANAGE_USERS),
            can_manage_groups=any(
                has_permission(db, signed_in.user.id, permission)
                for permission in LOCAL_ADMIN_ROLES if permission != MANAGE_USERS
            ),
        )
