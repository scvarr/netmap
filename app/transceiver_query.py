from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import String, case, cast, func, or_, select, true
from sqlalchemy.orm import Session

from app.library_models import ModulePortType, PortType, duplicate_name_identifier
from app.port_type_query import Direction, OPTION_SIZE, PAGE_SIZES, Selection, Value, natural_name
from app.transceiver_models import TransceiverDraft as Draft, TransceiverRevision as Revision
from app.transceiver_models import TransceiverTemplate as Template

State = Literal["draft", "published", "published_with_draft"]
Column = Literal[
    "name", "model", "mount", "port", "medium", "cardinality", "fiber_type", "revision", "state",
]
NULL_VALUE = ""


class TransceiverRow(BaseModel):
    id: UUID
    name: str
    model: str | None
    duplicate_name: bool
    display_identifier: str | None
    mount_id: UUID | None
    mount: str | None
    mount_identifier: str | None
    port_id: UUID | None
    port: str | None
    port_identifier: str | None
    medium: str | None
    cardinality: int | None
    fiber_type: str | None
    current_revision_id: UUID | None
    revision: int | None
    state: State


class TransceiverPage(BaseModel):
    items: list[TransceiverRow]
    total: int
    page: int
    size: int
    has_any: bool
    page_sizes: tuple[int, ...] = PAGE_SIZES


class DefinitionLabel(BaseModel):
    id: UUID
    name: str
    display_identifier: str | None
    medium: Literal["COPPER", "FIBER"] | None = None
    cardinality: int | None = None


class TransceiverOptionsPage(BaseModel):
    values: list[str]
    next_cursor: str | None
    references: dict[str, DefinitionLabel] = Field(default_factory=dict)


def port_display_identifier():
    return duplicate_name_identifier(PortType.__table__, facts=lambda table: (
        table.c.medium, func.cardinality(table.c.members),
    ))


def template_display_identifier():
    return duplicate_name_identifier(Template.__table__, facts=lambda table: (func.coalesce(table.c.model, ""),))


class Criteria(BaseModel):
    model_config = ConfigDict(extra="forbid")

    q: Value = ""
    filters: dict[Column, Selection] = Field(default_factory=dict)


class RowsQuery(Criteria):
    sort: Column = "name"
    direction: Direction = "asc"
    page: Annotated[int, Field(ge=1, le=2147483647)] = 1
    size: Literal[25, 50, 100] = PAGE_SIZES[0]


class TransceiverOptionsQuery(Criteria):
    column: Column
    search: Value = ""
    after: Value | None = None


def latest_revisions(template_id=Template.id):
    return (select(Revision).where(Revision.template_id == template_id)
            .order_by(Revision.number.desc()).limit(1).lateral("latest"))


def construction_rows(templates, current, match, *, sort_key=None):
    # A null field of a publication is a fact of that publication.
    # Pick the entire source before looking up its definitions.
    def effective(published, draft):
        return case((current.c.id.is_not(None), published), else_=draft)

    statement = (select(
        templates.c.id, templates.c.name, templates.c.model,
        ModulePortType.id.label("mount_id"), ModulePortType.name.label("mount"),
        PortType.id.label("port_id"), PortType.name.label("port"), PortType.medium,
        func.cardinality(PortType.members).label("cardinality"),
        effective(current.c.fiber_type, Draft.fiber_type).label("fiber_type"),
        current.c.id.label("current_revision_id"), current.c.number.label("revision"),
        case((current.c.id.is_(None), "draft"), (Draft.id.is_(None), "published"),
             else_="published_with_draft").label("state"),
    ).select_from(templates).outerjoin(current, match).outerjoin(Draft, Draft.template_id == templates.c.id)
        .outerjoin(ModulePortType, ModulePortType.id == effective(current.c.module_port_type_id, Draft.module_port_type_id))
        .outerjoin(PortType, PortType.id == effective(current.c.port_type_id, Draft.port_type_id)))
    return statement.add_columns(sort_key) if sort_key is not None else statement


def library_rows(*, natural_sort: bool = False):
    current = (select(Revision.template_id, Revision.id, Revision.number, Revision.module_port_type_id,
                      Revision.port_type_id, Revision.fiber_type)
               .distinct(Revision.template_id).order_by(Revision.template_id, Revision.number.desc()).subquery("latest"))
    sort_key = natural_name(Template).label("natural_name") if natural_sort else None
    return construction_rows(Template.__table__, current, current.c.template_id == Template.id,
                             sort_key=sort_key).subquery("library")


def option_value(rows, column: Column):
    field = rows.c[column + "_id"] if column in ("mount", "port") else rows.c[column]
    return func.coalesce(cast(field, String), NULL_VALUE)


