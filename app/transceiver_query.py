from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import String, Uuid, case, cast, func, literal, or_, select, true, tuple_, union_all
from sqlalchemy.dialects.postgresql import aggregate_order_by
from sqlalchemy.orm import Session

from app.library_models import Manufacturer, ModulePortType, PortType, duplicate_name_identifier, owned_name_identifier
from app.port_type_query import Direction, OPTION_SIZE, PAGE_SIZES, Selection, Value, natural_name
from app.transceiver_models import TransceiverDraft as Draft, TransceiverRevision as Revision
from app.transceiver_models import TransceiverTemplate as Template

State = Literal["draft", "published", "published_with_draft", "archived"]
Column = Literal[
    "name", "model", "manufacturer", "mount", "port", "medium", "cardinality", "fiber_type", "revision", "state",
]
NULL_VALUE = ""
REFERENCE_COLUMNS = ("mount", "port", "manufacturer")


class TransceiverRow(BaseModel):
    id: UUID
    name: str
    model: str | None
    manufacturer_id: UUID | None
    manufacturer: str | None
    manufacturer_active: bool | None
    manufacturer_identifier: str | None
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
    has_draft: bool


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


DefinitionKind = Literal["port-types", "module-port-types"]
ReferenceKind = Literal["draft", "current", "historical"]


class ConstructionReference(BaseModel):
    kind: ReferenceKind
    construction_id: UUID
    number: int | None


class DependencyDefinition(DefinitionLabel):
    active: bool


class TransceiverDependency(ConstructionReference):
    port: DependencyDefinition | None
    mount: DependencyDefinition | None


class TransceiverUse(ConstructionReference):
    template_id: UUID
    name: str
    model: str | None
    active: bool
    duplicate_name: bool
    display_identifier: str | None


class TransceiverDependenciesPage(BaseModel):
    items: list[TransceiverDependency]
    next_cursor: str | None


class TransceiverUsesPage(BaseModel):
    items: list[TransceiverUse]
    next_cursor: str | None


def port_display_identifier():
    return duplicate_name_identifier(
        PortType.__table__, peer_scope=lambda peer: peer.c.workspace_id.is_(None),
        facts=lambda table: (table.c.medium, func.cardinality(table.c.members)),
    )


def template_display_identifier():
    return duplicate_name_identifier(Template.__table__, facts=lambda table: (func.coalesce(table.c.model, ""),))


class Criteria(BaseModel):
    model_config = ConfigDict(extra="forbid")

    q: Value = ""
    filters: dict[Column, Selection] = Field(default_factory=dict)

    @model_validator(mode="after")
    def validate_manufacturer_filter(self):
        if selection := self.filters.get("manufacturer"):
            for value in selection.values:
                if value != NULL_VALUE:
                    UUID(value)
        return self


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
        templates.c.id, templates.c.name, templates.c.model, templates.c.manufacturer_id,
        Manufacturer.name.label("manufacturer"), Manufacturer.active.label("manufacturer_active"),
        ModulePortType.id.label("mount_id"), ModulePortType.name.label("mount"),
        PortType.id.label("port_id"), PortType.name.label("port"), PortType.medium,
        func.cardinality(PortType.members).label("cardinality"),
        effective(current.c.fiber_type, Draft.fiber_type).label("fiber_type"),
        current.c.id.label("current_revision_id"), current.c.number.label("revision"),
        Draft.id.is_not(None).label("has_draft"),
        case((templates.c.active.is_(False), "archived"), (current.c.id.is_(None), "draft"), (Draft.id.is_(None), "published"),
             else_="published_with_draft").label("state"),
    ).select_from(templates).outerjoin(current, match).outerjoin(Draft, Draft.template_id == templates.c.id)
        .outerjoin(Manufacturer, (Manufacturer.id == templates.c.manufacturer_id) & Manufacturer.workspace_id.is_(None))
        .outerjoin(ModulePortType, (ModulePortType.id == effective(current.c.module_port_type_id, Draft.module_port_type_id))
                   & ModulePortType.workspace_id.is_(None))
        .outerjoin(PortType, (PortType.id == effective(current.c.port_type_id, Draft.port_type_id))
                   & PortType.workspace_id.is_(None)))
    return statement.add_columns(sort_key) if sort_key is not None else statement


def library_rows(*, natural_sort: bool = False):
    current = (select(Revision.template_id, Revision.id, Revision.number, Revision.module_port_type_id,
                      Revision.port_type_id, Revision.fiber_type)
               .distinct(Revision.template_id).order_by(Revision.template_id, Revision.number.desc()).subquery("latest"))
    sort_key = natural_name(Template).label("natural_name") if natural_sort else None
    return construction_rows(Template.__table__, current, current.c.template_id == Template.id,
                             sort_key=sort_key).subquery("library")


def option_value(rows, column: Column):
    field = rows.c[column + "_id"] if column in REFERENCE_COLUMNS else rows.c[column]
    return func.coalesce(cast(field, String), NULL_VALUE)


