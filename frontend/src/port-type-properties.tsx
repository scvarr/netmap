import { useRef, useState, type MouseEvent } from 'react';
import type { Action, CatalogRow } from './library-api';
import type { LibraryCopy } from './library-i18n';
import type { Locale } from './i18n';
import { familyLabel, isFormFactor, showDimension } from './form-factor-fields';
import { CatalogIcon } from './catalog-table-controls';
import { WorkspaceDialog } from './workspace-surfaces';
import type { ConstructionReference, DefinitionKind, ManufacturerUse, TransceiverAccess, TransceiverUse } from './transceiver-api';
import { RevisionTitle, templateLabel } from './transceiver-controls';
import { TransceiverReferenceList } from './transceiver-dependencies';
import { transceiverMessages } from './transceiver-i18n';

export function LibraryTypeProperties({ row, error, copy, close, retry, restoreFocus, commands, locale, usage }: {
  row: CatalogRow | null; error: boolean; copy: LibraryCopy; locale: Locale;
  close: () => void; retry: () => void; restoreFocus: () => void;
  usage?: { access: TransceiverAccess } & (
    { catalog: DefinitionKind; open: (id: string, source: ConstructionReference) => void } |
    { catalog: 'manufacturers'; open: (id: string) => void }
  );
  commands?: { canDelete: boolean; blocked: boolean;
    edit: (event: MouseEvent<HTMLButtonElement>, row: CatalogRow) => void;
    lifecycle: (event: MouseEvent<HTMLButtonElement>, row: CatalogRow, action: Action) => void };
}) {
  const closeButton = useRef<HTMLButtonElement>(null);
  const uuidField = useRef<HTMLInputElement>(null);
  const [clipboard, setClipboard] = useState<'uuidCopied' | 'copyFailed'>();
  const [usesOpen, setUsesOpen] = useState(false);
  const transceiverCopy = transceiverMessages[locale];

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
        {'members' in row && <>
          <dt>{copy.medium}</dt><dd>{copy[row.medium === 'COPPER' ? 'copper' : 'fiber']}</dd>
          <dt>{copy.cardinality}</dt><dd>{row.cardinality}</dd>
          <dt>{copy.members}</dt><dd><ol aria-label={copy.members} tabIndex={0}>
            {row.members.map((label, index) => <li key={index}>{label}</li>)}
          </ol></dd>
        </>}
        {'color' in row && <><dt>{copy.color}</dt><dd className="port-property-color">
          <span className="port-swatch" style={{ backgroundColor: row.color }} aria-hidden="true" />{row.color}
        </dd></>}
        {isFormFactor(row) && <>
          <dt>{copy.mount_family_id}</dt><dd>{row.mount_family ? familyLabel(row.mount_family, copy, true) : copy.noFamily}</dd>
          <dt>{copy.width_mm}</dt><dd>{showDimension(row.width_mm, locale)}</dd>
          <dt>{copy.height_mm}</dt><dd>{showDimension(row.height_mm, locale)}</dd>
        </>}
        <dt>{copy.state}</dt><dd>{copy[row.active ? 'activeStatus' : 'archivedStatus']}</dd>
        <dt className="port-property-uuid">UUID</dt><dd className="port-property-uuid">
          <input ref={uuidField} aria-label="UUID" value={row.id} readOnly />
          <button type="button" onClick={() => void copyUuid(row.id)}>{copy.copyUuid}</button>
          {clipboard && <p role="status">{copy[clipboard]}</p>}
        </dd>
      </dl> : <p role="status">{copy[error ? 'unavailable' : 'loading']}</p>}
      <div className="workspace-actions">
        <button ref={closeButton} type="button" onClick={close}>{copy.closeProperties}</button>
        {error && <button type="button" onClick={retry}>{copy.retry}</button>}
        {row && usage && <button type="button" aria-expanded={usesOpen} onClick={() => setUsesOpen(!usesOpen)}>
          {transceiverCopy.whereUsed}
        </button>}
        {row && commands && <>
          <button type="button" disabled={commands.blocked} onClick={(event) => commands.edit(event, row)}>{copy.edit}</button>
          <button type="button" disabled={commands.blocked}
            onClick={(event) => commands.lifecycle(event, row, row.active ? 'archive' : 'restore')}>
            {copy[row.active ? 'archive' : 'restore']}
          </button>
        </>}
      </div>
      {row && usage && usesOpen && (usage.catalog === 'manufacturers' ? <TransceiverReferenceList<ManufacturerUse>
        path={'/manufacturers/' + row.id + '/transceiver-uses'} access={usage.access} locale={locale}
        rowKey={(entry) => entry.id}
        render={(entry) => <button type="button" title={entry.id} onClick={() => usage.open(entry.id)}>
          {templateLabel(entry)}{!entry.active && ' · ' + transceiverCopy.archived}
        </button>} /> : <TransceiverReferenceList<TransceiverUse>
        path={'/' + usage.catalog + '/' + row.id + '/transceiver-uses'} access={usage.access} locale={locale}
        rowKey={(entry) => entry.kind + ':' + entry.construction_id}
        render={(entry) => <button type="button" title={entry.template_id} onClick={() => usage.open(entry.template_id, entry)}>
          {templateLabel(entry)} · <RevisionTitle kind={entry.kind} number={entry.number} locale={locale} />
          {!entry.active && ' · ' + transceiverCopy.archived}
        </button>} />)}
      {row && commands?.canDelete && <div className="port-properties-delete">
        <button type="button" disabled={commands.blocked}
          onClick={(event) => commands.lifecycle(event, row, 'delete')}>
          <CatalogIcon name="delete" />{copy.delete}
        </button>
      </div>}
    </div>
  </WorkspaceDialog>;
}
