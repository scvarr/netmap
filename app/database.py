import os

from sqlalchemy import pool, text
from sqlalchemy.ext.asyncio import AsyncEngine, create_async_engine
from sqlalchemy.orm import DeclarativeBase


class Base(DeclarativeBase):
    pass


def database_url() -> str:
    return os.environ["DATABASE_URL"]


def make_engine() -> AsyncEngine:
    return create_async_engine(database_url(), poolclass=pool.NullPool, connect_args={"connect_timeout": 2})


async def check_database(engine: AsyncEngine) -> None:
    async with engine.connect() as connection:
        await connection.execute(text("SELECT 1"))
