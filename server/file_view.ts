import { createHash } from 'node:crypto';
import { normalizeFileRows, groupShipmentRows, groupedDecimalSortKey, compareDecimalSortKeys, type ShipmentGroupingOptions } from './grouping';
import { fileAmountMapping, groupingOptionsForMapping, type AmountMappingFile, type FileAmountMappingState } from './amount_mapping';
import { ExportValidationError } from './export_validation';

export function selectFileViewRows(rawRows: Record<string, any>[], query: Record<string, unknown>, reviewedOptions?: ShipmentGroupingOptions) {
    const search = (query.search as string || '').toLowerCase().trim();
    const sortBy = query.sort_by as string;
    const sortDir = (query.sort_dir as string || 'asc').toLowerCase();

    const isGrouped = query.group_shipments === 'true' || query.group === 'true';
    const productFilter = (query.product as string || '').toLowerCase().trim();
    const countryFilter = (query.country as string || '').toLowerCase().trim();
    const importerFilter = (query.importer as string || '').toLowerCase().trim();
    const startDate = (query.start_date as string || '').trim();
    const endDate = (query.end_date as string || '').trim();

    const rowIndexes = new Map<Record<string, any>, number>();
    let rows = normalizeFileRows(rawRows);
    rows.forEach((row, index) => rowIndexes.set(row, index));

    if (countryFilter) {
      rows = rows.filter((r) => String(r.Country || r.country || '').toLowerCase() === countryFilter);
    }

    if (importerFilter) {
      rows = rows.filter((r) => String(r.Importer || r.importer || '').toLowerCase() === importerFilter);
    }

    if (isGrouped || reviewedOptions) {
      const sourceIndexes = rows.map(row => rowIndexes.get(row)!);
      rows = groupShipmentRows(rows, { ...reviewedOptions, groupRows: isGrouped }).map(row => {
        const indices = row._edgeview_source_row_indices;
        return Array.isArray(indices) ? {
          ...row, _edgeview_source_row_indices: indices.map(index => sourceIndexes[index]),
        } : row;
      });
    }

    if (startDate || endDate) {
      rows = rows.filter((r) => {
        let d = String(r.Date || r.date || '').trim();
        if (/^\d{8}$/.test(d)) d = d.slice(0,4) + '-' + d.slice(4,6) + '-' + d.slice(6);
        // Unknown dates cannot be admitted into an explicitly bounded interval.
        if (!/^\d{4}-\d{2}-\d{2}(?:$|T)/.test(d)) return false;
        const day = d.slice(0,10);
        if (startDate && day < startDate) return false;
        if (endDate && day > endDate) return false;
        return true;
      });
    }

    if (productFilter) {
      rows = rows.filter((r) => String(r.Item || r.item || '').toLowerCase().includes(productFilter));
    }

    if (search) {
      rows = rows.filter((r) =>
        Object.values(r).some((v) => String(v).toLowerCase().includes(search))
      );
    }

    if (sortBy) {
      const sortKey = ({ date: 'Date', country: 'Country', importer: 'Importer', exporter: 'Exporter', item: 'Item', total_fc_usd: 'Total Value (USD)' } as Record<string, string>)[sortBy] || sortBy;
      if (sortKey === 'Total Value (USD)' && (isGrouped || reviewedOptions)) {
        // Sort the reviewed exact amounts, never mixed Number/string display
        // values. Unknown amounts stay last in either direction.
        const direction = sortDir === 'asc' ? 1 : -1;
        return rows.map(row => ({
          row, amount: row._edgeview_amount_status === 'known'
            ? groupedDecimalSortKey(row._edgeview_amount_decimal) : null,
        })).sort((a, b) => {
          if (!a.amount || !b.amount) return a.amount ? -1 : b.amount ? 1 : 0;
          return direction * compareDecimalSortKeys(a.amount, b.amount);
        }).map(entry => entry.row);
      }
      rows = [...rows].sort((a, b) => {
        const valA = a[sortKey];
        const valB = b[sortKey];
        if (typeof valA === 'number' && typeof valB === 'number') {
          return sortDir === 'asc' ? valA - valB : valB - valA;
        }
        const strA = String(valA ?? '').toLowerCase();
        const strB = String(valB ?? '').toLowerCase();
        if (strA < strB) return sortDir === 'asc' ? -1 : 1;
        if (strA > strB) return sortDir === 'asc' ? 1 : -1;
        return 0;
      });
    }

    return rows;
}

