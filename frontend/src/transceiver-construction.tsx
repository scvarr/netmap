import { useCallback, useId, useRef, useState } from 'react';
import type { Locale } from './i18n';
import { libraryRequest, type Page } from './library-api';
import { libraryMessages } from './library-i18n';
import { SearchCombobox } from './search-combobox';
import {
  reportTransceiverAccess, specificationFields, transceiverEndpoint,
  type Construction, type Definition, type Definitions, type Fiber, type PortDefinition, type Specification,
  type TransceiverAccess,
} from './transceiver-api';
import { definitionLabel, mediumLabel, portLabel } from './transceiver-controls';
import { transceiverMessages } from './transceiver-i18n';

export type ConstructionFields = {
  mount: Definition | null; port: PortDefinition | null; fiber: Fiber | null; notes: string;
} & Record<Specification, string>;

export function constructionFields(data: Construction, definitions: Definitions, locale: Locale): ConstructionFields {
  const text = (value: number | null) => value === null ? '' : String(value).replace('.', locale === 'ru' ? ',' : '.');
  return {
    mount: data.module_port_type_id ? definitions.mounts[data.module_port_type_id] : null,
    port: data.port_type_id ? definitions.ports[data.port_type_id] : null,
    fiber: data.fiber_type, notes: data.notes ?? '',
    speed_mbps: text(data.speed_mbps), reach_m: text(data.reach_m),
    tx_wavelength_nm: text(data.tx_wavelength_nm), rx_wavelength_nm: text(data.rx_wavelength_nm),
  };
}

function parseSpecification(text: string) {
  const value = text.trim();
  if (!value) return null;
  if (!/^(?:\d+(?:[.,]\d*)?|[.,]\d+)(?:e[+-]?\d+)?$/i.test(value)) return NaN;
  const parsed = Number(value.replace(',', '.'));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : NaN;
}

export function normalizedConstruction(fields: ConstructionFields): Construction | undefined {
  const speed = parseSpecification(fields.speed_mbps);
  const reach = parseSpecification(fields.reach_m);
  const tx = parseSpecification(fields.tx_wavelength_nm);
  const rx = parseSpecification(fields.rx_wavelength_nm);
  if ([speed, reach, tx, rx].some(Number.isNaN)) return;
  return {
    module_port_type_id: fields.mount?.id ?? null, port_type_id: fields.port?.id ?? null,
    fiber_type: fields.port?.medium === 'COPPER' ? null : fields.fiber,
    speed_mbps: speed, reach_m: reach, tx_wavelength_nm: tx, rx_wavelength_nm: rx, notes: fields.notes || null,
  };
}

export function sameConstruction(left: Construction | undefined, right: Construction) {
  return !!left && left.module_port_type_id === right.module_port_type_id && left.port_type_id === right.port_type_id &&
    left.fiber_type === right.fiber_type && left.notes === right.notes &&
    specificationFields.every((field) => left[field] === right[field]);
}

function isPort(definition: Definition): definition is PortDefinition {
  return 'medium' in definition;
}

function DefinitionPicker({ kind, value, choose, openCatalog, locked, access, locale, visible }: {
  kind: 'mount' | 'port'; value: Definition | null; choose: (value: Definition | null) => void; openCatalog: () => void;
  locked: boolean; access: TransceiverAccess; locale: Locale; visible: boolean;
}) {
  const copy = transceiverMessages[locale];
  const common = libraryMessages[locale];
  const [picking, setPicking] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const options = useRef(new Map<string, Definition>());
  const { context } = access;
  const loadPage = useCallback(async (q: string, cursor: string | null, signal: AbortSignal) => {
    const params = new URLSearchParams({ q });
    if (cursor) params.set('cursor', cursor);
    const endpoint = transceiverEndpoint + '/selectors/' + (kind === 'mount' ? 'module-port-types' : 'port-types');
    const page = await libraryRequest<Page<Definition | PortDefinition>>(context, endpoint + '?' + params, signal);
    if (!signal.aborted) {
      if (!cursor) options.current.clear();
      for (const definition of page.items) options.current.set(definition.id, definition);
    }
    return { items: page.items.map((row) => ({
      id: row.id, label: isPort(row) ? portLabel(row, row.medium, row.members.length, locale) : definitionLabel(row),
    })), nextCursor: page.next_cursor };
  }, [context, kind, locale]);

  function close() {
    setPicking(false);
    requestAnimationFrame(() => button.current?.focus({ preventScroll: true }));
  }

  return <div className="transceiver-reference">
    <span>{copy[kind]}</span>
    <div title={value?.id} className="transceiver-definition">{value ? definitionLabel(value) : copy.unassigned}
      {value && !value.active && <> · {common.archivedStatus}</>}</div>
    <div className="workspace-actions">
      {!locked && <button ref={button} type="button" aria-expanded={visible && picking}
        onClick={() => setPicking(!picking)}>{copy[kind === 'mount' ? 'pickMount' : 'pickPort']}</button>}
      {!locked && value && <button type="button" aria-label={copy.clearDefinition + ' · ' + copy[kind]} onClick={() => {
        choose(null); close();
      }}>×</button>}
      <button type="button" onClick={() => { setPicking(false); openCatalog(); }}>
        {copy[kind === 'mount' ? 'openMount' : 'openPort']}
      </button>
    </div>
    {visible && picking && !locked && <div onKeyDown={(event) => {
      if (event.key === 'Escape' && !event.nativeEvent.isComposing) { event.stopPropagation(); close(); }
    }}>
      <SearchCombobox copy={{
        label: copy[kind === 'mount' ? 'searchMount' : 'searchPort'], loading: common.loading, empty: common.noValues,
        unavailable: common.unavailable, retry: common.retry, more: common.moreValues, clear: common.clearFilter,
        expand: copy.showOptions, collapse: copy.hideOptions,
      }} maxLength={255} loadPage={loadPage} onError={(error) => reportTransceiverAccess(error, access, 'catalog')}
      onSelect={(option) => {
        if (!option) return;
        const definition = options.current.get(option.id);
        if (definition) { choose(definition); close(); }
      }} />
    </div>}
  </div>;
}

