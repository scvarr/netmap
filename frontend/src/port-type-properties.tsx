import { useRef, useState } from 'react';
import type { PortType } from './library-api';
import type { LibraryCopy } from './library-i18n';
import { WorkspaceDialog } from './workspace-surfaces';

export function PortTypeProperties({ row, error, copy, close, retry, restoreFocus }: {
  row: PortType | null; error: boolean; copy: LibraryCopy;
  close: () => void; retry: () => void; restoreFocus: () => void;
}) {
  const closeButton = useRef<HTMLButtonElement>(null);
  const uuidField = useRef<HTMLInputElement>(null);
  const [clipboard, setClipboard] = useState<'uuidCopied' | 'copyFailed'>();

  async function copyUuid(id: string) {
    try {
      await navigator.clipboard.writeText(id);
      setClipboard('uuidCopied');
    } catch {
      uuidField.current?.select();
      setClipboard('copyFailed');
    }
  }

  return <WorkspaceDialog title={copy.properties} initialFocus={closeButton} close={close} restoreFocus={restoreFocus}>
    <div className="port-properties">
      <h2>{copy.properties}</h2>
      {row ? <dl>
        <dt>{copy.name}</dt><dd>{row.name}</dd>
        <dt>{copy.description}</dt><dd>{row.description || '—'}</dd>
        <dt>{copy.medium}</dt><dd>{copy[row.medium === 'COPPER' ? 'copper' : 'fiber']}</dd>
        <dt>{copy.cardinality}</dt><dd>{row.cardinality}</dd>
        <dt>{copy.members}</dt><dd><ol aria-label={copy.members} tabIndex={0}>
          {row.members.map((label, index) => <li key={index}>{label}</li>)}
        </ol></dd>
        <dt>{copy.color}</dt><dd className="port-property-color">
          <span className="port-swatch" style={{ backgroundColor: row.color }} aria-hidden="true" />{row.color}
        </dd>
        <dt>{copy.state}</dt><dd>{copy[row.active ? 'activeStatus' : 'archivedStatus']}</dd>
        <dt className="port-property-uuid">UUID</dt><dd className="port-property-uuid">
          <input ref={uuidField} aria-label="UUID" value={row.id} readOnly />
          <button type="button" onClick={() => void copyUuid(row.id)}>{copy.copyUuid}</button>
          {clipboard && <p role="status">{copy[clipboard]}</p>}
        </dd>
      </dl> : <p role="status">{copy[error ? 'unavailable' : 'loading']}</p>}
      {row && <p>{copy.noUsage}</p>}
      <div className="workspace-actions">
        <button ref={closeButton} type="button" onClick={close}>{copy.closeProperties}</button>
        {error && <button type="button" onClick={retry}>{copy.retry}</button>}
      </div>
    </div>
  </WorkspaceDialog>;
}
