from hashlib import sha256
from ipaddress import ip_address
from math import ceil
from typing import Annotated, Literal

from fastapi import APIRouter, Body, Depends, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel, SecretStr
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth_models import LocalUser
from app.auth_policy import LOGIN_PATTERN, POLICY, password_allowed
from app.auth_service import (
    DUMMY_HASH, SignedIn, apply_failure, audit, current_session, has_app_access, issue_session,
    lock_throttle, matches_password, now, password_hash, remove_expired_sessions, revoke_all,
)

router = APIRouter(prefix="/auth")


class Login(BaseModel):
    login: str
    password: SecretStr


class PasswordChange(BaseModel):
    current_password: SecretStr
    new_password: SecretStr


class SessionState(BaseModel):
    state: Literal["anonymous", "password_change_required", "authenticated"]
    login: str | None = None
    password_min: int = POLICY.password_min
    password_max: int = POLICY.password_max


class ProtectedSessionState(SessionState):
    settings_context: str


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


def authorise(db: Session, request: Request, *, full: bool = False) -> SignedIn:
    signed_in = current_session(db, token_of(request))
    if signed_in is None:
        raise Denied("no_session", 401)
    if full and signed_in.user.must_change_password:
        raise Denied("password_change_required", 403, signed_in)
    if not has_app_access(db, signed_in.user.id):
        raise Denied("access_denied", 403, signed_in)
    return signed_in


def session_state(user: LocalUser) -> SessionState:
    return SessionState(
        state="password_change_required" if user.must_change_password else "authenticated",
        login=user.login,
    )


def set_cookie(request: Request, response: Response, token: str) -> None:
    config = request.app.state.web_config
    response.set_cookie(config.cookie, token, max_age=int(POLICY.session_absolute.total_seconds()),
                        secure=config.secure, httponly=True, samesite="strict", path="/")


@router.get("/session")
def session(request: Request, response: Response, source: Source) -> SessionState:
    with Session(request.app.state.auth_engine) as db, db.begin():
        signed_in = current_session(db, token_of(request))
        if signed_in is None:
            return SessionState(state="anonymous")
        if not has_app_access(db, signed_in.user.id):
            raise Denied("access_denied", 403, signed_in)
        signed_in.session.last_seen_at = now()
        return session_state(signed_in.user)


@router.post("/login")
def login(request: Request, response: Response, source: Source, form: Annotated[Login, Body()]):
    engine = request.app.state.auth_engine
    token = token_of(request)
    if token:
        with Session(engine) as db, db.begin():
            signed_in = current_session(db, token)
            if signed_in is not None:
                code = "password_change_required" if signed_in.user.must_change_password else "already_signed_in"
                raise Denied(code, 403, signed_in)

    password = form.password.get_secret_value()
    with Session(engine) as db, db.begin():
        throttle = lock_throttle(db, source)
        if throttle.failures >= POLICY.login_failure_limit:
            audit(db, "login_failed", reason="rate_limited")
            retry = max(1, ceil((throttle.until - now()).total_seconds()))
            return error_response("rate_limited", 429, **{"Retry-After": str(retry)})

        user = None
        if LOGIN_PATTERN.fullmatch(form.login) and len(password) <= POLICY.password_max:
            user = db.scalar(select(LocalUser).where(LocalUser.login == form.login.lower()).with_for_update())
        encoded = user.password_hash if user and user.enabled else DUMMY_HASH
        verified = matches_password(encoded, password if len(password) <= POLICY.password_max else "")
        if not (verified and user and user.enabled and has_app_access(db, user.id)):
            apply_failure(throttle)
            audit(db, "login_failed", reason="invalid_credentials")
            return error_response("invalid_credentials", 401)

        db.delete(throttle)
        remove_expired_sessions(db, user.id)
        token = issue_session(db, user.id)
        result = session_state(user)
        audit(db, "login_succeeded", actor=user.id, subject=user.id)
    set_cookie(request, response, token)
    return result


@router.post("/password")
def change_password(
    request: Request, response: Response, source: Source, form: Annotated[PasswordChange, Body()],
):
    with Session(request.app.state.auth_engine) as db, db.begin():
        signed_in = authorise(db, request)
        user = signed_in.user
        current = form.current_password.get_secret_value()
        new = form.new_password.get_secret_value()
        if not password_allowed(new):
            return error_response("password_policy", 422)

        # authorise() already holds the account row lock for session and credential changes.
        at = now()
        until = user.current_password_until
        if until is None or until <= at:
            user.current_password_failures = 0
            user.current_password_until = None
        elif user.current_password_failures >= POLICY.current_password_failure_limit:
            code = "current_password_rate_limited"
            audit(db, "access_denied", actor=user.id, reason=code)
            retry = max(1, ceil((until - at).total_seconds()))
            return error_response(code, 429, **{"Retry-After": str(retry)})

        if len(current) > POLICY.password_max or not matches_password(user.password_hash, current):
            user.current_password_failures += 1
            if user.current_password_failures == POLICY.current_password_failure_limit:
                user.current_password_until = now() + POLICY.current_password_cooldown
            elif user.current_password_until is None:
                user.current_password_until = at + POLICY.current_password_cooldown
            # Commit the failed check and its audit without changing credentials or sessions.
            audit(db, "access_denied", actor=user.id, reason="current_password_invalid")
            return error_response("current_password_invalid", 403)
        if new == current:
            return error_response("password_unchanged", 422)

        user.current_password_failures = 0
        user.current_password_until = None
        user.password_hash = password_hash(new)
        user.must_change_password = False
        revoke_all(db, user.id)
        token = issue_session(db, user.id)
        result = session_state(user)
        audit(db, "password_changed", actor=user.id, subject=user.id)
    set_cookie(request, response, token)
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
            **session_state(signed_in.user).model_dump(), settings_context=settings_context(signed_in),
        )
