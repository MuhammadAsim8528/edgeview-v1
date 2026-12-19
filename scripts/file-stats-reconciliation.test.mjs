import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { unusedTestPort } from './test-server-port.mjs';

const port = Number(process.env.EDGEVIEW_RELEASE_TEST_PORT || await unusedTestPort());
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid isolated test port.');
const base = `http://127.0.0.1:${port}`;
const testRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'edgeview-release-smoke-'));
const isolatedEnv = {
  ...process.env,
  PORT: String(port),
  NODE_ENV: 'test',
  EDGEVIEW_TEST_MODE: '1',
  EDGEVIEW_TEST_DB_DIR: testRoot,
  EDGEVIEW_JSON_DB: path.join(testRoot, 'persistence.json'),
  EDGEVIEW_SQLITE_DB: path.join(testRoot, 'operational.db'),
  EDGEVIEW_V1_DATA_DIR: path.join(testRoot, 'runs'),
  EDGEVIEW_CONFIG: path.join(testRoot, 'config.json'),
  SERPER_API_KEY: '',
  HUNTER_API_KEY: '',
  NVIDIA_API_KEY: '',
  GROQ_API_KEY: '',
  FIRECRAWL_API_KEY: '',
  TAVILY_API_KEY: '',
  EXA_API_KEY: '',
  LINKUP_API_KEY: '',
  APIFY_API_KEY: '',
  GEMINI_API_KEY: '',
};
const child = spawn(process.execPath, ['dist/server.cjs'], {
  cwd: process.cwd(),
  env: isolatedEnv,
  stdio: ['ignore', 'pipe', 'pipe'],
});

let stderr = '';
child.stderr.on('data', chunk => { stderr += String(chunk); });

async function waitForHealth() {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) throw new Error('Isolated release server exited before becoming healthy.');
    let response;
    try {
      response = await fetch(`${base}/api/health`);
    } catch {}
    if (response?.ok) {
      const identity = await response.clone().json();
      if (identity.app?.pid !== child.pid) throw new Error('Test port belongs to a different process; no mutations permitted.');
      return response;
    }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error(`release server did not become healthy: ${stderr.slice(-1000)}`);
}

async function get(route) {
  const response = await fetch(base + route);
  assert.equal(response.status, 200, route);
  return response.json();
}

