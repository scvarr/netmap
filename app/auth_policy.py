import os
import re
from dataclasses import dataclass
from datetime import timedelta
from urllib.parse import urlsplit


class ConfigurationError(RuntimeError):
    pass


@dataclass(frozen=True)
class AuthPolicy:
    password_min: int = 12
    password_max: int = 128
    session_absolute: timedelta = timedelta(hours=24)
    session_idle: timedelta = timedelta(minutes=60)
    login_failure_limit: int = 5
    login_cooldown: timedelta = timedelta(seconds=60)
    current_password_failure_limit: int = 5
    current_password_cooldown: timedelta = timedelta(seconds=60)
    reset_confirmation: timedelta = timedelta(minutes=10)


POLICY = AuthPolicy()
LOGIN_PATTERN = re.compile(r"[a-zA-Z0-9][a-zA-Z0-9_.@-]{0,63}", re.ASCII)


def password_allowed(password: str) -> bool:
    return POLICY.password_min <= len(password) <= POLICY.password_max and not any(
        0xD800 <= ord(char) <= 0xDFFF for char in password
    )


def initial_password(login: str) -> str:
    password = os.environ.get("NETMAP_ADMIN_PASSWORD", "")
    common = {"password1234", "administrator", "changeme1234", "netmapadmin123", "123456789012"}
    if (
        not password_allowed(password)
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
