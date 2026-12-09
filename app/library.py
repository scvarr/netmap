from typing import Annotated, Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, Body, Query, Request
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator, model_validator
from sqlalchemy import func, select, tuple_
from sqlalchemy.orm import Session

from app.auth_models import ADMIN_GROUP_ID, AppGroup, LocalUser, SecurityEvent
from app.auth_routes import Confirmation, Denied, Source, context_actor
from app.auth_service import SignedIn, now
from app.cable_applicability import (
    ApplicabilityCatalog, ApplicabilityPage, ApplicabilityQuery, ApplicabilityTarget,
    applicability_page, assigned_ids, insert_assignments, lock_definitions, relation_facts,
    remove_assignments, revise_related,
)
from app.cable_type_query import CableOptionsQuery, CableRowsQuery, cable_options, cable_rows
from app.form_factor_query import (
    Dimension, FamilyOptionsPage, FamilyReference, FormOptionsQuery, FormRowsQuery, form_options, form_rows,
)
from app.library_access import effective_library_role
from app.library_models import (
    ROLE_LEVEL, CableType, FormFactor, LibraryAssignment, LibraryRole, LocationType, ModuleBayType, ModulePortType,
    MountFamily, PortType,
)
from app.mount_type_query import MountOptionsQuery, MountRowsQuery, mount_options, mount_rows
from app.port_type_query import NAME_LIMIT, PAGE_SIZES, OptionsPage, OptionsQuery, RowsQuery, query_options, query_rows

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


class CableTypeInput(CatalogMetadata):
    medium: Literal["COPPER", "FIBER"]
    fiber_type: Literal["SM", "MM"] | None = None

    @model_validator(mode="after")
    def validate_optical_mode(self):
        if self.medium == "COPPER" and self.fiber_type is not None:
            raise ValueError("Copper cables cannot have an optical mode")
        return self


class CableTypeDocument(CableTypeInput):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    active: bool
    revision: UUID
    display_identifier: str | None


class LocationTypePage(CatalogPageInfo):
    items: list[LocationTypeDocument]


class CableTypePage(CatalogPageInfo):
    items: list[CableTypeDocument]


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


class ApplicabilityConfirmation(Confirmation):
    applicability: list[ApplicabilityTarget] | None = None

    @field_validator("applicability")
    @classmethod
    def unique_targets(cls, values: list[ApplicabilityTarget] | None):
        if values is not None and len({value.id for value in values}) != len(values):
            raise ValueError("Applicability targets must be unique")
        return values


class Create(ApplicabilityConfirmation):
    action: Literal["create"]
    data: PortTypeInput


class Target(Confirmation):
    id: UUID
    expected_revision: UUID


class Edit(Target, ApplicabilityConfirmation):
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


class CableCreate(ApplicabilityConfirmation):
    action: Literal["create"]
    data: CableTypeInput


class CableEdit(Target, ApplicabilityConfirmation):
    action: Literal["edit"]
    data: CableTypeInput


FamilyChange = Annotated[FamilyCreate | FamilyEdit | Lifecycle, Body(discriminator="action")]
FormChange = Annotated[FormCreate | FormEdit | Lifecycle, Body(discriminator="action")]
CableChange = Annotated[CableCreate | CableEdit | Lifecycle, Body(discriminator="action")]
MountCatalog = Literal["module-port-types", "module-bay-types"]
PhysicalCatalog = Literal["mount-families", "form-factors", "location-types", "cable-types"]
MOUNT_MODELS: dict[MountCatalog, type[ModulePortType] | type[ModuleBayType]] = {
    "module-port-types": ModulePortType,
    "module-bay-types": ModuleBayType,
}


class Outcome(BaseModel):
    status: Literal[
        "applied", "unknown", "revision_conflict", "missing_target", "invalid_state", "protected_target",
        "family_in_use", "family_unavailable", "applicability_review_required", "applicability_unavailable",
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
        rows, total, page, has_any, duplicate_names = query_rows(db, query)
        return PortTypePage(items=[PortTypeDocument.model_validate(row) for row in rows],
                            total=total, page=page, size=query.size, has_any=has_any, duplicate_names=duplicate_names)


@router.post("/port-types/options")
def list_port_type_options(request: Request, source: Source, query: OptionsQuery) -> OptionsPage:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request, record_activity=False)
        require_role(db, actor)
        return query_options(db, query)


