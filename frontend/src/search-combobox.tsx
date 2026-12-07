import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';

export type SearchOption = { id: string; label: string };
export type SearchPage = { items: SearchOption[]; nextCursor: string | null };
type LoadPage = (query: string, cursor: string | null, signal: AbortSignal) => Promise<SearchPage>;
type SearchCopy = { label: string; loading: string; empty: string; unavailable: string; retry: string; more: string };
const searchDebounceMs = 180;

export function SearchCombobox({ copy, maxLength, loadPage, onSelect, onError }: {
  copy: SearchCopy; maxLength: number; loadPage: LoadPage; onSelect: (option: SearchOption | null) => void;
  onError: (error: unknown) => void;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const activeRequest = useRef<AbortController | null>(null);
  const errorHandler = useRef(onError);
  errorHandler.current = onError;
  const [text, setText] = useState('');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(true);
  const [page, setPage] = useState<SearchPage>({ items: [], nextCursor: null });
  const [highlight, setHighlight] = useState(-1);
  const [loading, setLoading] = useState(true);
  const [failedCursor, setFailedCursor] = useState<string | null | undefined>();
  const listId = id + '-options';
  const optionId = (index: number) => listId + '-' + index;

  async function read(cursor: string | null, controller: AbortController) {
    try {
      const next = await loadPage(query, cursor, controller.signal);
      if (activeRequest.current !== controller || controller.signal.aborted) return;
      setPage((previous) => {
        if (!cursor) return next;
        const ids = new Set(previous.items.map(({ id }) => id));
        return { ...next, items: [...previous.items, ...next.items.filter(({ id }) => !ids.has(id))] };
      });
    } catch (error) {
      if (activeRequest.current === controller && !controller.signal.aborted) {
        setFailedCursor(cursor);
        errorHandler.current(error);
      }
    } finally {
      if (activeRequest.current === controller && !controller.signal.aborted) {
        activeRequest.current = null;
        setLoading(false);
      }
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    activeRequest.current = controller;
    setPage({ items: [], nextCursor: null });
    setLoading(true);
    setFailedCursor(undefined);
    const timer = window.setTimeout(() => void read(null, controller), query ? searchDebounceMs : 0);
    return () => {
      window.clearTimeout(timer);
      activeRequest.current?.abort();
      activeRequest.current = null;
    };
  }, [query, loadPage]);

  useEffect(() => {
    if (open && highlight >= 0) document.getElementById(optionId(highlight))?.scrollIntoView({ block: 'nearest' });
  }, [highlight, open]);

  function loadMore(cursor: string | null) {
    if (activeRequest.current) return;
    const controller = new AbortController();
    activeRequest.current = controller;
    setLoading(true);
    setFailedCursor(undefined);
    void read(cursor, controller);
  }

  function choose(option: SearchOption) {
    onSelect(option);
    setText(option.label);
    setOpen(false);
    setHighlight(-1);
  }

  function keyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      setHighlight(-1);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setOpen(true);
      if (!page.items.length) return;
      const last = page.items.length - 1;
      if (open && event.key === 'ArrowDown' && highlight === last && page.nextCursor && failedCursor === undefined) {
        loadMore(page.nextCursor);
      } else {
        setHighlight(event.key === 'ArrowDown' ? Math.min(highlight + 1, last) : highlight < 0 ? last : Math.max(highlight - 1, 0));
      }
    } else if (event.key === 'Enter' && open) {
      event.preventDefault();
      if (page.items[highlight]) choose(page.items[highlight]);
    }
  }

  return <div className="search-combobox" onBlur={(event) => {
    if (!event.currentTarget.contains(event.relatedTarget)) {
      setOpen(false);
      setHighlight(-1);
    }
  }}>
    <label htmlFor={id}>{copy.label}</label>
    <input id={id} ref={input} autoFocus type="search" role="combobox" autoComplete="off"
      aria-autocomplete="list" aria-haspopup="listbox" aria-expanded={open} aria-controls={listId}
      aria-activedescendant={open && highlight >= 0 ? optionId(highlight) : undefined}
      maxLength={maxLength} value={text} onFocus={() => setOpen(true)} onClick={() => setOpen(true)} onKeyDown={keyDown}
      onChange={(event) => {
        const value = event.target.value;
        if (value !== query) {
          activeRequest.current?.abort();
          activeRequest.current = null;
          setLoading(true);
          setFailedCursor(undefined);
          setPage({ items: [], nextCursor: null });
          setQuery(value);
        }
        onSelect(null);
        setText(value);
        setHighlight(-1);
        setOpen(true);
      }} />
    <div className="search-combobox-popup" hidden={!open}>
      <ul id={listId} role="listbox" aria-label={copy.label} aria-busy={loading}>
        {page.items.map((option, index) => <li key={option.id} id={optionId(index)} role="option"
          aria-selected={highlight === index} onPointerDown={(event) => event.preventDefault()}
          onClick={() => choose(option)}>{option.label}</li>)}
      </ul>
      <div className="search-combobox-status">
        <span role="status">{loading ? copy.loading : failedCursor !== undefined ? copy.unavailable
          : page.items.length === 0 ? copy.empty : ''}</span>
        {failedCursor !== undefined && <button type="button" onClick={() => {
          input.current?.focus();
          loadMore(failedCursor);
        }}>{copy.retry}</button>}
        {failedCursor === undefined && page.nextCursor && <button type="button" aria-disabled={loading || undefined}
          onClick={() => {
            if (!page.nextCursor || loading) return;
            input.current?.focus();
            loadMore(page.nextCursor);
          }}>{copy.more}</button>}
      </div>
    </div>
  </div>;
}
