from typing import Annotated, Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, Body, Query, Request
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator
from sqlalchemy import func, select, true, tuple_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, aliased

from app.auth_models import ADMIN_GROUP_ID, AppGroup, LocalUser, SecurityEvent
from app.auth_routes import Confirmation, Denied, Source, context_actor
from app.auth_service import SignedIn, now
from app.form_factor_query import (
    Dimension, FamilyOptionsPage, FamilyReference, FormOptionsQuery, FormRowsQuery, form_options, form_rows,
)
from app.library_access import effective_library_role
from app.library_models import (
    ROLE_LEVEL, FormFactor, LibraryAssignment, LibraryRole, LocationType, Manufacturer, ModuleBayType, ModulePortType,
    MountFamily, PortType, duplicate_name_identifier, owned_name_identifier,
)
from app.mount_type_query import MountOptionsQuery, MountRowsQuery, mount_options, mount_rows
from app.port_type_query import (
    NAME_LIMIT, PAGE_SIZES, OptionsPage, OptionsQuery, RowsQuery, get_owned_definition, get_port_type,
    query_options, query_rows,
)
from app.transceiver_models import TransceiverDraft, TransceiverRevision, TransceiverTemplate
from app.transceiver_query import (
    DefinitionKind, RowsQuery as TransceiverRowsQuery, TransceiverDependenciesPage, TransceiverOptionsPage,
    TransceiverOptionsQuery, TransceiverPage, TransceiverUsesPage,
    latest_revisions, port_display_identifier, template_display_identifier, transceiver_dependency_page,
    transceiver_options, transceiver_rows, transceiver_use_page,
)
from app.transceivers import (
    CreateTransceiver, EditTransceiverMetadata, RevisionDocument, RevisionPage, RevisionReference,
    TemplateDocument, TransceiverChange,
    TransceiverOutcome, apply_transceiver_change, definition_in_use, draft_document,
    revision_document, revisions_for, template_summary,
)
from app.workspaces import CATALOG_AUDIT_KIND, PORT_TYPE_AUDIT_KIND, own_event

router = APIRouter(prefix="/auth/library")
AUDIT_KIND = "library_change"
PAGE_LIMIT = 100
MemberLabel = Annotated[str, StringConstraints(
    strip_whitespace=True, min_length=1, max_length=NAME_LIMIT, pattern=r"^[^\x00\r\n]+$",
)]


class NamedMetadata(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=NAME_LIMIT)]
    description: str | None = None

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


class CatalogMetadata(NamedMetadata):
    color: Annotated[str, StringConstraints(strip_whitespace=True, pattern=r"^#[0-9a-fA-F]{6}$")]

    @field_validator("color")
    @classmethod
    def normalize_color(cls, value: str) -> str:
        return value.upper()


class PortTypeInput(CatalogMetadata):
    medium: Literal["COPPER", "FIBER"]
    members: Annotated[list[MemberLabel], Field(min_length=1)]

    @field_validator("members")
    @classmethod
    def unique_members(cls, values: list[str]) -> list[str]:
        if len({value.casefold() for value in values}) != len(values):
            raise ValueError("Member designations must be unique")
        return values


class PortTypeDocument(PortTypeInput):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    active: bool
    revision: UUID
    cardinality: int


class PortTypePage(BaseModel):
    items: list[PortTypeDocument]
    total: int
    page: int
    size: int
    page_sizes: tuple[int, ...] = PAGE_SIZES
    has_any: bool
    duplicate_names: list[str]


class MountTypeDocument(CatalogMetadata):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    active: bool
    revision: UUID


class CatalogPageInfo(BaseModel):
    total: int
    page: int
    size: int
    page_sizes: tuple[int, ...] = PAGE_SIZES
    has_any: bool
    duplicate_names: list[str]


class MountTypePage(CatalogPageInfo):
    items: list[MountTypeDocument]


class MountFamilyDocument(NamedMetadata):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    active: bool
    revision: UUID


class FormFactorInput(NamedMetadata):
    mount_family_id: UUID | None = None
    width_mm: Dimension
    height_mm: Dimension


class FormFactorEditInput(FormFactorInput):
    mount_family_id: UUID | None


class FormFactorDocument(FormFactorInput):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    active: bool
    revision: UUID
    mount_family: FamilyReference | None


class MountFamilyPage(CatalogPageInfo):
    items: list[MountFamilyDocument]


class FormFactorPage(CatalogPageInfo):
    items: list[FormFactorDocument]


class LocationTypeDocument(MountTypeDocument):
    display_identifier: str | None


class LocationTypePage(CatalogPageInfo):
    items: list[LocationTypeDocument]


class FamilySelectorPage(BaseModel):
    items: list[FamilyReference]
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


class ManufacturerCreate(Confirmation):
    action: Literal["create"]
    data: NamedMetadata


class ManufacturerEdit(Target):
    action: Literal["edit"]
    data: NamedMetadata


ManufacturerChange = Annotated[ManufacturerCreate | ManufacturerEdit | Lifecycle, Body(discriminator="action")]