@router.get("/port-types/{port_type_id}")
def read_port_type(request: Request, source: Source, port_type_id: UUID) -> PortTypeDocument:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request, record_activity=False)
        require_role(db, actor)
        row = db.get(PortType, port_type_id)
        if row is None:
            raise Denied("port_type_missing", 404, actor)
        return PortTypeDocument.model_validate(row)


@router.post("/{catalog}/applicability/query")
def read_applicability(request: Request, source: Source, catalog: ApplicabilityCatalog,
                       query: ApplicabilityQuery) -> ApplicabilityPage:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request, record_activity=False)
        require_role(db, actor)
        model = PortType if catalog == "port-types" else CableType
        revision = None
        if query.view == "assigned":
            revision = db.scalar(select(model.revision).where(model.id == query.source_id))
            if revision is None:
                raise Denied("port_type_missing" if model is PortType else "cable_type_missing", 404, actor)
        page = applicability_page(db, model, query, page_cursor(query.cursor, actor))
        page.source_revision = revision
        return page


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


def apply_applicable_type_change(
    db: Session, model: type[PortType] | type[CableType], change: Create | Edit | CableCreate | CableEdit | Lifecycle,
):
    creating = isinstance(change, (Create, CableCreate))
    data = change.data.model_dump() if isinstance(change, ApplicabilityConfirmation) else None
    selection = change.applicability if isinstance(change, ApplicabilityConfirmation) else None
    proposed = {target.id: target.revision for target in selection} if selection is not None else {}
    identity = uuid4() if creating else change.id
    current = assigned_ids(db, model, identity) if not creating and change.action in ("edit", "delete") else set()
    touched = current | proposed.keys() if selection is not None or change.action == "delete" else set()
    existing, targets = lock_definitions(db, model, None if creating else identity, touched)
    if not creating and existing is None:
        return Outcome(status="missing_target"), None, None, None
    facts = port_facts if model is PortType else location_or_cable_facts
    before = facts(existing) if existing else None
    if existing is not None:
        if conflict := physical_change_conflict(existing, change):
            return conflict, before, before, None
        if change.action in ("edit", "delete") and assigned_ids(db, model, identity) != current:
            return Outcome(status="revision_conflict"), before, before, None
    structural = existing is not None and data is not None and any(
        getattr(existing, key) != data[key] for key in ("medium", "members", "fiber_type") if key in data
    )
    if structural and current and selection is None:
        return Outcome(status="applicability_review_required"), before, before, None
    desired = set(proposed) if selection is not None or change.action == "delete" else current
    added, removed = desired - current, current - desired
    for peer_id in proposed:
        peer = targets.get(peer_id)
        if peer is None or peer.revision != proposed[peer_id]:
            return Outcome(status="revision_conflict"), before, before, None
        if peer.medium != data["medium"] or (peer_id in added and (not peer.active or (existing and not existing.active))):
            return Outcome(status="applicability_unavailable"), before, before, None

    # Remove old-medium edges before flushing the new structure. The database checks
    # the new edges against both endpoints after the definition has been flushed.
    remove_assignments(db, model, identity, removed)
    revisions = revise_related(targets, added | removed)
    row = existing if existing is not None else model(id=identity, active=True)
    if change.action == "delete":
        db.delete(row)
        after = None
    else:
        if data is not None:
            for field, value in data.items():
                setattr(row, field, value)
        else:
            row.active = change.action == "restore"
        row.revision = uuid4()
        if creating:
            db.add(row)
        if added:
            db.flush()
            insert_assignments(db, model, identity, added)
        after = facts(row)
    audit = None
    if added or removed:
        audit = {
            "added": relation_facts(model, identity, added),
            "removed": relation_facts(model, identity, removed),
            "opposite_revisions": revisions,
        }
    return Outcome(status="applied", id=identity, action=change.action), before, after, audit


