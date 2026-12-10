import { useId, useRef, type ReactNode } from 'react';
import type { Locale } from './i18n';
import { libraryMessages } from './library-i18n';
import { transceiverMessages } from './transceiver-i18n';
import type { Definition, Medium, Metadata } from './transceiver-api';
import { WorkspaceDialog } from './workspace-surfaces';

export const blankMetadata: Metadata = { name: '', model: null, description: null };
export const normalizeMetadata = ({ name, model, description }: Metadata): Metadata => ({
  name: name.trim(), model: model || null, description: description || null,
});
export const definitionLabel = (definition: Definition) => definition.name + ' · ' + definition.id.slice(0, 8);
export const mediumLabel = (medium: Medium, locale: Locale) => libraryMessages[locale][medium === 'COPPER' ? 'copper' : 'fiber'];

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

export function TransceiverConfirm({ title, description, cancel, confirm, close, apply, restoreFocus, blocked, children }: {
  title: string; description: string; cancel: string; confirm: string; close: () => void; apply: () => void;
  restoreFocus: () => void; blocked?: boolean; children?: ReactNode;
}) {
  const descriptionId = useId();
  const initial = useRef<HTMLButtonElement>(null);
  return <WorkspaceDialog title={title} descriptionId={descriptionId} initialFocus={initial} close={close} restoreFocus={restoreFocus}>
    <h2>{title}</h2>
    <p id={descriptionId}>{description}</p>
    {children}
    <div className="workspace-actions">
      <button ref={initial} type="button" onClick={close}>{cancel}</button>
      <button type="button" className="primary" disabled={blocked} onClick={apply}>{confirm}</button>
    </div>
  </WorkspaceDialog>;
}