class Assign(Confirmation):
    action: Literal["assign"]
    group_id: UUID
    expected_revision: UUID | None
    role: LibraryRole | None


Change = Annotated[Create | Edit | Lifecycle | Assign, Body(discriminator="action")]


class MountCreate(Confirmation):
    action: Literal["create"]
    data: CatalogMetadata


class MountEdit(Target):
    action: Literal["edit"]
    data: CatalogMetadata


MountChange = Annotated[MountCreate | MountEdit | Lifecycle, Body(discriminator="action")]


class FamilyCreate(Confirmation):
    action: Literal["create"]
    data: NamedMetadata


class FamilyEdit(Target):
    action: Literal["edit"]
    data: NamedMetadata


class FormCreate(Confirmation):
    action: Literal["create"]
    data: FormFactorInput


class FormEdit(Target):
    action: Literal["edit"]
    data: FormFactorEditInput


FamilyChange = Annotated[FamilyCreate | FamilyEdit | Lifecycle, Body(discriminator="action")]
FormChange = Annotated[FormCreate | FormEdit | Lifecycle, Body(discriminator="action")]
MountCatalog = Literal["module-port-types", "module-bay-types"]
PhysicalCatalog = Literal["mount-families", "form-factors", "location-types", "manufacturers"]
TRANSCEIVER_CATALOG = "transceiver-templates"
MOUNT_MODELS: dict[MountCatalog, type[ModulePortType] | type[ModuleBayType]] = {
    "module-port-types": ModulePortType,
    "module-bay-types": ModuleBayType,
}


class Outcome(BaseModel):
    status: Literal[
        "applied", "unknown", "revision_conflict", "missing_target", "invalid_state", "protected_target",
        "family_in_use", "family_unavailable", "retired_operation", "definition_in_use",
    ]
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


@router.post("/port-types/query")
def list_port_types(request: Request, source: Source, query: RowsQuery) -> PortTypePage:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request, record_activity=False)
        require_role(db, actor)
        return port_type_page(db, query, workspace_id=None)


def port_type_page(db: Session, query: RowsQuery, *, workspace_id: UUID | None) -> PortTypePage:
    rows, total, page, has_any, duplicate_names = query_rows(db, query, workspace_id=workspace_id)
    return PortTypePage(items=[PortTypeDocument.model_validate(row) for row in rows],
                        total=total, page=page, size=query.size, has_any=has_any, duplicate_names=duplicate_names)


@router.post("/port-types/options")
def list_port_type_options(request: Request, source: Source, query: OptionsQuery) -> OptionsPage:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request, record_activity=False)
        require_role(db, actor)
        return query_options(db, query, workspace_id=None)


@router.get("/port-types/{port_type_id}")
def read_port_type(request: Request, source: Source, port_type_id: UUID) -> PortTypeDocument:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request, record_activity=False)
        require_role(db, actor)
        row = get_port_type(db, port_type_id, workspace_id=None)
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


def recorded_outcome(event: SecurityEvent) -> Outcome | TransceiverOutcome:
    outcome = event.library_change["outcome"]
    if event.library_change["intent"].get("catalog") == TRANSCEIVER_CATALOG:
        return TransceiverOutcome.model_validate(outcome)
    # These final rejections survive in immutable audit records from before g2_0016.
    if outcome["status"] in ("applicability_review_required", "applicability_unavailable"):
        return Outcome(status="retired_operation")
    return Outcome.model_validate(outcome)


@router.get("/operations/{operation_id}")
def read_outcome(request: Request, source: Source, operation_id: UUID) -> Outcome | TransceiverOutcome:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request, record_activity=False)
        require_role(db, actor, LibraryRole.OPERATOR)
        event = own_library_event(db, actor, operation_id)
        if event is None:
            return Outcome(status="unknown")
        require_role(db, actor, required_role(event.library_change["intent"]["action"]))
        return recorded_outcome(event)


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


def apply_port_change(db: Session, change: Create | Edit | Lifecycle, *,
                      workspace_id: UUID | None) -> tuple[Outcome, dict | None, dict | None]:
    if isinstance(change, Create):
        row = PortType(**change.data.model_dump(), id=uuid4(), active=True, revision=uuid4(), workspace_id=workspace_id)
        db.add(row)
        return Outcome(status="applied", id=row.id, action=change.action), None, port_facts(row)
    row = get_port_type(db, change.id, workspace_id=workspace_id, lock="update")
    if row is None:
        return Outcome(status="missing_target"), None, None
    before = port_facts(row)
    if row.revision != change.expected_revision:
        return Outcome(status="revision_conflict"), before, before
    if (change.action == "archive" and not row.active) or (change.action == "restore" and row.active):
        return Outcome(status="invalid_state"), before, before
    structural_edit = isinstance(change, Edit) and (
        row.medium != change.data.medium or row.members != change.data.members
    )
    if (change.action == "delete" or structural_edit) and definition_in_use(db, row):
        return Outcome(status="definition_in_use"), before, before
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
    return record_library_change(request, change)


