import type { PortType } from './library-api';
import type { SortDirection, ValueSelection } from './column-filter';

export const portColumns = ['name', 'medium', 'cardinality', 'state'] as const;
export type PortColumn = (typeof portColumns)[number];
type Filters = Partial<Record<PortColumn, ValueSelection>>;
export type PortCriteria = { q: string; filters: Filters };
export type PortQuery = PortCriteria & { sort: PortColumn; direction: SortDirection; page: number; size?: number };
export type PortOptionsQuery = PortCriteria & { column: PortColumn; search: string; after: string | null };
export type PortPage = {
  items: PortType[]; total: number; page: number; size: number; page_sizes: number[];
  has_any: boolean; duplicate_names: string[];
};

export const initialPortQuery: PortQuery = {
  q: '', filters: { state: { mode: 'include', values: ['active'] } }, sort: 'name', direction: 'asc', page: 1,
};

export function readPortQuery(login: string): PortQuery | undefined {
  const saved = history.state?.portTypes;
  const query = saved?.query;
  if (saved?.login !== login || !query || typeof query.q !== 'string' ||
      !portColumns.includes(query.sort) || !['asc', 'desc'].includes(query.direction) ||
      !Number.isSafeInteger(query.page) || query.page < 1 ||
      (query.size !== undefined && !Number.isSafeInteger(query.size)) || !query.filters ||
      !Object.entries(query.filters).every(([key, value]) => {
        const selection = value as ValueSelection | null;
        return portColumns.includes(key as PortColumn) && selection && ['include', 'exclude'].includes(selection.mode) &&
          Array.isArray(selection.values) && selection.values.every((item) => typeof item === 'string');
      })) return undefined;
  return query;
}
