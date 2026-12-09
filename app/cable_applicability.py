from typing import Annotated, Literal
from uuid import UUID, uuid4

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator
from sqlalchemy import delete, insert, select, tuple_
from sqlalchemy.orm import Session, aliased

from app.library_models import CableType, PortType, PortTypeCableType, duplicate_name_identifier
from app.port_type_query import OPTION_SIZE, Value

ApplicabilityCatalog = Literal["port-types", "cable-types"]
Medium = Literal["COPPER", "FIBER"]
LineType = PortType | CableType
Relation = PortTypeCableType


class ApplicabilityTarget(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: UUID
    revision: UUID


class ApplicabilityReference(ApplicabilityTarget):
    name: str
    active: bool
    medium: Medium
    display_identifier: str | None


class ApplicabilityPage(BaseModel):
    items: list[ApplicabilityReference]
    next_cursor: str | None = None
    source_revision: UUID | None = None


class ApplicabilityQuery(BaseModel):
    model_config = ConfigDict(extra="forbid")
    source_id: UUID | None = None
    medium: Medium | None = None
    view: Literal["assigned", "available", "references"]
    q: Value = ""
    cursor: Annotated[str, StringConstraints(max_length=292, pattern=r"^[^\x00]*$")] | None = None
    ids: Annotated[list[UUID], Field(max_length=100)] = []

    @model_validator(mode="after")
    def validate_view(self):
        if self.view == "available" and self.medium is None:
            raise ValueError("Available options require a medium")
        if self.view == "assigned" and self.source_id is None:
            raise ValueError("Assigned options require a source")
        return self


def opposite_model(model: type[PortType] | type[CableType]):
    return CableType if model is PortType else PortType


def relation_columns(model: type[PortType] | type[CableType]):
    if model is PortType:
        return Relation.port_type_id, Relation.cable_type_id
    return Relation.cable_type_id, Relation.port_type_id


def assigned_ids(db: Session, model: type[PortType] | type[CableType], identity: UUID) -> set[UUID]:
    source, target = relation_columns(model)
    return set(db.scalars(select(target).where(source == identity)))


def lock_definitions(db: Session, model: type[PortType] | type[CableType],
                     identity: UUID | None, target_ids: set[UUID]):
    # All catalog writes already hold the exclusive access policy lock. Order definition
    # locks consistently with the media constraint on inserts, including reverse edits.
    own_ids = {identity} if identity is not None else set()
    locked = {}
    for kind in (PortType, CableType):
        ids = own_ids if kind is model else target_ids
        if ids:
            rows = db.scalars(select(kind).where(kind.id.in_(ids)).order_by(kind.id).with_for_update(of=kind))
            locked[kind] = {row.id: row for row in rows}
    return locked.get(model, {}).get(identity), locked.get(opposite_model(model), {})


def relation_facts(model: type[PortType] | type[CableType], identity: UUID, ids: set[UUID]):
    source, target = relation_columns(model)
    return [{source.key: str(identity), target.key: str(peer)} for peer in sorted(ids)]


def remove_assignments(db: Session, model: type[PortType] | type[CableType], identity: UUID, ids: set[UUID]):
    source, target = relation_columns(model)
    if ids:
        db.execute(delete(Relation).where(source == identity, target.in_(ids)))


def insert_assignments(db: Session, model: type[PortType] | type[CableType], identity: UUID, ids: set[UUID]):
    source, target = relation_columns(model)
    if ids:
        db.execute(insert(Relation), [{source.key: identity, target.key: peer} for peer in sorted(ids)])


def revise_related(rows: dict[UUID, LineType], ids: set[UUID]) -> list[dict]:
    revisions = []
    for identity in sorted(ids):
        row = rows[identity]
        previous = row.revision
        row.revision = uuid4()
        revisions.append({
            "id": str(identity), "before": str(previous), "after": str(row.revision),
        })
    return revisions


def applicability_page(db: Session, model: type[PortType] | type[CableType], query: ApplicabilityQuery,
                       cursor: tuple[str, UUID] | None) -> ApplicabilityPage:
    peer = opposite_model(model)
    source, target = relation_columns(model)
    identifier = duplicate_name_identifier(peer.__table__).label("display_identifier")
    stmt = select(peer.id, peer.name, peer.active, peer.medium, peer.revision, identifier)
    if query.view == "references":
        rows = db.execute(stmt.where(peer.id.in_(query.ids)).order_by(peer.name, peer.id)).mappings()
        return ApplicabilityPage(items=[ApplicabilityReference.model_validate(row) for row in rows])
    if query.view == "assigned":
        stmt = stmt.join(Relation, target == peer.id).where(source == query.source_id)
        if cursor:
            stmt = stmt.where(peer.id > cursor[1])
        stmt = stmt.order_by(peer.id)
    else:
        stmt = stmt.where(peer.active, peer.medium == query.medium)
        if cursor:
            stmt = stmt.where(tuple_(peer.name, peer.id) > cursor)
        stmt = stmt.order_by(peer.name, peer.id)
    if query.q.strip():
        stmt = stmt.where(peer.name.icontains(query.q.strip(), autoescape=True))
    rows = db.execute(stmt.limit(OPTION_SIZE + 1)).mappings().all()
    page = rows[:OPTION_SIZE]
    last = page[-1] if len(rows) > OPTION_SIZE else None
    return ApplicabilityPage(
        items=[ApplicabilityReference.model_validate(row) for row in page],
        next_cursor=f"{last.id}:{last.name}" if last else None,
    )


def common_cable_query(first_port_type_id: UUID, second_port_type_id: UUID):
    first = aliased(PortType)
    second = aliased(PortType)
    first_edge = aliased(Relation)
    second_edge = aliased(Relation)
    return (
        select(CableType.id)
        .join(first_edge, first_edge.cable_type_id == CableType.id)
        .join(second_edge, second_edge.cable_type_id == CableType.id)
        .join(first, first.id == first_edge.port_type_id)
        .join(second, second.id == second_edge.port_type_id)
        .where(
            first.id == first_port_type_id, second.id == second_port_type_id,
            CableType.active, first.medium == CableType.medium, second.medium == CableType.medium,
        )
    )


def common_cable_types(db: Session, first_port_type_id: UUID, second_port_type_id: UUID) -> list[UUID]:
    return list(db.scalars(common_cable_query(first_port_type_id, second_port_type_id).order_by(CableType.id)))


def cable_type_applies(db: Session, first_port_type_id: UUID, second_port_type_id: UUID, cable_type_id: UUID) -> bool:
    choice = common_cable_query(first_port_type_id, second_port_type_id).where(CableType.id == cable_type_id)
    return bool(db.scalar(select(choice.exists())))
