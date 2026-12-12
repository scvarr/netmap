from typing import Annotated, Literal, Protocol
from uuid import UUID, uuid4

from fastapi import Body
from pydantic import AfterValidator, BaseModel, ConfigDict, Field, FiniteFloat, StringConstraints
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.auth_routes import Confirmation
from app.library_models import Manufacturer, ModulePortType, PortType
from app.port_type_query import NAME_LIMIT, get_owned_definition, get_port_type
from app.transceiver_models import TransceiverDraft, TransceiverRevision, TransceiverTemplate

CONNECTION_POINT = "CONNECTION_POINT"
FIRST_GENERATION = 1
FIRST_REVISION = 1


def reject_nul(value: str) -> str:
    if "\x00" in value:
        raise ValueError("NUL is not allowed")
    return value


SafeText = Annotated[str, AfterValidator(reject_nul)]
PositiveFinite = Annotated[FiniteFloat, Field(gt=0, strict=True)]
Generation = Annotated[int, Field(ge=FIRST_GENERATION, strict=True)]


class TransceiverMetadata(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=NAME_LIMIT),
                    AfterValidator(reject_nul)]
    model: Annotated[str, StringConstraints(max_length=NAME_LIMIT), AfterValidator(reject_nul)] | None = None
    description: SafeText | None = None
    manufacturer_id: UUID | None = None


