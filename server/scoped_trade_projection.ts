import { selectFileViewRows } from './file_view';
import { projectShipmentRows, sumExactDecimals, STATS_COLUMNS } from './stats_projection';
import { fileAmountMapping, groupingOptionsForMapping, type AmountMappingFile } from './amount_mapping';

type File = AmountMappingFile & { name?: string };
export const CROSS_FILE_REASON = 'cross-file-overlap-unchecked';
export const SCOPED_TRADE_COLUMNS = [
  ...STATS_COLUMNS,
  { key: 'source_file_id', header: 'Source file ID' },
  { key: 'source_file_name', header: 'Source file' },
  { key: 'source_amount_decimal', header: 'Reviewed source group amount (USD; not additive across files)' },
];

export function scopedTradeRows(files: Iterable<File>, fileId?: string) {
  const chosen = [...files].filter(file => !fileId || file.id === fileId);
  const overlap = chosen.length > 1;
  const rows = chosen.flatMap(file => {
    // These summaries do not return a view revision. Keep the reviewed source
    // mapping check, without computing an unused digest of the projected rows.
    const options = groupingOptionsForMapping(fileAmountMapping(file));
    const rows = selectFileViewRows(file.rows, { group_shipments: 'true' }, options);
    return projectShipmentRows(rows, file.rows).map(row => ({
      ...row,
      source_file_id: file.id, source_file_name: file.name ?? file.id,
      source_amount_decimal: row.total_value_decimal,
      total_value: overlap ? null : row.total_value,
      total_value_decimal: overlap ? null : row.total_value_decimal,
      amount_status: overlap ? 'review' : row.amount_status,
      amount_reason: overlap ? CROSS_FILE_REASON : row.amount_reason,
    }));
  });
  return { rows, overlap, file_count: chosen.length };
}
export type ScopedRow = ReturnType<typeof scopedTradeRows>['rows'][number];

export function reviewedTotal(rows: ScopedRow[], overlap: boolean) {
  const unresolved_count = rows.filter(row => row.total_value_decimal === null).length;
  const exact = !overlap && !unresolved_count ? sumExactDecimals(rows.map(row => row.total_value_decimal!)) : null;
  return {
    total_value: exact === null ? null : Number.isFinite(Number(exact)) ? Number(exact) : null,
    total_value_decimal: exact,
    unresolved_count,
    money_status: overlap ? CROSS_FILE_REASON : unresolved_count ? 'amount-review-required' : 'known',
  };
}
export function countryTotal(rows: ScopedRow[], overlap: boolean) {
  const money = reviewedTotal(rows, overlap);
  return { ...money, total_export_value: money.total_value, total_export_value_decimal: money.total_value_decimal };
}
export function buckets(rows: ScopedRow[], key: (r: ScopedRow) => string) {
  const map = new Map<string, ScopedRow[]>();
  for (const row of rows) {
    const k = key(row);
    if (!map.has(k)) map.set(k, []);
    map.get(k)!.push(row);
  }
  return [...map.entries()];
}
export function distinct(rows: ScopedRow[], field: 'country' | 'importer' | 'exporter') {
  return new Set(rows.map(r => r[field].toLowerCase()).filter(s => s && s !== 'unknown' && !s.startsWith('unknown '))).size;
}
export function scopedOverview(scope: ReturnType<typeof scopedTradeRows>) {
  const { rows, overlap, file_count } = scope;
  return {
    ...reviewedTotal(rows, overlap), file_count, overlap_possible: overlap,
    total_records: rows.length, total_countries: distinct(rows, 'country'),
    total_companies: new Set(rows.filter(r => r.importer !== 'Unknown Importer').map(r => JSON.stringify([r.country.toLowerCase(), r.importer.toLowerCase()]))).size,
    total_exporters: distinct(rows, 'exporter'),
  };
}
export function reviewHistoryAmount(file: File | undefined) {
  if (!file) return { total_value: null, total_value_decimal: null, money_status: 'source-unavailable' };
  return reviewedTotal(scopedTradeRows([file], file.id).rows, false);
}
