import type { MouseEvent } from 'react';
import { CatalogActions, CatalogHeader, CatalogName, catalogIdentifier, type QueryControls } from './catalog-table-controls';
import type { Action, MountType } from './library-api';
import type { LibraryCopy } from './library-i18n';

export function MountTypeTable({ rows, selected, copy, canWrite, canAdminister, loading, editBlocked, duplicateNames,
  controls, openProperties, edit, lifecycle }: {
  rows: MountType[]; selected: string | null; copy: LibraryCopy; canWrite: boolean; canAdminister: boolean;
  loading: boolean; editBlocked: boolean; duplicateNames: string[]; controls: QueryControls;
  openProperties: (id: string) => void;
  edit: (event: MouseEvent<HTMLButtonElement>, row: MountType) => void;
  lifecycle: (event: MouseEvent<HTMLButtonElement>, row: MountType, action: Action) => void;
}) {
  return <table className="compact-table mount-type-table">
    <thead><tr>
      <CatalogHeader field="name" copy={copy} controls={controls} />
      <CatalogHeader field="state" copy={copy} controls={controls} />
      {canWrite && <th scope="col"><span className="sr-only">{copy.rowActions}</span></th>}
    </tr></thead>
    <tbody>{rows.map((row) => {
      const identifier = catalogIdentifier(row, rows, duplicateNames);
      return <tr key={row.id} data-port-id={row.id} data-selected={selected === row.id}>
        <CatalogName row={row} identifier={identifier} loading={loading} copy={copy} open={() => openProperties(row.id)} />
        <td>{copy[row.active ? 'activeStatus' : 'archivedStatus']}</td>
        {canWrite && <CatalogActions row={row} identifier={identifier} canAdminister={canAdminister}
          blocked={editBlocked} copy={copy} edit={(event) => edit(event, row)}
          lifecycle={(event, action) => lifecycle(event, row, action)} />}
      </tr>;
    })}</tbody>
  </table>;
}