class TransceiverConstructionInput(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    module_port_type_id: UUID | None = None
    port_type_id: UUID | None = None
    fiber_type: Literal["SM", "MM"] | None = None
    speed_mbps: PositiveFinite | None = None
    reach_m: PositiveFinite | None = None
    tx_wavelength_nm: PositiveFinite | None = None
    rx_wavelength_nm: PositiveFinite | None = None
    notes: SafeText | None = None


class EndpointDocument(BaseModel):
    id: UUID
    kind: Literal["CONNECTION_POINT"] = CONNECTION_POINT
    medium: Literal["COPPER", "FIBER"]
    cardinality: int
    members: list[str]


class ConstructionDocument(TransceiverConstructionInput):
    endpoint: EndpointDocument | None


class DraftDocument(BaseModel):
    id: UUID
    source_revision_id: UUID | None
    generation: int
    check_id: UUID | None
    construction: ConstructionDocument


class RevisionReference(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    number: int


class RevisionDocument(RevisionReference):
    template_id: UUID
    construction: ConstructionDocument


class TemplateSummary(TransceiverMetadata):
    id: UUID
    metadata_revision: UUID
    current_revision_id: UUID | None
    active: bool
    lifecycle_revision: UUID


class TemplateDocument(TemplateSummary):
    draft: DraftDocument | None


class RevisionPage(BaseModel):
    items: list[RevisionReference]
    next_cursor: int | None


class CreateTransceiver(Confirmation):
    action: Literal["create"]
    data: TransceiverMetadata


class TransceiverTarget(Confirmation):
    id: UUID
    expected_lifecycle_revision: UUID


class EditTransceiverMetadata(TransceiverTarget):
    action: Literal["edit_metadata"]
    expected_revision: UUID
    data: TransceiverMetadata


class OpenTransceiverDraft(TransceiverTarget):
    action: Literal["open_draft"]
    expected_revision: UUID


class DraftTarget(TransceiverTarget):
    draft_id: UUID
    expected_generation: Generation


class SaveTransceiverDraft(DraftTarget):
    action: Literal["save_draft"]
    data: TransceiverConstructionInput


class CheckTransceiverDraft(DraftTarget):
    action: Literal["check_draft"]


class PublishTransceiverDraft(DraftTarget):
    action: Literal["publish"]
    check_id: UUID


class DiscardTransceiverDraft(DraftTarget):
    action: Literal["discard_draft"]
    expected_source_revision: UUID


class TransceiverLifecycle(TransceiverTarget):
    action: Literal["archive", "restore"]


class DraftVersion(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: UUID
    generation: Generation


class DeleteTransceiver(TransceiverTarget):
    action: Literal["delete"]
    expected_metadata_revision: UUID
    expected_current_revision: UUID | None
    expected_draft: DraftVersion | None


TransceiverChange = Annotated[
    CreateTransceiver | EditTransceiverMetadata | OpenTransceiverDraft | SaveTransceiverDraft
    | CheckTransceiverDraft | PublishTransceiverDraft | DiscardTransceiverDraft | TransceiverLifecycle | DeleteTransceiver,
    Body(discriminator="action"),
]
ConstructionIssue = Literal[
    "port_type_missing", "module_port_type_missing", "port_type_archived", "module_port_type_archived",
    "port_type_required", "module_port_type_required", "fiber_type_required", "fiber_type_not_applicable",
    "module_port_type_locked",
]


class TransceiverOutcome(BaseModel):
    status: Literal[
        "applied", "missing_target", "revision_conflict", "draft_conflict", "check_conflict",
        "invalid_construction", "lifecycle_conflict", "invalid_state", "definition_in_use", "manufacturer_unavailable",
    ]
    action: Literal[
        "create", "edit_metadata", "open_draft", "save_draft", "check_draft", "publish",
        "discard_draft", "archive", "restore", "delete",
    ]
    id: UUID | None = None
    metadata_revision: UUID | None = None
    draft_id: UUID | None = None
    generation: int | None = None
    check_id: UUID | None = None
    revision: RevisionReference | None = None
    duplicate_name: bool = False
    issues: list[ConstructionIssue] = Field(default_factory=list)


def revisions_for(template_id: UUID):
    return select(TransceiverRevision).where(
        TransceiverRevision.template_id == template_id,
    ).order_by(TransceiverRevision.number.desc())


def current_revision(db: Session, template_id: UUID) -> TransceiverRevision | None:
    return db.scalar(revisions_for(template_id).limit(1))


def draft_for(db: Session, template_id: UUID, *, lock: bool = False) -> TransceiverDraft | None:
    statement = select(TransceiverDraft).where(TransceiverDraft.template_id == template_id)
    return db.scalar(statement.with_for_update() if lock else statement)


def definition_in_use(db: Session, definition: PortType | ModulePortType) -> bool:
    if definition.workspace_id is not None:
        return False  # Transceivers can only reference shared definitions.
    if isinstance(definition, PortType):
        draft_ref, revision_ref = TransceiverDraft.port_type_id, TransceiverRevision.port_type_id
    else:
        draft_ref, revision_ref = TransceiverDraft.module_port_type_id, TransceiverRevision.module_port_type_id
    return bool(db.scalar(select(
        select(draft_ref).where(draft_ref == definition.id).exists()
        | select(revision_ref).where(revision_ref == definition.id).exists(),
    )))


class PortFacts(Protocol):
    @property
    def medium(self) -> str: ...

    @property
    def members(self) -> list[str]: ...


def construction_document(row: TransceiverDraft | TransceiverRevision, port: PortFacts | None) -> ConstructionDocument:
    data = TransceiverConstructionInput.model_validate(row)
    endpoint = None
    if row.port_type_id is not None:
        assert port is not None and row.endpoint_id is not None
        endpoint = EndpointDocument(id=row.endpoint_id, medium=port.medium, cardinality=len(port.members),
                                    members=port.members)
    return ConstructionDocument(**data.model_dump(), endpoint=endpoint)


def stored_port(db: Session, row: TransceiverDraft | TransceiverRevision) -> PortType | None:
    return get_port_type(db, row.port_type_id, workspace_id=None) if row.port_type_id is not None else None


def draft_document(draft: TransceiverDraft, port: PortFacts | None) -> DraftDocument:
    return DraftDocument(id=draft.id, source_revision_id=draft.source_revision_id, generation=draft.generation,
                         check_id=draft.check_id, construction=construction_document(draft, port))


def revision_document(revision: TransceiverRevision, port: PortFacts) -> RevisionDocument:
    return RevisionDocument(id=revision.id, number=revision.number, template_id=revision.template_id,
                            construction=construction_document(revision, port))


def template_summary(template: TransceiverTemplate, revision_id: UUID | None) -> TemplateSummary:
    return TemplateSummary(id=template.id, metadata_revision=template.metadata_revision,
                           active=template.active, lifecycle_revision=template.lifecycle_revision,
                           current_revision_id=revision_id, **TransceiverMetadata.model_validate(template).model_dump())


def duplicate_name(db: Session, template: TransceiverTemplate) -> bool:
    return bool(db.scalar(select(select(TransceiverTemplate.id).where(
        TransceiverTemplate.name == template.name, TransceiverTemplate.id != template.id,
    ).exists())))


def start_draft(db: Session, template_id: UUID, source: TransceiverRevision | None = None) -> TransceiverDraft:
    draft = TransceiverDraft(id=uuid4(), template_id=template_id, generation=FIRST_GENERATION)
    if source is not None:
        for field in TransceiverConstructionInput.model_fields:
            setattr(draft, field, getattr(source, field))
        draft.source_revision_id = source.id
        draft.port_structure_id = source.port_structure_id
        draft.endpoint_id = source.endpoint_id
    db.add(draft)
    return draft


def dependencies(db: Session, data: TransceiverConstructionInput | TransceiverDraft):
    # Lock exact definitions in the same order as the publication guard.
    port = (get_port_type(db, data.port_type_id, workspace_id=None, lock="share")
            if data.port_type_id else None)
    mount = (get_owned_definition(db, ModulePortType, data.module_port_type_id, workspace_id=None, lock="share")
             if data.module_port_type_id else None)
    return port, mount


def save_draft(db: Session, draft: TransceiverDraft, data: TransceiverConstructionInput,
               source: TransceiverRevision | None) -> list[ConstructionIssue]:
    port, mount = dependencies(db, data)
    issues: list[ConstructionIssue] = []
    if source and data.module_port_type_id != source.module_port_type_id:
        issues.append("module_port_type_locked")
    if data.port_type_id is not None:
        if port is None:
            issues.append("port_type_missing")
        elif port.id != draft.port_type_id and not port.active:
            issues.append("port_type_archived")
        if port and port.medium == "COPPER" and data.fiber_type is not None:
            issues.append("fiber_type_not_applicable")
    if data.module_port_type_id is not None:
        if mount is None:
            issues.append("module_port_type_missing")
        elif mount.id != draft.module_port_type_id and not mount.active:
            issues.append("module_port_type_archived")
    if issues or data == TransceiverConstructionInput.model_validate(draft):
        return issues

    if data.port_type_id != draft.port_type_id:
        draft.port_structure_id = port.structure_id if port else None
        if port is None:
            draft.endpoint_id = None
        elif source and port.id == source.port_type_id:
            draft.endpoint_id = source.endpoint_id
        else:
            draft.endpoint_id = uuid4()
    for field, value in data.model_dump().items():
        setattr(draft, field, value)
    draft.generation += 1
    draft.check_id = None
    return []


def publication_issues(db: Session, draft: TransceiverDraft) -> list[ConstructionIssue]:
    port, mount = dependencies(db, draft)
    issues: list[ConstructionIssue] = []
    if mount is None:
        issues.append("module_port_type_required")
    elif not mount.active:
        issues.append("module_port_type_archived")
    if port is None:
        issues.append("port_type_required")
    elif not port.active:
        issues.append("port_type_archived")
    elif port.medium == "FIBER" and draft.fiber_type is None:
        issues.append("fiber_type_required")
    elif port.medium == "COPPER" and draft.fiber_type is not None:
        issues.append("fiber_type_not_applicable")
    return issues


def lock_active_manufacturer(db: Session, manufacturer_id: UUID) -> Manufacturer | None:
    # FOR SHARE serializes assignment with both archive and delete, while
    # allowing concurrent assignments to the same active manufacturer.
    return db.scalar(select(Manufacturer).where(
        Manufacturer.id == manufacturer_id, Manufacturer.workspace_id.is_(None), Manufacturer.active,
    ).with_for_update(read=True))


def apply_transceiver_change(
    db: Session, change: TransceiverChange,
) -> tuple[TransceiverOutcome, dict | None, dict | None]:
    outcome = TransceiverOutcome(status="applied", action=change.action)
    if isinstance(change, CreateTransceiver):
        manufacturer_id = change.data.manufacturer_id
        manufacturer = lock_active_manufacturer(db, manufacturer_id) if manufacturer_id else None
        if manufacturer_id and manufacturer is None:
            outcome.status = "manufacturer_unavailable"
            return outcome, None, None
        template = TransceiverTemplate(**change.data.model_dump(), id=uuid4(), metadata_revision=uuid4())
        db.add(template)
        db.flush([template])
        draft = start_draft(db, template.id)
        outcome.id = template.id
        outcome.metadata_revision = template.metadata_revision
        outcome.draft_id, outcome.generation = draft.id, draft.generation
        outcome.duplicate_name = duplicate_name(db, template)
        return outcome, None, TemplateDocument(
            **template_summary(template, None).model_dump(), draft=draft_document(draft, None),
        ).model_dump(mode="json") | {"manufacturer_name": manufacturer.name if manufacturer else None}

    template = db.get(TransceiverTemplate, change.id, with_for_update=True)
    if template is None:
        outcome.status = "missing_target"
        return outcome, None, None
    outcome.id = template.id
    if template.lifecycle_revision != change.expected_lifecycle_revision:
        outcome.status = "lifecycle_conflict"
        return outcome, None, None
    if isinstance(change, TransceiverLifecycle):
        source = current_revision(db, template.id)
        source_id = source.id if source else None
        before = template_summary(template, source_id).model_dump(mode="json")
        if template.active == (change.action == "restore"):
            outcome.status = "invalid_state"
            return outcome, before, before
        template.active = change.action == "restore"
        template.lifecycle_revision = uuid4()
        return outcome, before, template_summary(template, source_id).model_dump(mode="json")
    if not template.active and not isinstance(change, DeleteTransceiver):
        outcome.status = "invalid_state"
        return outcome, None, None
    source = current_revision(db, template.id)
    source_id = source.id if source else None
    if isinstance(change, DeleteTransceiver):
        draft = draft_for(db, template.id, lock=True)
        draft_version = DraftVersion(id=draft.id, generation=draft.generation) if draft else None
        before = template_summary(template, source_id).model_dump(mode="json") | {
            "draft": draft_version.model_dump(mode="json") if draft_version else None,
            "current_revision_number": source.number if source else None,
        }
        if (template.metadata_revision != change.expected_metadata_revision
                or source_id != change.expected_current_revision or draft_version != change.expected_draft):
            outcome.status = "revision_conflict"
            return outcome, before, before
        try:
            with db.begin_nested():
                db.delete(template)
                db.flush()
        except IntegrityError as error:
            # A real inbound FK can protect the aggregate. Audit the rejection
            # with the aggregate intact in the outer transaction.
            if getattr(error.orig, "sqlstate", None) != "23503":
                raise
            outcome.status = "definition_in_use"
            return outcome, before, before
        return outcome, before, None

    if isinstance(change, EditTransceiverMetadata):
        before = template_summary(template, source.id if source else None).model_dump(mode="json")
        if template.metadata_revision != change.expected_revision:
            outcome.status = "revision_conflict"
            return outcome, before, before
        old_manufacturer = (get_owned_definition(db, Manufacturer, template.manufacturer_id, workspace_id=None)
                            if template.manufacturer_id else None)
        before["manufacturer_name"] = old_manufacturer.name if old_manufacturer else None
        manufacturer_id = change.data.manufacturer_id
        manufacturer = old_manufacturer
        if manufacturer_id != template.manufacturer_id:
            manufacturer = lock_active_manufacturer(db, manufacturer_id) if manufacturer_id else None
            if manufacturer_id and manufacturer is None:
                outcome.status = "manufacturer_unavailable"
                return outcome, before, before
        if change.data != TransceiverMetadata.model_validate(template):
            for field, value in change.data.model_dump().items():
                setattr(template, field, value)
            template.metadata_revision = uuid4()
        outcome.metadata_revision = template.metadata_revision
        outcome.duplicate_name = duplicate_name(db, template)
        after = template_summary(template, source.id if source else None).model_dump(mode="json")
        return outcome, before, after | {"manufacturer_name": manufacturer.name if manufacturer else None}

    draft = draft_for(db, template.id, lock=True)
    before = draft_document(draft, stored_port(db, draft)).model_dump(mode="json") if draft else None
    if isinstance(change, OpenTransceiverDraft):
        if source is None or source.id != change.expected_revision:
            outcome.status = "revision_conflict"
            return outcome, before, before
        if draft is None:
            draft = start_draft(db, template.id, source)
        outcome.draft_id, outcome.generation, outcome.check_id = draft.id, draft.generation, draft.check_id
        return outcome, before, draft_document(draft, stored_port(db, draft)).model_dump(mode="json")

    if draft is None or draft.id != change.draft_id or draft.generation != change.expected_generation:
        outcome.status = "draft_conflict"
        return outcome, before, before
    if draft.source_revision_id != (source.id if source else None):
        outcome.status = "revision_conflict"
        return outcome, before, before
    if isinstance(change, DiscardTransceiverDraft):
        if source_id is None or source_id != change.expected_source_revision:
            outcome.status = "revision_conflict"
            return outcome, before, before
        db.delete(draft)
        return outcome, before, None

    if isinstance(change, SaveTransceiverDraft):
        outcome.issues = save_draft(db, draft, change.data, source)
    else:
        if isinstance(change, PublishTransceiverDraft) and draft.check_id != change.check_id:
            outcome.status = "check_conflict"
            return outcome, before, before
        outcome.issues = publication_issues(db, draft)
    if outcome.issues:
        outcome.status = "invalid_construction"
        return outcome, before, before

    if isinstance(change, PublishTransceiverDraft):
        revision = TransceiverRevision(
            **TransceiverConstructionInput.model_validate(draft).model_dump(),
            id=uuid4(), template_id=template.id, number=source.number + 1 if source else FIRST_REVISION,
            port_structure_id=draft.port_structure_id, endpoint_id=draft.endpoint_id,
        )
        db.add(revision)
        db.flush([revision])  # The storage guard verifies the still-present candidate.
        db.delete(draft)
        outcome.revision = RevisionReference.model_validate(revision)
        before = {"current_revision_id": str(source.id) if source else None, "draft": before}
        after = {
            "template": template_summary(template, revision.id).model_dump(mode="json"),
            "revision": revision_document(revision, stored_port(db, revision)).model_dump(mode="json"),
            "draft": None,
        }
        return outcome, before, after
    if isinstance(change, CheckTransceiverDraft) and draft.check_id is None:
        draft.check_id = uuid4()
    outcome.draft_id, outcome.generation, outcome.check_id = draft.id, draft.generation, draft.check_id
    return outcome, before, draft_document(draft, stored_port(db, draft)).model_dump(mode="json")