def record_library_change(
    request: Request,
    change: Change | MountChange | FamilyChange | FormChange | ManufacturerChange | TransceiverChange,
    catalog: MountCatalog | PhysicalCatalog | Literal["transceiver-templates"] | None = None,
) -> Outcome | TransceiverOutcome:
    with Session(request.app.state.auth_engine) as db, db.begin():
        # Shared with membership, account and application admission writes, through audit commit.
        actor = context_actor(db, request, lock_access=True)
        require_role(db, actor, required_role(change.action))
        intent = change.model_dump(mode="json", exclude={"operation_id"})
        # Null contributes no manufacturer identity. Preserve the canonical
        # representation already recorded for these intentions at g2_0019.
        if isinstance(change, (CreateTransceiver, EditTransceiverMetadata)) and change.data.manufacturer_id is None:
            intent["data"].pop("manufacturer_id")
        if catalog is not None:
            intent["catalog"] = catalog
        event = own_library_event(db, actor, change.operation_id)
        if event is not None:
            require_role(db, actor, required_role(event.library_change["intent"]["action"]))
            if event.library_change["intent"] != intent:
                raise Denied("intent_conflict", 409, actor)
            return recorded_outcome(event)
        workspace_event = own_event(db, actor, change.operation_id)
        if workspace_event is not None and workspace_event.kind in (PORT_TYPE_AUDIT_KIND, CATALOG_AUDIT_KIND):
            raise Denied("intent_conflict", 409, actor)

        if isinstance(change, Assign):
            outcome, before, after = apply_assignment(db, change)
        elif catalog == "mount-families":
            outcome, before, after = apply_family_change(db, change)
        elif catalog == "form-factors":
            outcome, before, after = apply_form_change(db, change)
        elif catalog == "location-types":
            outcome, before, after = apply_location_type_change(db, change, workspace_id=None)
        elif catalog == "manufacturers":
            outcome, before, after = apply_manufacturer_change(db, change, workspace_id=None)
        elif catalog == TRANSCEIVER_CATALOG:
            outcome, before, after = apply_transceiver_change(db, change)
        elif catalog is not None:
            outcome, before, after = apply_mount_change(db, MOUNT_MODELS[catalog], change, workspace_id=None)
        else:
            outcome, before, after = apply_port_change(db, change, workspace_id=None)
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


def mount_facts(row: ModulePortType | ModuleBayType) -> dict:
    return MountTypeDocument.model_validate(row).model_dump(mode="json")


def apply_mount_change(
    db: Session, model: type[ModulePortType] | type[ModuleBayType], change: MountChange, *, workspace_id: UUID | None,
):
    if isinstance(change, MountCreate):
        row = model(**change.data.model_dump(), id=uuid4(), active=True, revision=uuid4(), workspace_id=workspace_id)
        db.add(row)
        return Outcome(status="applied", id=row.id, action=change.action), None, mount_facts(row)
    row = get_owned_definition(db, model, change.id, workspace_id=workspace_id, lock="update")
    if row is None:
        return Outcome(status="missing_target"), None, None
    before = mount_facts(row)
    if row.revision != change.expected_revision:
        return Outcome(status="revision_conflict"), before, before
    if (change.action == "archive" and not row.active) or (change.action == "restore" and row.active):
        return Outcome(status="invalid_state"), before, before
    outcome = Outcome(status="applied", id=row.id, action=change.action)
    if isinstance(change, MountEdit):
        row.name = change.data.name
        row.description = change.data.description
        row.color = change.data.color
    elif change.action == "delete":
        if isinstance(row, ModulePortType) and definition_in_use(db, row):
            return Outcome(status="definition_in_use"), before, before
        db.delete(row)
        return outcome, before, None
    else:
        row.active = change.action == "restore"
    row.revision = uuid4()
    return outcome, before, mount_facts(row)


def form_facts(row: FormFactor) -> dict:
    # Capture the dependency UUID and dimensions from the definition itself.
    return {
        **FormFactorInput.model_validate(row, from_attributes=True).model_dump(mode="json"),
        "id": str(row.id), "active": row.active, "revision": str(row.revision),
    }


def family_facts(row: MountFamily) -> dict:
    return MountFamilyDocument.model_validate(row).model_dump(mode="json")


def physical_change_conflict(
    row: MountFamily | FormFactor | LocationType | Manufacturer,
    change: FamilyEdit | FormEdit | MountEdit | ManufacturerEdit | Lifecycle,
) -> Outcome | None:
    if row.revision != change.expected_revision:
        return Outcome(status="revision_conflict")
    if (change.action == "archive" and not row.active) or (change.action == "restore" and row.active):
        return Outcome(status="invalid_state")
    return None


def location_type_facts(row: LocationType) -> dict:
    return {
        **CatalogMetadata.model_validate(row, from_attributes=True).model_dump(mode="json"),
        "id": str(row.id), "active": row.active, "revision": str(row.revision),
    }


