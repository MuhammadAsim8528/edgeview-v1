import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { parseFile } from '../parsers';
import { computeSummary } from '../summary';
import { fileAmountMapping, reviewAmountMapping, sourceAmountColumns, verifyLegacySourceColumns } from '../amount_mapping';
import { selectDatasetView, resolveFileExportSource } from '../file_view';
import { fileStatsAnalysis } from '../stats_projection';
import {
  saveFileToDb, findFileByHash, loadAllFilesFromDb, persistFileAmountMapping, computeFileHash, persistVerifiedLegacySourceColumns,
} from '../sqlite_persistence';
import type { FileRecord } from '../db';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'edgeview-amount-review-test-'));
process.env.EDGEVIEW_TEST_MODE = '1';
process.env.EDGEVIEW_TEST_DB_DIR = tempDir;
delete process.env.EDGEVIEW_JSON_DB;
const csv = Buffer.from(
  'Shipment ID,Date,Country,Importer,Exporter,Item,TOT_FC,Invoice_Value\n' +
  'SHP1,2026-09-01,Kenya,Synthetic buyer,Synthetic seller,Item A,100,800\n' +
  'SHP1,2026-09-01,Kenya,Synthetic buyer,Synthetic seller,Item B,100.00,800\n'
);
try {
  const parsed = await parseFile('fixture.csv', csv);
  assert.deepEqual(parsed.source_columns, ['Shipment ID','Date','Country','Importer','Exporter','Item','TOT_FC','Invoice_Value']);
  assert.equal(parsed.rows[0]['Total Value (USD)'], undefined, 'unlabeled TOT_FC must not synthesize USD');
  const file: FileRecord = {
    id: 'fixture-amount-file', name: 'fixture.csv', file_type: 'CSV', size: csv.length,
    upload_time: '2026-09-01', columns: parsed.columns, source_columns: parsed.source_columns,
    rows: parsed.rows, summary: computeSummary(parsed.columns, parsed.rows),
  };
  const originalRows = structuredClone(file.rows);
  await saveFileToDb(file, computeFileHash(csv), 'test');
  const filters = { group_shipments: 'true', country: 'Kenya', importer: 'Synthetic buyer' };
  const initial = selectDatasetView(file, filters);
  assert.equal(initial.rows.length, 1);
  assert.equal(initial.rows[0]._edgeview_amount_status, 'review');
  assert.equal(fileStatsAnalysis(file, filters).summary.total_value_decimal, null);
  const initialState = fileAmountMapping(file);
  const request = (column: string, currency: string, semantics: string, reviewed = true) => ({
    expected_source_revision: fileAmountMapping(file).source_revision,
    expected_mapping_revision: fileAmountMapping(file).mapping_revision,
    mapping: { column, currency, semantics, reviewed },
  });
  assert.throws(() => reviewAmountMapping(file, request('Total Value (USD)', 'USD', 'line')), /original source column/);
  assert.throws(() => reviewAmountMapping(file, request('TOT_FC', 'USD', 'line', false)), /confirm your review/);
  assert.throws(() => reviewAmountMapping(file, request('__proto__', 'USD', 'line')), /original source column/);
  assert.throws(() => reviewAmountMapping(file, request('TOT_FC', 'EUR', 'line')), /specify its currency/);
  assert.throws(() => reviewAmountMapping(file, { ...request('TOT_FC','USD','line'), expected_source_revision: 'a'.repeat(64) }), /changed/);

  const line = reviewAmountMapping(file, request('TOT_FC', 'USD', 'line'))!;
  persistFileAmountMapping(file, line);
  file.amount_mapping = line;
  const mapped = selectDatasetView(file, filters);
  assert.equal(mapped.rows[0]._edgeview_amount_decimal, '200');
  assert.notEqual(initial.revision, mapped.revision);
  assert.throws(() => reviewAmountMapping(file, { expected_source_revision: initialState.source_revision, expected_mapping_revision: null, mapping: null }), /changed/);
  const stats = fileStatsAnalysis(file, filters);
  assert.equal(stats.summary.total_value_decimal, '200');
  assert.equal(stats.overview.total_value_decimal, '200');
  assert.equal(stats.view_revision, selectDatasetView(file, stats.view_filters).revision);
  const source = { fileId: file.id, mode: 'view' as const, expectedCount: mapped.rows.length, revision: mapped.revision, filters };
  assert.equal(resolveFileExportSource(file, source).records[0]['Total Value (USD)'], '200');

  // Verify durable round-trip and duplicated-file lookup, with no source mutation.
  const reopened = (await loadAllFilesFromDb()).find(f => f.id === file.id)!;
  assert.deepEqual(reopened.amount_mapping, line);
  assert.deepEqual(reopened.source_columns, parsed.source_columns);
  assert.deepEqual(reopened.rows, originalRows);
  assert.deepEqual((await findFileByHash(computeFileHash(csv)))?.amount_mapping, line);

  const header = reviewAmountMapping(file, request('TOT_FC', 'USD', 'repeated-header'))!;
  persistFileAmountMapping(file, header);
  file.amount_mapping = header;
  assert.equal(fileStatsAnalysis(file, filters).summary.total_value_decimal, '100');
  assert.equal(selectDatasetView(file, filters).rows[0]._edgeview_amount_decimal, '100');
  assert.throws(() => resolveFileExportSource(file, source), /Dataset changed/);
  assert.throws(() => persistFileAmountMapping(reopened, reopened.amount_mapping!), /changed on disk/);
  const sameHeaderAgain = reviewAmountMapping(file, request('TOT_FC', 'USD', 'repeated-header'))!;
  const headerProjection = selectDatasetView(file, filters);
  persistFileAmountMapping(file, sameHeaderAgain);
  file.amount_mapping = sameHeaderAgain;
  assert.notEqual(selectDatasetView(file, filters).revision, headerProjection.revision, 'mapping revision pins interpretation even if amounts identical');
  assert.throws(() => resolveFileExportSource(file, { ...source, revision: headerProjection.revision }), /Dataset changed/);
  const alteredSourceFile = { ...file, rows: [{ ...file.rows[0], TOT_FC: '999' }, file.rows[1]] };
  assert.equal(fileAmountMapping(alteredSourceFile).mapping_status, 'stale');
  assert.equal(selectDatasetView(alteredSourceFile, filters).rows[0]._edgeview_amount_status, 'review');

  // Non-USD and undecided semantics remain visibly unresolved.
  const nonUsd = reviewAmountMapping(file, request('TOT_FC', 'non-USD', 'line'))!;
  persistFileAmountMapping(file, nonUsd); file.amount_mapping = nonUsd;
  assert.equal(selectDatasetView(file, filters).rows[0]._edgeview_amount_reason, 'non-usd-currency');
  const undecided = reviewAmountMapping(file, request('Invoice_Value', 'USD', 'unknown'))!;
  persistFileAmountMapping(file, undecided); file.amount_mapping = undecided;
  assert.equal(selectDatasetView(file, filters).rows[0]._edgeview_amount_reason, 'unknown-semantics');
  assert.equal(resolveFileExportSource(file, {
    fileId: file.id, mode: 'view', expectedCount: 1, revision: selectDatasetView(file, filters).revision, filters,
  }).records[0]['Total Value (USD)'], 'Needs review');
  const conflictingCurrency = {...file, rows: file.rows.map(row => ({ ...row, FC: 'EUR' })), source_columns: [...parsed.source_columns!, 'FC']};
  conflictingCurrency.amount_mapping = reviewAmountMapping(conflictingCurrency, {
    expected_source_revision: fileAmountMapping(conflictingCurrency).source_revision, expected_mapping_revision: null,
    mapping: { column: 'TOT_FC', currency: 'USD', semantics: 'line', reviewed: true },
  });
  assert.equal(selectDatasetView(conflictingCurrency, filters).rows[0]._edgeview_amount_reason, 'conflicting-currency-evidence');
  const raw = resolveFileExportSource(file, { fileId: file.id, mode: 'raw', expectedCount: 2 });
  assert.deepEqual(raw.records, originalRows);
  assert.deepEqual(raw.columns.map(column => column.key), parsed.source_columns);

  assert.deepEqual(sourceAmountColumns({ ...file, source_columns: ['TOT_FC', 'TOT_FC'] }), []);
  assert.deepEqual(sourceAmountColumns({ ...file, file_type: 'NVL', source_columns: undefined }), []);
  const cleared = reviewAmountMapping(file, { expected_source_revision: fileAmountMapping(file).source_revision,
    expected_mapping_revision: fileAmountMapping(file).mapping_revision, mapping: null });
  persistFileAmountMapping(file, cleared); file.amount_mapping = cleared;
  assert.equal(selectDatasetView(file, filters).rows[0]._edgeview_amount_status, 'review');
  assert.deepEqual(file.rows, originalRows);
  assert.equal((await loadAllFilesFromDb()).find(f => f.id === file.id)?.amount_mapping, null);
  // Safe legacy duplicate metadata recovery without changing original cells.
  const legacyFile: FileRecord = { ...file, id: 'fixture-legacy', file_type: 'NVL', name: 'legacy.nvl',
    source_columns: undefined, amount_mapping: undefined };
  await saveFileToDb(legacyFile, 'legacy-source-hash', 'test');
  assert.equal(fileAmountMapping(legacyFile).can_review, false);
  const mismatched = { ...parsed, rows: parsed.rows.map((row, i) => i === 0 ? {...row, TOT_FC: ''} : row) };
  assert.throws(() => persistVerifiedLegacySourceColumns(legacyFile, mismatched), /rows differ/);
  assert.equal((await loadAllFilesFromDb()).find(f => f.id === legacyFile.id)?.source_columns, undefined);
  assert.throws(() => verifyLegacySourceColumns(legacyFile, { ...parsed, source_columns: ['TOT_FC','TOT_FC'] }), /cannot be matched/);
  const headings = persistVerifiedLegacySourceColumns(legacyFile, parsed);
  assert.deepEqual(headings, parsed.source_columns);
  const verified = (await loadAllFilesFromDb()).find(f => f.id === legacyFile.id)!;
  assert.deepEqual(verified.rows, originalRows);
  assert.deepEqual(verified.source_columns, parsed.source_columns);
  assert.ok(fileAmountMapping(verified).can_review);
  console.log('PASS reviewed source column mapping, exact grouped line and header totals, coherent charts and export, stale revision rejection, durable reopen, non-USD/unknown fail-closed, and original source preservation.');
} finally {
  fs.rmSync(tempDir, {recursive: true, force: true});
}
