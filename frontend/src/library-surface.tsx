import { useCallback, useEffect, useRef, useState, type FormEvent, type MouseEvent } from 'react';
import { WorkspaceDialog } from './workspace-surfaces';
import { ColorField } from './color-field';
import { cableModeLabel } from './cable-type-fields';
import { CableApplicability, readAssignedApplicability, type ApplicabilityDraft,
  type LoadApplicability } from './cable-applicability';
import { SearchCombobox, type SearchOption } from './search-combobox';
import { familyLabel, isFormFactor, parseDimension, showDimension } from './form-factor-fields';
import { workspaceMessages } from './workspace-i18n';
import { catalogMessages } from './library-i18n';
import { LibraryTypeProperties } from './port-type-properties';
import { PortTypeTable } from './port-type-table';
import { MountTypeTable } from './mount-type-table';
import { TablePagination } from './table-pagination';
import { selectedValue, type SortDirection, type ValueSelection } from './column-filter';
import { initialPortQuery, readCatalogQuery, saveCatalogQuery, type PortColumn, type CatalogPage } from './port-type-query';
import {
  LibraryError, catalogRoutes, libraryIntentKey, libraryRequest, librarySessionDenied,
  type Action, type Catalog, type Change, type Group, type LibraryDeniedScope, type LibraryRole, type Outcome, type Page,
  type ApplicabilityPage, type ApplicabilityReference, type CableCharacteristics, type CableType, type CatalogRow,
  type FamilyReference, type NamedInput, type PortInput, type PortType,
} from './library-api';
import { readTrackedIntent, removeTrackedIntent, storeTrackedIntent } from './operation-receipt';
import type { Locale } from './i18n';

const isPort = (row: CatalogRow): row is PortType => 'members' in row;
const isCable = (row: CatalogRow): row is CableType => 'fiber_type' in row;

type FormFields = { family: SearchOption | null; width_mm: string; height_mm: string; picking?: boolean };
type Editor =
  | { kind: 'metadata'; row?: CatalogRow; values: NamedInput; color?: string; form?: FormFields;
      port?: { medium: PortInput['medium']; members: string }; cable?: CableCharacteristics; current?: CatalogRow }
  | { kind: 'group'; group?: Group; selection: LibraryRole | null; create?: boolean }
  | { kind: 'lifecycle'; row: CatalogRow; action: Action; keepPropertiesOpen?: boolean };
type Notice = keyof (typeof catalogMessages)['en']['port-types'];

