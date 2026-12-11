import { memo, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { ColumnFilter, type OptionsPage, type SortDirection, type ValueSelection } from './column-filter';
import type { Locale } from './i18n';
import { libraryRequest } from './library-api';
import { libraryMessages } from './library-i18n';
import { TablePagination } from './table-pagination';
import {
  reportTransceiverAccess, transceiverColumns, transceiverEndpoint, useTransceiverOperation,
  type Criteria, type Definition, type DefinitionLabel, type LifecycleCommand, type Medium, type OperationResult, type TransceiverAccess, type TransceiverColumn,
  type TransceiverPage, type TransceiverQuery, type TransceiverRow,
} from './transceiver-api';
import {
  MetadataFields, TransceiverConfirm, blankMetadata, definitionLabel, manufacturerLabel, mediumLabel, nameWithIdentifier,
  normalizeMetadata, portLabel, templateLabel,
} from './transceiver-controls';
import { transceiverMessages } from './transceiver-i18n';
import { WorkspaceDialog } from './workspace-surfaces';
import { CatalogIcon } from './catalog-table-controls';

const queryKey = 'netmap.transceivers.query';
const initialQuery: TransceiverQuery = { q: '', filters: {}, sort: 'name', direction: 'asc', page: 1 };
const searchDebounceMs = 180;
const pageSizes = [25, 50, 100];

export function forgetTransceiverQuery() {
  try { sessionStorage.removeItem(queryKey); } catch { /* The active component holds the query. */ }
}

function readQuery(context: string): TransceiverQuery {
  try {
    const saved = JSON.parse(sessionStorage.getItem(queryKey) ?? 'null');
    const query = saved?.query;
    if (saved?.context === context && typeof query?.q === 'string' && query.q.length <= 255 &&
        transceiverColumns.includes(query.sort) && ['asc', 'desc'].includes(query.direction) &&
        Number.isSafeInteger(query.page) && query.page > 0 && (!query.size || pageSizes.includes(query.size)) &&
        query.filters && Object.entries(query.filters).every(([key, value]) => {
          const selection = value as ValueSelection | null;
          return transceiverColumns.includes(key as TransceiverColumn) && selection &&
            ['include', 'exclude'].includes(selection.mode) && Array.isArray(selection.values) &&
            selection.values.every((item) => typeof item === 'string');
        })) return query;
  } catch { /* Start with the initial selection when storage is unavailable. */ }
  return initialQuery;
}

function loadRowFocus(context: string): string | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(queryKey) ?? 'null');
    return saved?.context === context && typeof saved.row === 'string' ? saved.row : null;
  } catch { return null; }
}

function storeQuery(context: string, query: TransceiverQuery, row: string | null) {
  try { sessionStorage.setItem(queryKey, JSON.stringify({ context, query, row })); }
  catch { /* The active tab holds the query. */ }
}

function TableHeader({ field, access, locale, criteria, direction, apply }: {
  field: TransceiverColumn; access: TransceiverAccess; locale: Locale; criteria: Criteria; direction?: SortDirection;
  apply: (column: TransceiverColumn, selection: ValueSelection | undefined, direction?: SortDirection) => void;
}) {
  const copy = transceiverMessages[locale];
  const common = libraryMessages[locale];
  const { context } = access;
  const load = useCallback(async (search: string, after: string | null, signal: AbortSignal) => {
    const page = await libraryRequest<OptionsPage & {
      references: Record<string, DefinitionLabel & { medium: Medium | null; cardinality: number | null }>;
    }>(context, transceiverEndpoint + '/options', signal, { ...criteria, column: field, search, after });
    return { ...page, labels: Object.fromEntries(Object.entries(page.references).map(([id, row]) =>
      [id, row.medium && row.cardinality !== null ? portLabel(row, row.medium, row.cardinality, locale) : definitionLabel(row)])) };
  }, [context, criteria, field, locale]);
  function valueLabel(value: string) {
    if (value === '') return field === 'manufacturer' ? copy.unknownManufacturer : copy.unassigned;
    if (field === 'medium' && (value === 'COPPER' || value === 'FIBER')) return mediumLabel(value, locale);
    if (field === 'state' && (value === 'draft' || value === 'published' || value === 'published_with_draft' || value === 'archived')) return copy[value];
    if (field === 'mount' || field === 'port' || field === 'manufacturer') return copy[field];
    return value;
  }
  return <th scope="col" aria-sort={direction === 'asc' ? 'ascending' : direction === 'desc' ? 'descending' : undefined}>
    <ColumnFilter title={copy[field]} copy={common} direction={direction} selection={criteria.filters[field]}
      searchable={!['medium', 'state', 'fiber_type'].includes(field)} valueLabel={valueLabel} load={load}
      onError={(error) => reportTransceiverAccess(error, access, 'catalog')}
      apply={(selection, sort) => apply(field, selection, sort)} />
  </th>;
}

