import os
import re
from enum import StrEnum
from typing import Literal
from dataclasses import dataclass
from datetime import timedelta
from urllib.parse import urlsplit


class ConfigurationError(RuntimeError):
    pass


class PolicyId(StrEnum):
    PASSWORD_MIN = "password_min"
    PASSWORD_MAX = "password_max"
    SESSION_ABSOLUTE = "session_absolute"
    SESSION_IDLE = "session_idle"
    LOGIN_FAILURE_LIMIT = "login_failure_limit"
    LOGIN_COOLDOWN = "login_cooldown"
    CURRENT_PASSWORD_FAILURE_LIMIT = "current_password_failure_limit"
    CURRENT_PASSWORD_COOLDOWN = "current_password_cooldown"
    RESET_CONFIRMATION = "reset_confirmation"


@dataclass(frozen=True)
class PolicyDefinition:
    group: Literal["passwords", "sessions", "login", "current_password", "reset"]
    unit: Literal["characters", "hours", "minutes", "attempts", "seconds"]
    default: int
    minimum: int
    maximum: int

    def duration(self, value: int) -> timedelta:
        return timedelta(**{self.unit: value})


CATALOG: dict[PolicyId, PolicyDefinition] = {
    PolicyId.PASSWORD_MIN: PolicyDefinition("passwords", "characters", 12, 12, 128),
    PolicyId.PASSWORD_MAX: PolicyDefinition("passwords", "characters", 128, 12, 128),
    PolicyId.SESSION_ABSOLUTE: PolicyDefinition("sessions", "hours", 24, 1, 720),
    PolicyId.SESSION_IDLE: PolicyDefinition("sessions", "minutes", 60, 1, 1440),
    PolicyId.LOGIN_FAILURE_LIMIT: PolicyDefinition("login", "attempts", 5, 1, 100),
    PolicyId.LOGIN_COOLDOWN: PolicyDefinition("login", "seconds", 60, 1, 86400),
    PolicyId.CURRENT_PASSWORD_FAILURE_LIMIT: PolicyDefinition("current_password", "attempts", 5, 1, 100),
    PolicyId.CURRENT_PASSWORD_COOLDOWN: PolicyDefinition("current_password", "seconds", 60, 1, 86400),
    PolicyId.RESET_CONFIRMATION: PolicyDefinition("reset", "minutes", 10, 1, 60),
}


@dataclass(frozen=True)
class AuthPolicy:
    overrides: dict[PolicyId, int]

    def value(self, key: PolicyId) -> int:
        return self.overrides.get(key, CATALOG[key].default)

    def duration(self, key: PolicyId) -> timedelta:
        return CATALOG[key].duration(self.value(key))

    def valid(self) -> bool:
        return (
            all(type(value) is int and CATALOG[key].minimum <= value <= CATALOG[key].maximum
                for key, value in self.overrides.items())
            and self.value(PolicyId.PASSWORD_MIN) <= self.value(PolicyId.PASSWORD_MAX)
            and self.duration(PolicyId.SESSION_IDLE) <= self.duration(PolicyId.SESSION_ABSOLUTE)
        )


# The deployment secret keeps its original safety rules independently of live policy.
RECOVERY_SECRET_MIN = 12
RECOVERY_SECRET_MAX = 128
# Bound verification work while allowing every historically valid credential.
PASSWORD_VERIFICATION_LIMIT = 256
LOGIN_PATTERN = re.compile(r"[a-zA-Z0-9][a-zA-Z0-9_.@-]{0,63}", re.ASCII)


def password_allowed(password: str, minimum: int, maximum: int) -> bool:
    return minimum <= len(password) <= maximum and not any(
        0xD800 <= ord(char) <= 0xDFFF for char in password
    )


def initial_password(login: str) -> str:
    password = os.environ.get("NETMAP_ADMIN_PASSWORD", "")
    common = {"password1234", "administrator", "changeme1234", "netmapadmin123", "123456789012"}
    if (
        not password_allowed(password, RECOVERY_SECRET_MIN, RECOVERY_SECRET_MAX)
        or not password.strip()
        or password.strip().casefold() in common | {login.casefold()}
    ):
        raise ConfigurationError("Invalid NETMAP_ADMIN_PASSWORD.")
    return password


@dataclass(frozen=True)
class WebConfig:
    origin: str
    authority: str
    secure: bool

    @property
    def cookie(self) -> str:
        return "__Host-netmap_session" if self.secure else "netmap_dev_session"

    @classmethod
    def from_env(cls) -> "WebConfig":
        origin = os.environ.get("NETMAP_PUBLIC_ORIGIN", "")
        local = os.environ.get("NETMAP_LOCAL_HTTP", "0")
        try:
            url = urlsplit(origin)
            port = url.port
            host = url.hostname
            authority = url.netloc
            secure = local == "0" and url.scheme == "https"
            loopback = local == "1" and url.scheme == "http" and host in {"localhost", "127.0.0.1"}
            canonical = host if port in {None, 443 if secure else 80} else f"{host}:{port}"
            if (
                not (secure or loopback)
                or not host
                or not re.fullmatch(r"[a-z0-9.-]+", host)
                or port == 0
                or authority != canonical
                or origin != f"{url.scheme}://{authority}"
            ):
                raise ValueError
        except ValueError:
            raise ConfigurationError("Invalid NETMAP_PUBLIC_ORIGIN or NETMAP_LOCAL_HTTP.") from None
        return cls(origin, authority, secure)
