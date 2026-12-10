import { useId, useRef, type ReactNode } from 'react';
import type { Locale } from './i18n';
import { libraryMessages } from './library-i18n';
import { transceiverMessages } from './transceiver-i18n';
import type { DefinitionLabel, Medium, Metadata, TransceiverRow } from './transceiver-api';
import { WorkspaceDialog } from './workspace-surfaces';

export const blankMetadata: Metadata = { name: '', model: null, description: null };
export const normalizeMetadata = ({ name, model, description }: Metadata): Metadata => ({
  name: name.trim(), model: model || null, description: description || null,
});
export const nameWithIdentifier = (name: string, identifier: string | null) =>
  identifier ? name + ' · ' + identifier : name;
export const definitionLabel = (definition: DefinitionLabel) =>
  nameWithIdentifier(definition.name, definition.display_identifier);
export function templateLabel(row: Pick<TransceiverRow, 'name' | 'model' | 'duplicate_name' | 'display_identifier'>) {
  const name = row.duplicate_name && row.model ? row.name + ' · ' + row.model : row.name;
  return nameWithIdentifier(name, row.display_identifier);
}
export const mediumLabel = (medium: Medium, locale: Locale) => libraryMessages[locale][medium === 'COPPER' ? 'copper' : 'fiber'];
export const portLabel = (port: DefinitionLabel, medium: Medium, channels: number, locale: Locale) =>
  definitionLabel(port) + ' · ' + mediumLabel(medium, locale) + ' · ' +
  transceiverMessages[locale].cardinality + ' ' + channels;

export function RevisionTitle({ kind, number, locale }: {
  kind: 'current' | 'historical' | 'draft'; number: number | null; locale: Locale;
}) {
  const copy = transceiverMessages[locale];
  return <span className={kind === 'current' ? 'transceiver-current-title' : undefined}>
    {copy[kind]}{number !== null && ' №' + number}
  </span>;
}

export function MetadataFields({ value, change, locale, locked }: {
  value: Metadata; change: (value: Metadata) => void; locale: Locale; locked: boolean;
}) {
  const copy = transceiverMessages[locale];
  const descriptionId = useId();
  return <div className="transceiver-fields">
    <label>{copy.name}<input name="name" required maxLength={255} value={value.name} readOnly={locked}
      onChange={(event) => change({ ...value, name: event.target.value })} /></label>
    <label>{copy.model}<input name="model" maxLength={255} value={value.model ?? ''} readOnly={locked}
      onChange={(event) => change({ ...value, model: event.target.value || null })} /></label>
    <div className="transceiver-wide transceiver-field"><label htmlFor={descriptionId}>{copy.description}</label>
      <textarea id={descriptionId} name="description" rows={2} value={value.description ?? ''} readOnly={locked}
        onChange={(event) => change({ ...value, description: event.target.value || null })} /></div>
  </div>;
}

export function TransceiverConfirm({ title, description, cancel, confirm, close, apply, restoreFocus, blocked, children,
  alternative, destructive }: {
  title: string; description: string; cancel: string; confirm: string; close: () => void; apply: () => void;
  restoreFocus: () => void; blocked?: boolean; children?: ReactNode;
  alternative?: { label: string; apply: () => void }; destructive?: boolean;
}) {
  const descriptionId = useId();
  const initial = useRef<HTMLButtonElement>(null);
  return <WorkspaceDialog title={title} descriptionId={descriptionId} initialFocus={initial} close={close} restoreFocus={restoreFocus}>
    <h2>{title}</h2>
    <p id={descriptionId}>{description}</p>
    {children}
    <div className="workspace-actions">
      <button ref={initial} type="button" onClick={close}>{cancel}</button>
      {alternative && <button type="button" className="primary" onClick={alternative.apply}>{alternative.label}</button>}
      <button type="button" className={destructive ? 'danger' : 'primary'} disabled={blocked} onClick={apply}>{confirm}</button>
    </div>
  </WorkspaceDialog>;
}
