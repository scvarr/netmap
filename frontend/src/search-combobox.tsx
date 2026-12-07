import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';

export type SearchOption = { id: string; label: string };
export type SearchPage = { items: SearchOption[]; nextCursor: string | null };
type LoadPage = (query: string, cursor: string | null, signal: AbortSignal) => Promise<SearchPage>;
type SearchCopy = {
  label: string; loading: string; empty: string; unavailable: string; retry: string; more: string;
  expand: string; collapse: string; clear: string;
};
const searchDebounceMs = 180;
const searchLoadingDelayMs = 250;

function placeSearchPopup(anchor: HTMLElement, popup: HTMLElement) {
  const field = anchor.getBoundingClientRect();
  const visual = window.visualViewport;
  const leftEdge = visual?.offsetLeft ?? 0;
  const topEdge = visual?.offsetTop ?? 0;
  const rightEdge = leftEdge + (visual?.width ?? window.innerWidth);
  const bottomEdge = topEdge + (visual?.height ?? window.innerHeight);
  const dialog = anchor.closest('dialog[open]')?.getBoundingClientRect();
  const left = Math.max(leftEdge, dialog?.left ?? leftEdge);
  const right = Math.min(rightEdge, dialog?.right ?? rightEdge);
  const top = Math.max(topEdge, dialog?.top ?? topEdge);
  const bottom = Math.min(bottomEdge, dialog?.bottom ?? bottomEdge);
  const gap = Number.parseFloat(getComputedStyle(popup).getPropertyValue('--gap')) || 0;
  let above = field.top - top - gap;
  let below = bottom - field.bottom - gap;
  const visible = field.bottom > top && field.top < bottom && field.right > left && field.left < right;
  popup.style.visibility = visible ? '' : 'hidden';
  if (!visible) return;

  // Use the modal's space when it can show several rows. The popover can
  // extend past a short modal while staying within the visual viewport.
  if (Math.max(above, below) < 3 * field.height) {
    above = field.top - topEdge - gap;
    below = bottomEdge - field.bottom - gap;
  }
  const content = [...popup.children].filter((child) => !child.classList.contains('search-combobox-progress'))
    .reduce((height, child) => height + child.scrollHeight, 0);
  const down = below >= content || below >= above;
  const width = Math.min(field.width, right - left);
  popup.style.left = Math.min(Math.max(field.left, left), right - width) + 'px';
  popup.style.width = width + 'px';
  popup.style.setProperty('--search-popup-space', Math.max(0, down ? below : above) + 'px');
  popup.style.top = (down ? field.bottom + gap : field.top - gap) + 'px';
  popup.style.transform = down ? '' : 'translateY(-100%)';
}