@router.post("/operations", response_model=Outcome)
def change_library(request: Request, source: Source, change: Change) -> Outcome:
    return record_library_change(request, change)


def record_library_change(
    request: Request,
    change: Change | MountChange | FamilyChange | FormChange | CableChange,
    catalog: MountCatalog | PhysicalCatalog | None = None,
) -> Outcome:
    with Session(request.app.state.auth_engine) as db, db.begin():
        # Shared with membership, account and application admission writes, through audit commit.
        actor = context_actor(db, request, lock_access=True)
        require_role(db, actor, required_role(change.action))
        intent = change.model_dump(mode="json", exclude={"operation_id"})
        if isinstance(change, ApplicabilityConfirmation) and change.applicability is None:
            intent.pop("applicability")
        if catalog is not None:
            intent["catalog"] = catalog
        event = own_library_event(db, actor, change.operation_id)
        if event is not None:
            require_role(db, actor, required_role(event.library_change["intent"]["action"]))
            if event.library_change["intent"] != intent:
                raise Denied("intent_conflict", 409, actor)
            return Outcome.model_validate(event.library_change["outcome"])

        applicability = None
        if isinstance(change, Assign):
            outcome, before, after = apply_assignment(db, change)
        elif catalog == "mount-families":
            outcome, before, after = apply_family_change(db, change)
        elif catalog == "form-factors":
            outcome, before, after = apply_form_change(db, change)
        elif catalog == "location-types":
            outcome, before, after = apply_location_type_change(db, change)
        elif catalog == "cable-types":
            outcome, before, after, applicability = apply_applicable_type_change(db, CableType, change)
        elif catalog is not None:
            outcome, before, after = apply_mount_change(db, MOUNT_MODELS[catalog], change)
        else:
            outcome, before, after, applicability = apply_applicable_type_change(db, PortType, change)
        target = change.group_id if isinstance(change, Assign) else getattr(change, "id", outcome.id)
        db.add(SecurityEvent(
            at=now(), kind=AUDIT_KIND, actor_id=actor.user.id, subject_id=target,
            library_operation_id=change.operation_id,
            library_change={"scope": "library", "intent": intent, "before": before, "after": after,
                            "outcome": outcome.model_dump(mode="json"),
                            **({"applicability": applicability} if applicability else {})},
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


def apply_mount_change(db: Session, model: type[ModulePortType] | type[ModuleBayType], change: MountChange):
    if isinstance(change, MountCreate):
        row = model(**change.data.model_dump(), id=uuid4(), active=True, revision=uuid4())
        db.add(row)
        return Outcome(status="applied", id=row.id, action=change.action), None, mount_facts(row)
    row = db.get(model, change.id)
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
    row: MountFamily | FormFactor | LocationType | PortType | CableType,
    change: FamilyEdit | FormEdit | MountEdit | Edit | CableEdit | Lifecycle,
) -> Outcome | None:
    if row.revision != change.expected_revision:
        return Outcome(status="revision_conflict")
    if (change.action == "archive" and not row.active) or (change.action == "restore" and row.active):
        return Outcome(status="invalid_state")
    return None


def location_or_cable_facts(row: LocationType | CableType) -> dict:
    fields = CableTypeInput if isinstance(row, CableType) else CatalogMetadata
    return {
        **fields.model_validate(row, from_attributes=True).model_dump(mode="json"),
        "id": str(row.id), "active": row.active, "revision": str(row.revision),
    }


def apply_location_type_change(db: Session, change: MountChange):
    if isinstance(change, MountCreate):
        row = LocationType(**change.data.model_dump(), id=uuid4(), active=True, revision=uuid4())
        db.add(row)
        return Outcome(status="applied", id=row.id, action=change.action), None, location_or_cable_facts(row)
    row = db.get(LocationType, change.id, with_for_update=True)
    if row is None:
        return Outcome(status="missing_target"), None, None
    before = location_or_cable_facts(row)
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
    return outcome, before, location_or_cable_facts(row)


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
        rows, total, page, has_any, duplicate_names = mount_rows(db, MountFamily, query)
        return MountFamilyPage(items=[MountFamilyDocument.model_validate(row) for row in rows],
                               total=total, page=page, size=query.size, has_any=has_any, duplicate_names=duplicate_names)


@router.post("/mount-families/options")
def list_mount_family_options(request: Request, source: Source, query: MountOptionsQuery) -> OptionsPage:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request, record_activity=False)
        require_role(db, actor)
        return mount_options(db, MountFamily, query)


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
        rows, total, page, has_any, duplicates = mount_rows(db, LocationType, query)
        return LocationTypePage(items=[LocationTypeDocument.model_validate(row) for row in rows],
                                total=total, page=page, size=query.size, has_any=has_any, duplicate_names=duplicates)