export function ConstructionFacts({ port, locale }: { port: PortDefinition | null; locale: Locale }) {
  const copy = transceiverMessages[locale];
  return <>
    <div><dt>{copy.medium}</dt><dd>{port ? mediumLabel(port.medium, locale) : '—'}</dd></div>
    <div><dt>{copy.cardinality}</dt><dd>{port?.members.length ?? '—'}</dd></div>
    <div><dt>{copy.members}</dt><dd>{port?.members.join(', ') ?? '—'}</dd></div>
  </>;
}

export function ConstructionValues({ fields, locale }: { fields: ConstructionFields; locale: Locale }) {
  const copy = transceiverMessages[locale];
  const libraryCopy = libraryMessages[locale];
  return <dl className="transceiver-values">
    {(['mount', 'port'] as const).map((field) => {
      const value = fields[field];
      return <div key={field}><dt>{copy[field]}</dt>
        <dd title={value?.id}>{value ? definitionLabel(value) : '—'}
          {value && !value.active && <> · {libraryCopy.archivedStatus}</>}</dd></div>;
    })}
    <ConstructionFacts port={fields.port} locale={locale} />
    <div><dt>{copy.fiber_type}</dt><dd>{fields.port?.medium === 'COPPER' ? copy.notApplicable : fields.fiber ?? '—'}</dd></div>
    {specificationFields.map((field) => <div key={field}><dt>{copy[field]}</dt><dd>{fields[field] || '—'}</dd></div>)}
    <div className="transceiver-wide"><dt>{copy.notes}</dt><dd>{fields.notes || '—'}</dd></div>
  </dl>;
}

export function ConstructionInputs({ fields, change, mountLocked, locked, access, visible, locale, openCatalog }: {
  fields: ConstructionFields; change: (fields: ConstructionFields) => void; mountLocked: boolean; locked: boolean;
  access: TransceiverAccess; visible: boolean; locale: Locale; openCatalog: (kind: 'mount' | 'port') => void;
}) {
  const copy = transceiverMessages[locale];
  const notesId = useId();
  return <>
    <div className="transceiver-fields">
      <DefinitionPicker kind="mount" value={fields.mount} choose={(mount) => change({ ...fields, mount })}
        locked={locked || mountLocked} access={access} visible={visible} locale={locale} openCatalog={() => openCatalog('mount')} />
      <DefinitionPicker kind="port" value={fields.port} choose={(port) => {
        if (!port || isPort(port)) change({ ...fields, port, fiber: port?.medium === 'COPPER' ? null : fields.fiber });
      }} locked={locked} access={access} visible={visible} locale={locale} openCatalog={() => openCatalog('port')} />
    </div>
    <dl className="transceiver-values"><ConstructionFacts port={fields.port} locale={locale} /></dl>
    <div className="transceiver-fields">
      <label>{copy.fiber_type}<select name="fiber_type" value={fields.port?.medium === 'COPPER' ? '' : fields.fiber ?? ''}
        disabled={locked || fields.port?.medium === 'COPPER'}
        onChange={(event) => change({ ...fields, fiber: event.target.value === '' ? null : event.target.value as Fiber })}>
        <option value="">{fields.port?.medium === 'COPPER' ? copy.notApplicable : copy.unassigned}</option>
        <option value="SM">SM</option><option value="MM">MM</option>
      </select></label>
      {specificationFields.map((field: Specification) => <label key={field}>{copy[field]}
        <input name={field} inputMode="decimal" value={fields[field]} readOnly={locked}
          aria-invalid={Number.isNaN(parseSpecification(fields[field])) || undefined}
          onChange={(event) => change({ ...fields, [field]: event.target.value })} /></label>)}
      <div className="transceiver-wide transceiver-field"><label htmlFor={notesId}>{copy.notes}</label>
        <textarea id={notesId} name="notes" rows={2} value={fields.notes} readOnly={locked}
          onChange={(event) => change({ ...fields, notes: event.target.value })} /></div>
    </div>
  </>;
}
