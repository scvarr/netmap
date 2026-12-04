import logging
import os

from alembic import command
from alembic.config import Config
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.auth_admin import bootstrap, clear_expired_reset_credentials
from app.auth_policy import ConfigurationError, WebConfig
from app.database import make_auth_engine


def main() -> int:
    try:
        WebConfig.from_env()
        command.upgrade(Config("alembic.ini"), "head")
        engine = make_auth_engine()
        try:
            with Session(engine) as db, db.begin():
                bootstrap(db)
                clear_expired_reset_credentials(db)
        finally:
            engine.dispose()
    except ConfigurationError as error:
        logging.error("%s", error)
        return 1
    except SQLAlchemyError as error:
        logging.error("PostgreSQL startup failed (%s).", type(error).__name__)
        return 1
    os.execvp("uvicorn", ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000",
                           "--no-access-log", "--no-proxy-headers"])
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