const TableRows = memo(function TableRows({ rows, locale, role, open }: {
  rows: TransceiverRow[]; locale: Locale; role: TransceiverAccess['role'];
  open: (row: TransceiverRow, action?: LifecycleCommand['action']) => void;
}) {
  const copy = transceiverMessages[locale];
  return <tbody>{rows.map((row) => {
    const label = templateLabel(row);
    const transition = row.state === 'archived' ? 'restore' : 'archive';
    return <tr key={row.id}>
      <th scope="row"><div className="port-title">
        <button type="button" className="port-name" data-template={row.id} aria-label={label} title={label + ' (' + row.id + ')'}
          onClick={() => open(row)}>{row.name}</button>
        {row.display_identifier && <small className="port-identifier" title={row.id}>{row.display_identifier}</small>}
      </div></th>
      <td><span className="compact-table-text">{row.model || '—'}</span></td>
      <td><span className="compact-table-text" title={row.manufacturer_id ?? undefined}>
        {manufacturerLabel(row.manufacturer_id && row.manufacturer ? {
          id: row.manufacturer_id, name: row.manufacturer, active: !!row.manufacturer_active,
          display_identifier: row.manufacturer_identifier,
        } : null, locale)}
      </span></td>
      <td><span className="compact-table-text" title={row.mount_id ?? undefined}>
        {row.mount ? nameWithIdentifier(row.mount, row.mount_identifier) : '—'}
      </span></td>
      <td><span className="compact-table-text" title={row.port_id ?? undefined}>
        {row.port ? nameWithIdentifier(row.port, row.port_identifier) : '—'}
      </span></td>
      <td>{row.medium ? mediumLabel(row.medium, locale) : '—'}</td>
      <td>{row.cardinality ?? '—'}</td>
      <td>{row.fiber_type ?? '—'}</td>
      <td>{row.revision ?? '—'}</td>
      <td>{copy[row.state]}{row.state === 'archived' && row.has_draft && <small className="port-identifier">{copy.hasDraft}</small>}</td>
      <td><div className="compact-table-actions catalog-row-actions">
        <button type="button" className="catalog-icon-button" aria-label={copy.open + ' · ' + label} title={copy.open}
          onClick={() => open(row)}><span aria-hidden="true">↗</span></button>
        {role !== 'auditor' && <button type="button" className="catalog-icon-button"
          title={copy[transition === 'archive' ? 'archiveTemplate' : 'restoreTemplate']}
          aria-label={copy[transition === 'archive' ? 'archiveTemplate' : 'restoreTemplate'] + ' · ' + label}
          onClick={() => open(row, transition)}><CatalogIcon name={transition} /></button>}
        {role === 'administrator' && <button type="button" className="catalog-icon-button danger" title={copy.deleteTemplate}
          aria-label={copy.deleteTemplate + ' · ' + label} onClick={() => open(row, 'delete')}><CatalogIcon name="delete" /></button>}
      </div></td>
    </tr>;
  })}</tbody>;
});