def conditions(rows, query: Criteria, except_column: Column | None = None):
    if term := query.q.strip():
        yield or_(*(field.icontains(term, autoescape=True) for field in (
            rows.c.name, rows.c.model, rows.c.manufacturer, rows.c.mount, rows.c.port, cast(rows.c.id, String),
        )))
    for column, selection in query.filters.items():
        if column != except_column:
            if column == "manufacturer":
                field = rows.c.manufacturer_id
                ids = {UUID(key) for key in selection.values if key != NULL_VALUE}
                includes_null = NULL_VALUE in selection.values
                if selection.mode == "include":
                    yield or_(field.in_(ids), field.is_(None)) if includes_null else field.in_(ids)
                else:
                    yield field.not_in(ids) & field.is_not(None) if includes_null else or_(field.not_in(ids), field.is_(None))
                continue
            value = option_value(rows, column)
            yield value.in_(selection.values) if selection.mode == "include" else value.not_in(selection.values)


def transceiver_rows(db: Session, query: RowsQuery) -> TransceiverPage:
    # A metadata sort without search or filters can page template keys
    # before resolving construction. Other queries need the effective facts
    # to determine membership or order.
    metadata_only = (query.sort in ("name", "model", "manufacturer") and not query.q.strip()
                     and query.filters.keys() <= {"name", "model", "manufacturer"})
    if metadata_only:
        templates = select(Template.id, Template.name, Template.model, Template.active, Template.manufacturer_id)
        if query.sort == "name":
            templates = templates.add_columns(natural_name(Template).label("natural_name"))
        if query.sort == "manufacturer":
            templates = templates.add_columns(Manufacturer.name.label("manufacturer")).outerjoin(
                Manufacturer, (Manufacturer.id == Template.manufacturer_id) & Manufacturer.workspace_id.is_(None),
            )
        metadata = templates.subquery("templates")
        rows = select(metadata).where(*conditions(metadata, query)).subquery("filtered_metadata")
        count_source = rows if query.filters else Template.__table__
    else:
        library = library_rows(natural_sort=query.sort == "name")
        rows = select(library).where(*conditions(library, query)).cte("filtered")
        count_source = rows
    counts = select(func.count().label("total")).select_from(count_source).cte("counts")
    page_number = func.least(query.page, func.greatest(1, (counts.c.total + query.size - 1) // query.size))
    offset = select((page_number - 1) * query.size).scalar_subquery()

    def ordering(columns):
        field = columns.natural_name if query.sort == "name" else columns[query.sort]
        if query.sort in ("model", *REFERENCE_COLUMNS):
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
        owned_name_identifier(ModulePortType.__table__).label("mount_identifier"),
        owned_name_identifier(Manufacturer.__table__).label("manufacturer_identifier"),
        port_display_identifier().label("port_identifier"),
    ).select_from(counts).outerjoin(page, true()).outerjoin(Template, Template.id == page.c.id)
        .outerjoin(ModulePortType, (ModulePortType.id == page.c.mount_id) & ModulePortType.workspace_id.is_(None))
        .outerjoin(PortType, (PortType.id == page.c.port_id) & PortType.workspace_id.is_(None))
        .outerjoin(Manufacturer, (Manufacturer.id == page.c.manufacturer_id) & Manufacturer.workspace_id.is_(None))
        .order_by(*ordering(page.c))).mappings().all()
    return TransceiverPage(items=[TransceiverRow.model_validate(row) for row in result if row["id"] is not None],
                           total=result[0]["total"], page=result[0]["page"], size=query.size,
                           has_any=result[0]["has_any"])


def transceiver_options(db: Session, query: TransceiverOptionsQuery) -> TransceiverOptionsPage:
    rows = library_rows()
    value = option_value(rows, query.column)
    reference = query.column in REFERENCE_COLUMNS
    label = rows.c[query.column] if reference else value
    filters = list(conditions(rows, query, query.column))
    if term := query.search.strip():
        filters.append(or_(label.icontains(term, autoescape=True), value.icontains(term, autoescape=True))
                       if reference else value.icontains(term, autoescape=True))
    if query.after is not None:
        filters.append(value > query.after)
    options = select(value.label("value")).where(*filters).distinct().order_by(value).limit(OPTION_SIZE + 1).cte("options")
    summary = select(func.array_agg(aggregate_order_by(options.c.value, options.c.value)).label("values"))
    statement = summary
    if reference:
        selection = query.filters.get(query.column)
        selected_ids = set()
        for selected in selection.values if selection else ():
            try:
                selected_ids.add(UUID(selected))
            except ValueError:
                continue
        ids = select(cast(func.nullif(options.c.value, NULL_VALUE), Uuid)).order_by(options.c.value).limit(OPTION_SIZE)
        model = {"port": PortType, "mount": ModulePortType, "manufacturer": Manufacturer}[query.column]
        if query.column == "port":
            labels = select(
                PortType.id, PortType.name, port_display_identifier().label("display_identifier"),
                PortType.medium, func.cardinality(PortType.members).label("cardinality"),
            )
        else:
            labels = select(model.id, model.name, owned_name_identifier(model.__table__).label("display_identifier"))
        labels = labels.where(
            model.workspace_id.is_(None), or_(model.id.in_(ids), model.id.in_(selected_ids)),
        ).subquery("labels")
        statement = summary.add_columns(select(func.json_agg(labels.table_valued())).scalar_subquery().label("labels"))
    found = db.execute(statement).one()
    keys = found._mapping["values"] or []
    values = keys[:OPTION_SIZE]
    return TransceiverOptionsPage(
        values=values, next_cursor=values[-1] if len(keys) > OPTION_SIZE else None,
        references={row["id"]: DefinitionLabel.model_validate(row) for row in (found.labels or [])} if reference else {},
    )


