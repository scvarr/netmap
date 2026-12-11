import { useCallback, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { Locale } from './i18n';
import { libraryRequest, type Page } from './library-api';
import { libraryMessages } from './library-i18n';
import { SearchCombobox } from './search-combobox';
import { transceiverMessages } from './transceiver-i18n';
import { reportTransceiverAccess, type Definition, type DefinitionLabel, type Medium, type Metadata,
  type TransceiverAccess, type TransceiverRow } from './transceiver-api';
import { WorkspaceDialog } from './workspace-surfaces';

export const blankMetadata: Metadata = { name: '', model: null, description: null, manufacturer_id: null };
export const normalizeMetadata = ({ name, model, description, manufacturer_id }: Metadata): Metadata => ({
  name: name.trim(), model: model || null, description: description || null, manufacturer_id,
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

export function manufacturerLabel(value: Definition | null, locale: Locale) {
  if (!value) return transceiverMessages[locale].unknownManufacturer;
  return definitionLabel(value) + (value.active ? '' : ' · ' + libraryMessages[locale].archivedStatus);
}

function ManufacturerField({ value, choose, access, locale, locked }: {
  value: Definition | null; choose: (value: Definition | null) => void; access: TransceiverAccess; locale: Locale; locked: boolean;
}) {
  const copy = transceiverMessages[locale];
  const common = libraryMessages[locale];
  const [picking, setPicking] = useState(false);
  const picker = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const options = useRef(new Map<string, Definition>());
  const { context } = access;
  const loadPage = useCallback(async (q: string, cursor: string | null, signal: AbortSignal) => {
    const params = new URLSearchParams({ q });
    if (cursor) params.set('cursor', cursor);
    const page = await libraryRequest<Page<Definition>>(context, '/manufacturers/selector?' + params, signal);
    if (!signal.aborted) {
      if (!cursor) options.current.clear();
      for (const definition of page.items) options.current.set(definition.id, definition);
    }
    const items = page.items.map((row) => ({ id: row.id, label: definitionLabel(row) }));
    if (!cursor && copy.unknownManufacturer.toLocaleLowerCase(locale).includes(q.trim().toLocaleLowerCase(locale))) {
      items.unshift({ id: '', label: copy.unknownManufacturer });
    }
    return { items, nextCursor: page.next_cursor };
  }, [context, copy.unknownManufacturer, locale]);

  useLayoutEffect(() => {
    if (picking && !locked) picker.current?.querySelector('input')?.focus({ preventScroll: true });
  }, [picking, locked]);

  function close() {
    setPicking(false);
    requestAnimationFrame(() => button.current?.focus({ preventScroll: true }));
  }

  return <div className="transceiver-reference transceiver-wide">
    <span>{copy.manufacturer}</span>
    <div title={value?.id} className="transceiver-definition">{manufacturerLabel(value, locale)}</div>
    {!locked && <div className="workspace-actions"><button ref={button} type="button" aria-expanded={picking}
      onClick={() => picking ? close() : setPicking(true)}>{copy.pickManufacturer}</button>
      {value && <button type="button" onClick={() => { choose(null); close(); }}>{copy.unknownManufacturer}</button>}
    </div>}
    {picking && !locked && <div ref={picker} onKeyDown={(event) => {
      if (event.key === 'Escape' && !event.nativeEvent.isComposing) { event.stopPropagation(); close(); }
    }}>
      <SearchCombobox maxLength={255} loadPage={loadPage} onError={(error) => reportTransceiverAccess(error, access, 'catalog')}
        copy={{ label: copy.searchManufacturer, loading: common.loading, empty: common.noValues, unavailable: common.unavailable,
          retry: common.retry, more: common.moreValues, clear: common.clearFilter, expand: copy.showOptions, collapse: copy.hideOptions }}
        onSelect={(option) => {
          if (!option) return;
          const definition = option.id ? options.current.get(option.id) : null;
          if (definition !== undefined) { choose(definition); close(); }
        }} />
    </div>}
  </div>;
}

export function MetadataFields({ value, change, manufacturer, chooseManufacturer, access, locale, locked }: {
  value: Metadata; change: (value: Metadata) => void; locale: Locale; locked: boolean;
  manufacturer: Definition | null; chooseManufacturer: (value: Definition | null) => void; access: TransceiverAccess;
}) {
  const copy = transceiverMessages[locale];
  const descriptionId = useId();
  return <div className="transceiver-fields">
    <label>{copy.name}<input name="name" required maxLength={255} value={value.name} readOnly={locked}
      onChange={(event) => change({ ...value, name: event.target.value })} /></label>
    <label>{copy.model}<input name="model" maxLength={255} value={value.model ?? ''} readOnly={locked}
      onChange={(event) => change({ ...value, model: event.target.value || null })} /></label>
    <ManufacturerField value={manufacturer} choose={chooseManufacturer} access={access} locale={locale} locked={locked} />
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
