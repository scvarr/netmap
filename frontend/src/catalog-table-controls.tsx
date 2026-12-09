import { useCallback, useId, useRef, type MouseEvent } from 'react';
import { libraryRequest, type Action, type CatalogRow, type FamilyReference } from './library-api';
import { familyLabel, showDimension } from './form-factor-fields';
import { opticalModeLabel } from './cable-type-fields';
import type { Locale } from './i18n';
import type { LibraryCopy } from './library-i18n';
import { ColumnFilter, type OptionsPage, type SortDirection, type ValueSelection } from './column-filter';
import type { PortColumn, PortQuery } from './port-type-query';

const iconPaths = {
  description: 'M8 3.2v.1M8 7v4M8 14a6 6 0 1 0 0-12 6 6 0 0 0 0 12Z',
  edit: 'm3 10-.7 3.7L6 13l7-7-3-3-7 7Zm5.5-5.5 3 3',
  archive: 'M2 3h12v3H2zM3 6v7h10V6M6 9h4',
  restore: 'M2 3h12v3H2zM3 6v7h10V6M8 12V8m-2 2 2-2 2 2',
  delete: 'M2 4h12M6 4V2h4v2M4 4l1 10h6l1-10M7 7v4m2-4v4',
};

export function CatalogIcon({ name }: { name: keyof typeof iconPaths }) {
  return <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.25"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={iconPaths[name]} /></svg>;
}

function Description({ description, label }: { description: string; label: string }) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  return <>
    <button ref={trigger} type="button" className="catalog-icon-button" aria-label={label}
      title={label} popoverTarget={id}><CatalogIcon name="description" /></button>
    <div id={id} role="region" aria-label={label} className="port-description" popover="auto" tabIndex={-1}
      onToggle={(event) => {
        const popup = event.currentTarget;
        if (event.newState !== 'open' || !trigger.current) {
          delete popup.dataset.positioned;
          return;
        }
        const anchor = trigger.current.getBoundingClientRect();
        const inset = Number.parseFloat(getComputedStyle(popup).getPropertyValue('--space'));
        const bounds = popup.getBoundingClientRect();
        const right = document.documentElement.clientWidth - inset;
        const bottom = document.documentElement.clientHeight - inset;
        const x = Math.max(inset, Math.min(anchor.left, right - bounds.width));
        const y = anchor.bottom + inset + bounds.height <= bottom ? anchor.bottom + inset
          : Math.max(inset, Math.min(anchor.top - inset - bounds.height, bottom - bounds.height));
        popup.style.left = x + 'px';
        popup.style.top = y + 'px';
        popup.dataset.positioned = '';
        popup.focus({ preventScroll: true });
      }}>{description}</div>
  </>;
}

export type QueryControls = {
  endpoint: string;
  context: string; query: PortQuery; signal: AbortSignal; onFilterError: (error: unknown) => void;
  applyFilter: (column: PortColumn, selection: ValueSelection | undefined, direction?: SortDirection) => void;
};

export function CatalogHeader({ field, copy, controls, locale = 'en' }: {
  field: PortColumn; copy: LibraryCopy; controls: QueryControls; locale?: Locale;
}) {
  const { endpoint, context, query, signal: scope, onFilterError, applyFilter } = controls;
  const { q, filters } = query;
  const dimension = field === 'width_mm' || field === 'height_mm';
  const load = useCallback(async (search: string, after: string | null, signal: AbortSignal) => {
    const result = await libraryRequest<OptionsPage & { families?: FamilyReference[] }>(
      context, endpoint + '/options', AbortSignal.any([signal, scope]),
      { q, filters, column: field, search: dimension ? search.replace(',', '.') : search, after },
    );
    return result.families ? { ...result, labels: Object.fromEntries(
      result.families.map((family) => [family.id, familyLabel(family, copy)]),
    ) } : result;
  }, [endpoint, context, q, filters, field, scope, dimension, copy]);
  const direction = query.sort === field ? query.direction : undefined;
  return <th scope="col" aria-sort={direction === 'asc' ? 'ascending' : direction === 'desc' ? 'descending' : undefined}>
    <ColumnFilter title={copy[field]} copy={copy} direction={direction} selection={filters[field]}
      searchable={field !== 'state' && field !== 'medium' && field !== 'fiber_type'} load={load} onError={onFilterError}
      valueLabel={(value) => field === 'state' ? copy[value === 'active' ? 'activeStatus' : 'archivedStatus']
        : field === 'medium' ? copy[value === 'COPPER' ? 'copper' : 'fiber']
        : field === 'fiber_type' ? opticalModeLabel(value, copy)
        : field === 'mount_family_id' ? copy[value === '-' ? 'noFamily' : 'mount_family_missing']
        : dimension ? showDimension(value, locale) : value}
      apply={(selection, sort) => applyFilter(field, selection, sort)} />
  </th>;
}

export function catalogIdentifier(row: CatalogRow, rows: readonly CatalogRow[], duplicateNames: string[]) {
  if ('display_identifier' in row) return row.display_identifier;
  const others = rows.filter((other) => other.id !== row.id && other.name === row.name);
  if (!others.length && !duplicateNames.includes(row.name)) return null;
  const prefix = row.id.slice(0, 8);
  return others.some((other) => other.id.startsWith(prefix)) ? prefix + '…' + row.id.slice(-8) : prefix;
}

export function CatalogName({ row, identifier, loading, copy, open }: {
  row: CatalogRow; identifier: string | null; loading: boolean; copy: LibraryCopy; open: () => void;
}) {
  const target = identifier ? row.name + ' · ' + identifier : row.name;
  return <th scope="row"><div className="port-title">
    {'color' in row && <span className="port-swatch" style={{ backgroundColor: row.color }} aria-hidden="true" />}
    <button type="button" className="port-name" aria-haspopup="dialog" aria-disabled={loading || undefined}
      aria-label={copy.properties + ' · ' + target} title={target}
      onClick={() => { if (!loading) open(); }}>{row.name}</button>
    {identifier && <small className="port-identifier">{identifier}</small>}
    {row.description && <Description description={row.description} label={copy.description + ' · ' + target} />}
  </div></th>;
}

export function CatalogActions({ row, identifier, canAdminister, blocked, copy, edit, lifecycle }: {
  row: CatalogRow; identifier: string | null; canAdminister: boolean; blocked: boolean; copy: LibraryCopy;
  edit: (event: MouseEvent<HTMLButtonElement>) => void;
  lifecycle: (event: MouseEvent<HTMLButtonElement>, action: Action) => void;
}) {
  const target = identifier ? row.name + ' · ' + identifier : row.name;
  const transition = row.active ? 'archive' : 'restore';
  const actions: ('edit' | Action)[] = canAdminister ? ['edit', transition, 'delete'] : ['edit', transition];
  return <td><div className="compact-table-actions catalog-row-actions">
    {actions.map((action) => {
      const label = copy[action] + ' · ' + target;
      return <button key={action} type="button" className="catalog-icon-button" aria-label={label} title={label}
        aria-haspopup="dialog" aria-disabled={blocked || undefined} onClick={(event) => {
          if (blocked) return;
          if (action === 'edit') edit(event);
          else lifecycle(event, action);
        }}><CatalogIcon name={action} /></button>;
    })}
  </div></td>;
}