def apply_location_type_change(db: Session, change: MountChange, *, workspace_id: UUID | None):
    if isinstance(change, MountCreate):
        row = LocationType(**change.data.model_dump(), id=uuid4(), active=True, revision=uuid4(), workspace_id=workspace_id)
        db.add(row)
        return Outcome(status="applied", id=row.id, action=change.action), None, location_type_facts(row)
    row = get_owned_definition(db, LocationType, change.id, workspace_id=workspace_id, lock="update")
    if row is None:
        return Outcome(status="missing_target"), None, None
    before = location_type_facts(row)
    if conflict := physical_change_conflict(row, change):
        return conflict, before, before
    outcome = Outcome(status="applied", id=row.id, action=change.action)
    if change.action == "delete":
        db.delete(row)
        return outcome, before, None
    if isinstance(change, MountEdit):
        for field, value in change.data.model_dump().items():
            setattr(row, field, value)
    else:
        row.active = change.action == "restore"
    row.revision = uuid4()
    return outcome, before, location_type_facts(row)


def apply_family_change(db: Session, change: FamilyChange):
    if isinstance(change, FamilyCreate):
        row = MountFamily(**change.data.model_dump(), id=uuid4(), active=True, revision=uuid4())
        db.add(row)
        return Outcome(status="applied", id=row.id, action=change.action), None, family_facts(row)
    row = db.get(MountFamily, change.id, with_for_update=True)
    if row is None:
        return Outcome(status="missing_target"), None, None
    before = family_facts(row)
    if conflict := physical_change_conflict(row, change):
        return conflict, before, before
    outcome = Outcome(status="applied", id=row.id, action=change.action)
    if change.action == "delete":
        if db.scalar(select(select(FormFactor.id).where(FormFactor.mount_family_id == row.id).exists())):
            return Outcome(status="family_in_use"), before, before
        db.delete(row)
        return outcome, before, None
    if isinstance(change, FamilyEdit):
        row.name = change.data.name
        row.description = change.data.description
    else:
        row.active = change.action == "restore"
    row.revision = uuid4()
    return outcome, before, family_facts(row)


class ManufacturerDocument(NamedMetadata):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    active: bool
    revision: UUID
    display_identifier: str | None = None


class ManufacturerPage(CatalogPageInfo):
    items: list[ManufacturerDocument]


def manufacturer_facts(row: Manufacturer) -> dict:
    return ManufacturerDocument.model_validate(row).model_dump(mode="json", exclude={"display_identifier"})


def apply_manufacturer_change(db: Session, change: ManufacturerChange, *, workspace_id: UUID | None):
    if isinstance(change, ManufacturerCreate):
        row = Manufacturer(**change.data.model_dump(), id=uuid4(), active=True, revision=uuid4(), workspace_id=workspace_id)
        db.add(row)
        return Outcome(status="applied", id=row.id, action=change.action), None, manufacturer_facts(row)
    row = get_owned_definition(db, Manufacturer, change.id, workspace_id=workspace_id, lock="update")
    if row is None:
        return Outcome(status="missing_target"), None, None
    before = manufacturer_facts(row)
    if conflict := physical_change_conflict(row, change):
        return conflict, before, before
    outcome = Outcome(status="applied", id=row.id, action=change.action)
    if change.action == "delete":
        if workspace_id is not None:
            db.delete(row)
            return outcome, before, None
        references = select(TransceiverTemplate.id).where(TransceiverTemplate.manufacturer_id == row.id)
        if db.scalar(select(references.exists())):
            return Outcome(status="definition_in_use"), before, before
        try:
            with db.begin_nested():
                db.delete(row)
                db.flush()
        except IntegrityError as error:
            if getattr(getattr(error.orig, "diag", None), "constraint_name", None) != "fk_transceiver_template_manufacturer":
                raise
            return Outcome(status="definition_in_use"), before, before
        return outcome, before, None
    if isinstance(change, ManufacturerEdit):
        row.name = change.data.name
        row.description = change.data.description
    else:
        row.active = change.action == "restore"
    row.revision = uuid4()
    return outcome, before, manufacturer_facts(row)


def apply_form_change(db: Session, change: FormChange):
    creating = isinstance(change, FormCreate)
    if creating:
        row = FormFactor(id=uuid4(), active=True, revision=uuid4())
        before = None
    else:
        row = db.get(FormFactor, change.id, with_for_update={"of": FormFactor})
        if row is None:
            return Outcome(status="missing_target"), None, None
        before = form_facts(row)
        if conflict := physical_change_conflict(row, change):
            return conflict, before, before
    outcome = Outcome(status="applied", id=row.id, action=change.action)
    if isinstance(change, (FormCreate, FormEdit)):
        family_id = change.data.mount_family_id
        if family_id is not None and family_id != row.mount_family_id:
            # Hold the same parent row lock as family lifecycle operations until commit.
            family = db.get(MountFamily, family_id, with_for_update=True)
            if family is None or not family.active:
                return Outcome(status="family_unavailable"), before, before
        row.name = change.data.name
        row.description = change.data.description
        row.mount_family_id = family_id
        row.width_mm = change.data.width_mm
        row.height_mm = change.data.height_mm
        if creating:
            db.add(row)
    elif change.action == "delete":
        db.delete(row)
        return outcome, before, None
    else:
        row.active = change.action == "restore"
    if not creating:
        row.revision = uuid4()
    return outcome, before, form_facts(row)


