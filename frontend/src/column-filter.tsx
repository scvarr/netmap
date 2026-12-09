import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';

export type SortDirection = 'asc' | 'desc';
export type ValueSelection = { mode: 'include' | 'exclude'; values: string[] };
export type OptionsPage = { values: string[]; next_cursor: string | null; labels?: Record<string, string> };

export function selectedValue(selection: ValueSelection | undefined, value: string) {
  if (!selection) return true;
  const listed = selection.values.includes(value);
  return selection.mode === 'include' ? listed : !listed;
}

type FilterCopy = {
  ascending: string; descending: string; filterValues: string; selectAllValues: string; clearFilter: string;
  searchValues: string; moreValues: string; noValues: string; loading: string; unavailable: string;
  retry: string; applyFilter: string; cancel: string; filtered: string;
};

export function ColumnFilter({ title, copy, direction, selection, searchable, valueLabel, load, onError, apply }: {
  title: string; copy: FilterCopy; direction?: SortDirection; selection?: ValueSelection; searchable: boolean;
  valueLabel: (value: string) => string;
  load: (search: string, cursor: string | null, signal: AbortSignal) => Promise<OptionsPage>;
  onError: (error: unknown) => void;
  apply: (next: ValueSelection | undefined, sort: SortDirection | undefined) => void;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const first = useRef<HTMLInputElement>(null);
  const all = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController | null>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [draft, setDraft] = useState(selection);
  const [sort, setSort] = useState<SortDirection>();
  const [page, setPage] = useState<OptionsPage>();
  const [labels, setLabels] = useState<Record<string, string>>({});
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(false);

  function read(search: string, cursor: string | null) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setFailed(false);
    void load(search, cursor, controller.signal).then((response) => {
      if (controller.signal.aborted) return;
      if (response.labels) setLabels((previous) => ({ ...previous, ...response.labels }));
      setPage((previous) => ({
        ...response,
        values: cursor === null ? response.values : [...new Set([...(previous?.values ?? []), ...response.values])],
      }));
    }).catch((error: unknown) => {
      if (controller.signal.aborted) return;
      setFailed(true);
      onError(error);
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
  }

  useEffect(() => {
    if (!open) return;
    setPage(undefined);
    setLoading(true);
    const timer = window.setTimeout(() => read(query, null), query ? 140 : 0);
    return () => { window.clearTimeout(timer); request.current?.abort(); };
  }, [open, query, load]);

  const mixed = !!draft && draft.values.length > 0;
  useEffect(() => { if (all.current) all.current.indeterminate = mixed; }, [mixed, open]);

  useLayoutEffect(() => {
    const node = popup.current;
    if (!open || !node || !trigger.current) return;
    const anchor = trigger.current.getBoundingClientRect();
    const inset = Number.parseFloat(getComputedStyle(node).getPropertyValue('--space'));
    const viewport = document.documentElement;
    const { width, height } = node.getBoundingClientRect();
    node.style.left = Math.max(inset, Math.min(anchor.left, viewport.clientWidth - width - inset)) + 'px';
    node.style.top = (anchor.bottom + inset + height <= viewport.clientHeight ? anchor.bottom + inset
      : Math.max(inset, Math.min(anchor.top - height - inset, viewport.clientHeight - height - inset))) + 'px';
    node.dataset.positioned = '';
    (first.current ?? all.current)?.focus({ preventScroll: true });
    return () => { delete node.dataset.positioned; };
  }, [open]);

  function close() {
    request.current?.abort();
    popup.current?.hidePopover();
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }

  function toggle(value: string) {
    const next = new Set(draft?.values ?? []);
    if (next.has(value)) next.delete(value);
    else next.add(value);
    const mode = draft?.mode ?? 'exclude';
    setDraft(mode === 'exclude' && !next.size ? undefined : { mode, values: [...next] });
  }

  const label = [title, copy.filterValues, direction && copy[direction === 'asc' ? 'ascending' : 'descending'],
    selection && copy.filtered].filter(Boolean).join(' · ');
  const values = [...new Set([...(page?.values ?? []), ...(draft?.values ?? []), ...(selection?.values ?? [])])];
  return <>
    <button ref={trigger} type="button" className="column-filter-trigger" popoverTarget={id}
      aria-haspopup="dialog" aria-label={label} title={label} data-filtered={!!selection}>
      <span>{title}</span>
      <span aria-hidden="true">{direction === 'asc' ? '↑' : direction === 'desc' ? '↓' : ''}</span>
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="M2 3h12L9 8v4l-2 1V8z" />
      </svg>
    </button>
    <div id={id} ref={popup} className="column-filter" role="dialog" aria-label={title} popover="auto"
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        close();
      }}
      onToggle={(event) => {
        if (event.newState !== 'open') {
          request.current?.abort();
          setOpen(false);
          setPage(undefined);
          return;
        }
        setDraft(selection);
        setSort(undefined);
        setQuery('');
        setOpen(true);
      }}>
      <div className="column-sort">
        {(['asc', 'desc'] as const).map((value) => <button key={value} type="button"
          aria-pressed={(sort ?? direction) === value} onClick={() => setSort(value)}>
          {copy[value === 'asc' ? 'ascending' : 'descending']}
        </button>)}
      </div>
      {searchable && <input ref={first} type="search" maxLength={255} aria-label={copy.searchValues}
        placeholder={copy.searchValues} value={query} onChange={(event) => {
          request.current?.abort();
          setQuery(event.target.value);
        }} />}
      <label className="column-choice"><input ref={all} type="checkbox" checked={!draft}
        onChange={() => setDraft(draft ? undefined : { mode: 'include', values: [] })} />{copy.selectAllValues}</label>
      <div className="column-values" role="group" aria-label={copy.filterValues} aria-busy={loading}>
        {values.map((value) => {
          const label = labels[value] ?? valueLabel(value);
          return <label key={value} className="column-choice" title={label}>
            <input type="checkbox" checked={selectedValue(draft, value)} onChange={() => toggle(value)} />
            <span>{label}</span>
          </label>;
        })}
        {loading && <div role="status">{copy.loading}</div>}
        {!loading && !failed && page?.values.length === 0 && <div role="status">{copy.noValues}</div>}
        {failed && <div role="alert">{copy.unavailable} <button type="button"
          onClick={() => read(query, page?.next_cursor ?? null)}>{copy.retry}</button></div>}
        {!failed && page?.next_cursor != null && <button type="button" aria-disabled={loading || undefined}
          onClick={() => { if (!loading) read(query, page.next_cursor); }}>{copy.moreValues}</button>}
      </div>
      <div className="column-filter-actions">
        <button type="button" disabled={!draft} onClick={() => setDraft(undefined)}>{copy.clearFilter}</button>
        <button type="button" onClick={close}>{copy.cancel}</button>
        <button type="button" className="primary" onClick={() => {
          close();
          apply(draft, sort);
        }}>{copy.applyFilter}</button>
      </div>
    </div>
  </>;
}
