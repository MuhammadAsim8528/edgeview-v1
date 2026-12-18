import Papa from 'papaparse';
import { groupShipmentRows, type ShipmentGroupingOptions } from '../../server/grouping';

import { LIMITS } from './limits';
export { LIMITS } from './limits';
type Row = Record<string, string>;
export type Mapping = { column: string; currency: 'USD' | 'non-USD' | 'unknown'; semantics: 'line' | 'repeated-header' | 'unknown'; reviewed: true };
export type Filters = { country: string; importer: string; product: string };
export type DisplayRow = { date: string; country: string; importer: string; exporter: string; item: string; amount: string | null; amountStatus: string; amountReason: string; grouping: string; sourceIndices: number[] };

export interface LocalDataset { columns: string[]; rows: Row[]; }

export function parseLocalText(text: string, delimiter: ',' | '\t'): LocalDataset {
  // The worker also checks the original byte size before decoding.
  if (!text || text.length > LIMITS.bytes || text.includes('\0')) throw new Error('File is empty, binary, or exceeds the 10 MiB local limit.');
  let columns: string[] = [];
  const rows: Row[] = [];
  let problem = '';
  Papa.parse<string[]>(text, {
    delimiter, header: false, dynamicTyping: false, skipEmptyLines: true,
    step(result, parser) {
      if (result.errors.length) { problem = 'Malformed CSV/TSV quoting or record.'; parser.abort(); return; }
      const cells = result.data;
      if (!Array.isArray(cells) || cells.some(cell => typeof cell !== 'string' || cell.length > LIMITS.cellLength)) {
        problem = 'A cell exceeds the 16,384 character local limit.'; parser.abort(); return;
      }
      if (!columns.length) {
        if (cells.length < 2 || cells.length > LIMITS.columns || new Set(cells).size !== cells.length
          || cells.some(cell => !cell.trim() || cell.length > 300 || /^(?:_edgeview_|__proto__$|prototype$|constructor$)/i.test(cell))) {
          problem = 'Use 2–160 unique, non-empty original source headings. Reserved headings are not supported.'; parser.abort(); return;
        }
        columns = [...cells]; return;
      }
      if (cells.length !== columns.length) { problem = 'Row width differs from the original headings.'; parser.abort(); return; }
      if (rows.length >= LIMITS.rows || (rows.length + 1) * columns.length > LIMITS.cells) {
        problem = 'Dataset exceeds the local row/cell limit (20,000 rows; 500,000 cells).'; parser.abort(); return;
      }
      rows.push(Object.fromEntries(columns.map((column, index) => [column, cells[index]])));
    },
  });
  if (problem) throw new Error(problem);
  if (!columns.length || !rows.length) throw new Error('File has no data rows.');
  return { columns, rows };
}

export async function parseLocalFile(file: File): Promise<LocalDataset> {
  if (!/\.(csv|tsv)$/i.test(file.name)) throw new Error('Only UTF-8 CSV or TSV is supported in this browser slice.');
  if (!file.size || file.size > LIMITS.bytes) throw new Error('File is empty or exceeds the 10 MiB local limit.');
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()); }
  catch { throw new Error('File is not valid UTF-8 text. Export UTF-8 CSV/TSV and retry.'); }
  return parseLocalText(text, /\.tsv$/i.test(file.name) ? '\t' : ',');
}

function checkedMapping(dataset: LocalDataset, mapping: Mapping | null): ShipmentGroupingOptions {
  if (!mapping) return { amountCurrency: 'unknown', amountSemantics: 'unknown' };
  if (mapping.reviewed !== true || !dataset.columns.includes(mapping.column)
    || !['USD', 'non-USD', 'unknown'].includes(mapping.currency) || !['line', 'repeated-header', 'unknown'].includes(mapping.semantics)) {
    throw new Error('Review one original source amount column, its currency, and its meaning.');
  }
  return { amountColumn: mapping.column, amountCurrency: mapping.currency, amountSemantics: mapping.semantics };
}

/** The desktop's pure grouping module is the sole monetary aggregation implementation. */
export function projectLocalDataset(dataset: LocalDataset, mapping: Mapping | null): DisplayRow[] {
  return groupShipmentRows(dataset.rows, checkedMapping(dataset, mapping)).map(row => ({
    date: String(row.Date ?? ''), country: String(row.Country ?? ''), importer: String(row.Importer ?? ''),
    exporter: String(row.Exporter ?? ''), item: String(row.Item ?? ''),
    amount: row._edgeview_amount_status === 'known' ? String(row._edgeview_amount_decimal) : null,
    amountStatus: String(row._edgeview_amount_status), amountReason: String(row._edgeview_amount_reason ?? ''),
    grouping: String(row._edgeview_grouping_status), sourceIndices: row._edgeview_source_row_indices,
  }));
}

const folded = (value: string) => value.trim().toLowerCase();
export function filterLocalRows(rows: DisplayRow[], filters: Filters): DisplayRow[] {
  if (Object.values(filters).some(value => typeof value !== 'string' || value.length > 500)) throw new Error('Filters must be short text.');
  const country = folded(filters.country), importer = folded(filters.importer), product = folded(filters.product);
  return rows.filter(row => (!country || folded(row.country) === country) &&
    (!importer || folded(row.importer) === importer) && (!product || folded(row.item).includes(product)));
}

export function exportReviewedCsv(rows: DisplayRow[]): string {
  // Derived spreadsheet download is formula-injection guarded. Original byte
  // download is a separate UI action and does not use this transformation.
  return Papa.unparse({
    fields: ['Date', 'Country', 'Importer', 'Exporter', 'Products', 'Exact amount (USD)', 'Amount status', 'Review reason', 'Grouping status', 'Source row indices (zero-based)'],
    data: rows.map(row => [row.date,row.country,row.importer,row.exporter,row.item,row.amount ?? 'Needs review',row.amountStatus,row.amountReason,row.grouping,row.sourceIndices.join(';')]),
  }, { escapeFormulae: true, quotes: true, newline: '\r\n' });
}
