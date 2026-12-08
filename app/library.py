from typing import Annotated, Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, Body, Query, Request
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator
from sqlalchemy import func, select, tuple_
from sqlalchemy.orm import Session

from app.auth_models import ADMIN_GROUP_ID, AppGroup, LocalUser, SecurityEvent
from app.auth_routes import Confirmation, Denied, Source, context_actor
from app.auth_service import SignedIn, now
from app.library_access import effective_library_role
from app.library_models import ROLE_LEVEL, LibraryAssignment, LibraryRole, PortType

router = APIRouter(prefix="/auth/library")
AUDIT_KIND = "library_change"
PAGE_LIMIT = 100
NAME_LIMIT = 255
MemberLabel = Annotated[str, StringConstraints(
    strip_whitespace=True, min_length=1, max_length=NAME_LIMIT, pattern=r"^[^\x00\r\n]+$",
)]


class PortTypeInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=NAME_LIMIT)]
    description: str | None = None
    color: Annotated[str, StringConstraints(strip_whitespace=True, pattern=r"^#[0-9a-fA-F]{6}$")]
    medium: Literal["COPPER", "FIBER"]
    members: Annotated[list[MemberLabel], Field(min_length=1)]

    @field_validator("name", mode="before")
    @classmethod
    def normalize_name(cls, value: object) -> object:
        return " ".join(value.split()) if isinstance(value, str) else value

    @field_validator("name", "description")
    @classmethod
    def reject_nul(cls, value: str | None) -> str | None:
        if value is not None and "\x00" in value:
            raise ValueError("NUL is not allowed")
        return value

    @field_validator("members")
    @classmethod
    def unique_members(cls, values: list[str]) -> list[str]:
        if len({value.casefold() for value in values}) != len(values):
            raise ValueError("Member designations must be unique")
        return values

    @field_validator("color")
    @classmethod
    def normalize_color(cls, value: str) -> str:
        return value.upper()


class PortTypeDocument(PortTypeInput):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    active: bool
    revision: UUID
    cardinality: int


class PortTypePage(BaseModel):
    items: list[PortTypeDocument]
    next_cursor: str | None


class GroupAssignment(BaseModel):
    group_id: UUID
    name: str
    role: LibraryRole | None
    revision: UUID | None
    protected: bool


class GroupPage(BaseModel):
    items: list[GroupAssignment]
    next_cursor: str | None


class Create(Confirmation):
    action: Literal["create"]
    data: PortTypeInput


class Target(Confirmation):
    id: UUID
    expected_revision: UUID


class Edit(Target):
    action: Literal["edit"]
    data: PortTypeInput


class Lifecycle(Target):
    action: Literal["archive", "restore", "delete"]


class Assign(Confirmation):
    action: Literal["assign"]
    group_id: UUID
    expected_revision: UUID | None
    role: LibraryRole | None


Change = Annotated[Create | Edit | Lifecycle | Assign, Body(discriminator="action")]


class Outcome(BaseModel):
    status: Literal["applied", "unknown", "revision_conflict", "missing_target", "invalid_state", "protected_target"]
    id: UUID | None = None
    action: Literal["create", "edit", "archive", "restore", "delete", "assign"] | None = None


def required_role(action: str) -> LibraryRole:
    return LibraryRole.ADMINISTRATOR if action in ("delete", "assign") else LibraryRole.OPERATOR


def require_role(db: Session, actor: SignedIn, minimum: LibraryRole = LibraryRole.AUDITOR) -> None:
    if ROLE_LEVEL.get(effective_library_role(db, actor.user.id), 0) < ROLE_LEVEL[minimum]:
        raise Denied("library_access_denied", 403, actor)


def page_cursor(cursor: str | None, actor: SignedIn) -> tuple[str, UUID] | None:
    if cursor:
        try:
            identifier, name = cursor.split(":", 1)
            return name, UUID(identifier)
        except ValueError:
            raise Denied("invalid_request", 422, actor) from None
    return None


@router.get("/authority")
def authority(request: Request, source: Source) -> LibraryRole | None:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request, record_activity=False)
        return effective_library_role(db, actor.user.id)


