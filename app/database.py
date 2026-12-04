import os

from sqlalchemy import URL, create_engine, pool, text
from sqlalchemy.ext.asyncio import AsyncEngine, create_async_engine
from sqlalchemy.orm import DeclarativeBase

from app.auth_policy import ConfigurationError


class Base(DeclarativeBase):
    pass


def database_url() -> URL:
    fields = ("POSTGRES_DB", "POSTGRES_USER", "POSTGRES_PASSWORD")
    values = {key: os.environ.get(key, "") for key in fields}
    for key, value in values.items():
        if not value.strip() or "\x00" in value or (
            key != "POSTGRES_PASSWORD" and len(value.encode()) > 63
        ):
            raise ConfigurationError(f"Invalid {key}.")
    return URL.create(
        "postgresql+psycopg",
        host="db",
        port=5432,
        database=values["POSTGRES_DB"],
        username=values["POSTGRES_USER"],
        password=values["POSTGRES_PASSWORD"],
    )


def make_engine() -> AsyncEngine:
    return create_async_engine(
        database_url(), poolclass=pool.NullPool, hide_parameters=True, connect_args={"connect_timeout": 2}
    )


def make_auth_engine():
    return create_engine(
        database_url(), hide_parameters=True, pool_size=8, max_overflow=0,
        pool_pre_ping=True, pool_timeout=5, connect_args={"connect_timeout": 2},
    )


async def check_database(engine: AsyncEngine) -> None:
    async with engine.connect() as connection:
        await connection.execute(text("SELECT 1"))
