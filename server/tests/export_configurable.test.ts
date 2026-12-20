import assert from 'node:assert/strict';
import { processFullDatasetExport } from '../export_manager';

const records = [
  { Date: '2026-01-03', Importer: 'Zulu Importer', Country: 'Nigeria', Exporter: 'Supplier C', Item: 'Oil', 'Total FC (USD)': '300' },
  { Date: '2026-01-01', Importer: 'Alpha Co', Country: 'Pakistan', Exporter: 'Supplier A', Item: 'Tea', 'Total FC (USD)': '100' },
  { Date: '2026-01-02', Importer: 'Beta Traders', Country: 'Pakistan', Exporter: 'Supplier B', Item: 'Rice', 'Total FC (USD)': '200' },
  { Date: '2026-01-01', Importer: 'Alpha Co', Country: 'Kenya', Exporter: 'Supplier D', Item: 'Spices', 'Total FC (USD)': '150' },
];

const base = { dataset: 'files', title: 'Configurable Export', format: 'csv' as const, filenamePrefix: 'EdgeView_Config', records };

function csvLines(buffer: unknown): string[] {
  const text = typeof buffer === 'string' ? buffer : Buffer.from(buffer as Buffer).toString('utf8');
  // Strip UTF-8 BOM if present.
  const stripped = text.replace(/^\uFEFF/, '');
  return stripped.split('\r\n').filter(Boolean);
}
function parseRow(line: string): string[] {
  return line.split('","').map(cell => cell.replace(/^"/, '').replace(/"$/, ''));
}

// 1. Country grouping: countries alphabetical A→Z; within country importer alphabetical.
// All records included (no pagination limit).
const grouped = await processFullDatasetExport({ ...base, groupByCountry: true });
const glines = csvLines(grouped.buffer);
assert.equal(glines.length, 5, 'grouped export must include header + all 4 records');
const grows = glines.slice(1).map(parseRow);
const countries = grows.map(r => r[2]);
assert.deepEqual(countries, ['Kenya', 'Nigeria', 'Pakistan', 'Pakistan'], 'countries ordered alphabetically');
const pakRows = grows.filter(r => r[2] === 'Pakistan');
assert.deepEqual(pakRows.map(r => r[1]), ['Alpha Co', 'Beta Traders'], 'within-country importers ordered alphabetically');
console.log('PASS country grouping alphabetical A→Z, within-country importer alphabetical, all matches included');

// 2. Search: substring match across canonical fields; only matching records returned.
const searched = await processFullDatasetExport({ ...base, search: 'Tea' });
const slines = csvLines(searched.buffer);
assert.equal(slines.length, 2, 'search must return header + exactly 1 matching record');
const srow = parseRow(slines[1]);
assert.equal(srow[1], 'Alpha Co');
assert.equal(srow[4], 'Tea');
console.log('PASS search returns only matching records');

// 3. Filters: exact match on canonical Country field.
const filtered = await processFullDatasetExport({ ...base, filters: { Country: 'Pakistan' } });
const flines = csvLines(filtered.buffer);
assert.equal(flines.length, 3, 'filter must return header + exactly 2 Pakistan records');
const frows = flines.slice(1).map(parseRow);
assert.deepEqual(frows.map(r => r[2]), ['Pakistan', 'Pakistan']);
console.log('PASS exact-match filter on canonical field');

// 4. Custom columns: projection to provided columns only.
const custom = await processFullDatasetExport({
  ...base,
  columns: [
    { key: 'Importer', header: 'Importer' },
    { key: 'Item', header: 'Item' },
  ],
});
const clines = csvLines(custom.buffer);
assert.equal(clines[0], '"Importer","Item"', 'custom header matches provided columns');
const crows = clines.slice(1).map(parseRow);
assert.equal(crows.length, 4, 'custom columns still include all records');
assert.ok(crows.every(r => r.length === 2), 'custom rows have exactly two columns');
assert.ok(!clines.some(l => l.includes('Country')), 'custom columns exclude non-requested fields');
console.log('PASS custom column projection');

console.log('PASS configurable exports: country grouping, search, filters, custom columns, all filtered matches');