@router.get("/port-types")
def list_port_types(
    request: Request, source: Source,
    q: Annotated[str, Query(max_length=NAME_LIMIT)] = "",
    state: Literal["active", "archived", "all"] = "active",
    sort: Literal["asc", "desc"] = "asc",
    cursor: Annotated[str | None, Query(max_length=37 + NAME_LIMIT)] = None,
) -> PortTypePage:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request, record_activity=False)
        require_role(db, actor)
        query = select(PortType)
        if q.strip():
            query = query.where(PortType.name.icontains(q.strip(), autoescape=True))
        if state != "all":
            query = query.where(PortType.active == (state == "active"))
        after = page_cursor(cursor, actor)
        keys = tuple_(PortType.name, PortType.id)
        if sort == "asc":
            query = query.order_by(PortType.name, PortType.id)
            if after:
                query = query.where(keys > after)
        else:
            query = query.order_by(PortType.name.desc(), PortType.id.desc())
            if after:
                query = query.where(keys < after)
        rows = list(db.scalars(query.limit(PAGE_LIMIT + 1)))
        items = [PortTypeDocument.model_validate(row) for row in rows[:PAGE_LIMIT]]
        last = items[-1] if len(rows) > PAGE_LIMIT else None
        return PortTypePage(items=items, next_cursor=f"{last.id}:{last.name}" if last else None)


@router.get("/port-types/{port_type_id}")
def read_port_type(request: Request, source: Source, port_type_id: UUID) -> PortTypeDocument:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request, record_activity=False)
        require_role(db, actor)
        row = db.get(PortType, port_type_id)
        if row is None:
            raise Denied("port_type_missing", 404, actor)
        return PortTypeDocument.model_validate(row)


@router.get("/groups")
def list_groups(
    request: Request, source: Source,
    q: Annotated[str, Query(max_length=64)] = "",
    cursor: Annotated[str | None, Query(max_length=101)] = None,
    state: Literal["assigned", "unassigned", "all"] = "all",
) -> GroupPage:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request, record_activity=False)
        require_role(db, actor, LibraryRole.ADMINISTRATOR)
        name = func.coalesce(AppGroup.name, LocalUser.login)
        query = (select(AppGroup.id.label("group_id"), name.label("name"), LibraryAssignment.role,
                        LibraryAssignment.revision, (AppGroup.id == ADMIN_GROUP_ID).label("protected"))
                 .outerjoin(LocalUser, LocalUser.id == AppGroup.member_id)
                 .outerjoin(LibraryAssignment, LibraryAssignment.group_id == AppGroup.id))
        if state == "assigned":
            query = query.where(LibraryAssignment.group_id.is_not(None))
        elif state == "unassigned":
            query = query.where(LibraryAssignment.group_id.is_(None))
        if q.strip():
            query = query.where(name.icontains(q.strip(), autoescape=True))
        after = page_cursor(cursor, actor)
        if after:
            query = query.where(tuple_(name, AppGroup.id) > after)
        rows = db.execute(query.order_by(name, AppGroup.id).limit(PAGE_LIMIT + 1)).mappings().all()
        items = [GroupAssignment.model_validate(row) for row in rows[:PAGE_LIMIT]]
        last = items[-1] if len(rows) > PAGE_LIMIT else None
        return GroupPage(items=items, next_cursor=f"{last.group_id}:{last.name}" if last else None)


def own_library_event(db: Session, actor: SignedIn, operation_id: UUID) -> SecurityEvent | None:
    return db.scalar(select(SecurityEvent).where(
        SecurityEvent.actor_id == actor.user.id, SecurityEvent.library_operation_id == operation_id,
    ))


@router.get("/operations/{operation_id}")
def read_outcome(request: Request, source: Source, operation_id: UUID) -> Outcome:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request, record_activity=False)
        require_role(db, actor, LibraryRole.OPERATOR)
        event = own_library_event(db, actor, operation_id)
        if event is None:
            return Outcome(status="unknown")
        require_role(db, actor, required_role(event.library_change["intent"]["action"]))
        return Outcome.model_validate(event.library_change["outcome"])


