import type { Catalog, CatalogRow } from './library-api';
import type { SortDirection, ValueSelection } from './column-filter';

export const portColumns = ['name', 'medium', 'cardinality', 'state'] as const;
const formColumns = ['name', 'mount_family_id', 'width_mm', 'height_mm', 'state'] as const;
const cableColumns = ['name', 'medium', 'fiber_type', 'state'] as const;
export type PortColumn = (typeof portColumns)[number] | (typeof formColumns)[number] | (typeof cableColumns)[number];
type Filters = Partial<Record<PortColumn, ValueSelection>>;
export type PortCriteria = { q: string; filters: Filters };
export type PortQuery = PortCriteria & { sort: PortColumn; direction: SortDirection; page: number; size?: number };
export type PortOptionsQuery = PortCriteria & { column: PortColumn; search: string; after: string | null };
export type CatalogPage = {
  items: CatalogRow[]; total: number; page: number; size: number; page_sizes: number[];
  has_any: boolean; duplicate_names: string[];
};

export const initialPortQuery: PortQuery = {
  q: '', filters: { state: { mode: 'include', values: ['active'] } }, sort: 'name', direction: 'asc', page: 1,
};

const queryStoragePrefix = 'netmap.catalog.query.';

export function saveCatalogQuery(context: string, catalog: Catalog, query: PortQuery) {
  try {
    const key = history.state?.catalogQuery ?? (queryStoragePrefix + crypto.randomUUID());
    sessionStorage.setItem(key, JSON.stringify({ catalog, context, query }));
    history.replaceState({ ...history.state, catalogQuery: key }, '');
  } catch { /* The open tab still retains its query. */ }
}

export function forgetCatalogQueries() {
  try {
    for (let index = sessionStorage.length - 1; index >= 0; index--) {
      const key = sessionStorage.key(index);
      if (key?.startsWith(queryStoragePrefix)) sessionStorage.removeItem(key);
    }
  } catch { /* Catalog tabs are cleared independently of storage access. */ }
}

export function readCatalogQuery(context: string, catalog: Catalog): PortQuery | undefined {
  const key = history.state?.catalogQuery;
  if (typeof key !== 'string' || !key.startsWith(queryStoragePrefix)) return undefined;
  let saved;
  try { saved = JSON.parse(sessionStorage.getItem(key) ?? 'null'); }
  catch { return undefined; }
  const query = saved?.query;
  const columns: readonly string[] = catalog === 'port-types' ? portColumns
    : catalog === 'form-factors' ? formColumns : catalog === 'cable-types' ? cableColumns : ['name', 'state'];
  if (saved?.context !== context || saved.catalog !== catalog || !query || typeof query.q !== 'string' ||
      !columns.includes(query.sort) || !['asc', 'desc'].includes(query.direction) ||
      !Number.isSafeInteger(query.page) || query.page < 1 ||
      (query.size !== undefined && !Number.isSafeInteger(query.size)) || !query.filters ||
      !Object.entries(query.filters).every(([key, value]) => {
        const selection = value as ValueSelection | null;
        return columns.includes(key) && selection && ['include', 'exclude'].includes(selection.mode) &&
          Array.isArray(selection.values) && selection.values.every((item) => typeof item === 'string');
      })) return undefined;
  return query;
}
