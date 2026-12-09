import type { MouseEvent } from 'react';
import { CatalogActions, CatalogHeader, CatalogName, catalogIdentifier, type QueryControls } from './catalog-table-controls';
import type { Action, CatalogRow } from './library-api';
import type { LibraryCopy } from './library-i18n';
import type { Locale } from './i18n';
import { familyLabel, isFormFactor, showDimension } from './form-factor-fields';
import { cableModeLabel } from './cable-type-fields';

export function MountTypeTable({ rows, selected, copy, canWrite, canAdminister, loading, editBlocked, duplicateNames,
  controls, openProperties, edit, lifecycle, formFactors, cableTypes, locale }: {
  rows: CatalogRow[]; selected: string | null; copy: LibraryCopy; canWrite: boolean; canAdminister: boolean;
  formFactors: boolean; cableTypes: boolean; locale: Locale;
  loading: boolean; editBlocked: boolean; duplicateNames: string[]; controls: QueryControls;
  openProperties: (id: string) => void;
  edit: (event: MouseEvent<HTMLButtonElement>, row: CatalogRow) => void;
  lifecycle: (event: MouseEvent<HTMLButtonElement>, row: CatalogRow, action: Action) => void;
}) {
  return <table className="compact-table mount-type-table">
    <thead><tr>
      <CatalogHeader field="name" copy={copy} controls={controls} />
      {formFactors && <>
        <CatalogHeader field="mount_family_id" copy={copy} controls={controls} />
        <CatalogHeader field="width_mm" copy={copy} controls={controls} locale={locale} />
        <CatalogHeader field="height_mm" copy={copy} controls={controls} locale={locale} />
      </>}
      {cableTypes && <>
        <CatalogHeader field="medium" copy={copy} controls={controls} />
        <CatalogHeader field="fiber_type" copy={copy} controls={controls} />
      </>}
      <CatalogHeader field="state" copy={copy} controls={controls} />
      {canWrite && <th scope="col"><span className="sr-only">{copy.rowActions}</span></th>}
    </tr></thead>
    <tbody>{rows.map((row) => {
      const identifier = catalogIdentifier(row, rows, duplicateNames);
      return <tr key={row.id} data-port-id={row.id} data-selected={selected === row.id}>
        <CatalogName row={row} identifier={identifier} loading={loading} copy={copy} open={() => openProperties(row.id)} />
        {isFormFactor(row) && <>
          <td>{row.mount_family ? <div className="port-title" title={familyLabel(row.mount_family, copy)}>
            <span className="port-members">{row.mount_family.name}</span>
            {!row.mount_family.active && <small>{copy.archivedStatus}</small>}
            {row.mount_family.display_identifier && <small className="port-identifier">{row.mount_family.display_identifier}</small>}
          </div> : copy.noFamily}</td>
          <td>{showDimension(row.width_mm, locale)}</td>
          <td>{showDimension(row.height_mm, locale)}</td>
        </>}
        {'fiber_type' in row && <>
          <td>{copy[row.medium === 'COPPER' ? 'copper' : 'fiber']}</td>
          <td>{cableModeLabel(row, copy)}</td>
        </>}
        <td>{copy[row.active ? 'activeStatus' : 'archivedStatus']}</td>
        {canWrite && <CatalogActions row={row} identifier={identifier} canAdminister={canAdminister}
          blocked={editBlocked} copy={copy} edit={(event) => edit(event, row)}
          lifecycle={(event, action) => lifecycle(event, row, action)} />}
      </tr>;
    })}</tbody>
  </table>;
}