// Hash the actual ordered cells that produced this view, not just its row count.
export function fileViewRevision(rows: Record<string, any>[], columns: string[] = [], mappingState?: FileAmountMappingState): string {
  const hash = createHash('sha256');
  hash.update(JSON.stringify(columns));
  if (mappingState) hash.update(JSON.stringify([mappingState.source_revision, mappingState.mapping_revision]));
  for (const row of rows) hash.update(JSON.stringify(row) + '\n');
  return hash.digest('hex');
}

export function selectDatasetView(file: AmountMappingFile, query: Record<string, unknown>, state = fileAmountMapping(file)) {
  const rows = selectFileViewRows(file.rows, query, groupingOptionsForMapping(state));
  return { rows, state, revision: fileViewRevision(rows, file.columns, state) };
}

export const FILE_VIEW_COLUMNS = [
  { key: 'Date', header: 'Date' }, { key: 'Importer', header: 'Importer' },
  { key: 'Country', header: 'Country' }, { key: 'Exporter', header: 'Exporter' },
  { key: 'Item', header: 'Item' }, { key: 'Total Value (USD)', header: 'Total Value (USD)' },
  { key: '_edgeview_grouping_status', header: 'Grouping status' },
  { key: '_edgeview_amount_status', header: 'Amount status' },
  { key: '_edgeview_amount_reason', header: 'Amount review reason' },
  { key: '_edgeview_source_row_indices', header: 'Source row indices (zero-based)' },
];

const QUERY_KEYS = new Set(['group_shipments', 'search', 'product', 'country', 'importer', 'start_date', 'end_date', 'sort_by', 'sort_dir']);

export interface FileExportSource {
  fileId: string;
  mode: 'raw' | 'view';
  expectedCount: number;
  revision?: string;
  filters?: Record<string, string>;
}

export function validateFileExportSource(value: unknown): asserts value is FileExportSource {
  const v = value as FileExportSource | null;
  if (!v || typeof v !== 'object' || Array.isArray(v) || typeof v.fileId !== 'string'
    || !v.fileId || v.fileId.length > 250 || !['raw', 'view'].includes(v.mode)
    || !Number.isSafeInteger(v.expectedCount) || v.expectedCount < 0
    || (v.mode === 'view' && !v.revision)
    || (v.revision !== undefined && (typeof v.revision !== 'string' || !/^[a-f0-9]{64}$/.test(v.revision)))
    || (v.filters !== undefined && (!v.filters || typeof v.filters !== 'object' || Array.isArray(v.filters)
      || Object.entries(v.filters).some(([key, val]) => !QUERY_KEYS.has(key) || typeof val !== 'string' || val.length > 2000)))
    || (v.mode === 'raw' && v.filters !== undefined)) {
    throw new ExportValidationError('Invalid file export source. Refresh the file and retry.');
  }
}

// Resolve once on the server: raw exports preserve original headers; filtered
// exports reuse the same selection function as the paginated table.
export function resolveFileExportSource(file: AmountMappingFile, source: FileExportSource) {
  if (file.id !== source.fileId) throw new ExportValidationError('File identity changed. Refresh before exporting.');
  const view = source.mode === 'view' ? selectDatasetView(file, source.filters || {}) : null;
  const rows = view ? view.rows : file.rows;
  const revision = view ? view.revision : fileViewRevision(rows, file.columns);
  if (rows.length !== source.expectedCount || (source.revision && revision !== source.revision)) {
    throw new ExportValidationError('Dataset changed. Refresh the file before exporting.');
  }
  return {
    records: source.mode === 'view' ? rows.map(row => row._edgeview_amount_status ? {
      ...row, 'Total Value (USD)': row._edgeview_amount_status === 'review' ? 'Needs review' : row._edgeview_amount_decimal,
    } : row) : rows,
    columns: source.mode === 'raw' ? (file.source_columns?.length ? file.source_columns : file.columns).map(key => ({ key, header: key })) : FILE_VIEW_COLUMNS,
  };
}
