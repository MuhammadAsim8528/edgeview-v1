import { createHash } from 'node:crypto';
import { selectFileViewRows } from './file_view_selection';
import { fileAmountMapping, groupingOptionsForMapping, type AmountMappingFile, type FileAmountMappingState } from './amount_mapping';
import { ExportValidationError } from './export_validation';

export { selectFileViewRows } from './file_view_selection';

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