export function SearchCombobox({ copy, maxLength, loadPage, onSelect, onError }: {
  copy: SearchCopy; maxLength: number; loadPage: LoadPage; onSelect: (option: SearchOption | null) => void;
  onError: (error: unknown) => void;
}) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const activeRequest = useRef<AbortController | null>(null);
  const errorHandler = useRef(onError);
  errorHandler.current = onError;
  const [text, setText] = useState('');
  const [search, setSearch] = useState({ query: '' });
  const { query } = search;
  const [open, setOpen] = useState(true);
  const [page, setPage] = useState<SearchPage>({ items: [], nextCursor: null });
  const [highlight, setHighlight] = useState(-1);
  const [loading, setLoading] = useState(true);
  const [showLoading, setShowLoading] = useState(false);
  const [currentOptions, setCurrentOptions] = useState(false);
  const [failedCursor, setFailedCursor] = useState<string | null | undefined>();
  const listId = id + '-options';
  const optionId = (index: number) => listId + '-' + index;

  async function read(cursor: string | null, controller: AbortController) {
    const indicator = window.setTimeout(() => {
      if (activeRequest.current === controller) setShowLoading(true);
    }, searchLoadingDelayMs);
    controller.signal.addEventListener('abort', () => window.clearTimeout(indicator), { once: true });
    try {
      const next = await loadPage(query, cursor, controller.signal);
      if (activeRequest.current !== controller || controller.signal.aborted) return;
      setPage((previous) => {
        if (!cursor) return next;
        const ids = new Set(previous.items.map(({ id }) => id));
        return { ...next, items: [...previous.items, ...next.items.filter(({ id }) => !ids.has(id))] };
      });
      setCurrentOptions(true);
    } catch (error) {
      if (activeRequest.current === controller && !controller.signal.aborted) {
        setFailedCursor(cursor);
        errorHandler.current(error);
      }
    } finally {
      window.clearTimeout(indicator);
      if (activeRequest.current === controller && !controller.signal.aborted) {
        activeRequest.current = null;
        setLoading(false);
        setShowLoading(false);
      }
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    activeRequest.current = controller;
    setCurrentOptions(false);
    setLoading(true);
    setShowLoading(false);
    setFailedCursor(undefined);
    const timer = window.setTimeout(() => void read(null, controller), query ? searchDebounceMs : 0);
    return () => {
      window.clearTimeout(timer);
      activeRequest.current?.abort();
      activeRequest.current = null;
    };
  }, [search, loadPage]);

  function dismiss() {
    setOpen(false);
    setHighlight(-1);
  }

  useLayoutEffect(() => {
    const field = input.current;
    const surface = popup.current;
    const combobox = root.current;
    if (!open || !field || !surface || !combobox) return;
    const dialog = field.closest('dialog');
    const position = () => {
      if (dialog && !dialog.open) return;
      if (!surface.matches(':popover-open')) surface.showPopover();
      placeSearchPopup(field, surface);
    };
    position();
    const observer = new ResizeObserver(position);
    observer.observe(field);
    const modalObserver = new MutationObserver(position);
    if (dialog) {
      observer.observe(dialog);
      modalObserver.observe(dialog, { attributes: true, attributeFilter: ['open'] });
    }
    const outside = (event: PointerEvent) => {
      if (!event.composedPath().includes(combobox)) dismiss();
    };
    document.addEventListener('pointerdown', outside, true);
    window.addEventListener('scroll', position, true);
    window.addEventListener('resize', position);
    const visual = window.visualViewport;
    visual?.addEventListener('resize', position);
    visual?.addEventListener('scroll', position);
    return () => {
      observer.disconnect();
      modalObserver.disconnect();
      document.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('scroll', position, true);
      window.removeEventListener('resize', position);
      visual?.removeEventListener('resize', position);
      visual?.removeEventListener('scroll', position);
      surface.hidePopover();
    };
  }, [open]);

  useLayoutEffect(() => {
    if (open && input.current && popup.current?.matches(':popover-open')) placeSearchPopup(input.current, popup.current);
  }, [open, page, showLoading, failedCursor]);

  useLayoutEffect(() => {
    const selected = open && currentOptions && list.current?.children.item(highlight);
    if (!selected || !list.current) return;
    const row = selected.getBoundingClientRect();
    const options = list.current.getBoundingClientRect();
    list.current.scrollTop += Math.min(0, row.top - options.top) + Math.max(0, row.bottom - options.bottom);
  }, [highlight, open, currentOptions]);

  function loadMore(cursor: string | null) {
    if (activeRequest.current) return;
    const controller = new AbortController();
    activeRequest.current = controller;
    setLoading(true);
    setFailedCursor(undefined);
    void read(cursor, controller);
  }

  function choose(option: SearchOption) {
    if (!currentOptions) return;
    onSelect(option);
    setText(option.label);
    dismiss();
  }

  function changeText(value: string) {
    activeRequest.current?.abort();
    activeRequest.current = null;
    setCurrentOptions(false);
    setLoading(true);
    setShowLoading(false);
    setFailedCursor(undefined);
    setSearch({ query: value });
    onSelect(null);
    setText(value);
    setHighlight(-1);
    setOpen(true);
  }

  function keyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setOpen(true);
      if (!currentOptions || !page.items.length) return;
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

  const status = failedCursor !== undefined ? copy.unavailable : currentOptions && !page.items.length ? copy.empty : '';
  return <div ref={root} className="search-combobox"
    onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) dismiss(); }}
    onKeyDown={(event) => {
      if (event.key !== 'Escape' || event.nativeEvent.isComposing || !open) return;
      event.preventDefault();
      event.stopPropagation();
      input.current?.focus({ preventScroll: true });
      dismiss();
    }}>
    <label htmlFor={id}>{copy.label}</label>
    <div className="search-combobox-trigger">
      <input id={id} ref={input} autoFocus type="text" role="combobox" autoComplete="off"
        aria-autocomplete="list" aria-haspopup="listbox" aria-expanded={open} aria-controls={listId}
        aria-activedescendant={open && currentOptions && highlight >= 0 ? optionId(highlight) : undefined}
        maxLength={maxLength} value={text} onFocus={() => setOpen(true)} onClick={() => setOpen(true)} onKeyDown={keyDown}
        onChange={(event) => changeText(event.target.value)} />
      <button type="button" className="search-combobox-action search-combobox-clear"
        aria-label={copy.clear} disabled={!text} onPointerDown={(event) => event.preventDefault()} onClick={() => {
          input.current?.focus({ preventScroll: true });
          changeText('');
        }}><span aria-hidden="true">×</span></button>
      <button type="button" className="search-combobox-action search-combobox-toggle"
        aria-label={open ? copy.collapse : copy.expand}
        aria-expanded={open} aria-controls={listId} onPointerDown={(event) => event.preventDefault()} onClick={() => {
          if (open) dismiss();
          else {
            input.current?.focus({ preventScroll: true });
            setOpen(true);
          }
        }}><span aria-hidden="true" /></button>
    </div>
    <div ref={popup} className="search-combobox-popup" popover="manual"
      data-indicator-only={showLoading && !page.items.length && !status || undefined}
      data-empty={!page.items.length && !showLoading && !status || undefined}>
      <ul ref={list} id={listId} role="listbox" aria-label={copy.label} aria-busy={loading}>
        {page.items.map((option, index) => <li key={option.id} id={optionId(index)} role="option"
          aria-disabled={!currentOptions || undefined} aria-selected={currentOptions && highlight === index}
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => choose(option)}>{option.label}</li>)}
      </ul>
      {(status || page.nextCursor) && <div className="search-combobox-status">
        {status && <span role="status">{status}</span>}
        {failedCursor !== undefined && <button type="button" onClick={() => {
          input.current?.focus({ preventScroll: true });
          loadMore(failedCursor);
        }}>{copy.retry}</button>}
        {failedCursor === undefined && page.nextCursor && <button type="button" aria-disabled={!currentOptions || loading || undefined}
          onClick={() => {
            if (!page.nextCursor || !currentOptions || loading) return;
            input.current?.focus({ preventScroll: true });
            loadMore(page.nextCursor);
          }}>{copy.more}</button>}
      </div>}
      {showLoading && <span className="search-combobox-progress" role="status">{copy.loading}</span>}
    </div>
  </div>;
}
