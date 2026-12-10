from logging.config import fileConfig

from alembic import context
from sqlalchemy import create_engine, pool, text

# Register metadata for alembic check.
from app import auth_models, library_models, settings_models, transceiver_models, workspace_models
from app.database import Base, database_url

if context.config.config_file_name is not None:
    fileConfig(context.config.config_file_name)


def run_migrations() -> None:
    with context.begin_transaction():
        context.run_migrations()


if context.is_offline_mode():
    context.configure(url=database_url(), target_metadata=Base.metadata, literal_binds=True)
    run_migrations()
else:
    engine = create_engine(
        database_url(), poolclass=pool.NullPool, hide_parameters=True, connect_args={"connect_timeout": 2}
    )
    with engine.begin() as connection:
        connection.execute(text("SELECT pg_advisory_xact_lock(4912710001)"))
        context.configure(connection=connection, target_metadata=Base.metadata)
        run_migrations()
