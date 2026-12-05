from uuid import UUID

from sqlalchemy import ForeignKey, String
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


class UserSettingOverride(Base):
    __tablename__ = "user_setting_overrides"

    user_id: Mapped[UUID] = mapped_column(ForeignKey("local_users.id", ondelete="CASCADE"), primary_key=True)
    setting_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    value: Mapped[str] = mapped_column(String(64))
