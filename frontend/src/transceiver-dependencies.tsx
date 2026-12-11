import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Locale } from './i18n';
import { LibraryError, catalogRoutes, libraryRequest } from './library-api';
import { libraryMessages } from './library-i18n';
import {
  reportTransceiverAccess, transceiverEndpoint, type Definition,
  type DefinitionKind, type TransceiverAccess, type TransceiverDependency,
} from './transceiver-api';
import { transceiverMessages } from './transceiver-i18n';
import { RevisionTitle, definitionLabel, mediumLabel } from './transceiver-controls';
import { WorkspaceDialog } from './workspace-surfaces';

type ReferencePage<T> = { items: T[]; next_cursor: string | null };

export function TransceiverDependenciesDialog({ id, access, locale, openCatalog, close, restoreFocus }: {
  id: string; access: TransceiverAccess; locale: Locale;
  openCatalog: (kind: DefinitionKind, id: string) => void; close: () => void; restoreFocus: () => void;
}) {
  const copy = transceiverMessages[locale];
  const closeButton = useRef<HTMLButtonElement>(null);

  function definitionLink(kind: DefinitionKind, definition: Definition | null) {
    if (!definition) return '—';
    const href = catalogRoutes[kind] + '?' + new URLSearchParams({ id: definition.id });
    return <>
      <a href={href} title={definition.id} onClick={(event) => {
        if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        event.preventDefault();
        openCatalog(kind, definition.id);
      }}>{definitionLabel(definition)}</a>
      {!definition.active && ' · ' + copy.archived}
    </>;
  }

  return <WorkspaceDialog title={copy.dependencies} initialFocus={closeButton} close={close} restoreFocus={restoreFocus}>
    <h2>{copy.dependencies}</h2>
    <TransceiverReferenceList<TransceiverDependency> path={transceiverEndpoint + '/' + id + '/dependencies'}
      rowKey={(entry) => entry.kind + ':' + entry.construction_id}
      access={access} locale={locale} render={(entry) => <div className="transceiver-dependency">
        <h3><RevisionTitle kind={entry.kind} number={entry.number} locale={locale} /></h3>
        <dl>
          <dt>{copy.mount}</dt><dd>{definitionLink('module-port-types', entry.mount)}</dd>
          <dt>{copy.port}</dt><dd>{definitionLink('port-types', entry.port)}</dd>
          <dt>{copy.medium}</dt><dd>{entry.port?.medium ? mediumLabel(entry.port.medium, locale) : '—'}</dd>
          <dt>{copy.cardinality}</dt><dd>{entry.port?.cardinality ?? '—'}</dd>
        </dl>
      </div>} />
    <div className="transceiver-dependency-footer">
      <button ref={closeButton} type="button" onClick={close}>{copy.closeDependencies}</button>
    </div>
  </WorkspaceDialog>;
}

export function TransceiverReferenceList<T>({ path, access, locale, render, rowKey }: {
  path: string; access: TransceiverAccess; locale: Locale; render: (reference: T) => ReactNode; rowKey: (reference: T) => string;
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
      {page.items.map((row) => <li key={rowKey(row)}>{render(row)}</li>)}
    </ul>}
    {(cursors.length > 0 || page?.next_cursor) && <div className="workspace-actions">
      <button type="button" disabled={loading || !cursors.length} onClick={() => setCursors(cursors.slice(0, -1))}>{common.previous}</button>
      <button type="button" disabled={loading || !page?.next_cursor} onClick={() => {
        if (page?.next_cursor) setCursors([...cursors, page.next_cursor]);
      }}>{common.next}</button>
    </div>}
  </section>;
}
