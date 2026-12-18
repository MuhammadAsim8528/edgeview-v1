import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { FileRecord } from './db';
import { amountSourceRevision, fileAmountMapping, AmountMappingError, verifyLegacySourceColumns, type ReviewedAmountMapping } from './amount_mapping';
import { computeSummary } from './summary';
import { getJsonPersistencePath, getJsonLegacyPersistencePath, isTestProcess } from './db_paths';

function getJsonPaths(): { main: string; legacy: string } {
  return { main: getJsonPersistencePath(), legacy: getJsonLegacyPersistencePath() };
}

export interface UploadedFileRecord {
  id: string;
  file_name: string;
  file_hash: string;
  row_count: number;
  total_value: number;
  unique_countries: number;
  unique_importers: number;
  uploaded_at: string;
  source: 'real' | 'test';
  provenance_version?: 1;
  file_type: string;
  size: number;
  file_data: {
    columns?: any[];
    source_columns?: string[];
    amount_mapping?: ReviewedAmountMapping | null;
    rows?: any[];
    summary?: any;
    raw_text?: string;
    doc_tables?: any[];
  };
}

export interface HistoryDataRow {
  id: string | number;
  file_id: string;
  file_name: string;
  be_link?: string;
  be_date?: string;
  hs_code?: string;
  item?: string;
  importer?: string;
  exporter?: string;
  country?: string;
  tot_fc?: number;
  qty?: number;
  unit?: string;
  agent_name?: string;
  source: 'real' | 'test';
  uploaded_at: string;
  raw_row?: Record<string, any>;
}

export function isTestRecord(id?: string, fileName?: string): boolean {
  const nameLower = (fileName || '').toLowerCase().trim();
  const idLower = (id || '').toLowerCase().trim();
  return (
    /^(?:file[-_])?(?:sample|test|demo|mock)(?:[-_.\s]|$)/.test(idLower) ||
    /^(?:sample|test|demo|mock)(?:[-_.\s]|$)/.test(nameLower) ||
    /^(?:pharma_imports_2026|shipments_q2|suppliers_master|trade_manifest|compliance_audit_report)(?:\.[a-z0-9]+)?$/.test(nameLower)
  );
}

/** Legacy filename hints never override versioned, explicitly recorded origin. */
export function resolveDatasetSource(record: { id?: string; file_name?: string; source?: unknown; provenance_version?: unknown }, testProcess = isTestProcess()): 'real' | 'test' {
  if (record.provenance_version === 1 && (record.source === 'real' || record.source === 'test')) return record.source;
  if (record.source === 'test' || isTestRecord(record.id, record.file_name)) return 'test';
  if (record.source === 'real') return 'real';
  return testProcess ? 'test' : 'real';
}

/** True when a persistence DB file has been created on disk before this boot (not a fresh first run). */
export function persistenceDatabaseExists(): boolean {
  const { main, legacy } = getJsonPaths();
  return fs.existsSync(main) || (legacy ? fs.existsSync(legacy) : false);
}

export class PersistenceReadError extends Error {
  readonly code = 'DATASET_DATABASE_UNAVAILABLE';
  constructor(cause?: unknown) {
    super('Dataset storage could not be read safely. Existing data was retained. Restore a valid backup or check storage permissions, then restart EdgeView.', { cause });
    this.name = 'PersistenceReadError';
  }
}

let datasetDatabaseStatus: 'uninitialized' | 'ok' | 'degraded' = 'uninitialized';
export function getDatasetPersistenceStatus() {
  return { status: datasetDatabaseStatus, ...(datasetDatabaseStatus === 'degraded' ? {
    code: 'DATASET_DATABASE_UNAVAILABLE',
    message: 'Dataset storage is unavailable. Existing data was retained; check storage permissions or restore a valid backup, then restart.',
  } : {}) };
}