def conditions(rows, query: Criteria, except_column: Column | None = None):
    if term := query.q.strip():
        yield or_(*(field.icontains(term, autoescape=True) for field in (
            rows.c.name, rows.c.model, rows.c.mount, rows.c.port, cast(rows.c.id, String),
        )))
    for column, selection in query.filters.items():
        if column != except_column:
            value = option_value(rows, column)
            yield value.in_(selection.values) if selection.mode == "include" else value.not_in(selection.values)


def transceiver_rows(db: Session, query: RowsQuery) -> TransceiverPage:
    # A metadata sort without search or filters can page template keys
    # before resolving construction. Other queries need the effective facts
    # to determine membership or order.
    metadata_only = query.sort in ("name", "model") and not query.filters and not query.q.strip()
    if metadata_only:
        templates = select(Template.id, Template.name, Template.model)
        if query.sort == "name":
            templates = templates.add_columns(natural_name(Template).label("natural_name"))
        rows = templates.subquery("templates")
        count_source = Template.__table__
    else:
        library = library_rows(natural_sort=query.sort == "name")
        rows = select(library).where(*conditions(library, query)).cte("filtered")
        count_source = rows
    counts = select(func.count().label("total")).select_from(count_source).cte("counts")
    page_number = func.least(query.page, func.greatest(1, (counts.c.total + query.size - 1) // query.size))
    offset = select((page_number - 1) * query.size).scalar_subquery()

    def ordering(columns):
        field = columns.natural_name if query.sort == "name" else columns[query.sort]
        if query.sort in ("model", "port", "mount"):
            field = func.lower(field)
        if query.direction == "asc":
            return field.asc().nulls_last(), columns.id.asc()
        return field.desc().nulls_last(), columns.id.desc()

    page = (select(rows).order_by(*ordering(rows.c))
            .limit(query.size).offset(offset).cte("page"))
    if metadata_only:
        sort_key = page.c.natural_name if query.sort == "name" else None
        page = construction_rows(page, latest_revisions(page.c.id), true(), sort_key=sort_key).subquery("page_rows")
    has_any = select(Template.id).exists().label("has_any")
    result = db.execute(select(
        page, counts.c.total, page_number.label("page"), has_any,
        duplicate_name_identifier(Template.__table__).is_not(None).label("duplicate_name"),
        template_display_identifier().label("display_identifier"),
        duplicate_name_identifier(ModulePortType.__table__).label("mount_identifier"),
        port_display_identifier().label("port_identifier"),
    ).select_from(counts).outerjoin(page, true()).outerjoin(Template, Template.id == page.c.id)
        .outerjoin(ModulePortType, ModulePortType.id == page.c.mount_id).outerjoin(PortType, PortType.id == page.c.port_id)
        .order_by(*ordering(page.c))).mappings().all()
    return TransceiverPage(items=[TransceiverRow.model_validate(row) for row in result if row["id"] is not None],
                           total=result[0]["total"], page=result[0]["page"], size=query.size,
                           has_any=result[0]["has_any"])


def transceiver_options(db: Session, query: TransceiverOptionsQuery) -> TransceiverOptionsPage:
    rows = library_rows()
    value = option_value(rows, query.column)
    reference = query.column in ("mount", "port")
    label = rows.c[query.column] if reference else value
    filters = list(conditions(rows, query, query.column))
    if term := query.search.strip():
        filters.append(or_(label.icontains(term, autoescape=True), value.icontains(term, autoescape=True))
                       if reference else value.icontains(term, autoescape=True))
    if query.after is not None:
        filters.append(value > query.after)
    found = db.execute(select(value, label).where(*filters).distinct().order_by(value).limit(OPTION_SIZE + 1)).all()
    page = found[:OPTION_SIZE]
    values = [key for key, _ in page]
    result = TransceiverOptionsPage(values=values, next_cursor=values[-1] if len(found) > OPTION_SIZE else None)
    if reference:
        selection = query.filters.get(query.column)
        ids = set()
        for value in [*values, *(selection.values if selection else [])]:
            try:
                ids.add(UUID(value))
            except ValueError:
                continue
        if query.column == "port":
            statement = select(PortType.id, PortType.name, port_display_identifier().label("display_identifier"),
                               PortType.medium, func.cardinality(PortType.members).label("cardinality")).where(PortType.id.in_(ids))
        else:
            statement = select(ModulePortType.id, ModulePortType.name,
                               duplicate_name_identifier(ModulePortType.__table__).label("display_identifier")
                               ).where(ModulePortType.id.in_(ids))
        result.references = {str(row.id): DefinitionLabel.model_validate(row._mapping) for row in db.execute(statement)}
    return result
