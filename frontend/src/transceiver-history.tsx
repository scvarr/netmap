import { useEffect, useRef, useState } from 'react';
import type { Locale } from './i18n';
import { LibraryError, libraryRequest } from './library-api';
import { libraryMessages } from './library-i18n';
import {
  reportTransceiverAccess, transceiverEndpoint, type RevisionDetails, type RevisionPage, type TransceiverAccess,
} from './transceiver-api';
import { ConstructionValues, constructionFields } from './transceiver-construction';
import { RevisionTitle } from './transceiver-controls';
import { transceiverMessages } from './transceiver-i18n';

export function TransceiverHistory({ access, locale, id, visible, current, revision, select, close }: {
  access: TransceiverAccess; locale: Locale; id: string; visible: boolean; revision: string | null;
  current?: string;
  select: (id: string | null) => void; close: () => void;
}) {
  const copy = transceiverMessages[locale];
  const common = libraryMessages[locale];
  const [cursors, setCursors] = useState<number[]>([]);
  const [page, setPage] = useState<RevisionPage>();
  const [detail, setDetail] = useState<RevisionDetails>();
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState<'unavailable' | 'transceiver_revision_missing'>();
  const [retry, setRetry] = useState(0);
  const cursor = cursors.at(-1);
  const accessRef = useRef(access);
  accessRef.current = access;
  const focus = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (visible) focus.current?.focus({ preventScroll: true });
  }, [visible, revision]);

  useEffect(() => {
    if (!visible) return;
    const request = new AbortController();
    const path = transceiverEndpoint + '/' + id + '/revisions';
    setFailed(undefined);
    setLoading(true);
    async function read() {
      try {
        if (revision) {
          const value = await libraryRequest<RevisionDetails>(access.context, path + '/' + revision, request.signal);
          if (!request.signal.aborted) setDetail(value);
        } else {
          const value = await libraryRequest<RevisionPage>(access.context, path + (cursor ? '?cursor=' + cursor : ''), request.signal);
          if (!request.signal.aborted) setPage(value);
        }
      } catch (error) {
        if (request.signal.aborted) return;
        reportTransceiverAccess(error, accessRef.current, 'catalog');
        setFailed(error instanceof LibraryError && error.code === 'transceiver_revision_missing'
          ? error.code : 'unavailable');
      } finally {
        if (!request.signal.aborted) setLoading(false);
      }
    }
    void read();
    return () => request.abort();
  }, [access.context, id, visible, revision, cursor, retry]);

  return <section className="transceiver-form">
    <div className="workspace-actions">
      {revision && <button type="button" onClick={() => select(null)}>{copy.history}</button>}
      <button ref={focus} type="button" onClick={close}>{copy.closeHistory}</button>
    </div>
    {loading && <p role="status">{common.loading}</p>}
    {failed && <div role="alert" className="workspace-actions">
      {failed === 'unavailable' ? common.unavailable : copy[failed]}
      <button type="button" onClick={() => setRetry(retry + 1)}>{common.retry}</button>
    </div>}
    {revision && detail?.id === revision && !failed && <>
      <h2><RevisionTitle kind={revision === current ? 'current' : 'historical'} number={detail.number} locale={locale} /></h2>
      <ConstructionValues fields={constructionFields(detail.construction, detail.definitions, locale)} locale={locale} />
    </>}
    {!revision && <>
      <h2>{copy.history}</h2>
      {!loading && !failed && page?.items.length === 0 && <p>{copy.noRevisions}</p>}
      <ol className="transceiver-history">
        {page?.items.map((item) => <li key={item.id}><button type="button" onClick={() => select(item.id)}>
          <RevisionTitle kind={item.id === current ? 'current' : 'historical'} number={item.number} locale={locale} />
        </button></li>)}
      </ol>
      <div className="workspace-actions">
        <button type="button" disabled={loading || !cursors.length} onClick={() => setCursors(cursors.slice(0, -1))}>{common.previous}</button>
        <button type="button" disabled={loading || !page?.next_cursor || !!failed} onClick={() => {
          if (page?.next_cursor) setCursors([...cursors, page.next_cursor]);
        }}>{common.next}</button>
      </div>
    </>}
  </section>;
}