@router.post("/location-types/options")
def list_location_options(request: Request, source: Source, query: MountOptionsQuery) -> OptionsPage:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request, record_activity=False)
        require_role(db, actor)
        return mount_options(db, LocationType, query)


@router.get("/location-types/{location_type_id}")
def read_location_type(request: Request, source: Source, location_type_id: UUID) -> LocationTypeDocument:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request, record_activity=False)
        require_role(db, actor)
        row = db.get(LocationType, location_type_id)
        if row is None:
            raise Denied("location_type_missing", 404, actor)
        return LocationTypeDocument.model_validate(row)


@router.post("/location-types/operations")
def change_location_type(request: Request, source: Source, change: MountChange) -> Outcome:
    return record_library_change(request, change, "location-types")


@router.post("/cable-types/query")
def list_cable_types(request: Request, source: Source, query: CableRowsQuery) -> CableTypePage:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request, record_activity=False)
        require_role(db, actor)
        rows, total, page, has_any, duplicates = cable_rows(db, query)
        return CableTypePage(items=[CableTypeDocument.model_validate(row) for row in rows],
                             total=total, page=page, size=query.size, has_any=has_any, duplicate_names=duplicates)


@router.post("/cable-types/options")
def list_cable_options(request: Request, source: Source, query: CableOptionsQuery) -> OptionsPage:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request, record_activity=False)
        require_role(db, actor)
        return cable_options(db, query)


@router.get("/cable-types/{cable_type_id}")
def read_cable_type(request: Request, source: Source, cable_type_id: UUID) -> CableTypeDocument:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request, record_activity=False)
        require_role(db, actor)
        row = db.get(CableType, cable_type_id)
        if row is None:
            raise Denied("cable_type_missing", 404, actor)
        return CableTypeDocument.model_validate(row)


@router.post("/cable-types/operations")
def change_cable_type(request: Request, source: Source, change: CableChange) -> Outcome:
    return record_library_change(request, change, "cable-types")


@router.post("/{catalog}/query")
def list_mount_types(request: Request, source: Source, catalog: MountCatalog, query: MountRowsQuery) -> MountTypePage:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request, record_activity=False)
        require_role(db, actor)
        rows, total, page, has_any, duplicate_names = mount_rows(db, MOUNT_MODELS[catalog], query)
        return MountTypePage(items=[MountTypeDocument.model_validate(row) for row in rows],
                             total=total, page=page, size=query.size, has_any=has_any, duplicate_names=duplicate_names)


@router.post("/{catalog}/options")
def list_mount_type_options(request: Request, source: Source, catalog: MountCatalog,
                            query: MountOptionsQuery) -> OptionsPage:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request, record_activity=False)
        require_role(db, actor)
        return mount_options(db, MOUNT_MODELS[catalog], query)


@router.get("/{catalog}/{mount_type_id}")
def read_mount_type(request: Request, source: Source, catalog: MountCatalog, mount_type_id: UUID) -> MountTypeDocument:
    with Session(request.app.state.auth_engine) as db, db.begin():
        actor = context_actor(db, request, record_activity=False)
        require_role(db, actor)
        row = db.get(MOUNT_MODELS[catalog], mount_type_id)
        if row is None:
            raise Denied("mount_type_missing", 404, actor)
        return MountTypeDocument.model_validate(row)


@router.post("/{catalog}/operations", response_model=Outcome)
def change_mount_type(request: Request, source: Source, catalog: MountCatalog, change: MountChange) -> Outcome:
    return record_library_change(request, change, catalog)
