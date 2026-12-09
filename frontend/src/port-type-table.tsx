import { useCallback, useId, useRef, type MouseEvent } from 'react';
import { libraryRequest, type Action, type PortType } from './library-api';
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

function CatalogIcon({ name }: { name: keyof typeof iconPaths }) {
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

type QueryControls = {
  context: string; query: PortQuery; signal: AbortSignal; onFilterError: (error: unknown) => void;
  applyFilter: (column: PortColumn, selection: ValueSelection | undefined, direction?: SortDirection) => void;
};

function PortHeader({ field, copy, controls }: { field: PortColumn; copy: LibraryCopy; controls: QueryControls }) {
  const { context, query, signal: scope, onFilterError, applyFilter } = controls;
  const { q, filters } = query;
  const load = useCallback((search: string, after: string | null, signal: AbortSignal) =>
    libraryRequest<OptionsPage>(context, '/port-types/options', AbortSignal.any([signal, scope]),
      { q, filters, column: field, search, after }),
  [context, q, filters, field, scope]);
  const direction = query.sort === field ? query.direction : undefined;
  return <th scope="col" aria-sort={direction === 'asc' ? 'ascending' : direction === 'desc' ? 'descending' : undefined}>
    <ColumnFilter title={copy[field]} copy={copy} direction={direction} selection={filters[field]}
      searchable={field === 'name' || field === 'cardinality'} load={load} onError={onFilterError}
      valueLabel={(value) => field === 'state' ? copy[value === 'active' ? 'activeStatus' : 'archivedStatus']
        : field === 'medium' ? copy[value === 'COPPER' ? 'copper' : 'fiber'] : value}
      apply={(selection, sort) => applyFilter(field, selection, sort)} />
  </th>;
}

export function PortTypeTable({ rows, selected, copy, canWrite, canAdminister, loading, editBlocked, duplicateNames,
  controls, openProperties, edit, lifecycle }: {
  rows: PortType[]; selected: string | null; copy: LibraryCopy; canWrite: boolean; canAdminister: boolean;
  loading: boolean; editBlocked: boolean; duplicateNames: string[]; controls: QueryControls;
  openProperties: (id: string) => void;
  edit: (event: MouseEvent<HTMLButtonElement>, row: PortType) => void;
  lifecycle: (event: MouseEvent<HTMLButtonElement>, row: PortType, action: Action) => void;
}) {
  const names = new Map<string, number>();
  for (const row of rows) names.set(row.name, (names.get(row.name) ?? 0) + 1);
  return <table className="port-type-table">
    <colgroup><col className="port-name-column" /><col className="port-medium" /><col />
      <col className="port-count" /><col className="port-state" />
      {canWrite && <col className="port-commands" data-admin={canAdminister} />}</colgroup>
    <thead><tr>{(['name', 'medium', 'members', 'cardinality', 'state'] as const).map((field) =>
      field === 'members' ? <th key={field} scope="col">{copy[field]}</th>
        : <PortHeader key={field} field={field} copy={copy} controls={controls} />)}
      {canWrite && <th scope="col"><span className="sr-only">{copy.rowActions}</span></th>}
    </tr></thead>
    <tbody>{rows.map((row) => {
      const needsIdentifier = (names.get(row.name) ?? 0) > 1 || duplicateNames.includes(row.name);
      const prefix = row.id.slice(0, 8);
      const sharedPrefix = needsIdentifier && rows.some((other) =>
        other.id !== row.id && other.name === row.name && other.id.startsWith(prefix));
      const identifier = needsIdentifier ? prefix + (sharedPrefix ? '…' + row.id.slice(-8) : '') : null;
      const target = identifier ? row.name + ' · ' + identifier : row.name;
      const remaining = Math.max(0, row.members.length - 3);
      const transition = row.active ? 'archive' : 'restore';
      const actions = (canAdminister ? ['edit', transition, 'delete'] : ['edit', transition]) as ('edit' | Action)[];
      return <tr key={row.id} data-port-id={row.id} data-selected={selected === row.id}>
        <th scope="row"><div className="port-title">
          <span className="port-swatch" style={{ backgroundColor: row.color }} aria-hidden="true" />
          <button type="button" className="port-name" aria-haspopup="dialog" aria-disabled={loading || undefined}
            aria-label={copy.properties + ' · ' + target} title={target}
            onClick={() => { if (!loading) openProperties(row.id); }}>{row.name}</button>
          {identifier && <small className="port-identifier">{identifier}</small>}
          {row.description && <Description description={row.description} label={copy.description + ' · ' + target} />}
        </div></th>
        <td>{copy[row.medium === 'COPPER' ? 'copper' : 'fiber']}</td>
        <td><span className="port-members">{row.members.slice(0, 3).join(', ')}{remaining > 0 && ` … (+${remaining})`}</span></td>
        <td>{row.cardinality}</td>
        <td>{copy[row.active ? 'activeStatus' : 'archivedStatus']}</td>
        {canWrite && <td><div className="catalog-row-actions">
          {actions.map((action) => {
            const label = copy[action] + ' · ' + target;
            return <button key={action} type="button" className="catalog-icon-button" aria-label={label} title={label}
              aria-haspopup="dialog" aria-disabled={editBlocked || undefined} onClick={(event) => {
                if (editBlocked) return;
                if (action === 'edit') edit(event, row);
                else lifecycle(event, row, action);
              }}><CatalogIcon name={action} /></button>;
          })}
        </div></td>}
      </tr>;
    })}</tbody>
  </table>;
}
