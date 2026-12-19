import assert from 'node:assert/strict';
import { parseFile } from '../parsers';
import { computeSummary } from '../summary';
import { fileAmountMapping, reviewAmountMapping } from '../amount_mapping';
import { selectDatasetView, resolveFileExportSource } from '../file_view';
import { fileStatsAnalysis } from '../stats_projection';
import type { FileRecord } from '../db';

// U.S. Census Bureau, U.S. trade in goods with Pakistan, 2024:
// https://www.census.gov/foreign-trade/balance/c5350.html
// Transcribed displayed monthly exports (nominal millions USD, not invoices).
// Converted to integer dollars for test; country-dimension labels are not companies.
const displayedTenthsMillions = [1406,1567,2492,1866,1403,1687,1356,1718,2062,1874,1700,1948];
const csv = Buffer.from([
  'Date,Importer,Exporter,Country,Item,Published export USD,Note',
  ...displayedTenthsMillions.map((n, i) =>
    `2024-${String(i + 1).padStart(2, '0')}-01,Pakistan aggregate,US aggregate,Pakistan,All goods,${n * 100000},"Monthly aggregate; not a shipment"`),
].join('\r\n'));
const parsed = await parseFile('census-pakistan-aggregate.csv', csv);
assert.equal(parsed.error, undefined);
assert.equal(parsed.rows.length, 12);
assert.equal(parsed.source_columns?.length, 7);
assert.equal(parsed.rows[0].Note, 'Monthly aggregate; not a shipment');
const file: FileRecord = {
  id: 'public-census-aggregate-2024', name: 'census-pakistan-aggregate.csv', file_type: 'CSV',
  size: csv.length, upload_time: '2026-12-18', columns: parsed.columns,
  source_columns: parsed.source_columns, rows: parsed.rows, summary: computeSummary(parsed.columns, parsed.rows),
};
const original = structuredClone(file.rows);
const filters = {group_shipments: 'true', country: 'Pakistan', importer: 'Pakistan aggregate'};
const before = selectDatasetView(file, filters);
assert.equal(before.rows.length, 12);
assert.ok(before.rows.every(row => row._edgeview_amount_status === 'review'));
const mapping = fileAmountMapping(file);
file.amount_mapping = reviewAmountMapping(file, {
  expected_source_revision: mapping.source_revision, expected_mapping_revision: mapping.mapping_revision,
  mapping: {column: 'Published export USD', currency: 'USD', semantics: 'line', reviewed: true},
});
const mapped = selectDatasetView(file, filters);
const stats = fileStatsAnalysis(file, filters);
assert.equal(stats.summary.total_value_decimal, '2107900000');
assert.equal(stats.summary.unresolved_count, 0);
// The published annual total is rounded separately: $2,107,800,000.
assert.equal(BigInt(stats.summary.total_value_decimal!) - 2107800000n, 100000n);
assert.equal(stats.view_revision, selectDatasetView(file, stats.view_filters).revision);
const projected = resolveFileExportSource(file, {fileId: file.id, mode: 'view', expectedCount: 12, revision: mapped.revision, filters});
assert.equal(projected.records.reduce((sum, row) => sum + BigInt(row['Total Value (USD)']), 0n), 2107900000n);
assert.deepEqual(resolveFileExportSource(file, {fileId: file.id, mode: 'raw', expectedCount: 12}).records, original);
assert.throws(() => resolveFileExportSource(file, {fileId: file.id, mode: 'view', expectedCount: 12, revision: before.revision, filters}), /Dataset changed/);
console.log('PASS public Census-derived 12 monthly aggregate import, reviewed amounts, matching chart/export, source rounding and stale revision guard');

// Synthetic values the file viewer displays as a mix of numbers and exact
// strings. The table and its view export must sort the same exact amounts.
const sortableCsv = Buffer.from([
  'Date,Importer,Exporter,Country,Item,Published export USD',
  '2024-02-01,Aggregate A,Exporter Micro B,Pakistan,Micro B,10000000000.000001',
  '2024-01-01,Aggregate A,Exporter Micro A,Pakistan,Micro A,10000000000.000002',
  '2024-03-01,Aggregate A,Aggregate B,Pakistan,Single digits,9',
  '2024-04-01,Aggregate A,Aggregate B,Pakistan,Missing amount,',
  '2024-05-01,Aggregate A,Aggregate B,Pakistan,Refund,-2.001',
  '2024-06-01,Aggregate A,Aggregate B,Pakistan,Zero,0',
  '2024-07-01,Aggregate A,Exporter Tied Micro,Pakistan,Tied micro,10000000000.0000010',
].join('\r\n'));
const sortableParsed = await parseFile('synthetic-sort.csv', sortableCsv);
assert.equal(sortableParsed.error, undefined);
const sortableFile: FileRecord = {
  ...file, id: 'synthetic-exact-amount-sort', name: 'synthetic-sort.csv', rows: sortableParsed.rows,
  columns: sortableParsed.columns, source_columns: sortableParsed.source_columns, amount_mapping: null,
  summary: computeSummary(sortableParsed.columns, sortableParsed.rows),
};
const sortableMapping = fileAmountMapping(sortableFile);
sortableFile.amount_mapping = reviewAmountMapping(sortableFile, {
  expected_source_revision: sortableMapping.source_revision, expected_mapping_revision: sortableMapping.mapping_revision,
  mapping: {column: 'Published export USD', currency: 'USD', semantics: 'line', reviewed: true},
});
for (const group_shipments of ['false', 'true']) {
  for (const [sort_dir, expected] of [
    ['asc', ['Refund', 'Zero', 'Single digits', 'Micro B', 'Tied micro', 'Micro A', 'Missing amount']],
    ['desc', ['Micro A', 'Micro B', 'Tied micro', 'Single digits', 'Zero', 'Refund', 'Missing amount']],
  ] as const) {
    const filters = { group_shipments, sort_by: 'total_fc_usd', sort_dir };
    const sorted = selectDatasetView(sortableFile, filters);
    assert.deepEqual(sorted.rows.map(row => row.Item), expected);
    const exported = resolveFileExportSource(sortableFile, {
      fileId: sortableFile.id, mode: 'view', expectedCount: expected.length, revision: sorted.revision, filters,
    });
    assert.deepEqual(exported.records.map(row => row.Item), expected);
  }
}
console.log('PASS exact ascending and descending amount sorting, stable ties, unknowns last, and sorted export');

const ranked = fileStatsAnalysis(sortableFile, {country: 'Pakistan', importer: 'Aggregate A'});
assert.deepEqual(ranked.products.map(p => p.product), [
  'Micro A', 'Micro B', 'Tied micro', 'Single digits', 'Zero', 'Refund', 'Missing amount',
]);
assert.deepEqual(ranked.exporters.map(e => e.exporter), [
  'Exporter Micro A', 'Exporter Micro B', 'Exporter Tied Micro', 'Aggregate B',
]);
console.log('PASS Stats product and exporter rankings preserve micro-dollar order and unresolved state');
