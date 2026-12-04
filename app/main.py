import asyncio
import logging
from contextlib import asynccontextmanager
from typing import Literal

from fastapi import FastAPI, Request, Response
from pydantic import BaseModel
from sqlalchemy.exc import SQLAlchemyError

from app.database import check_database, make_engine

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    engine = make_engine()
    app.state.engine = engine
    try:
        yield
    finally:
        await engine.dispose()


class Health(BaseModel):
    status: Literal["ok", "unavailable"]


app = FastAPI(title="NetMap G2", lifespan=lifespan)


@app.get("/health", response_model=Health, responses={503: {"model": Health}})
async def health(request: Request, response: Response) -> Health:
    response.headers["Cache-Control"] = "no-store"
    try:
        async with asyncio.timeout(2):
            await check_database(request.app.state.engine)
    except (SQLAlchemyError, TimeoutError) as error:
        logger.warning("PostgreSQL readiness check failed (%s)", type(error).__name__)
        response.status_code = 503
        return Health(status="unavailable")
    return Health(status="ok")