@router.post("/mount-families/query")
def list_mount_families(request: Request, source: Source, query: MountRowsQuery) -> MountFamilyPage:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request, record_activity=False)
        require_role(db, actor)
        rows, total, page, has_any, duplicate_names = mount_rows(db, MountFamily, query, workspace_id=None)
        return MountFamilyPage(items=[MountFamilyDocument.model_validate(row) for row in rows],
                               total=total, page=page, size=query.size, has_any=has_any, duplicate_names=duplicate_names)


@router.post("/mount-families/options")
def list_mount_family_options(request: Request, source: Source, query: MountOptionsQuery) -> OptionsPage:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request, record_activity=False)
        require_role(db, actor)
        return mount_options(db, MountFamily, query, workspace_id=None)


@router.get("/mount-families/selector")
def select_mount_family(
    request: Request, source: Source,
    q: Annotated[str, Query(max_length=NAME_LIMIT)] = "",
    cursor: Annotated[str | None, Query(max_length=NAME_LIMIT + 37)] = None,
) -> FamilySelectorPage:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request, record_activity=False)
        require_role(db, actor)
        statement = select(MountFamily).where(MountFamily.active)
        if q.strip() and "\x00" not in q:
            statement = statement.where(MountFamily.name.icontains(q.strip(), autoescape=True))
        elif "\x00" in q:
            raise Denied("invalid_request", 422, actor)
        if after := page_cursor(cursor, actor):
            if "\x00" in after[0]:
                raise Denied("invalid_request", 422, actor)
            statement = statement.where(tuple_(MountFamily.name, MountFamily.id) > after)
        size = PAGE_SIZES[0]
        rows = db.scalars(statement.order_by(MountFamily.name, MountFamily.id).limit(size + 1)).all()
        last = rows[size - 1] if len(rows) > size else None
        return FamilySelectorPage(items=[FamilyReference.model_validate(row) for row in rows[:size]],
                                  next_cursor=f"{last.id}:{last.name}" if last else None)


@router.get("/mount-families/{family_id}")
def read_mount_family(request: Request, source: Source, family_id: UUID) -> MountFamilyDocument:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request, record_activity=False)
        require_role(db, actor)
        row = db.get(MountFamily, family_id)
        if row is None:
            raise Denied("mount_family_missing", 404, actor)
        return MountFamilyDocument.model_validate(row)


@router.post("/mount-families/operations")
def change_mount_family(request: Request, source: Source, change: FamilyChange) -> Outcome:
    return record_library_change(request, change, "mount-families")


@router.post("/form-factors/query")
def list_form_factors(request: Request, source: Source, query: FormRowsQuery) -> FormFactorPage:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request, record_activity=False)
        require_role(db, actor)
        rows, total, page, has_any, duplicate_names = form_rows(db, query)
        return FormFactorPage(items=[FormFactorDocument.model_validate(row) for row in rows],
                              total=total, page=page, size=query.size, has_any=has_any, duplicate_names=duplicate_names)


@router.post("/form-factors/options")
def list_form_factor_options(request: Request, source: Source, query: FormOptionsQuery) -> FamilyOptionsPage | OptionsPage:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request, record_activity=False)
        require_role(db, actor)
        return form_options(db, query)


@router.get("/form-factors/{form_id}")
def read_form_factor(request: Request, source: Source, form_id: UUID) -> FormFactorDocument:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request, record_activity=False)
        require_role(db, actor)
        row = db.get(FormFactor, form_id)
        if row is None:
            raise Denied("form_factor_missing", 404, actor)
        return FormFactorDocument.model_validate(row)


@router.post("/form-factors/operations")
def change_form_factor(request: Request, source: Source, change: FormChange) -> Outcome:
    return record_library_change(request, change, "form-factors")


@router.post("/location-types/query")
def list_location_types(request: Request, source: Source, query: MountRowsQuery) -> LocationTypePage:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request, record_activity=False)
        require_role(db, actor)
        return location_type_page(db, query, workspace_id=None)


def location_type_page(db: Session, query: MountRowsQuery, *, workspace_id: UUID | None) -> LocationTypePage:
    rows, total, page, has_any, duplicates = mount_rows(db, LocationType, query, workspace_id=workspace_id)
    return LocationTypePage(items=[LocationTypeDocument.model_validate(row) for row in rows],
                            total=total, page=page, size=query.size, has_any=has_any, duplicate_names=duplicates)


@router.post("/location-types/options")
def list_location_options(request: Request, source: Source, query: MountOptionsQuery) -> OptionsPage:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request, record_activity=False)
        require_role(db, actor)
        return mount_options(db, LocationType, query, workspace_id=None)


@router.get("/location-types/{location_type_id}")
def read_location_type(request: Request, source: Source, location_type_id: UUID) -> LocationTypeDocument:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request, record_activity=False)
        require_role(db, actor)
        row = get_owned_definition(db, LocationType, location_type_id, workspace_id=None)
        if row is None:
            raise Denied("location_type_missing", 404, actor)
        return LocationTypeDocument.model_validate(row)