const selectedFromUrl = () => {
  const id = new URLSearchParams(location.search).get('id');
  return id && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id) ? id.toLowerCase() : null;
};
export function LibrarySurface({ catalog, context, login, role, locale, visible, onSessionChanged, onDenied }: {
  catalog: Catalog; context: string; login: string; role: LibraryRole; locale: Locale; visible: boolean;
  onSessionChanged: () => void; onDenied: (denied?: LibraryDeniedScope) => void;
}) {
  const copy = catalogMessages[locale][catalog];
  const libraryRoute = catalogRoutes[catalog];
  const endpoint = '/' + catalog;
  const portCatalog = catalog === 'port-types';
  const formCatalog = catalog === 'form-factors';
  const cableCatalog = catalog === 'cable-types';
  const managesApplicability = portCatalog || cableCatalog;
  const coloredCatalog = !formCatalog && catalog !== 'mount-families';
  const workspaceCopy = workspaceMessages[locale];
  const canWrite = role !== 'auditor';
  const canAdminister = role === 'administrator';
  const key = libraryIntentKey(login, catalog);
  const [selected, setSelected] = useState(() => location.pathname === libraryRoute ? selectedFromUrl() : null);
  const [query, setQuery] = useState(() => readCatalogQuery(context, catalog) ?? initialPortQuery);
  const [detail, setDetail] = useState<CatalogRow | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailRetry, setDetailRetry] = useState(0);
  const [groupQ, setGroupQ] = useState('');
  const [access, setAccess] = useState(false);
  const groups = access && canAdminister;
  const [groupCursors, setGroupCursors] = useState<string[]>([]);
  const [page, setPage] = useState<CatalogPage>();
  const [catalogScope] = useState(() => new AbortController());
  const [groupPage, setGroupPage] = useState<Page<Group>>();
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState(false);
  const [version, setVersion] = useState(0);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [applicabilityDraft, setApplicabilityDraft] = useState<ApplicabilityDraft>();
  const [applicabilityError, setApplicabilityError] = useState(false);
  const showProperties = visible && !groups && (!editor || (editor.kind === 'lifecycle' && editor.keepPropertiesOpen));
  const [confirmation, setConfirmation] = useState<Change | null>(null);
  const [operation, setOperation] = useState(() => readTrackedIntent(key));
  const [notice, setNotice] = useState<Notice | null>(null);
  const [conflicted, setConflicted] = useState(false);
  const [running, setRunning] = useState(false);
  const live = useRef(false);
  const busy = useRef(false);
  const focus = useRef<HTMLElement | null>(null);
  const firstAction = useRef<HTMLButtonElement>(null);
  const firstGroupField = useRef<HTMLSelectElement>(null);
  const firstPortField = useRef<HTMLInputElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const table = useRef<HTMLDivElement>(null);
  const pendingRowFocus = useRef<string | null>(null);
  const pendingActionFocus = useRef<HTMLElement | null>(null);
  const confirmButton = useRef<HTMLButtonElement>(null);
  const invalidUuid = useRef<string | null>(null);
  const wasConfirming = useRef(false);
  const assignmentReads = useRef<AbortController | null>(null);
  const conflictRead = useRef<AbortController | null>(null);
  const applicabilityRead = useRef<AbortController | null>(null);
  const loadApplicability = useCallback<LoadApplicability>((query, signal) =>
    libraryRequest<ApplicabilityPage>(context, endpoint + '/applicability/query',
      AbortSignal.any([signal, catalogScope.signal]), query), [context, endpoint, catalogScope]);
  const draftMedium = editor?.kind === 'metadata' ? (editor.port ?? editor.cable)?.medium : undefined;
  const validSelection = applicabilityDraft?.selected.filter(({ medium }) => medium === draftMedium);
  const originalIds = new Set(applicabilityDraft?.base.map(({ id }) => id));
  const unavailableSelection = validSelection?.some(({ active, id }) => !active && !originalIds.has(id));

  function closeAssignments() {
    assignmentReads.current?.abort();
    assignmentReads.current = null;
    setAccess(false);
    setGroupPage(undefined);
    setGroupQ('');
    setGroupCursors([]);
  }

  function handleError(error: unknown, denied?: LibraryDeniedScope) {
    if (!live.current) return;
    if (librarySessionDenied(error)) { onSessionChanged(); return; }
    if (error instanceof LibraryError && error.code === 'library_access_denied') {
      if (denied === 'assignments') {
        closeAssignments();
        setEditor(null);
      }
      if (denied === 'write') {
        conflictRead.current?.abort();
        applicabilityRead.current?.abort();
        setApplicabilityDraft(undefined);
        setEditor(null);
      }
      onDenied(denied);
      setConfirmation(null);
      if (denied === 'catalog') {
        catalogScope.abort();
        setPage(undefined);
        setDetail(null);
        applicabilityRead.current?.abort();
        setApplicabilityDraft(undefined);
        setEditor(null);
      }
    }
    const code = error instanceof LibraryError ? error.code : 'unavailable';
    setNotice(Object.prototype.hasOwnProperty.call(copy, code) ? code as Notice : 'unavailable');
  }

  function choose(id: string | null, replace = false) {
    setDetail(null);
    setDetailError(null);
    setSelected(id);
    if (location.pathname !== libraryRoute) return;
    const url = id ? libraryRoute + '?id=' + id : libraryRoute;
    if (replace) history.replaceState(history.state, '', url);
    else if (location.pathname + location.search !== url) {
      const { catalogQuery: _previous, ...state } = history.state ?? {};
      history.pushState(state, '', url);
      saveCatalogQuery(context, catalog, query);
    }
  }

  useEffect(() => {
    if (visible && location.pathname === libraryRoute) {
      saveCatalogQuery(context, catalog, query);
    }
  }, [visible, context, catalog, query]);

  useEffect(() => {
    live.current = true;
    const pop = () => {
      if (location.pathname !== libraryRoute) return;
      const saved = readCatalogQuery(context, catalog);
      const id = selectedFromUrl();
      if (id) closeAssignments();
      if (!busy.current) closeEditor();
      setSelected(id);
      if (saved) setQuery((current) => JSON.stringify(saved) === JSON.stringify(current) ? current : saved);
    };
    window.addEventListener('popstate', pop);
    if (operation && canWrite) void checkOutcome(operation);
    return () => {
      live.current = false;
      assignmentReads.current?.abort();
      conflictRead.current?.abort();
      applicabilityRead.current?.abort();
      window.removeEventListener('popstate', pop);
    };
  }, [context]);

  useEffect(() => {
    if (!visible) {
      conflictRead.current?.abort();
      applicabilityRead.current?.abort();
      setApplicabilityDraft(undefined);
      setConfirmation(null);
      setEditor(null);
    }
    else if (selected && !location.search && selected !== invalidUuid.current) choose(selected, true);
  }, [visible]);

  useEffect(() => {
    if (!canAdminister) closeAssignments();
    if (!canWrite || (!canAdminister && (editor?.kind === 'group' ||
        (editor?.kind === 'lifecycle' && editor.action === 'delete')))) {
      conflictRead.current?.abort();
      applicabilityRead.current?.abort();
      setApplicabilityDraft(undefined);
      setEditor(null);
      setConfirmation(null);
    }
  }, [role]);

  useEffect(() => {
    if (!visible) return;
    const assignmentScope = groups ? assignmentReads.current : null;
    if (groups && !assignmentScope) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, (assignmentScope ?? catalogScope).signal]);
    const params = new URLSearchParams({ q: groupQ, state: 'assigned' });
    const cursor = groupCursors.at(-1);
    if (cursor) params.set('cursor', cursor);
    setLoading(true);
    setListError(false);
    const timer = window.setTimeout(async () => {
      try {
        if (groups) {
          const value = await libraryRequest<Page<Group>>(context, '/groups?' + params, signal);
          if (!signal.aborted) {
            if (cursor && !value.items.length) setGroupCursors((previous) => previous.slice(0, -1));
            else setGroupPage(value);
          }
        } else {
          const value = await libraryRequest<CatalogPage>(context, endpoint + '/query', signal, query);
          if (!signal.aborted) {
            setPage(value);
            if (query.page !== value.page) setQuery({ ...query, page: value.page });
          }
        }
      } catch (error) {
        if (!signal.aborted) {
          if (!groups) setPage(undefined);
          setListError(true);
          handleError(error, groups ? 'assignments' : 'catalog');
        }
      } finally { if (!signal.aborted) setLoading(false); }
    }, 140);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [context, visible, groups, query, groupQ, groupCursors, version, catalogScope]);

  useEffect(() => {
    setDetail(null);
    setDetailError(null);
    if (!showProperties || !selected) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, catalogScope.signal]);
    void libraryRequest<CatalogRow>(context, endpoint + '/' + selected, signal).then((value) => {
      if (!signal.aborted && value.id === selected) setDetail(value);
    }).catch((error: unknown) => {
      if (signal.aborted) return;
      if (error instanceof LibraryError && ['port_type_missing', 'mount_type_missing', 'mount_family_missing',
          'form_factor_missing', 'location_type_missing', 'cable_type_missing'].includes(error.code)) {
        invalidUuid.current = selected;
        choose(null, true);
      } else setDetailError(selected);
      handleError(error, 'catalog');
    });
    return () => controller.abort();
  }, [context, selected, showProperties, version, detailRetry, catalogScope]);

  function portNameButton(id: string) {
    return table.current?.querySelector<HTMLButtonElement>(`[data-port-id="${id}"] .port-name`);
  }

  function focusPort(id: string) {
    const trigger = portNameButton(id);
    pendingRowFocus.current = !trigger && table.current?.getAttribute('aria-busy') === 'true' ? id : null;
    (trigger ?? search.current)?.focus();
  }

  useEffect(() => {
    if (loading) return;
    if (pendingRowFocus.current && document.activeElement === search.current) portNameButton(pendingRowFocus.current)?.focus();
    if (pendingActionFocus.current && !pendingActionFocus.current.isConnected && document.activeElement === document.body) {
      search.current?.focus();
    }
    pendingRowFocus.current = null;
    pendingActionFocus.current = null;
  }, [loading]);

  function finish(id: string, value: Outcome) {
    if (!live.current) return;
    setNotice(value.status);
    if (value.status === 'unknown') {
      setConfirmation(null);
      if (editor?.kind === 'lifecycle') setEditor(null);
      onDenied();
      return;
    }
    removeTrackedIntent(key, id);
    setOperation(null);
    setConfirmation(null);
    setVersion((previous) => previous + 1);
    if (editor?.kind === 'lifecycle') setEditor(null);
    if (value.status === 'applied') {
      setEditor(null);
      if (value.action === 'delete') {
        focus.current = search.current;
        if (value.id === selected) choose(null, true);
      } else if (value.action === 'archive' || value.action === 'restore') {
        const nextState = value.action === 'restore' ? 'active' : 'archived';
        focus.current = value.id && selectedValue(query.filters.state, nextState)
          ? portNameButton(value.id) ?? search.current : search.current;
      }
      if (value.action !== 'assign') pendingActionFocus.current = focus.current;
      if (value.action === 'assign') onDenied();
    }
    if (value.status === 'revision_conflict') {
      setConflicted(true);
      if (editor?.kind !== 'metadata') setEditor(null);
    }
  }

  async function checkOutcome(id: string) {
    if (busy.current) return;
    busy.current = true;
    setRunning(true);
    try {
      finish(id, await libraryRequest<Outcome>(context, '/operations/' + id));
    } catch (error) {
      handleError(error);
    } finally {
      busy.current = false;
      if (live.current) setRunning(false);
    }
  }

  async function apply() {
    if (busy.current || operation || !confirmation) return;
    busy.current = true;
    setRunning(true);
    setNotice(null);
    const id = crypto.randomUUID();
    storeTrackedIntent(key, id);
    setOperation(id);
    try {
      finish(id, await libraryRequest<Outcome>(context, portCatalog ? '/operations' : endpoint + '/operations', undefined,
        { ...confirmation, operation_id: id, confirmed: true }));
    } catch (error) {
      if (!live.current) return;
      const definitive = error instanceof LibraryError &&
        ['invalid_request', 'intent_conflict', 'library_access_denied'].includes(error.code);
      if (definitive) {
        removeTrackedIntent(key, id);
        setOperation(null);
      }
      setConfirmation(null);
      if (editor?.kind === 'lifecycle') setEditor(null);
      handleError(error, confirmation.action === 'assign' || confirmation.action === 'delete' ? 'assignments' : 'write');
      if (!definitive && !librarySessionDenied(error)) setNotice('unknown');
    } finally {
      busy.current = false;
      if (live.current) setRunning(false);
    }
  }

  function open(event: MouseEvent<HTMLElement>, value: Editor) {
    focus.current = event.currentTarget;
    setNotice(null);
    setConflicted(false);
    setEditor(value);
    if (value.kind === 'lifecycle') {
      setConfirmation({ action: value.action, id: value.row.id, expected_revision: value.row.revision });
    }
  }

  function openMetadata(event: MouseEvent<HTMLElement>, row?: CatalogRow) {
    const values = { name: row?.name ?? '', description: row?.description ?? null };
    const color = coloredCatalog ? (row && 'color' in row ? row.color : '#426E99') : undefined;
    const existing = row && isFormFactor(row) ? row : null;
    const family = existing?.mount_family;
    const form = formCatalog ? {
      family: family ? { id: family.id, label: familyLabel(family, copy) } : null,
      width_mm: showDimension(existing?.width_mm ?? '', locale),
      height_mm: showDimension(existing?.height_mm ?? '', locale),
    } : undefined;
    const port = portCatalog ? {
      medium: row && isPort(row) ? row.medium : 'COPPER' as const,
      members: row && isPort(row) ? row.members.join('\n') : '1',
    } : undefined;
    const cable: CableCharacteristics | undefined = cableCatalog ? {
      medium: row && 'fiber_type' in row ? row.medium : 'COPPER',
      fiber_type: row && 'fiber_type' in row ? row.fiber_type : null,
    } : undefined;
    open(event, { kind: 'metadata', row, values, color, port, cable, form });
    if (managesApplicability) {
      setApplicabilityDraft(undefined);
      void refreshApplicability(row);
    }
  }

  async function refreshApplicability(row?: CatalogRow, previous?: ApplicabilityDraft) {
    applicabilityRead.current?.abort();
    const controller = new AbortController();
    applicabilityRead.current = controller;
    setApplicabilityError(false);
    try {
      const base = row ? await readAssignedApplicability(loadApplicability, row, controller.signal) : [];
      const selectedBefore = new Set(previous?.selected.map(({ id }) => id));
      const oldBase = new Set(previous?.base.map(({ id }) => id));
      const nextBase = new Set(base.map(({ id }) => id));
      const additions = previous?.selected.filter(({ id }) => !oldBase.has(id) && !nextBase.has(id)) ?? [];
      const restored: ApplicabilityReference[] = [];
      for (let offset = 0; offset < additions.length; offset += 100) {
        const ids = additions.slice(offset, offset + 100).map(({ id }) => id);
        const { items } = await loadApplicability({ view: 'references', ids }, controller.signal);
        restored.push(...items);
      }
      if (controller.signal.aborted) return false;
      setApplicabilityDraft({
        base, selected: [...base.filter(({ id }) => !oldBase.has(id) || selectedBefore.has(id)), ...restored],
      });
      setNotice(restored.length === additions.length ? null : 'applicabilityDraftMissing');
      return true;
    } catch (error) {
      if (!controller.signal.aborted) {
        if (error instanceof LibraryError && error.code === 'revision_conflict') setConflicted(true);
        else setApplicabilityError(true);
        handleError(error, 'catalog');
      }
      return false;
    }
  }

  async function keepMetadataDraft(current?: CatalogRow) {
    if (managesApplicability && !await refreshApplicability(current, applicabilityDraft)) return;
    setEditor((draft) => draft?.kind === 'metadata' ? { ...draft, row: current, current: undefined } : draft);
    setConflicted(false);
    if (!managesApplicability) setNotice(null);
  }

  function openLifecycle(event: MouseEvent<HTMLButtonElement>, row: CatalogRow, action: Action) {
    open(event, { kind: 'lifecycle', row, action });
  }

  function closeEditor() {
    if (busy.current) return;
    conflictRead.current?.abort();
    applicabilityRead.current?.abort();
    setApplicabilityDraft(undefined);
    setEditor(null);
    setConfirmation(null);
  }

  function review(event: FormEvent) {
    event.preventDefault();
    if (editor?.kind === 'group' && editor.group) {
      setConfirmation({ action: 'assign', group_id: editor.group.group_id,
        expected_revision: editor.group.revision, role: editor.selection });
    } else if (editor?.kind === 'metadata') {
      const { form, color, port, cable, values } = editor;
      const width = form && parseDimension(form.width_mm);
      const height = form && parseDimension(form.height_mm);
      if (form && (!width || !height)) {
        setNotice('dimensionFormat');
        return;
      }
      const data = {
        ...values, ...(color && { color }),
        ...(port && { medium: port.medium, members: port.members.split('\n') }),
        ...cable,
        ...(form && width && height && { mount_family_id: form.family?.id ?? null, width_mm: width, height_mm: height }),
      };
      const row = editor.row;
      const structural = (row && isPort(row) && port &&
        (row.medium !== port.medium || row.members.join('\n') !== port.members)) ||
        (row && 'fiber_type' in row && cable &&
          (row.medium !== cable.medium || row.fiber_type !== cable.fiber_type));
      const changed = validSelection && (validSelection.length !== originalIds.size ||
        validSelection.some(({ id }) => !originalIds.has(id)));
      const applicability = validSelection && (!row || structural || changed)
        ? validSelection.map(({ id, revision }) => ({ id, revision })).sort((a, b) => a.id.localeCompare(b.id))
        : undefined;
      setConfirmation(editor.row
        ? { action: 'edit', id: editor.row.id, expected_revision: editor.row.revision, data, applicability }
        : { action: 'create', data, applicability });
    }
  }

  const loadGroups = useCallback(async (query: string, cursor: string | null, signal: AbortSignal) => {
    const scope = assignmentReads.current;
    if (!scope) throw new DOMException('Assignment context closed', 'AbortError');
    const scopedSignal = AbortSignal.any([signal, scope.signal]);
    const params = new URLSearchParams({ q: query, state: 'unassigned' });
    if (cursor) params.set('cursor', cursor);
    const result = await libraryRequest<Page<Group>>(context, '/groups?' + params, scopedSignal).catch((error: unknown) => {
      scopedSignal.throwIfAborted();
      throw error;
    });
    scopedSignal.throwIfAborted();
    return {
      items: result.items.map((row) => ({ id: row.group_id, label: row.name + ' · ' + row.group_id })),
      nextCursor: result.next_cursor,
    };
  }, [context]);

  const loadFamilies = useCallback(async (query: string, cursor: string | null, signal: AbortSignal) => {
    const params = new URLSearchParams({ q: query });
    if (cursor) params.set('cursor', cursor);
    const result = await libraryRequest<Page<FamilyReference>>(context, '/mount-families/selector?' + params,
      AbortSignal.any([signal, catalogScope.signal]));
    return {
      items: result.items.map((row) => ({ id: row.id, label: familyLabel(row, copy) })),
      nextCursor: result.next_cursor,
    };
  }, [context, catalogScope, copy]);

  async function inspectRecord(row: CatalogRow) {
    conflictRead.current?.abort();
    const controller = new AbortController();
    conflictRead.current = controller;
    try {
      const current = await libraryRequest<CatalogRow>(context, endpoint + '/' + row.id, controller.signal);
      if (!controller.signal.aborted && current.id === row.id) setEditor((draft) => draft?.kind === 'metadata' && draft.row?.id === row.id
        ? { ...draft, current } : draft);
    } catch (error) { if (!controller.signal.aborted) handleError(error, 'catalog'); }
  }

  useEffect(() => {
    if (confirmation) confirmButton.current?.focus();
    else if (wasConfirming.current) (firstPortField.current ?? firstGroupField.current)?.focus();
    wasConfirming.current = !!confirmation;
  }, [confirmation]);

  const editBlocked = !!operation || running || loading || listError;
  const currentPort = detail?.id === selected ? detail : null;
  const propertiesMedium = currentPort && (isPort(currentPort) || isCable(currentPort))
    ? currentPort.medium : undefined;
  const confirmedApplicability = confirmation && 'applicability' in confirmation ? confirmation.applicability : undefined;
  const confirmedIds = new Set(confirmedApplicability?.map(({ id }) => id));
  const title = editor?.kind === 'metadata' ? copy[editor.row ? 'edit' : 'create']
    : editor?.kind === 'group' ? copy[editor.create ? 'grant' : 'assign'] : editor ? copy[editor.action] : '';
  const target = editor?.kind === 'metadata' ? editor.values.name : editor?.kind === 'group' ? editor.group?.name : editor?.row.name;

  function applyFilter(column: PortColumn, selection: ValueSelection | undefined, direction?: SortDirection) {
    const previous = query.filters[column];
    const unchanged = selection === previous || (selection && previous?.mode === selection.mode &&
      previous.values.length === selection.values.length && selection.values.every((value) => previous.values.includes(value)));
    if (unchanged && (!direction || (query.sort === column && query.direction === direction))) return;
    const filters = { ...query.filters };
    if (selection) filters[column] = selection;
    else delete filters[column];
    setQuery({ ...query, filters, page: 1, ...(direction && { sort: column, direction }) });
  }

  const tableProps = {
    selected, copy, canWrite, canAdminister, loading, editBlocked, duplicateNames: page?.duplicate_names ?? [],
    controls: { endpoint, context, query, signal: catalogScope.signal, applyFilter, onFilterError: (error: unknown) => {
      if (librarySessionDenied(error) || (error instanceof LibraryError && error.code === 'library_access_denied')) {
        handleError(error, 'catalog');
      }
    } },
    openProperties: choose, edit: openMetadata, lifecycle: openLifecycle,
  };

  return <div className="administration library-catalog">
    <div className="administration-toolbar library-toolbar">
      {groups ? <button type="button" onClick={closeAssignments}>{copy.back}</button> :
        canWrite && <button className="primary" type="button" disabled={editBlocked}
          onClick={(event) => openMetadata(event)}>{copy.create}</button>}
      {groups && <button className="primary" type="button" disabled={editBlocked}
        onClick={(event) => open(event, { kind: 'group', create: true, selection: 'auditor' })}>{copy.grant}</button>}
      {!groups && portCatalog && canAdminister && <button type="button" onClick={() => {
        assignmentReads.current = new AbortController();
        setAccess(true);
      }}>{copy.access}</button>}
      <div className="library-filters">
        <input ref={search} type="search" aria-label={groups ? copy.groupSearch : copy.search}
          placeholder={groups ? copy.groupSearch : copy.search} maxLength={groups ? 64 : 255} value={groups ? groupQ : query.q}
          onChange={(event) => {
            if (groups) { setGroupCursors([]); setGroupQ(event.target.value); }
            else setQuery({ ...query, q: event.target.value, page: 1 });
          }} />
      </div>
    </div>
    {visible && <div ref={table} className="compact-table-scroll" aria-busy={loading}
      role="region" aria-label={groups ? copy.access : copy.title} tabIndex={0}>
      {groups ? <table className="compact-table">
        <thead><tr><th scope="col">{copy.group}</th><th scope="col">{copy.role}</th><th scope="col"><span className="sr-only">{copy.assign}</span></th></tr></thead>
        <tbody>{groupPage?.items.map((group) => <tr key={group.group_id}>
          <th scope="row"><span className="compact-table-text">{group.name}</span>
            <small className="compact-table-text compact-table-identifier">{group.group_id}</small></th>
          <td>{copy[group.role ?? 'none']}</td>
          <td><button type="button" disabled={editBlocked || group.protected} onClick={(event) =>
            open(event, { kind: 'group', group, selection: group.role })}>{copy.assign}</button></td>
        </tr>)}</tbody>
      </table> : portCatalog
        ? <PortTypeTable {...tableProps} rows={page?.items.filter(isPort) ?? []} />
        : <MountTypeTable {...tableProps} rows={page?.items ?? []} formFactors={formCatalog}
            cableTypes={cableCatalog} locale={locale} />}
    </div>}
    {!loading && !listError && (groups ? groupPage?.items.length === 0 : page?.total === 0) &&
      <p role="status">{groups ? copy.empty : copy[page?.has_any ? 'noMatches' : 'emptyCatalog']}</p>}
    <div className="workspace-actions" role="status">
      {notice && copy[notice]} {loading && copy.loading} {running && copy.working}
      {listError && <button type="button" onClick={() => setVersion(version + 1)}>{copy.retry}</button>}
      {operation && <>
        <button type="button" disabled={running || !canWrite} onClick={() => void checkOutcome(operation)}>{copy.check}</button>
        <button type="button" disabled={running} onClick={() => {
          removeTrackedIntent(key, operation); setOperation(null);
        }}>{copy.forget}</button>
      </>}
    </div>
    {groups ? <div className="workspace-actions">
      <button type="button" disabled={loading || !groupCursors.length} onClick={() =>
        setGroupCursors(groupCursors.slice(0, -1))}>{copy.previous}</button>
      <button type="button" disabled={loading || listError || !groupPage?.next_cursor} onClick={() => {
        if (groupPage?.next_cursor) setGroupCursors([...groupCursors, groupPage.next_cursor]);
      }}>{copy.next}</button>
    </div> : page && <TablePagination page={page.page} size={page.size} sizes={page.page_sizes}
      total={page.total} copy={copy} loading={loading} onPage={(next) => setQuery({ ...query, page: next })}
      onSize={(size) => setQuery({ ...query, size, page: 1 })} />}
    {showProperties && selected &&
      <LibraryTypeProperties key={selected} row={currentPort} error={detailError === selected} copy={copy} locale={locale}
        close={() => choose(null)} retry={() => setDetailRetry((previous) => previous + 1)}
        restoreFocus={() => focusPort(selected)}
        applicability={currentPort && propertiesMedium && <CableApplicability
          source={currentPort.id} medium={propertiesMedium} copy={copy} load={loadApplicability}
          onError={(error) => handleError(error, 'catalog')} />}
        commands={canWrite ? { canDelete: canAdminister, blocked: !!operation || running,
          edit: openMetadata, lifecycle: (event, row, action) =>
            open(event, { kind: 'lifecycle', row, action, keepPropertiesOpen: action === 'delete' }) } : undefined} />}
    {editor && canWrite && visible && (editor.kind !== 'group' || groups) &&
      (editor.kind !== 'lifecycle' || editor.action !== 'delete' || canAdminister) &&
      <WorkspaceDialog title={title} descriptionId={confirmation
        ? editor.kind === 'lifecycle' ? 'library-confirm-target library-confirm-impact' : 'library-confirm-target'
        : undefined}
      initialFocus={editor.kind === 'group' && !editor.create ? firstGroupField
        : editor.kind === 'lifecycle' ? firstAction : undefined}
      close={closeEditor} restoreFocus={() => {
        if (focus.current?.isConnected && !focus.current.closest('[hidden]')) focus.current.focus();
        else search.current?.focus();
      }}>
      {confirmation ? <div className="workspace-lifecycle-confirmation">
        <h2>{title}</h2><p id="library-confirm-target">{target}
          {editor.kind === 'metadata' && editor.row && <small>{editor.row.id}</small>}
          {editor.kind === 'lifecycle' && <small>{editor.row.id}</small>}
          {editor.kind === 'group' && <small>{editor.group?.group_id}</small>}
        </p>
        {editor.kind === 'lifecycle' && <p id="library-confirm-impact">{copy[`${editor.action}Impact`]}
          {managesApplicability && editor.action === 'delete' && ' ' + copy.applicabilityDelete}
        </p>}
        {confirmedApplicability && <p>{copy.applicabilityChange
          .replace('{added}', String(confirmedApplicability.filter(({ id }) => !originalIds.has(id)).length))
          .replace('{removed}', String([...originalIds].filter((id) => !confirmedIds.has(id)).length))}</p>}
        {editor.kind === 'group' && <p>{copy[editor.group?.role ?? 'none']} → {copy[editor.selection ?? 'none']}</p>}
        {editor.kind === 'metadata' && editor.cable && <p>
          {copy[editor.cable.medium === 'COPPER' ? 'copper' : 'fiber']} · {cableModeLabel(editor.cable, copy)}
        </p>}
        {editor.kind === 'metadata' && editor.form && (confirmation.action === 'create' || confirmation.action === 'edit')
          && 'width_mm' in confirmation.data && <p>
            {showDimension(confirmation.data.width_mm, locale)} × {showDimension(confirmation.data.height_mm, locale)}
            {' · '}{editor.form.family?.label ?? copy.noFamily}
          </p>}
        <div className="workspace-actions">
          <button ref={firstAction} type="button" disabled={running} onClick={() => {
            if (editor.kind === 'lifecycle') closeEditor();
            else {
              if (editor.kind === 'group' && editor.create) setEditor({ ...editor, group: undefined });
              setConfirmation(null);
            }
          }}>{copy.cancel}</button>
          <button ref={editor.kind === 'lifecycle' ? undefined : confirmButton} className="primary" type="button"
            disabled={running || !!operation} onClick={() => void apply()}>{running ? copy.saving : copy.confirm}</button>
        </div>
      </div> : <form onSubmit={review}>
        <h2>{title}</h2>
        {editor.kind === 'metadata' && <>
          <label>{copy.name}<input ref={firstPortField} name="name" required maxLength={255} value={editor.values.name}
            onChange={(event) => setEditor({ ...editor, values: { ...editor.values, name: event.target.value } })} /></label>
          <label>{copy.description}<textarea value={editor.values.description ?? ''} rows={2}
            onChange={(event) => setEditor({ ...editor, values: { ...editor.values, description: event.target.value || null } })} /></label>
          {editor.port && <label>{copy.medium}<select value={editor.port.medium} onChange={(event) =>
            setEditor({ ...editor, port: { ...editor.port!, medium: event.target.value as PortInput['medium'] } })}>
            <option value="COPPER">{copy.copper}</option><option value="FIBER">{copy.fiber}</option>
          </select></label>}
          {editor.cable && <>
            <label>{copy.medium}<select value={editor.cable.medium} onChange={(event) => {
              const medium = event.target.value as CableCharacteristics['medium'];
              setEditor({ ...editor, cable: { medium, fiber_type: null } });
            }}>
              <option value="COPPER">{copy.copper}</option><option value="FIBER">{copy.fiber}</option>
            </select></label>
            {editor.cable.medium === 'FIBER' && <label>{copy.fiber_type}
              <select value={editor.cable.fiber_type ?? ''} onChange={(event) => setEditor({
                ...editor, cable: { medium: 'FIBER', fiber_type: (event.target.value || null) as CableCharacteristics['fiber_type'] },
              })}>
                <option value="">{copy.opticalUnknown}</option><option value="SM">SM</option><option value="MM">MM</option>
              </select>
            </label>}
          </>}
          {editor.color !== undefined && <ColorField value={editor.color}
            onChange={(color) => setEditor({ ...editor, color })}
            copy={{ label: copy.color, palette: copy.colorPalette, custom: copy.customColor,
              hex: copy.hexColor, invalid: copy.colorFormat }} />}
          {editor.form && <>
            <div className="workspace-current-metadata">
              <strong>{copy.mount_family_id}</strong>
              <p>{editor.form.family?.label ?? copy.noFamily}</p>
              <div className="workspace-actions">
                <button type="button" onClick={() => setEditor({ ...editor, form: { ...editor.form!, picking: !editor.form!.picking } })}>
                  {editor.form.picking ? copy.cancel : copy.chooseFamily}
                </button>
                {editor.form.family && <button type="button"
                  onClick={() => setEditor({ ...editor, form: { ...editor.form!, family: null } })}>{copy.clearFamily}</button>}
              </div>
            </div>
            {editor.form.picking && <SearchCombobox maxLength={255} loadPage={loadFamilies}
              onError={(error) => handleError(error, 'catalog')}
              onSelect={(family) => {
                if (!family) return;
                setEditor({ ...editor, form: { ...editor.form!, family, picking: false } });
                firstPortField.current?.focus();
              }}
              copy={{ label: copy.findFamily, loading: copy.loading, empty: copy.noFamilies, unavailable: copy.unavailable,
                retry: copy.retry, more: copy.moreValues, expand: copy.expandFamilies,
                collapse: copy.collapseFamilies, clear: copy.clearFamilySearch }} />}
            {(['width_mm', 'height_mm'] as const).map((field) => <label key={field}>{copy[field]}
              <input name={field} required inputMode="decimal" maxLength={13} value={editor.form![field]}
                onChange={(event) => setEditor({ ...editor, form: { ...editor.form!, [field]: event.target.value } })} />
            </label>)}
          </>}
          {editor.port && <>
            <label>{copy.members}<textarea required rows={4} value={editor.port.members} aria-describedby="port-members-hint"
              onChange={(event) => setEditor({ ...editor, port: { ...editor.port!, members: event.target.value } })} /></label>
            <small id="port-members-hint">{copy.memberHint}</small>
          </>}
          {draftMedium && (applicabilityDraft
            ? <CableApplicability key={draftMedium} medium={draftMedium} copy={copy} load={loadApplicability}
              draft={applicabilityDraft}
              mediumChanged={!!editor.row && (isPort(editor.row) || isCable(editor.row)) &&
                draftMedium !== editor.row.medium}
              allowAdd={editor.row?.active ?? true}
              onError={(error) => handleError(error, 'catalog')}
              onSelection={(selected) => setApplicabilityDraft({ ...applicabilityDraft, selected })} />
            : !conflicted && <p role="status">{copy[applicabilityError ? 'unavailable' : 'loading']}
              {applicabilityError && <button type="button" onClick={() => void refreshApplicability(editor.row)}>
                {copy.retry}
              </button>}
            </p>)}
          {conflicted && managesApplicability && !editor.row && <button type="button"
            onClick={() => void keepMetadataDraft()}>{copy.keepDraft}</button>}
          {conflicted && editor.row && <div className="workspace-conflict">
            <button type="button" onClick={() => void inspectRecord(editor.row!)}>{copy.inspect}</button>
            {editor.current && <>
              <div className="workspace-current-metadata">
                <strong>{editor.current.name}</strong><p>{editor.current.description}</p>
                <p>{isPort(editor.current) && <>
                  {editor.current.members.join(', ')} · {copy[editor.current.medium === 'COPPER' ? 'copper' : 'fiber']} ·{' '}
                </>}{'color' in editor.current && editor.current.color}</p>
                {isFormFactor(editor.current) && <p>
                  {showDimension(editor.current.width_mm, locale)} × {showDimension(editor.current.height_mm, locale)}
                  {' · '}{editor.current.mount_family ? familyLabel(editor.current.mount_family, copy) : copy.noFamily}
                </p>}
                {'fiber_type' in editor.current && <p>
                  {copy[editor.current.medium === 'COPPER' ? 'copper' : 'fiber']} · {cableModeLabel(editor.current, copy)}
                </p>}
              </div>
              <button type="button" onClick={() => void keepMetadataDraft(editor.current)}>{copy.keepDraft}</button>
            </>}
          </div>}
        </>}
        {editor.kind === 'group' && <>
          {editor.create && <SearchCombobox maxLength={64} loadPage={loadGroups} onError={(error) => {
            if (assignmentReads.current && !(error instanceof DOMException && error.name === 'AbortError')) {
              handleError(error, 'assignments');
            }
          }}
            onSelect={(option) => setEditor({ ...editor, group: option ? {
              group_id: option.id, name: option.label, role: null, revision: null, protected: false,
            } : undefined })}
            copy={{ label: workspaceCopy.findGroup, loading: workspaceCopy.loading, empty: workspaceCopy.noGroups,
              unavailable: workspaceCopy.unavailable, retry: workspaceCopy.retry, more: workspaceCopy.moreGroups,
              expand: workspaceCopy.expandGroups, collapse: workspaceCopy.collapseGroups, clear: workspaceCopy.clearGroups }} />}
          {!editor.create && <p>{editor.group?.name}</p>}
          <label>{copy.role}<select ref={firstGroupField} value={editor.selection ?? ''}
            onChange={(event) => setEditor({ ...editor, selection: (event.target.value || null) as LibraryRole | null })}>
            {!editor.create && <option value="">{copy.none}</option>}
            {(['auditor', 'operator', 'administrator'] as const).map((value) =>
              <option key={value} value={value}>{copy[value]}</option>)}
          </select></label>
        </>}
        {notice && <p role="status">{copy[notice]}</p>}
        <div className="workspace-actions">
          <button type="button" onClick={closeEditor}>{copy.cancel}</button>
          {operation && <button type="button" disabled={running} onClick={() => void checkOutcome(operation)}>
            {copy.check}</button>}
          <button className="primary" type="submit"
            disabled={running || !!operation || conflicted || (editor.kind === 'group' && !editor.group) ||
              (!!draftMedium && (!applicabilityDraft || unavailableSelection))}>{copy.review}</button>
        </div>
      </form>}
    </WorkspaceDialog>}
  </div>;
}