def assignment_facts(row: LibraryAssignment | None) -> dict | None:
    return {"role": row.role, "revision": str(row.revision)} if row else None


def apply_assignment(db: Session, change: Assign) -> tuple[Outcome, dict | None, dict | None]:
    row = db.get(LibraryAssignment, change.group_id)
    before = assignment_facts(row)
    if change.group_id == ADMIN_GROUP_ID:
        return Outcome(status="protected_target"), before, before
    if db.get(AppGroup, change.group_id) is None:
        return Outcome(status="missing_target"), before, before
    if (row.revision if row else None) != change.expected_revision:
        return Outcome(status="revision_conflict"), before, before
    if change.role is None and row:
        db.delete(row)
        row = None
    elif change.role is not None and (row is None or row.role != change.role):
        if row:
            row.role = change.role
            row.revision = uuid4()
        else:
            row = LibraryAssignment(group_id=change.group_id, role=change.role, revision=uuid4())
            db.add(row)
    return Outcome(status="applied", id=change.group_id, action=change.action), before, assignment_facts(row)


def port_facts(row: PortType) -> dict:
    return PortTypeDocument.model_validate(row).model_dump(mode="json")


def apply_port_change(db: Session, change: Create | Edit | Lifecycle) -> tuple[Outcome, dict | None, dict | None]:
    if isinstance(change, Create):
        row = PortType(**change.data.model_dump(), id=uuid4(), active=True, revision=uuid4())
        db.add(row)
        return Outcome(status="applied", id=row.id, action=change.action), None, port_facts(row)
    row = db.get(PortType, change.id)
    if row is None:
        return Outcome(status="missing_target"), None, None
    before = port_facts(row)
    if row.revision != change.expected_revision:
        return Outcome(status="revision_conflict"), before, before
    if (change.action == "archive" and not row.active) or (change.action == "restore" and row.active):
        return Outcome(status="invalid_state"), before, before
    # R02-01 has no PortType consumers. The first consumer must coordinate its protected references
    # with structural edits and deletion in the same transaction.
    outcome = Outcome(status="applied", id=row.id, action=change.action)
    if change.action == "delete":
        db.delete(row)
        return outcome, before, None
    if isinstance(change, Edit):
        for field, value in change.data.model_dump().items():
            setattr(row, field, value)
    else:
        row.active = change.action == "restore"
    row.revision = uuid4()
    return outcome, before, port_facts(row)


@router.post("/operations", response_model=Outcome)
def change_library(request: Request, source: Source, change: Change) -> Outcome:
    with Session(request.app.state.auth_engine) as db, db.begin():
        # Shared with membership, account and application admission writes, through audit commit.
        actor = context_actor(db, request, lock_access=True)
        require_role(db, actor, required_role(change.action))
        intent = change.model_dump(mode="json", exclude={"operation_id"})
        event = own_library_event(db, actor, change.operation_id)
        if event is not None:
            require_role(db, actor, required_role(event.library_change["intent"]["action"]))
            if event.library_change["intent"] != intent:
                raise Denied("intent_conflict", 409, actor)
            return Outcome.model_validate(event.library_change["outcome"])

        outcome, before, after = (apply_assignment(db, change) if isinstance(change, Assign)
                                  else apply_port_change(db, change))
        target = change.group_id if isinstance(change, Assign) else getattr(change, "id", outcome.id)
        db.add(SecurityEvent(
            at=now(), kind=AUDIT_KIND, actor_id=actor.user.id, subject_id=target,
            library_operation_id=change.operation_id,
            library_change={"scope": "library", "intent": intent, "before": before, "after": after,
                            "outcome": outcome.model_dump(mode="json")},
        ))
        if isinstance(change, Assign) and outcome.status == "applied":
            remaining_role = effective_library_role(db, actor.user.id)
            if remaining_role != LibraryRole.ADMINISTRATOR:
                # The caller can give up its own delegation. Acknowledge only acceptance of the
                # request; do not expose the protected outcome under the resulting authority.
                return Outcome(status="unknown")
        return outcome
