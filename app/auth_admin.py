import argparse
import logging
import os
from uuid import UUID

from sqlalchemy import select, text, update
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.auth_models import (
    ADMIN_GROUP_ID, ADMIN_ID, ADMIN_ROLE_ID, APP_ACCESS, APP_ACCESS_ROLE_ID, AUTH_POLICY_ADMIN, AUTH_POLICY_ROLE_ID,
    LOCAL_ADMIN_ROLES, WORKSPACE_CREATE, WORKSPACE_CREATE_ROLE_ID, AdminPasswordReset, AppGroup,
    AppRole, AppRoleAssignment, LocalUser,
)
from app.auth_policy import ConfigurationError, LOGIN_PATTERN, PolicyId, WebConfig, initial_password
from app.auth_policy_store import effective_policy, lock_policy
from app.auth_service import audit, has_permission, now, password_hash, revoke_all
from app.database import make_auth_engine
from app.library_models import LibraryAssignment, LibraryRole

logger = logging.getLogger(__name__)


def bootstrap(db: Session) -> None:
    db.execute(text("SELECT pg_advisory_xact_lock(4912710002)"))
    lock_policy(db, write=True)
    admin = db.get(LocalUser, ADMIN_ID)
    if admin is not None:
        if not admin.enabled or not all(
            has_permission(db, ADMIN_ID, permission)
            for permission in (APP_ACCESS, AUTH_POLICY_ADMIN, WORKSPACE_CREATE, *LOCAL_ADMIN_ROLES)
        ):
            raise ConfigurationError("Initial administrator is missing required application permissions.")
        return

    login = os.environ.get("NETMAP_ADMIN_LOGIN", "")
    if LOGIN_PATTERN.fullmatch(login) is None:
        raise ConfigurationError("Invalid NETMAP_ADMIN_LOGIN.")
    db.add(LocalUser(id=ADMIN_ID, login=login.lower(), password_hash=password_hash(initial_password(login)),
                     enabled=True, must_change_password=True))
    db.add_all([
        AppRole(id=ADMIN_ROLE_ID, key="application-administrator", permission=APP_ACCESS),
        AppRole(id=APP_ACCESS_ROLE_ID, key="application-access", permission=APP_ACCESS),
        AppRole(id=AUTH_POLICY_ROLE_ID, key="authentication-policy-administrator", permission=AUTH_POLICY_ADMIN),
        AppRole(id=WORKSPACE_CREATE_ROLE_ID, key=WORKSPACE_CREATE, permission=WORKSPACE_CREATE),
        *(AppRole(id=role, key=permission, permission=permission) for permission, role in LOCAL_ADMIN_ROLES.items()),
    ])
    db.flush()
    db.add(AppGroup(id=ADMIN_GROUP_ID, member_id=ADMIN_ID))
    db.flush()
    db.add_all(AppRoleAssignment(group_id=ADMIN_GROUP_ID, role_id=role)
               for role in (ADMIN_ROLE_ID, AUTH_POLICY_ROLE_ID, WORKSPACE_CREATE_ROLE_ID, *LOCAL_ADMIN_ROLES.values()))
    db.add(LibraryAssignment(group_id=ADMIN_GROUP_ID, role=LibraryRole.ADMINISTRATOR))
    audit(db, "admin_bootstrapped", subject=ADMIN_ID)


def clear_expired_reset_credentials(db: Session) -> None:
    db.execute(update(AdminPasswordReset).where(
        AdminPasswordReset.status == "pending", AdminPasswordReset.expires_at <= now(),
    ).values(status="expired", staged_hash=None))


def prepare_reset(db: Session) -> UUID:
    admin = db.get(LocalUser, ADMIN_ID)
    if admin is None:
        raise ConfigurationError("Initial administrator has not been bootstrapped.")
    policy = effective_policy(lock_policy(db))
    secret = initial_password(admin.login)
    clear_expired_reset_credentials(db)
    intent = AdminPasswordReset(expires_at=now() + policy.duration(PolicyId.RESET_CONFIRMATION), status="pending",
                                staged_hash=password_hash(secret))
    db.add(intent)
    db.flush()
    return intent.id


def reset_status(db: Session, operation_id: UUID) -> str:
    intent = db.get(AdminPasswordReset, operation_id)
    if intent is None:
        return "unknown"
    if intent.status == "pending" and intent.expires_at <= now():
        return "expired"
    return intent.status


def apply_reset(db: Session, operation_id: UUID) -> str:
    intent = db.get(AdminPasswordReset, operation_id, with_for_update=True)
    if intent is None:
        return "unknown"
    if intent.status != "pending":
        return intent.status
    admin = db.get_one(LocalUser, ADMIN_ID, with_for_update=True)
    if intent.expires_at <= now():
        intent.status = "expired"
        intent.staged_hash = None
        return intent.status

    assert intent.staged_hash is not None
    admin.password_hash = intent.staged_hash
    admin.must_change_password = True
    revoke_all(db, ADMIN_ID)
    intent.status = "applied"
    intent.staged_hash = None
    audit(db, "admin_password_reset", subject=ADMIN_ID, operation=operation_id)
    return intent.status


def main() -> int:
    parser = argparse.ArgumentParser(description="NetMap local administrator commands")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("bootstrap")
    commands.add_parser("prepare-reset")
    for action in ("reset-admin-password", "reset-status"):
        commands.add_parser(action).add_argument("operation_id", type=parse_uuid)

    args = parser.parse_args()
    try:
        if args.command == "bootstrap":
            WebConfig.from_env()
        engine = make_auth_engine()
        try:
            with Session(engine) as db, db.begin():
                if args.command == "bootstrap":
                    bootstrap(db)
                    result = "ready"
                elif args.command == "prepare-reset":
                    result = str(prepare_reset(db))
                elif args.command == "reset-admin-password":
                    result = apply_reset(db, args.operation_id)
                else:
                    result = reset_status(db, args.operation_id)
        finally:
            engine.dispose()
    except ConfigurationError as error:
        logger.error("%s", error)
        return 1
    except SQLAlchemyError as error:
        logger.error("Authentication database command failed (%s).", type(error).__name__)
        return 1
    print(result)
    if args.command == "reset-admin-password" and result != "applied":
        return 1
    return 0


def parse_uuid(value: str) -> UUID:
    try:
        return UUID(value)
    except ValueError:
        raise argparse.ArgumentTypeError("A valid operation UUID is required.") from None


if __name__ == "__main__":
    raise SystemExit(main())
