import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Locale } from './i18n';
import { LibraryError, libraryRequest } from './library-api';
import { libraryMessages } from './library-i18n';
import {
  reportTransceiverAccess, type ConstructionReference, type TransceiverAccess,
} from './transceiver-api';
import { transceiverMessages } from './transceiver-i18n';
import { CurrentRevisionBadge } from './transceiver-controls';

type ReferencePage<T> = { items: T[]; next_cursor: string | null };

export function ReferenceLabel({ reference, locale }: { reference: ConstructionReference; locale: Locale }) {
  const copy = transceiverMessages[locale];
  if (reference.number === null) return <>{copy.draft}</>;
  if (reference.kind === 'current') return <>
    {copy.revision} №{reference.number} <CurrentRevisionBadge locale={locale} />
  </>;
  return <>{copy.historical} №{reference.number}</>;
}

export function TransceiverReferenceList<T extends ConstructionReference>({ path, access, locale, render }: {
  path: string; access: TransceiverAccess; locale: Locale; render: (reference: T) => ReactNode;
}) {
  const common = libraryMessages[locale];
  const copy = transceiverMessages[locale];
  const [cursors, setCursors] = useState<string[]>([]);
  const [retry, setRetry] = useState(0);
  const [page, setPage] = useState<ReferencePage<T>>();
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState<keyof typeof copy>();
  const accessRef = useRef(access);
  accessRef.current = access;
  const cursor = cursors.at(-1);
  useEffect(() => {
    const request = new AbortController();
    setPage(undefined);
    setLoading(true);
    setFailed(undefined);
    const url = cursor ? path + '?' + new URLSearchParams({ cursor }) : path;
    void libraryRequest<ReferencePage<T>>(access.context, url, request.signal).then((value) => {
      if (!request.signal.aborted) setPage(value);
    }).catch((error) => {
      if (request.signal.aborted) return;
      reportTransceiverAccess(error, accessRef.current, 'catalog');
      setFailed(error instanceof LibraryError && error.code === 'transceiver_template_missing'
        ? error.code : 'refreshFailed');
    }).finally(() => {
      if (!request.signal.aborted) setLoading(false);
    });
    return () => request.abort();
  }, [access.context, path, cursor, retry]);

  return <section aria-busy={loading}>
    {loading && <p role="status">{common.loading}</p>}
    {failed && <div role="alert" className="workspace-actions">{copy[failed]}
      <button type="button" onClick={() => setRetry(retry + 1)}>{common.retry}</button>
    </div>}
    {page?.items.length === 0 && <p role="status">{copy.noReferences}</p>}
    {!!page?.items.length && <ul className="transceiver-reference-list">
      {page.items.map((row) => <li key={row.kind + ':' + row.construction_id}>{render(row)}</li>)}
    </ul>}
    {(cursors.length > 0 || page?.next_cursor) && <div className="workspace-actions">
      <button type="button" disabled={loading || !cursors.length} onClick={() => setCursors(cursors.slice(0, -1))}>{common.previous}</button>
      <button type="button" disabled={loading || !page?.next_cursor} onClick={() => {
        if (page?.next_cursor) setCursors([...cursors, page.next_cursor]);
      }}>{common.next}</button>
    </div>}
  </section>;
}
