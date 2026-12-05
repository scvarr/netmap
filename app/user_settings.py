from enum import StrEnum
from typing import Annotated, Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, Body, Request, Response
from pydantic import BaseModel, ConfigDict, StrictStr
from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.auth_models import APP_ACCESS, LocalUser
from app.auth_routes import Denied, Source, authorise, error_response, settings_context
from app.auth_service import now
from app.settings_models import UserSettingOverride


class Locale(StrEnum):
    RU = "ru"
    EN = "en"


class Theme(StrEnum):
    SYSTEM = "system"
    LIGHT = "light"
    DARK = "dark"


type SettingId = Literal["ui.locale", "ui.theme"]
type Category = Literal["appearance"]


class EnumSetting[Value: (Locale, Theme)](BaseModel):
    model_config = ConfigDict(frozen=True)

    id: SettingId
    category: Category = "appearance"
    title_key: Literal["language", "theme"]
    description_key: Literal["localeDescription", "themeDescription"]
    type: Literal["enum"] = "enum"
    values: tuple[Value, ...]
    default: Value
    scope: Literal["user"] = "user"
    permission: Literal["app.access"] = APP_ACCESS
    application: Literal["immediate"] = "immediate"


CATALOG = (
    EnumSetting[Locale](id="ui.locale", title_key="language", description_key="localeDescription",
                        values=tuple(Locale), default=Locale.RU),
    EnumSetting[Theme](id="ui.theme", title_key="theme", description_key="themeDescription",
                       values=tuple(Theme), default=Theme.SYSTEM),
)
SETTINGS = {definition.id: definition for definition in CATALOG}


class EffectiveSetting(BaseModel):
    id: SettingId
    value: Locale | Theme
    source: Literal["default", "override"]


class SettingsSnapshot(BaseModel):
    revision: UUID | None
    catalog: tuple[EnumSetting[Locale] | EnumSetting[Theme], ...]
    effective: tuple[EffectiveSetting, ...]


class Change(BaseModel):
    model_config = ConfigDict(extra="forbid")

    revision: UUID | None


class SetOverride(Change):
    operation: Literal["set"]
    id: SettingId
    value: StrictStr


class ResetOverride(Change):
    operation: Literal["reset"]
    id: SettingId


class ResetCategory(Change):
    operation: Literal["reset_category"]
    category: Category


Mutation = SetOverride | ResetOverride | ResetCategory
router = APIRouter(prefix="/auth/settings")


def settings_owner(db: Session, request: Request) -> LocalUser:
    # Locks the account and checks the current session and app.access in this transaction.
    signed_in = authorise(db, request, full=True)
    if request.headers.getlist("x-netmap-settings-context") != [settings_context(signed_in)]:
        raise Denied("session_changed", 409, signed_in)
    signed_in.session.last_seen_at = now()
    return signed_in.user


def snapshot(db: Session, user: LocalUser) -> SettingsSnapshot:
    overrides = dict(db.execute(
        select(UserSettingOverride.setting_id, UserSettingOverride.value)
        .where(UserSettingOverride.user_id == user.id)
    ).tuples().all())
    return SettingsSnapshot(
        revision=user.settings_revision,
        catalog=CATALOG,
        effective=tuple(
            EffectiveSetting(
                id=setting.id,
                value=type(setting.default)(overrides[setting.id]) if setting.id in overrides else setting.default,
                source="override" if setting.id in overrides else "default",
            )
            for setting in CATALOG
        ),
    )


@router.get("", response_model=SettingsSnapshot)
def read_settings(request: Request, source: Source) -> SettingsSnapshot:
    with Session(request.app.state.auth_engine) as db, db.begin():
        return snapshot(db, settings_owner(db, request))


@router.post("", response_model=SettingsSnapshot)
def change_settings(request: Request, response: Response, source: Source,
                    change: Annotated[Mutation, Body(discriminator="operation")]):
    with Session(request.app.state.auth_engine) as db, db.begin():
        user = settings_owner(db, request)
        if change.revision != user.settings_revision:
            response.status_code = 409
            return snapshot(db, user)

        if isinstance(change, SetOverride):
            definition = SETTINGS[change.id]
            if change.value not in definition.values:
                return error_response("invalid_setting_value", 422)
            row = insert(UserSettingOverride).values(user_id=user.id, setting_id=change.id, value=change.value)
            db.execute(row.on_conflict_do_update(
                index_elements=[UserSettingOverride.user_id, UserSettingOverride.setting_id],
                set_={"value": row.excluded.value},
            ))
        else:
            ids = [change.id] if isinstance(change, ResetOverride) else [
                setting.id for setting in CATALOG if setting.category == change.category
            ]
            db.execute(delete(UserSettingOverride).where(
                UserSettingOverride.user_id == user.id, UserSettingOverride.setting_id.in_(ids),
            ))
        user.settings_revision = uuid4()
        return snapshot(db, user)
