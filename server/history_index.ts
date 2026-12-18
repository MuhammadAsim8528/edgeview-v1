import { amountSourceRevision } from './amount_mapping';
import type { FileRecord } from './db';
import { getDb, type AtomicSqlStatement, type DatabaseWrapper } from './sqlite';

export type HistoryIndexDataset = FileRecord & { source: 'real' | 'test' };

const DELETE_ROWS = 'DELETE FROM history_data WHERE dataset_id = ?';
const DELETE_MANIFEST = 'DELETE FROM history_dataset_index WHERE dataset_id = ?';
const INSERT_ROW = `INSERT INTO history_data (
  dataset_id, source_row_index, be_link, be_date, hs_code, item, importer,
  exporter, country, tot_fc, qty, unit, agent_name, file_name, source
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
const INSERT_MANIFEST = 'INSERT INTO history_dataset_index(dataset_id, source_revision, row_count, source) VALUES (?, ?, ?, ?)';

function readText(row: Record<string, any>, keys: string[]): string {
  for (const key of keys) {
    const value = row[key];
    if (typeof value === 'string' && value.trim()) return value;
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return '';
}

function* dropStatements(datasetId: string): Generator<AtomicSqlStatement> {
  yield { sql: DELETE_ROWS, params: [datasetId] };
  yield { sql: DELETE_MANIFEST, params: [datasetId] };
}

function* replaceStatements(file: HistoryIndexDataset, revision: string): Generator<AtomicSqlStatement> {
  yield* dropStatements(file.id);
  for (const [index, row] of file.rows.entries()) {
    // This is a non-authoritative search/index copy only. Exact money,
    // reviewed currency/quantity semantics and raw evidence remain in the
    // source projection; never guess a REAL value from a source monetary alias.
    yield { sql: INSERT_ROW, params: [
      file.id, index,
      readText(row, ['BE_LINK','be_link','BE Link']),
      readText(row, ['Date','BE_DATE','be_date','BE Date']),
      readText(row, ['HS_CODE','hs_code','HS Code']),
      readText(row, ['Item','ITEM','item']),
      readText(row, ['Importer','IMPORTER','importer','BUYER']),
      readText(row, ['Exporter','EXPORTER','exporter','SUPPLIER']),
      readText(row, ['Country','COUNTRY','country']),
      null, null,
      readText(row, ['UNT','Unit','UNIT','unit']),
      readText(row, ['Agent','AGENT_NAME','agent_name','Agent Name']),
      file.name, file.source,
    ] };
  }
  yield { sql: INSERT_MANIFEST, params: [file.id, revision, file.rows.length, file.source] };
}

export async function indexHistoryDataset(file: FileRecord, source: 'real' | 'test', sqlite?: DatabaseWrapper): Promise<void> {
  if (!file.id || typeof file.id !== 'string') throw new Error('Dataset ID required for derived history.');
  const conn = sqlite ?? await getDb();
  await conn.runAtomicBatch(replaceStatements({ ...file, source }, amountSourceRevision(file)));
}

/** Delete exact scoped rows, never rows merely sharing the same file name.
 * Legacy filename-only records remain unassigned pending independent review. */
export async function deleteHistoryDatasetIndex(datasetId: string, displayName?: string, sqlite?: DatabaseWrapper): Promise<number> {
  const conn = sqlite ?? await getDb();
  await conn.runAtomicBatch(dropStatements(datasetId));
  if (!displayName) return 0;
  const retained = await conn.get('SELECT COUNT(*) AS count FROM history_data WHERE dataset_id IS NULL AND file_name = ?', [displayName]);
  return Number(retained?.count || 0);
}

/** Only after a complete, successful authoritative JSON load. Recover missing
 * scoped indexes and remove stale scoped orphans. Do not mutate or trust
 * historical NULL-scoped rows, even when a filename happens to be unique today. */
export async function reconcileHistoryIndex(files: HistoryIndexDataset[], sqlite?: DatabaseWrapper, pruneOrphans = true): Promise<void> {
  const conn = sqlite ?? await getDb();
  const authoritativeIds = new Set(files.map(file => file.id));
  if (authoritativeIds.size !== files.length || files.some(file => !file.id || typeof file.id !== 'string')) {
    throw new Error('Cannot reconcile derived history for ambiguous dataset identifiers.');
  }
  const manifests = new Map<string, {source_revision: string; row_count: number; source: string}>(
    (await conn.all('SELECT dataset_id, source_revision, row_count, source FROM history_dataset_index'))
      .map(row => [String(row.dataset_id), row]));
  const counts = new Map<string, number>((await conn.all(
    'SELECT dataset_id, COUNT(*) AS count FROM history_data WHERE dataset_id IS NOT NULL GROUP BY dataset_id'))
      .map(row => [String(row.dataset_id), Number(row.count)]));
  const staleScoped = new Set(pruneOrphans ? [...manifests.keys(), ...counts.keys()].filter(id => !authoritativeIds.has(id)) : []);
  const replacements: { file: HistoryIndexDataset; revision: string }[] = [];
  for (const file of files) {
    const revision = amountSourceRevision(file);
    const manifest = manifests.get(file.id);
    if (!manifest || manifest.source_revision !== revision || Number(manifest.row_count) !== file.rows.length
      || manifest.source !== file.source || (counts.get(file.id) ?? 0) !== file.rows.length) {
      replacements.push({file, revision});
    }
  }
  if (!staleScoped.size && !replacements.length) return;
  function* statements(): Generator<AtomicSqlStatement> {
    for (const id of staleScoped) yield* dropStatements(id);
    for (const {file, revision} of replacements) yield* replaceStatements(file, revision);
  }
  await conn.runAtomicBatch(statements());
}