@router.post("/location-types/operations")
def change_location_type(request: Request, source: Source, change: MountChange) -> Outcome:
    return record_library_change(request, change, "location-types")


@router.post("/transceiver-templates/query")
def list_transceivers(request: Request, source: Source, query: TransceiverRowsQuery) -> TransceiverPage:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request, record_activity=False)
        require_role(db, actor)
        return transceiver_rows(db, query)


@router.post("/transceiver-templates/options")
def list_transceiver_options(request: Request, source: Source, query: TransceiverOptionsQuery) -> TransceiverOptionsPage:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request, record_activity=False)
        require_role(db, actor)
        return transceiver_options(db, query)


class TransceiverDefinition(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    name: str
    active: bool
    display_identifier: str | None


class TransceiverPortDefinition(TransceiverDefinition):
    medium: Literal["COPPER", "FIBER"]
    members: list[str]


class TransceiverSelectorPage(BaseModel):
    items: list[TransceiverPortDefinition | TransceiverDefinition]
    next_cursor: str | None


def transceiver_definition_query(model):
    if model is PortType:
        return select(model.id, model.name, model.active, model.medium, model.members,
                      port_display_identifier().label("display_identifier")).where(model.workspace_id.is_(None))
    return select(model.id, model.name, model.active,
                  owned_name_identifier(model.__table__).label("display_identifier")).where(model.workspace_id.is_(None))


def library_selector_page(db: Session, actor: SignedIn, model, q: str, cursor: str | None) -> TransceiverSelectorPage:
    after = page_cursor(cursor, actor)
    if "\x00" in q or (after and "\x00" in after[0]):
        raise Denied("invalid_request", 422, actor)
    statement = transceiver_definition_query(model).where(model.active)
    if term := q.strip():
        statement = statement.where(model.name.icontains(term, autoescape=True))
    if after:
        statement = statement.where(tuple_(model.name, model.id) > after)
    size = PAGE_SIZES[0]
    rows = db.execute(statement.order_by(model.name, model.id).limit(size + 1)).all()
    last = rows[size - 1] if len(rows) > size else None
    document = TransceiverPortDefinition if model is PortType else TransceiverDefinition
    return TransceiverSelectorPage(items=[document.model_validate(row) for row in rows[:size]],
                                   next_cursor=f"{last.id}:{last.name}" if last else None)


@router.get("/transceiver-templates/selectors/{kind}")
def select_transceiver_definition(
    request: Request, source: Source, kind: Literal["port-types", "module-port-types"],
    q: Annotated[str, Query(max_length=NAME_LIMIT)] = "",
    cursor: Annotated[str | None, Query(max_length=NAME_LIMIT + 37)] = None,
) -> TransceiverSelectorPage:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request, record_activity=False)
        require_role(db, actor)
        model = PortType if kind == "port-types" else ModulePortType
        return library_selector_page(db, actor, model, q, cursor)


class TransceiverDefinitions(BaseModel):
    mounts: dict[UUID, TransceiverDefinition] = Field(default_factory=dict)
    ports: dict[UUID, TransceiverPortDefinition] = Field(default_factory=dict)


class TransceiverDetails(TemplateDocument):
    current: RevisionDocument | None
    definitions: TransceiverDefinitions
    manufacturer: TransceiverDefinition | None
    duplicate_name: bool
    display_identifier: str | None


class TransceiverRevisionDetails(RevisionDocument):
    definitions: TransceiverDefinitions


def transceiver_definition_snapshot(model, revision, column):
    definitions = transceiver_definition_query(model).where(
        model.id.in_((getattr(revision, column), getattr(TransceiverDraft, column))),
    ).correlate(revision, TransceiverDraft).subquery()
    return select(func.json_agg(definitions.table_valued())).scalar_subquery()


@router.get("/transceiver-templates/{template_id}")
def read_transceiver(request: Request, source: Source, template_id: UUID) -> TransceiverDetails:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request, record_activity=False)
        require_role(db, actor)
        latest = latest_revisions()
        revision = aliased(TransceiverRevision, latest)
        # Read all construction facts and labels from one statement snapshot. A
        # locking join that waits can return an old child with a locked parent;
        # subsequent READ COMMITTED statements would then see different facts.
        row = db.execute(
            select(TransceiverTemplate, revision, TransceiverDraft, Manufacturer,
                   duplicate_name_identifier(TransceiverTemplate.__table__).is_not(None),
                   template_display_identifier(),
                   transceiver_definition_snapshot(PortType, revision, "port_type_id"),
                   transceiver_definition_snapshot(ModulePortType, revision, "module_port_type_id"))
            .select_from(TransceiverTemplate)
            .outerjoin(latest, true()).outerjoin(TransceiverDraft, TransceiverDraft.template_id == TransceiverTemplate.id)
            .outerjoin(Manufacturer, (Manufacturer.id == TransceiverTemplate.manufacturer_id)
                       & Manufacturer.workspace_id.is_(None))
            .where(TransceiverTemplate.id == template_id),
        ).one_or_none()
        if row is None:
            raise Denied("transceiver_template_missing", 404, actor)
        template, current_row, draft_row, manufacturer, duplicate, identifier, ports, mounts = row
        definitions = TransceiverDefinitions(
            ports={item["id"]: item for item in ports or ()},
            mounts={item["id"]: item for item in mounts or ()},
        )
        current = revision_document(current_row, definitions.ports[current_row.port_type_id]) if current_row else None
        draft = None
        if draft_row:
            port = definitions.ports[draft_row.port_type_id] if draft_row.port_type_id else None
            draft = draft_document(draft_row, port)
        return TransceiverDetails(**template_summary(template, current.id if current else None).model_dump(),
                                  duplicate_name=duplicate, display_identifier=identifier,
                                  current=current, draft=draft, definitions=definitions,
                                  manufacturer=TransceiverDefinition.model_validate(manufacturer) if manufacturer else None)


