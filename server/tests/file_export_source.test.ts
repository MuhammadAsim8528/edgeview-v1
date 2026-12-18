import assert from 'node:assert/strict';
import { fileViewRevision, resolveFileExportSource, selectFileViewRows, validateFileExportSource } from '../file_view';
import { processExportRequest } from '../export_manager';

const records = [
  { IMPORTER: 'Buyer', EXPORTER: 'Seller', COUNTRY: 'Kenya', ITEM: 'Aspirin', TOT_FC: '12.000001', BE_DATE: '2026-01-01', 'Original extra': 'keep exact' },
  { IMPORTER: 'Buyer', EXPORTER: 'Seller', COUNTRY: 'Uganda', ITEM: 'Other', TOT_FC: '', BE_DATE: '2026-01-01', 'Original extra': 'do not replace blank' },
];
const file = { id: 'fixture', rows: records, columns: Object.keys(records[0]) };
const source = { fileId: 'fixture', mode: 'raw' as const, expectedCount: records.length };
const resolved = resolveFileExportSource(file, source);
assert.deepEqual(resolved.records, records);
assert.deepEqual(resolved.columns.map(c => c.header), file.columns);
const response = await processExportRequest({ dataset: 'files', title: 'Fixture', format: 'csv', ...resolved });
const csv = String(response.buffer);
assert.ok(csv.includes('"Original extra"'));
assert.ok(csv.includes('"12.000001"'));
assert.ok(csv.includes('"do not replace blank"'));
assert.ok(!csv.includes('N/A'));
const filters = { country: 'Kenya', group_shipments: 'false' };
const rows = selectFileViewRows(records, filters);
const filtered = { fileId: 'fixture', mode: 'view' as const, expectedCount: rows.length, revision: fileViewRevision(rows, file.columns), filters };
validateFileExportSource(filtered);
assert.equal(resolveFileExportSource(file, filtered).records.length, 1);
assert.equal(resolveFileExportSource(file, filtered).records[0].Item, 'Aspirin');
const changed = { ...file, rows: [{ ...records[0], TOT_FC: '999' }, records[1]] };
assert.throws(() => resolveFileExportSource(changed, filtered), /Dataset changed/);
assert.throws(() => resolveFileExportSource(file, { ...source, fileId: 'wrong' }), /identity changed/);
assert.throws(() => validateFileExportSource({ ...source, filters }), /Invalid file export source/);
assert.throws(() => validateFileExportSource({ ...filtered, revision: undefined }), /Invalid file export source/);
assert.throws(() => validateFileExportSource({ ...filtered, filters: { file_id: 'wrong' } }), /Invalid file export source/);
const large = { id: 'large', rows: Array.from({ length: 6000 }, (_, i) => ({ id: i, Extra: 'x'.repeat(1000) })), columns: ['id', 'Extra'] };
const largeSource = { fileId: large.id, mode: 'raw' as const, expectedCount: 6000 };
assert.ok(JSON.stringify(large.rows).length > 5 * 1024 * 1024);
assert.ok(JSON.stringify(largeSource).length < 200);
const result = await processExportRequest({ dataset: 'files', title: 'Large fixture', format: 'csv', ...resolveFileExportSource(large, largeSource) });
assert.equal(String(result.buffer).split('\n').length, 6001);
console.log('PASS original headings and amount precision, same-count stale filtered revision, scoped source validation, over-5MB complete CSV generation');