export function TransceiverLibrary({ access, locale, visible, version, open, onChanged, removed }: {
  access: TransceiverAccess; locale: Locale; visible: boolean; version: number;
  open: (id: string, name?: string, created?: { duplicate: boolean }, action?: LifecycleCommand['action']) => void;
  onChanged: () => void; removed: ReadonlySet<string>;
}) {
  const copy = transceiverMessages[locale];
  const common = libraryMessages[locale];
  const [query, setQuery] = useState(() => readQuery(access.context));
  const [page, setPage] = useState<TransceiverPage>();
  const [loading, setLoading] = useState(true);
  const [readFailed, setReadFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [creating, setCreating] = useState(false);
  const [metadata, setMetadata] = useState(blankMetadata);
  const [manufacturer, setManufacturer] = useState<Definition | null>(null);
  const [invalidName, setInvalidName] = useState(false);
  const [forget, setForget] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const create = useRef<HTMLButtonElement>(null);
  const table = useRef<HTMLDivElement>(null);
  const returnRow = useRef<string | null>(loadRowFocus(access.context));
  const selectedRow = useRef(returnRow.current);
  const focusedRemovals = useRef(0);
  const read = useRef<AbortController | null>(null);
  const lastSearch = useRef(query.q);
  const operation = useTransceiverOperation(access, 'create');
  const [createFailure, setCreateFailure] = useState<'manufacturer_unavailable' | 'missing_target'>();
  const createError = createFailure === 'manufacturer_unavailable' ? copy[createFailure]
    : createFailure ? common[createFailure] : undefined;
  const canWrite = access.role !== 'auditor';
  const accessRef = useRef(access);
  accessRef.current = access;
  const openRef = useRef(open);
  openRef.current = open;
  const scope = useRef({ context: access.context, query });
  scope.current = { context: access.context, query };
  const selectRow = useCallback((row: TransceiverRow, action?: LifecycleCommand['action']) => {
    returnRow.current = row.id;
    selectedRow.current = row.id;
    storeQuery(scope.current.context, scope.current.query, row.id);
    openRef.current(row.id, templateLabel(row), undefined, action);
  }, []);

  useEffect(() => {
    storeQuery(access.context, query, selectedRow.current);
  }, [access.context, query]);

  useEffect(() => {
    if (!visible) return;
    const controller = new AbortController();
    read.current = controller;
    setLoading(true);
    setReadFailed(false);
    const timer = window.setTimeout(async () => {
      try {
        const result = await libraryRequest<TransceiverPage>(access.context, transceiverEndpoint + '/query', controller.signal, query);
        if (!controller.signal.aborted) setPage(result);
      } catch (error) {
        if (!controller.signal.aborted) {
          setReadFailed(true);
          reportTransceiverAccess(error, accessRef.current, 'catalog');
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, lastSearch.current === query.q ? 0 : searchDebounceMs);
    lastSearch.current = query.q;
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [access.context, query, retry, version, visible]);

  useEffect(() => {
    if (!visible) {
      setCreating(false);
      setForget(false);
    }
  }, [visible]);

  useEffect(() => {
    if (!visible) return;
    const deleted = removed.size > focusedRemovals.current;
    if (!deleted && (!returnRow.current || (!page && !readFailed))) return;
    const id = returnRow.current;
    const frame = requestAnimationFrame(() => {
      focusedRemovals.current = removed.size;
      returnRow.current = null;
      if (deleted) {
        if (selectedRow.current && removed.has(selectedRow.current)) {
          selectedRow.current = null;
          storeQuery(scope.current.context, scope.current.query, null);
        }
        search.current?.focus({ preventScroll: true });
      } else {
        (id && table.current?.querySelector<HTMLElement>('[data-template="' + CSS.escape(id) + '"]') ||
          search.current)?.focus({ preventScroll: true });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [visible, page, readFailed, removed]);

  function finish(result?: OperationResult) {
    if (!result) return;
    if (result.outcome.status !== 'applied' || !result.outcome.id) {
      setCreateFailure(result.outcome.status === 'manufacturer_unavailable' ? 'manufacturer_unavailable' : 'missing_target');
      return;
    }
    setCreating(false);
    onChanged();
    open(result.outcome.id, result.command?.action === 'create' ? result.command.data.name : undefined,
      { duplicate: result.outcome.duplicate_name });
  }

  const recovered = useRef(false);
  useEffect(() => {
    if (visible && canWrite && operation.pending && !operation.running && !recovered.current) {
      recovered.current = true;
      void operation.recover().then(finish);
    }
  }, [visible, canWrite]);

  function apply(column: TransceiverColumn, selection: ValueSelection | undefined, direction?: SortDirection) {
    read.current?.abort();
    setQuery((previous) => {
      const filters = { ...previous.filters };
      if (selection) filters[column] = selection;
      else delete filters[column];
      return { ...previous, filters, page: 1, ...(direction && { sort: column, direction }) };
    });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const data = normalizeMetadata(metadata);
    if (!data.name) { setInvalidName(true); return; }
    setCreateFailure(undefined);
    void operation.submit({ action: 'create', data }).then(finish);
  }

  const criteria = useMemo(() => ({ q: query.q, filters: query.filters }), [query.q, query.filters]);
  const restoreFocus = () => { if (visible) (create.current ?? search.current)?.focus(); };
  return <div className="administration library-catalog transceiver-library">
    <div className="administration-toolbar library-toolbar">
      {canWrite && <button ref={create} type="button" className="primary" disabled={!!operation.pending || operation.running}
        onClick={() => {
          setMetadata(blankMetadata); setManufacturer(null); setInvalidName(false); setCreateFailure(undefined); setCreating(true);
        }}>{copy.create}</button>}
      <div className="library-filters"><input ref={search} type="search" value={query.q} maxLength={255}
        aria-label={copy.search} placeholder={copy.search} onChange={(event) => {
          read.current?.abort(); setQuery({ ...query, q: event.target.value, page: 1 });
        }} /></div>
    </div>
    {visible && <div ref={table} className="compact-table-scroll" role="region" aria-label={copy.title} aria-busy={loading} tabIndex={0}>
      <table className="compact-table transceiver-table">
        <thead><tr>{transceiverColumns.map((field) => <TableHeader key={field} field={field} access={access} locale={locale}
          criteria={criteria} direction={query.sort === field ? query.direction : undefined} apply={apply} />)}
        <th scope="col"><span className="sr-only">{common.rowActions}</span></th></tr></thead>
        <TableRows rows={page?.items.filter((row) => !removed.has(row.id)) ?? []} locale={locale} role={access.role} open={selectRow} />
      </table>
    </div>}
    {!loading && !readFailed && page?.total === 0 && <p role="status">{page.has_any ? common.noMatches : copy.emptyLibrary}</p>}
    <div className="workspace-actions" role="status">
      {removed.size > 0 && copy.deleteDone}
      {loading && common.loading}
      {readFailed && <>{common.unavailable} <button type="button" onClick={() => setRetry(retry + 1)}>{common.retry}</button></>}
      {!creating && (operation.error ? common[operation.error] : operation.pending ? common.unknown : createError)}
      {!creating && operation.pending && canWrite && <>
        <button type="button" disabled={operation.running} onClick={() => void operation.recover().then(finish)}>{common.check}</button>
        <button type="button" disabled={operation.running} onClick={() => setForget(true)}>{copy.discardReceipt}</button>
      </>}
    </div>
    {page && <TablePagination page={page.page} size={page.size} sizes={page.page_sizes}
      total={page.total} copy={common} loading={loading}
      onPage={(next) => setQuery({ ...query, page: next })}
      onSize={(size) => setQuery({ ...query, size, page: 1 })} />}
    {visible && creating && canWrite && <WorkspaceDialog title={copy.create} close={() => {
      if (!operation.running) setCreating(false);
    }} restoreFocus={restoreFocus}>
      <form className="transceiver-form" onSubmit={submit}>
        <h2>{copy.create}</h2>
        <MetadataFields value={metadata} change={(value) => { setMetadata(value); setInvalidName(false); }} locale={locale}
          access={access} manufacturer={manufacturer} chooseManufacturer={(value) => {
            setManufacturer(value); setMetadata({ ...metadata, manufacturer_id: value?.id ?? null }); setCreateFailure(undefined);
          }}
          locked={!!operation.pending || operation.running} />
        <div role="status">{invalidName && copy.requiredName} {operation.error ? common[operation.error] : createError}</div>
        <div className="workspace-actions">
          <button type="button" disabled={operation.running} onClick={() => setCreating(false)}>{common.cancel}</button>
          <button type="submit" className="primary" disabled={!!operation.pending || operation.running}>{copy.create}</button>
          {operation.pending && !operation.running && <button type="button"
            onClick={() => void operation.recover().then(finish)}>{common.check}</button>}
        </div>
      </form>
    </WorkspaceDialog>}
    {visible && canWrite && forget && <TransceiverConfirm title={copy.discardReceiptQuestion}
      description={copy.discardReceiptDescription} cancel={common.cancel} confirm={copy.discardReceipt}
      close={() => setForget(false)} restoreFocus={restoreFocus} apply={() => {
        operation.dismissUnknown(); setForget(false); setRetry(retry + 1);
      }} />}
  </div>;
}