try {
  await waitForHealth();
  const fixture = [
    'Date,Importer,Exporter,Country,Item,Invoice_No,Total Value (USD),Original extra',
    '2026-01-01,Alpha,Maker,Kenya,A,1,12.000001,original A',
    '2026-01-02,Alpha,Other Maker,Kenya,B,2,0.100001,original B',
    '2026-01-03,Alpha,Maker,Kenya,C,3,100,original C',
    '2026-01-03,Alpha,Maker,Kenya,D,3,101,original D',
    '2026-01-01,Alpha,Maker,Uganda,Z,1,999,original Z',
  ].join('\n');
  const upload = new FormData();
  upload.append('file', new Blob([fixture]), 'synthetic-stats.csv');
  const uploaded = await fetch(base + '/api/files/upload', { method: 'POST', body: upload });
  const body = await uploaded.json();
  assert.equal(uploaded.status, 201, JSON.stringify(body));
  const id = body.data.id;
  const query = new URLSearchParams({ country: 'Kenya', importer: 'Alpha', start_date: '2026-01-01', end_date: '2026-01-02' });
  const mappingPath = '/api/files/' + id + '/amount-mapping';
  const initial = await get(mappingPath);
  const unreviewed = await get('/api/stats/files/' + id + '/analysis?' + query);
  assert.equal(unreviewed.summary.total_export_value_decimal, null);
  assert.equal(unreviewed.summary.unresolved_count, 2);
  const reviewed = await fetch(base + mappingPath, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ expected_source_revision: initial.source_revision, expected_mapping_revision: initial.mapping_revision,
      mapping: { column: 'Total Value (USD)', currency: 'USD', semantics: 'repeated-header', reviewed: true } }) });
  assert.equal(reviewed.status, 200, await reviewed.text());
  const stats = await get('/api/stats/files/' + id + '/analysis?' + query);
  assert.equal(stats.summary.total_export_value_decimal, '12.100002');
  assert.equal(stats.summary.unresolved_count, 0);
  assert.equal(stats.shipments.length, 2);
  assert.deepEqual(stats.shipments.map(row => row.invoice_no), ['1', '2']);
  assert.deepEqual(stats.shipments.map(row => row.total_value_decimal), ['12.000001', '0.100001']);
  assert.deepEqual(stats.products.map(row => row.total_value_decimal), ['12.000001', '0.100001']);
  assert.deepEqual(stats.exporters.map(row => row.total_value_decimal), ['12.000001', '0.100001']);
  const fileView = await get('/api/files/' + id + '/data?' + new URLSearchParams(stats.view_filters));
  assert.equal(fileView.view_revision, stats.view_revision);
  assert.equal(fileView.total_count, stats.shipments.length);
  assert.deepEqual(fileView.rows.map(row => row._edgeview_amount_decimal), stats.shipments.map(row => row.total_value_decimal));
  const payload = { dataset: 'stats', format: 'csv', title: 'Synthetic stats', records: [], fileSource: {
    fileId: id, mode: 'view', expectedCount: stats.shipments.length, revision: stats.view_revision, filters: stats.view_filters,
  } };
  const exported = await fetch(base + '/api/export', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
  assert.equal(exported.status, 200);
  const csv = await exported.text();
  assert.ok(csv.includes('12.000001') && csv.includes('0.100001'));
  assert.ok(csv.includes('"2026-01-01","1","Alpha"') && csv.includes('"2026-01-02","2","Alpha"'), 'mixed-case Invoice_No must reach the actual CSV invoice cell');
  assert.ok(!csv.includes('999') && !csv.includes('original Z'));
  const stale = await fetch(base + '/api/export', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...payload, fileSource: { ...payload.fileSource, revision: 'a'.repeat(64) } }) });
  assert.equal(stale.status, 400, 'stale analysis export must reject');
  const uncertain = await get('/api/stats/files/' + id + '/analysis?country=Kenya&importer=Alpha');
  assert.equal(uncertain.summary.total_export_value_decimal, null);
  assert.equal(uncertain.summary.unresolved_count, 1);
  assert.equal(uncertain.summary.known_subtotal_decimal, '12.100002');
  assert.equal(uncertain.shipments.length, 3);
  const unresolved = uncertain.shipments.find(row => row.amount_status === 'review');
  assert.equal(unresolved.total_value_decimal, null);
  assert.equal(unresolved.source_row_indices.length, 2);
  assert.ok(uncertain.products.every(row => row.percentage === null));
  assert.equal((await get('/api/countries/Kenya/summary?file_id=' + id)).total_export_value_decimal, null);
  const beforeChange = await get(mappingPath);
  const changed = await fetch(base + mappingPath, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ expected_source_revision: beforeChange.source_revision, expected_mapping_revision: beforeChange.mapping_revision,
      mapping: { column: 'Total Value (USD)', currency: 'USD', semantics: 'line', reviewed: true } }) });
  assert.equal(changed.status, 200, await changed.text());
  const afterChange = await get('/api/stats/files/' + id + '/analysis?country=Kenya&importer=Alpha');
  assert.equal(afterChange.summary.total_export_value_decimal, '213.100002');
  const oldMappingExport = await fetch(base + '/api/export', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
  assert.equal(oldMappingExport.status, 400, 'changing the reviewed mapping invalidates an older export snapshot');
  const mixedCountry = await get('/api/stats/files/' + id + '/analysis?country=ALL&importer=Alpha');
  assert.equal(mixedCountry.shipments.length, 0, 'country required for importer identity');
  // Select the first file after explicitly changing the reviewed semantics to line amounts.
  const selectedCountry = await get('/api/countries/Kenya/summary?file_id=' + id);
  assert.equal(selectedCountry.total_export_value_decimal, '213.100002');
  const selectedUganda = await get('/api/countries/Uganda/summary?file_id=' + id);
  assert.equal(selectedUganda.total_export_value_decimal, '999');
  const selectedOverview = await get('/api/countries/overview?file_id=' + id);
  assert.equal(selectedOverview.overlap_possible, false);
  const countryList = await get('/api/countries?file_id=' + id);
  assert.deepEqual(countryList.map(country => country.country), ['Kenya', 'Uganda']);
  const countryImporters = await get('/api/countries/Kenya/importers?file_id=' + id);
  assert.deepEqual(countryImporters.map(row => [row.importer, row.total_export_value_decimal]), [['Alpha', '213.100002']]);
  const missingOverview = await fetch(base + '/api/countries/overview?file_id=missing-fixture-id');
  assert.equal(missingOverview.status, 404);
  assert.deepEqual(await missingOverview.json(), { error: 'Selected file no longer exists.' });
  const missingCsv = await fetch(base + '/api/export/country/csv?file_id=missing-fixture-id');
  assert.equal(missingCsv.status, 404);
  assert.deepEqual(await missingCsv.json(), { error: 'No country data available to export' });
  const selectedCountryExport = await fetch(base + '/api/export', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({
    dataset:'country', format:'csv', title:'Country fixture', records:[], fileSource: {
      fileId:id, mode:'view', expectedCount:selectedOverview.total_records,
      revision:selectedOverview.view_revision, filters:selectedOverview.view_filters,
    },
  }) });
  assert.equal(selectedCountryExport.status, 200);
  const selectedCountryCsv = await selectedCountryExport.text();
  assert.ok(selectedCountryCsv.includes('12.000001') && selectedCountryCsv.includes('999'));
  // A new source with overlapping shipment evidence must not inflate a mixed
  // total, even after that source's amount mapping is reviewed.
  const secondUpload = new FormData();
  secondUpload.append('file', new Blob([[
    'Date,Importer,Exporter,Country,Item,Invoice_No,Total Value (USD),Original extra',
    '2026-01-01,Alpha,Maker,Kenya,A,1,12.000001,second snapshot',
  ].join('\n')]), 'synthetic-overlap.csv');
  const secondRes = await fetch(base + '/api/files/upload', { method:'POST', body:secondUpload });
  const secondBody = await secondRes.json(); assert.equal(secondRes.status, 201, JSON.stringify(secondBody));
  const secondMappingPath = '/api/files/' + secondBody.data.id + '/amount-mapping';
  const secondState = await get(secondMappingPath);
  const mapped = await fetch(base + secondMappingPath, {method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({
    expected_source_revision:secondState.source_revision, expected_mapping_revision:secondState.mapping_revision,
    mapping:{column:'Total Value (USD)',currency:'USD',semantics:'line',reviewed:true},
  })});
  assert.equal(mapped.status,200,await mapped.text());
  const combined = await get('/api/countries/overview');
  assert.equal(combined.overlap_possible, true);
  assert.equal(combined.total_value_decimal, null);
  assert.equal((await get('/api/countries/Kenya/summary')).money_status, 'cross-file-overlap-unchecked');
  const details = await get('/api/countries/Kenya/Alpha/details');
  const matching = details.filter(row => row.product === 'A');
  assert.equal(matching.length,2);
  assert.equal(new Set(matching.map(row => row.source_file_id)).size,2);
  assert.ok(matching.every(row => row.total_value_decimal === null && row.source_amount_decimal === '12.000001'));
  const legacy = await get('/api/stats/importers/Alpha/summary?country=Kenya');
  assert.equal(legacy.total_export_value_decimal, null);
  assert.equal(legacy.money_status,'cross-file-overlap-unchecked');
  const allCsv = await (await fetch(base + '/api/export/country/csv')).text();
  assert.ok(allCsv.includes('cross-file-overlap-unchecked') && allCsv.includes('synthetic-overlap.csv') && allCsv.includes('not additive across files'));
  console.log('PASS HTTP grouped record/chart/export exact decimal reconciliation, review state, country scope, and revision rejection');
} finally {
  child.kill();
  await new Promise(resolve => child.once('exit', resolve));
  fs.rmSync(testRoot, { recursive: true, force: true });
}
