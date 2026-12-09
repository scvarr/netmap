import type { CatalogRow, FamilyReference, FormFactor } from './library-api';
import type { LibraryCopy } from './library-i18n';
import type { Locale } from './i18n';

export const isFormFactor = (row: CatalogRow): row is FormFactor => 'width_mm' in row;

export function showDimension(value: string, locale: Locale) {
  return locale === 'ru' ? value.replace('.', ',') : value;
}

export function parseDimension(value: string) {
  const decimal = value.trim().replace(',', '.');
  return /^[0-9]{1,9}(\.[0-9]{1,3})?$/.test(decimal) && /[1-9]/.test(decimal) ? decimal : undefined;
}

export function familyLabel(family: FamilyReference, copy: LibraryCopy, fullId = false) {
  const state = family.active ? '' : ' · ' + copy.archivedStatus;
  return family.name + state + ' · ' + (fullId ? family.id : family.id.slice(0, 8));
}
