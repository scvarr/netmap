import type { MouseEvent } from 'react';
import type { Action, PortType } from './library-api';
import type { LibraryCopy } from './library-i18n';
import { CatalogActions, CatalogHeader, CatalogName, catalogIdentifier, type QueryControls } from './catalog-table-controls';

export function PortTypeTable({ rows, selected, copy, canWrite, canAdminister, loading, editBlocked, duplicateNames,
  controls, openProperties, edit, lifecycle }: {
  rows: PortType[]; selected: string | null; copy: LibraryCopy; canWrite: boolean; canAdminister: boolean;
  loading: boolean; editBlocked: boolean; duplicateNames: string[]; controls: QueryControls;
  openProperties: (id: string) => void;
  edit: (event: MouseEvent<HTMLButtonElement>, row: PortType) => void;
  lifecycle: (event: MouseEvent<HTMLButtonElement>, row: PortType, action: Action) => void;
}) {
  return <table className="compact-table port-type-table">
    <thead><tr>{(['name', 'medium', 'members', 'cardinality', 'state'] as const).map((field) =>
      field === 'members' ? <th key={field} scope="col">{copy[field]}</th>
        : <CatalogHeader key={field} field={field} copy={copy} controls={controls} />)}
      {canWrite && <th scope="col"><span className="sr-only">{copy.rowActions}</span></th>}
    </tr></thead>
    <tbody>{rows.map((row) => {
      const identifier = catalogIdentifier(row, rows, duplicateNames);
      const remaining = Math.max(0, row.members.length - 3);
      return <tr key={row.id} data-port-id={row.id} data-selected={selected === row.id}>
        <CatalogName row={row} identifier={identifier} loading={loading} copy={copy} open={() => openProperties(row.id)} />
        <td>{copy[row.medium === 'COPPER' ? 'copper' : 'fiber']}</td>
        <td><span className="port-members">{row.members.slice(0, 3).join(', ')}{remaining > 0 && ` … (+${remaining})`}</span></td>
        <td>{row.cardinality}</td>
        <td>{copy[row.active ? 'activeStatus' : 'archivedStatus']}</td>
        {canWrite && <CatalogActions row={row} identifier={identifier} canAdminister={canAdminister}
          blocked={editBlocked} copy={copy} edit={(event) => edit(event, row)}
          lifecycle={(event, action) => lifecycle(event, row, action)} />}
      </tr>;
    })}</tbody>
  </table>;
}