def construction_reference_page(draft_filter, revision_filter, cursor: tuple[bool, UUID] | None):
    references = union_all(
        select(Draft.template_id, Draft.id.label("construction_id"), literal(False).label("published"),
               literal(None, Revision.number.type).label("number"), Draft.port_type_id, Draft.module_port_type_id)
        .where(draft_filter),
        select(Revision.template_id, Revision.id, literal(True), Revision.number,
               Revision.port_type_id, Revision.module_port_type_id).where(revision_filter),
    ).subquery("construction_references")
    key = (references.c.published, references.c.construction_id)
    statement = select(references)
    if cursor:
        statement = statement.where(tuple_(*key) > cursor)
    page = statement.order_by(*key).limit(PAGE_SIZES[0] + 1).subquery("reference_page")
    latest = latest_revisions(page.c.template_id)
    kind = case((page.c.published.is_(False), "draft"), (latest.c.id == page.c.construction_id, "current"),
                else_="historical").label("kind")
    query = select(page.c.published, page.c.construction_id, page.c.number, kind).select_from(page).outerjoin(latest, true())
    return page, query.order_by(page.c.published, page.c.construction_id)


def reference_cursor(rows):
    if len(rows) > PAGE_SIZES[0]:
        last = rows[PAGE_SIZES[0] - 1]
        return f"{int(last['published'])}:{last['construction_id']}"
    return None


def transceiver_dependency_page(db: Session, template_id: UUID,
                                cursor: tuple[bool, UUID] | None) -> TransceiverDependenciesPage:
    page, query = construction_reference_page(
        (Draft.template_id == template_id) & (Draft.port_type_id.is_not(None) | Draft.module_port_type_id.is_not(None)),
        Revision.template_id == template_id, cursor,
    )
    query = query.add_columns(
        PortType.id.label("port_id"), PortType.name.label("port_name"), PortType.active.label("port_active"),
        port_display_identifier().label("port_identifier"), PortType.medium, func.cardinality(PortType.members).label("cardinality"),
        ModulePortType.id.label("mount_id"), ModulePortType.name.label("mount_name"),
        ModulePortType.active.label("mount_active"),
        owned_name_identifier(ModulePortType.__table__).label("mount_identifier"),
    ).outerjoin(PortType, (PortType.id == page.c.port_type_id) & PortType.workspace_id.is_(None)).outerjoin(
        ModulePortType, (ModulePortType.id == page.c.module_port_type_id) & ModulePortType.workspace_id.is_(None),
    )
    rows = db.execute(query).mappings().all()
    items = []
    for row in rows[:PAGE_SIZES[0]]:
        port = DependencyDefinition(id=row["port_id"], name=row["port_name"], active=row["port_active"],
                                    display_identifier=row["port_identifier"],
                                    medium=row["medium"], cardinality=row["cardinality"]) if row["port_id"] else None
        mount = DependencyDefinition(id=row["mount_id"], name=row["mount_name"], active=row["mount_active"],
                                     display_identifier=row["mount_identifier"]) if row["mount_id"] else None
        items.append(TransceiverDependency(
            kind=row["kind"], construction_id=row["construction_id"], number=row["number"], port=port, mount=mount,
        ))
    return TransceiverDependenciesPage(items=items, next_cursor=reference_cursor(rows))


def transceiver_use_page(db: Session, kind: DefinitionKind, definition_id: UUID,
                         cursor: tuple[bool, UUID] | None) -> TransceiverUsesPage:
    if kind == "port-types":
        draft_ref, revision_ref = Draft.port_type_id, Revision.port_type_id
    else:
        draft_ref, revision_ref = Draft.module_port_type_id, Revision.module_port_type_id
    page, query = construction_reference_page(draft_ref == definition_id, revision_ref == definition_id, cursor)
    rows = db.execute(query.add_columns(
        Template.id.label("template_id"), Template.name, Template.model, Template.active,
        duplicate_name_identifier(Template.__table__).is_not(None).label("duplicate_name"),
        template_display_identifier().label("display_identifier"),
    ).join(Template, Template.id == page.c.template_id)).mappings().all()
    return TransceiverUsesPage(items=[TransceiverUse.model_validate(row) for row in rows[:PAGE_SIZES[0]]],
                              next_cursor=reference_cursor(rows))
