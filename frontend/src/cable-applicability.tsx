import { useEffect, useEffectEvent, useId, useRef, useState } from 'react';
import { LibraryError, type ApplicabilityPage, type ApplicabilityQuery, type ApplicabilityReference,
  type CableCharacteristics } from './library-api';
import type { LibraryCopy } from './library-i18n';

type Medium = CableCharacteristics['medium'];
export type LoadApplicability = (query: ApplicabilityQuery, signal: AbortSignal) => Promise<ApplicabilityPage>;
export type ApplicabilityDraft = { base: ApplicabilityReference[]; selected: ApplicabilityReference[] };

export async function readAssignedApplicability(load: LoadApplicability, row: { id: string; revision: string },
  signal: AbortSignal) {
  const items: ApplicabilityReference[] = [];
  let cursor: string | null = null;
  do {
    const page = await load({ view: 'assigned', source_id: row.id, cursor }, signal);
    if (page.source_revision !== row.revision) throw new LibraryError('revision_conflict');
    items.push(...page.items);
    cursor = page.next_cursor;
  } while (cursor);
  return items;
}

export function CableApplicability({ source, medium, copy, load, onError, draft, onSelection,
  mediumChanged = false, allowAdd = true }: {
  source?: string; medium: Medium; copy: LibraryCopy; load: LoadApplicability;
  onError: (error: unknown) => void; draft?: ApplicabilityDraft;
  onSelection?: (selected: ApplicabilityReference[]) => void;
  mediumChanged?: boolean; allowAdd?: boolean;
}) {
  const heading = useId();
  const search = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState('');
  const [selectedOnly, setSelectedOnly] = useState(false);
  const [cursors, setCursors] = useState<string[]>([]);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ key: string; page: ApplicabilityPage | null }>();
  const edit = onSelection !== undefined && draft !== undefined;
  const local = edit && (selectedOnly || !allowAdd);
  const cursor = cursors.at(-1) ?? null;
  const key = JSON.stringify([source, medium, edit, q, cursor, attempt]);
  const active = result?.key === key ? result.page : undefined;
  const reportError = useEffectEvent(onError);

  useEffect(() => {
    if (local) return;
    const controller = new AbortController();
    const query: ApplicabilityQuery = edit
      ? { view: 'available', medium, q, cursor }
      : { view: 'assigned', source_id: source!, q, cursor };
    const timer = window.setTimeout(() => {
      void load(query, controller.signal).then((page) => {
        if (!controller.signal.aborted) setResult({ key, page });
      }).catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setResult({ key, page: null });
          reportError(error);
        }
      });
    }, q ? 140 : 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [source, medium, edit, local, q, cursor, key, load]);

  const selectedIds = new Set(draft?.selected.map(({ id }) => id));
  const originalIds = new Set(draft?.base.map(({ id }) => id));
  const shown = local
    ? draft.selected.filter((item) => item.name.toLocaleLowerCase().includes(q.trim().toLocaleLowerCase()))
    : active?.items ?? [];
  const shownIds = new Set(shown.map(({ id }) => id));
  const canAdd = allowAdd && shown.some(({ id }) => !selectedIds.has(id));
  const canRemove = shown.some(({ id }) => selectedIds.has(id));

  return <section className="cable-applicability" aria-labelledby={heading}>
    <h3 id={heading}>{copy.applicability}</h3>
    {edit && <>
      <div className="workspace-actions">
        {allowAdd && <button type="button" aria-pressed={!selectedOnly} onClick={() => {
          setSelectedOnly(false); setCursors([]);
        }}>{copy.applicabilityAvailable}</button>}
        {allowAdd && <button type="button" aria-pressed={selectedOnly} onClick={() => {
          setSelectedOnly(true); setCursors([]);
        }}>{copy.applicabilitySelected}</button>}
        <span role="status">{copy.applicabilityCount.replace('{count}', String(draft.selected.length))}</span>
      </div>
      {(mediumChanged || draft.selected.some((item) => item.medium !== medium)) &&
        <p role="status">{copy.applicabilityMedium}</p>}
    </>}
    <input ref={search} type="search" aria-label={copy.applicabilitySearch} placeholder={copy.applicabilitySearch}
      maxLength={255} value={q} onChange={(event) => {
        setQ(event.target.value); setCursors([]);
      }} />
    {!local && active === undefined && <p role="status">{copy.loading}</p>}
    {!local && active === null && <div className="workspace-actions" role="status">
      {copy.unavailable}
      <button type="button" onClick={() => setAttempt((value) => value + 1)}>{copy.retry}</button>
    </div>}
    {(active || local) && !shown.length && <p role="status">{copy.applicabilityEmpty}</p>}
    {edit && shown.length > 0 && <div className="workspace-actions">
      {!local && <button type="button" disabled={!canAdd}
        onClick={() => onSelection([...draft.selected, ...shown.filter(({ id }) => !selectedIds.has(id))])}>
        {copy.applicabilitySelectPage}
      </button>}
      <button type="button" disabled={!canRemove} onClick={() => {
        search.current?.focus();
        onSelection(draft.selected.filter(({ id }) => !shownIds.has(id)));
      }}>
        {local ? copy.applicabilityClearShown : copy.applicabilityClearPage}
      </button>
    </div>}
    {shown.length > 0 && <ul className="cable-applicability-items" aria-labelledby={heading}>
      {shown.map((item) => {
        const label = <>
          <span>{item.name}{item.display_identifier && ' · ' + item.display_identifier}</span>
          {!item.active && <small>{copy.archivedStatus}</small>}
          {edit && !item.active && !originalIds.has(item.id) && <small>{copy.applicabilityUnavailableOption}</small>}
          {edit && item.medium !== medium && <small>{copy[item.medium === 'COPPER' ? 'copper' : 'fiber']}</small>}
        </>;
        return <li key={item.id} title={item.id}>
          {edit ? <label>
            <input type="checkbox" checked={selectedIds.has(item.id)}
              disabled={!allowAdd && !selectedIds.has(item.id) && !originalIds.has(item.id)}
              onChange={(event) => {
                if (event.target.checked) {
                  onSelection([...draft.selected, item]);
                  return;
                }
                if (local) {
                  const row = event.currentTarget.closest('li');
                  const neighbor = row?.nextElementSibling ?? row?.previousElementSibling;
                  (neighbor?.querySelector<HTMLInputElement>('input') ?? search.current)?.focus();
                }
                onSelection(draft.selected.filter(({ id }) => id !== item.id));
              }} />
            {label}
          </label> : label}
        </li>;
      })}
    </ul>}
    {!local && (cursors.length > 0 || active?.next_cursor) && <div className="workspace-actions">
      <button type="button" disabled={active === undefined || !cursors.length}
        onClick={() => setCursors(cursors.slice(0, -1))}>{copy.previous}</button>
      <button type="button" disabled={!active?.next_cursor} onClick={() => {
        if (active?.next_cursor) setCursors([...cursors, active.next_cursor]);
      }}>{copy.next}</button>
    </div>}
  </section>;
}
