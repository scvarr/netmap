import asyncio
import logging
from contextlib import asynccontextmanager
from typing import Literal

from fastapi import FastAPI, Request, Response
from fastapi.exceptions import RequestValidationError
from pydantic import BaseModel
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.auth_policy import WebConfig
from app.auth_policy_routes import router as auth_policy_router
from app.auth_routes import Denied, error_response, router
from app.auth_service import audit
from app.database import check_database, make_auth_engine, make_engine
from app.local_administration import router as administration_router
from app.library import router as library_router
from app.user_settings import router as settings_router
from app.workspace_assignments import router as workspace_assignments_router
from app.workspace_catalogs import router as workspace_catalogs_router
from app.workspace_port_types import router as workspace_port_types_router
from app.workspaces import router as workspaces_router

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.web_config = WebConfig.from_env()
    engine = make_engine()
    auth_engine = make_auth_engine()
    app.state.engine = engine
    app.state.auth_engine = auth_engine
    try:
        yield
    finally:
        await engine.dispose()
        auth_engine.dispose()


class Health(BaseModel):
    status: Literal["ok", "unavailable"]


app = FastAPI(title="NetMap G2", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
app.include_router(router)
app.include_router(settings_router)
app.include_router(auth_policy_router)
app.include_router(administration_router)
app.include_router(workspaces_router)
app.include_router(workspace_assignments_router)
app.include_router(workspace_port_types_router)
app.include_router(workspace_catalogs_router)
app.include_router(library_router)


@app.middleware("http")
async def no_auth_cache(request: Request, call_next):
    response = await call_next(request)
    if request.url.path.startswith("/auth/"):
        response.headers["Cache-Control"] = "no-store"
    return response


def database_unavailable(error: SQLAlchemyError):
    logger.warning("Authentication database unavailable (%s)", type(error).__name__)
    return error_response("unavailable", 503)


@app.exception_handler(SQLAlchemyError)
def handle_database_error(request: Request, error: SQLAlchemyError):
    return database_unavailable(error)


@app.exception_handler(Denied)
def handle_denial(request: Request, error: Denied):
    # The operation transaction has already rolled back by the time this handler runs.
    try:
        with Session(request.app.state.auth_engine) as db, db.begin():
            audit(db, "access_denied", actor=error.actor, reason=error.code)
    except SQLAlchemyError as unavailable:
        return database_unavailable(unavailable)
    return error_response(error.code, error.status)


@app.exception_handler(RequestValidationError)
def handle_validation(request: Request, error: RequestValidationError):
    # Framework validation details may contain the submitted credential.
    return error_response("invalid_request", 422)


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