@router.get("/transceiver-templates/{template_id}/revisions")
def list_transceiver_revisions(
    request: Request, source: Source, template_id: UUID, cursor: Annotated[int | None, Query(gt=0)] = None,
) -> RevisionPage:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request, record_activity=False)
        require_role(db, actor)
        if db.get(TransceiverTemplate, template_id, with_for_update={"read": True}) is None:
            raise Denied("transceiver_template_missing", 404, actor)
        query = revisions_for(template_id).with_only_columns(TransceiverRevision.id, TransceiverRevision.number)
        if cursor is not None:
            query = query.where(TransceiverRevision.number < cursor)
        size = PAGE_SIZES[0]
        rows = db.execute(query.limit(size + 1)).all()
        return RevisionPage(items=[RevisionReference.model_validate(row) for row in rows[:size]],
                            next_cursor=rows[size - 1].number if len(rows) > size else None)


@router.get("/transceiver-templates/{template_id}/revisions/{revision_id}")
def read_transceiver_revision(
    request: Request, source: Source, template_id: UUID, revision_id: UUID,
) -> TransceiverRevisionDetails:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request, record_activity=False)
        require_role(db, actor)
        # Keep the aggregate present while reading its immutable construction and labels.
        if db.get(TransceiverTemplate, template_id, with_for_update={"read": True}) is None:
            raise Denied("transceiver_revision_missing", 404, actor)
        revision = db.get(TransceiverRevision, revision_id)
        if revision is None or revision.template_id != template_id:
            raise Denied("transceiver_revision_missing", 404, actor)
        port = TransceiverPortDefinition.model_validate(db.execute(
            transceiver_definition_query(PortType).where(PortType.id == revision.port_type_id),
        ).one())
        mount = TransceiverDefinition.model_validate(db.execute(
            transceiver_definition_query(ModulePortType).where(ModulePortType.id == revision.module_port_type_id),
        ).one())
        document = revision_document(revision, port)
        return TransceiverRevisionDetails(**document.model_dump(), definitions=TransceiverDefinitions(
            ports={port.id: port}, mounts={mount.id: mount},
        ))


@router.post("/transceiver-templates/operations")
def change_transceiver(request: Request, source: Source, change: TransceiverChange) -> TransceiverOutcome:
    return record_library_change(request, change, TRANSCEIVER_CATALOG)


ReferenceCursor = Annotated[str | None, Query(max_length=38)]


def construction_cursor(cursor: str | None, actor: SignedIn) -> tuple[bool, UUID] | None:
    if cursor is None:
        return None
    try:
        source, identifier = cursor.split(":", 1)
        if source in ("0", "1"):
            return source == "1", UUID(identifier)
    except ValueError:
        pass
    raise Denied("invalid_request", 422, actor)


@router.get("/transceiver-templates/{template_id}/dependencies")
def read_transceiver_dependencies(
    request: Request, source: Source, template_id: UUID, cursor: ReferenceCursor = None,
) -> TransceiverDependenciesPage:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request, record_activity=False)
        require_role(db, actor)
        if db.get(TransceiverTemplate, template_id, with_for_update={"read": True}) is None:
            raise Denied("transceiver_template_missing", 404, actor)
        return transceiver_dependency_page(db, template_id, construction_cursor(cursor, actor))


@router.post("/manufacturers/query")
def list_manufacturers(request: Request, source: Source, query: MountRowsQuery) -> ManufacturerPage:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request, record_activity=False)
        require_role(db, actor)
        return manufacturer_page(db, query, workspace_id=None)


def manufacturer_page(db: Session, query: MountRowsQuery, *, workspace_id: UUID | None) -> ManufacturerPage:
    rows, total, page, has_any, duplicate_names = mount_rows(db, Manufacturer, query, workspace_id=workspace_id)
    return ManufacturerPage(items=[ManufacturerDocument.model_validate(row) for row in rows],
                            total=total, page=page, size=query.size, has_any=has_any, duplicate_names=duplicate_names)


@router.post("/manufacturers/options")
def list_manufacturer_options(request: Request, source: Source, query: MountOptionsQuery) -> OptionsPage:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request, record_activity=False)
        require_role(db, actor)
        return mount_options(db, Manufacturer, query, workspace_id=None)