function readOptional(pathname: string): string | undefined {
  if (!pathname) return undefined;
  try { return fs.readFileSync(pathname, 'utf-8'); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

function readRecordsFromDisk(): UploadedFileRecord[] {
  try {
    const { main, legacy } = getJsonPaths();
    // Only ENOENT is absence. An unreadable primary must not fall back to a
    // possibly stale legacy file or be treated as a new empty database.
    const raw = readOptional(main) ?? readOptional(legacy);
    if (raw === undefined) {
      datasetDatabaseStatus = 'ok';
      return [];
    }
    if (!raw.trim()) throw new Error('Existing dataset database is empty.');
    const items: unknown = JSON.parse(raw);
    if (!Array.isArray(items)) throw new Error('Dataset database must contain an array of records.');
    for (const record of items) {
      if (!record || typeof record !== 'object' || Array.isArray(record)) throw new Error('Invalid dataset record.');
      const payload = record.file_data;
      if (payload !== undefined && (payload === null || typeof payload !== 'object' || Array.isArray(payload))) throw new Error('Invalid dataset content.');
      for (const rows of [payload?.rows, record.rows]) {
        if (rows !== undefined && (!Array.isArray(rows) || rows.some(row => !row || typeof row !== 'object' || Array.isArray(row)))) throw new Error('Invalid dataset rows.');
      }
      for (const columns of [payload?.columns, payload?.source_columns, record.columns]) {
        if (columns !== undefined && !Array.isArray(columns)) throw new Error('Invalid dataset column headings.');
      }
      if (!record.id && !record.file_id && !record.fileId && !record.file_name && !record.filename && !record.name && !payload && !record.rows) throw new Error('Unrecognized dataset record.');
    }

    const normalized = items.map((r: any, idx: number) => {
      const fName = r.file_name || r.filename || r.name || 'uploaded_file';
      const fId = String(r.id || r.file_id || r.fileId || `file-persisted-${idx + 1}`);
      const recordSource = resolveDatasetSource({ id: fId, file_name: fName, source: r.source, provenance_version: r.provenance_version });

      const cols = r.file_data?.columns || r.columns || [];
      const rws = r.file_data?.rows || r.rows || [];
      const sum = r.file_data?.summary || r.summary || {};

      return {
        id: fId,
        file_name: fName,
        file_hash: r.file_hash || '',
        row_count: r.row_count !== undefined ? r.row_count : (rws.length || r.total_rows || 0),
        total_value: r.total_value !== undefined ? r.total_value : computeTotalValue(rws),
        unique_countries: r.unique_countries !== undefined ? r.unique_countries : computeUniqueCountries(rws),
        unique_importers: r.unique_importers !== undefined ? r.unique_importers : computeUniqueImporters(rws),
        uploaded_at: r.uploaded_at || r.upload_time || new Date().toISOString(),
        source: recordSource,
        ...(r.provenance_version === 1 ? { provenance_version: 1 as const } : {}),
        file_type: r.file_type || 'Unknown',
        size: r.size || 0,
        file_data: {
          columns: cols,
          source_columns: r.file_data?.source_columns,
          amount_mapping: r.file_data?.amount_mapping,
          rows: rws,
          summary: sum,
          raw_text: r.file_data?.raw_text || r.raw_text,
          doc_tables: r.file_data?.doc_tables || r.doc_tables,
        },
      };
    });
    if (new Set(normalized.map(record => record.id)).size !== normalized.length) throw new Error('Ambiguous duplicate dataset identifiers.');
    datasetDatabaseStatus = 'ok';
    return normalized;
  } catch (err) {
    datasetDatabaseStatus = 'degraded';
    // Read failure must never rename, discard, or replace existing bytes.
    throw new PersistenceReadError(err);
  }
}

export class PersistenceWriteError extends Error {
  code: 'DISK_FULL' | 'PERSISTENCE_WRITE_FAILED';
  cause?: unknown;
  constructor(message: string, cause?: unknown) {
    const rawCode = String((cause as any)?.code || '').toUpperCase();
    const code = rawCode === 'ENOSPC' || rawCode === 'EDQUOT' ? 'DISK_FULL' : 'PERSISTENCE_WRITE_FAILED';
    super(message);
    this.name = 'PersistenceWriteError';
    this.code = code;
    this.cause = cause;
  }
}

function writeRecordsToDisk(records: UploadedFileRecord[]): void {
  const main = getJsonPersistencePath();
  const dir = path.dirname(main);
  if (dir && !fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const tempPath = `${main}.${process.pid}.${Date.now()}.tmp`;
  let handle: number | undefined;
  try {
    handle = fs.openSync(tempPath, 'wx');
    fs.writeFileSync(handle, JSON.stringify(records, null, 2), { encoding: 'utf8' });
    fs.fsyncSync(handle);
    fs.closeSync(handle);
    handle = undefined;
    fs.renameSync(tempPath, main);
  } catch (err) {
    if (handle !== undefined) {
      try { fs.closeSync(handle); } catch { /* best-effort cleanup */ }
    }
    try { if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath); } catch { /* best-effort cleanup */ }
    console.error('Failed to write persistence DB to disk:', err);
    throw new PersistenceWriteError('EdgeView could not durably save the dataset database.', err);
  }
}

function computeTotalValue(rows: any[]): number {
  if (!Array.isArray(rows)) return 0;
  let total = 0;
  for (const r of rows) {
    const v = r['Total Value (USD)'] || r['Total FC (USD)'] || r.TOT_FC || r.VAL_USD || r.total_cost_usd || r.AMOUNT || 0;
    const num = typeof v === 'number' ? v : parseFloat(String(v)) || 0;
    total += num;
  }
  return Math.round(total * 100) / 100;
}

function computeUniqueCountries(rows: any[]): number {
  if (!Array.isArray(rows)) return 0;
  const set = new Set<string>();
  for (const r of rows) {
    const c = r.Country || r.COUNTRY || r.DESTINATION_COUNTRY || r.cntry || r.ORIGIN;
    if (c && String(c).trim() && String(c).toLowerCase() !== 'unknown' && String(c).toLowerCase() !== 'null') {
      set.add(String(c).trim().toLowerCase());
    }
  }
  return set.size;
}

function computeUniqueImporters(rows: any[]): number {
  if (!Array.isArray(rows)) return 0;
  const set = new Set<string>();
  for (const r of rows) {
    const imp = r.Importer || r.IMPORTER || r.BUYER || r.BUYER_NAME || r.Consignee;
    if (imp && String(imp).trim() && !String(imp).toLowerCase().includes('unknown')) {
      set.add(String(imp).trim().toLowerCase());
    }
  }
  return set.size;
}

export function computeFileHash(buffer: Buffer): string {
  return crypto.createHash('md5').update(buffer).digest('hex');
}

export class DatasetIdentityConflictError extends Error {
  readonly code = 'DATASET_IDENTITY_CONFLICT';
  constructor() { super('Dataset identity changed or already exists. Refresh before saving. Existing datasets were retained.'); }
}

export async function saveFileToDb(fileRecord: FileRecord, fileHash: string, explicitSource?: 'real' | 'test'): Promise<UploadedFileRecord> {
  const records = readRecordsFromDisk();
  const rows = fileRecord.rows || [];
  const rowCount = rows.length;
  if (!fileRecord.id || typeof fileRecord.id !== 'string') throw new DatasetIdentityConflictError();
  const existing = records.find(record => record.id === fileRecord.id);
  if (existing) {
    // Save-to-history is idempotent for an already stored dataset. In
    // particular, do not replace the original upload hash with a hash of
    // normalized rows or overwrite a newer reviewed metadata record.
    const stored = { id: existing.id, file_type: existing.file_type, columns: existing.file_data.columns || [],
      source_columns: existing.file_data.source_columns, rows: existing.file_data.rows || [] };
    if (amountSourceRevision(fileRecord) !== amountSourceRevision(stored)) throw new DatasetIdentityConflictError();
    return existing;
  }
  // A concurrent duplicate upload must not displace an unrelated durable ID.
  if (fileHash && records.some(record => record.file_hash === fileHash)) throw new DatasetIdentityConflictError();

  // Source classification logic
  let source: 'real' | 'test' = explicitSource || 'real';
  if (isTestProcess() || (explicitSource !== 'real' && isTestRecord(fileRecord.id, fileRecord.name))) {
    source = 'test';
  }

  const newRecord: UploadedFileRecord = {
    id: fileRecord.id,
    file_name: fileRecord.name,
    file_hash: fileHash,
    row_count: rowCount,
    total_value: computeTotalValue(rows),
    unique_countries: computeUniqueCountries(rows),
    unique_importers: computeUniqueImporters(rows),
    uploaded_at: fileRecord.upload_time || new Date().toISOString(),
    source,
    provenance_version: 1,
    file_type: fileRecord.file_type || 'Unknown',
    size: fileRecord.size || 0,
    file_data: {
      columns: fileRecord.columns || [],
      source_columns: fileRecord.source_columns,
      amount_mapping: fileRecord.amount_mapping,
      rows, // Keep full rows so large files reload with their complete dataset
      summary: fileRecord.summary || {},
      raw_text: undefined,
      doc_tables: fileRecord.doc_tables,
    },
  };

  records.unshift(newRecord);

  writeRecordsToDisk(records);
  return newRecord;
}

export async function loadAllFilesFromDb(): Promise<Array<FileRecord & { source: 'real' | 'test' }>> {
  const records = readRecordsFromDisk();
  records.sort((a, b) => new Date(b.uploaded_at).getTime() - new Date(a.uploaded_at).getTime());

  return records.map((row, idx) => {
    const id = row.id || `file-${Date.now()}-${idx + 1}`;
    const columns = row.file_data?.columns || [];
    const rows = row.file_data?.rows || [];
    const summary =
      row.file_data?.summary && Object.keys(row.file_data.summary).length > 0
        ? row.file_data.summary
        : computeSummary(columns, rows);

    return {
      id,
      name: row.file_name || 'uploaded_file',
      file_type: (row.file_type as FileRecord['file_type']) || 'Unknown',
      size: row.size || 0,
      upload_time: row.uploaded_at || new Date().toISOString(),
      source: row.source,
      columns,
      source_columns: row.file_data?.source_columns,
      amount_mapping: row.file_data?.amount_mapping,
      rows,
      summary,
      raw_text: row.file_data?.raw_text,
      doc_tables: row.file_data?.doc_tables,
    };
  });
}

export async function getHistoryFilesFromDb(): Promise<UploadedFileRecord[]> {
  const records = readRecordsFromDisk();
  // Filter strictly for real records, excluding any test records
  const realRecords = records.filter(
    (r) => r.source === 'real'
  );
  realRecords.sort((a, b) => new Date(b.uploaded_at).getTime() - new Date(a.uploaded_at).getTime());
  return realRecords;
}

export async function findFileByHash(fileHash: string): Promise<FileRecord | null> {
  const records = readRecordsFromDisk();
  const found = records.find((r) => r.file_hash === fileHash);

  if (!found) return null;

  return {
    id: found.id,
    name: found.file_name,
    file_type: (found.file_type as FileRecord['file_type']) || 'Unknown',
    size: found.size || 0,
    upload_time: found.uploaded_at || new Date().toISOString(),
    columns: found.file_data?.columns || [],
    source_columns: found.file_data?.source_columns,
    amount_mapping: found.file_data?.amount_mapping,
    rows: found.file_data?.rows || [],
    summary: found.file_data?.summary || {},
    raw_text: found.file_data?.raw_text,
    doc_tables: found.file_data?.doc_tables,
  };
}

export async function deleteFileFromHistory(fileId: string): Promise<boolean> {
  let records = readRecordsFromDisk();
  const initialCount = records.length;
  records = records.filter((r) => r.id !== fileId && String(r.id) !== String(fileId));

  if (records.length < initialCount) {
    writeRecordsToDisk(records);
    return true;
  }
  return false;
}

/** Atomic metadata-only update. A stale in-memory view or stale writer cannot
 * replace a newer interpretation or change the durable source rows. */
export function persistFileAmountMapping(file: FileRecord, mapping: ReviewedAmountMapping | null): void {
  const records = readRecordsFromDisk();
  const record = records.find(row => row.id === file.id);
  if (!record) throw new AmountMappingError('This dataset is not durably stored. Import it before reviewing amounts.', 409);
  const diskFile = {
    id: record.id, file_type: record.file_type, columns: record.file_data.columns || [],
    source_columns: record.file_data.source_columns, rows: record.file_data.rows || [],
    amount_mapping: record.file_data.amount_mapping,
  };
  if (amountSourceRevision(file) !== amountSourceRevision(diskFile)
    || fileAmountMapping(file).mapping_revision !== fileAmountMapping(diskFile).mapping_revision
    || (mapping && mapping.source_revision !== amountSourceRevision(file))) {
    throw new AmountMappingError('Dataset or amount mapping changed on disk. Refresh and review it again.', 409);
  }
  record.file_data.amount_mapping = mapping;
  writeRecordsToDisk(records);
}

/** Attach original headings only after a matching original-file duplicate
 * upload and a second durable revision check. Do not replace any source rows. */
export function persistVerifiedLegacySourceColumns(file: FileRecord, fresh: Pick<FileRecord, 'source_columns' | 'rows'>): string[] {
  const headings = verifyLegacySourceColumns(file, fresh);
  const records = readRecordsFromDisk();
  const record = records.find(row => row.id === file.id);
  if (!record) throw new AmountMappingError('Stored dataset no longer exists. Existing data was retained.', 409);
  const diskFile = {
    id: record.id, file_type: record.file_type, columns: record.file_data.columns || [],
    source_columns: record.file_data.source_columns, rows: record.file_data.rows || [],
    amount_mapping: record.file_data.amount_mapping,
  };
  if (amountSourceRevision(file) !== amountSourceRevision(diskFile)
    || fileAmountMapping(file).mapping_revision !== fileAmountMapping(diskFile).mapping_revision) {
    throw new AmountMappingError('Stored dataset changed during source verification. Existing data was retained.', 409);
  }
  record.file_data.source_columns = headings;
  writeRecordsToDisk(records);
  return headings;
}
