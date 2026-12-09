import { Fragment } from 'react';

type PaginationCopy = {
  pagination: string; rowsPerPage: string; previous: string; next: string;
  pageLabel: string; rowRange: string;
};

export function TablePagination({ page, size, total, sizes, copy, loading, onPage, onSize }: {
  page: number; size: number; total: number; sizes: number[]; loading: boolean; copy: PaginationCopy;
  onPage: (page: number) => void; onSize: (size: number) => void;
}) {
  const last = Math.max(1, Math.ceil(total / size));
  const firstVisible = Math.max(1, Math.min(page - 2, last - 4));
  const around = Array.from({ length: Math.min(last, 5) }, (_, index) => firstVisible + index);
  const numbers = [...new Set([1, ...around, last])];
  const range = copy.rowRange.replace('{first}', String(total ? (page - 1) * size + 1 : 0))
    .replace('{last}', String(Math.min(page * size, total))).replace('{total}', String(total));
  const go = (number: number) => { if (!loading) onPage(number); };
  return <nav className="table-pagination" aria-label={copy.pagination} aria-busy={loading}>
    <label>{copy.rowsPerPage}
      <select value={size} disabled={loading} onChange={(event) => onSize(Number(event.target.value))}>
        {sizes.map((option) => <option key={option} value={option}>{option}</option>)}
      </select>
    </label>
    <div className="table-page-buttons">
      <button type="button" aria-disabled={loading || page === 1}
        onClick={() => { if (page > 1) go(page - 1); }}>{copy.previous}</button>
      {numbers.map((number, index) => <Fragment key={number}>
        {index > 0 && number - numbers[index - 1] > 1 && <span aria-hidden="true">…</span>}
        <button type="button" aria-label={copy.pageLabel.replace('{page}', String(number))}
          aria-current={page === number ? 'page' : undefined} aria-disabled={loading || number === page}
          onClick={() => { if (number !== page) go(number); }}>{number}</button>
      </Fragment>)}
      <button type="button" aria-disabled={loading || page === last}
        onClick={() => { if (page < last) go(page + 1); }}>{copy.next}</button>
    </div>
    <span role="status">{range}</span>
  </nav>;
}