@router.get("/manufacturers/selector")
def select_manufacturer(
    request: Request, source: Source,
    q: Annotated[str, Query(max_length=NAME_LIMIT)] = "",
    cursor: Annotated[str | None, Query(max_length=NAME_LIMIT + 37)] = None,
) -> TransceiverSelectorPage:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request, record_activity=False)
        require_role(db, actor)
        return library_selector_page(db, actor, Manufacturer, q, cursor)


@router.get("/manufacturers/{manufacturer_id}")
def read_manufacturer(request: Request, source: Source, manufacturer_id: UUID) -> ManufacturerDocument:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request, record_activity=False)
        require_role(db, actor)
        row = get_owned_definition(db, Manufacturer, manufacturer_id, workspace_id=None)
        if row is None:
            raise Denied("record_missing", 404, actor)
        return ManufacturerDocument.model_validate(row)


@router.post("/manufacturers/operations")
def change_manufacturer(request: Request, source: Source, change: ManufacturerChange) -> Outcome:
    return record_library_change(request, change, "manufacturers")


class ManufacturerUse(BaseModel):
    id: UUID
    name: str
    model: str | None
    active: bool
    duplicate_name: bool
    display_identifier: str | None


class ManufacturerUsesPage(BaseModel):
    items: list[ManufacturerUse]
    next_cursor: UUID | None


@router.get("/manufacturers/{manufacturer_id}/transceiver-uses")
def read_manufacturer_uses(
    request: Request, source: Source, manufacturer_id: UUID, cursor: UUID | None = None,
) -> ManufacturerUsesPage:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request, record_activity=False)
        require_role(db, actor)
        if get_owned_definition(db, Manufacturer, manufacturer_id, workspace_id=None, lock="key_share") is None:
            raise Denied("record_missing", 404, actor)
        template = TransceiverTemplate
        statement = select(template.id, template.name, template.model, template.active,
                           duplicate_name_identifier(template.__table__).is_not(None).label("duplicate_name"),
                           template_display_identifier().label("display_identifier")
                           ).where(template.manufacturer_id == manufacturer_id)
        if cursor:
            statement = statement.where(template.id > cursor)
        size = PAGE_SIZES[0]
        rows = db.execute(statement.order_by(template.id).limit(size + 1)).all()
        return ManufacturerUsesPage(items=[ManufacturerUse.model_validate(row._mapping) for row in rows[:size]],
                                    next_cursor=rows[size - 1].id if len(rows) > size else None)


@router.get("/{kind}/{definition_id}/transceiver-uses")
def read_definition_transceivers(
    request: Request, source: Source, kind: DefinitionKind, definition_id: UUID, cursor: ReferenceCursor = None,
) -> TransceiverUsesPage:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request, record_activity=False)
        require_role(db, actor)
        if kind == "port-types":
            definition = get_port_type(db, definition_id, workspace_id=None, lock="key_share")
        else:
            definition = get_owned_definition(db, ModulePortType, definition_id, workspace_id=None, lock="key_share")
        if definition is None:
            raise Denied("record_missing", 404, actor)
        return transceiver_use_page(db, kind, definition_id, construction_cursor(cursor, actor))


@router.post("/{catalog}/query")
def list_mount_types(request: Request, source: Source, catalog: MountCatalog, query: MountRowsQuery) -> MountTypePage:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request, record_activity=False)
        require_role(db, actor)
        return mount_type_page(db, MOUNT_MODELS[catalog], query, workspace_id=None)


def mount_type_page(db: Session, model: type[ModulePortType] | type[ModuleBayType], query: MountRowsQuery, *,
                    workspace_id: UUID | None) -> MountTypePage:
    rows, total, page, has_any, duplicate_names = mount_rows(db, model, query, workspace_id=workspace_id)
    return MountTypePage(items=[MountTypeDocument.model_validate(row) for row in rows],
                         total=total, page=page, size=query.size, has_any=has_any, duplicate_names=duplicate_names)


@router.post("/{catalog}/options")
def list_mount_type_options(request: Request, source: Source, catalog: MountCatalog,
                            query: MountOptionsQuery) -> OptionsPage:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request, record_activity=False)
        require_role(db, actor)
        return mount_options(db, MOUNT_MODELS[catalog], query, workspace_id=None)


@router.get("/{catalog}/{mount_type_id}")
def read_mount_type(request: Request, source: Source, catalog: MountCatalog, mount_type_id: UUID) -> MountTypeDocument:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request, record_activity=False)
        require_role(db, actor)
        row = get_owned_definition(db, MOUNT_MODELS[catalog], mount_type_id, workspace_id=None)
        if row is None:
            raise Denied("mount_type_missing", 404, actor)
        return MountTypeDocument.model_validate(row)


@router.post("/{catalog}/operations", response_model=Outcome)
def change_mount_type(request: Request, source: Source, catalog: MountCatalog, change: MountChange) -> Outcome:
    return record_library_change(request, change, catalog)
