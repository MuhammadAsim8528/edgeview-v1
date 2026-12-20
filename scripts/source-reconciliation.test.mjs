import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { unusedTestPort } from './test-server-port.mjs';
import { spawnSync } from 'node:child_process';
import JSZip from 'jszip';

const source = process.env.EDGEVIEW_RECONCILE_SOURCE;
if (!source) throw new Error('Set EDGEVIEW_RECONCILE_SOURCE to an authorized isolated DBF/NVL copy.');
const oraclePath = process.env.EDGEVIEW_RECONCILE_ORACLE || path.join(process.cwd(), 'scripts', 'dbf_source_oracle.py');
const oracleOutput = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'edgeview-python-oracle-')), 'source.json');
const oracleRun = spawnSync('python', [oraclePath, source, oracleOutput], { encoding: 'utf8', timeout: 60000 });
if (oracleRun.status !== 0) throw new Error(`Independent Python oracle failed: ${oracleRun.stderr}`);
const independent = JSON.parse(fs.readFileSync(oracleOutput, 'utf8'));
fs.rmSync(path.dirname(oracleOutput), { recursive: true, force: true });

const originalHash = await import('node:crypto').then(crypto => crypto.createHash('sha256').update(fs.readFileSync(source)).digest('hex'));
const testRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'edgeview-source-reconciliation-'));
const sourceCopy = path.join(testRoot, 'expconfig.nvl');
fs.copyFileSync(source, sourceCopy);
const port = await unusedTestPort();
const base = `http://127.0.0.1:${port}`;
const env = {
  ...process.env, PORT: String(port), HOST: '127.0.0.1', NODE_ENV: 'test', EDGEVIEW_TEST_MODE: '1', EDGEVIEW_TEST_DB_DIR: testRoot,
  EDGEVIEW_JSON_DB: path.join(testRoot, 'persistence.json'), EDGEVIEW_SQLITE_DB: path.join(testRoot, 'operational.db'),
  EDGEVIEW_CONFIG: path.join(testRoot, 'config.json'), EDGEVIEW_V1_DATA_DIR: path.join(testRoot, 'runs'),
  SERPER_API_KEY: '', HUNTER_API_KEY: '', NVIDIA_API_KEY: '', GROQ_API_KEY: '',
};
let child;
let output = '';
async function start() {
  child = spawn(process.execPath, ['dist/server.cjs'], { cwd: process.cwd(), env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', chunk => { output = (output + String(chunk)).slice(-2000); });
  child.stderr.on('data', chunk => { output = (output + String(chunk)).slice(-2000); });
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Isolated server exited: ${output}`);
    try {
      const response = await fetch(`${base}/api/health`);
      if (response.ok) {
        const health = await response.json();
        assert.equal(health.app.pid, child.pid);
        assert.equal(health.database.status, 'ok');
        return health;
      }
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error(`Isolated server did not become healthy: ${output}`);
}
async function stop() {
  if (!child || child.exitCode !== null) return;
  const exited = new Promise(resolve => child.once('exit', resolve));
  child.kill('SIGTERM');
  await Promise.race([exited, new Promise(resolve => setTimeout(resolve, 10000))]);
}
async function json(route) {
  const response = await fetch(base + route);
  assert.equal(response.status, 200, route);
  return response.json();
}
async function allRows(id, grouped = false) {
  const rows = [];
  const pageSize = 1000;
  for (let offset = 0; ; offset += pageSize) {
    const page = await json(`/api/files/${id}/data?group_shipments=${grouped}&limit=${pageSize}&offset=${offset}`);
    assert.equal(page.total_count, grouped ? 6876 : 17612);
    rows.push(...page.rows);
    if (rows.length >= page.total_count) break;
  }
  return rows;
}
// Failure messages intentionally exclude confidential field values.
function assertFieldEqual(actual, expected, label) {
  assert.ok(actual === expected, `${label}: value mismatch (details redacted)`);
}
function assertRowEqual(actual, expected, label) {
  assert.ok(JSON.stringify(actual) === JSON.stringify(expected), `${label}: row mismatch (details redacted)`);
}

const started = performance.now();
const report = { format: 1, source_sha256: originalHash, isolated_storage: true, stages: {} };
try {
  const initialHealth = await start();
  const upload = new FormData();
  upload.append('file', new Blob([fs.readFileSync(sourceCopy)]), 'expconfig.nvl');
  const response = await fetch(`${base}/api/files/upload`, { method: 'POST', body: upload });
  const body = await response.json();
  assert.equal(response.status, 201, JSON.stringify(body));
  const fileId = body.data?.id || body.id;
  const imported = body.data || body;
  const sourceManifest = imported.source_manifest;
  assert.equal(sourceManifest.file_sha256, originalHash);
  assert.equal(sourceManifest.field_count, independent.field_count);
  assert.equal(sourceManifest.rows.length, independent.rows.length);
  assert.equal(sourceManifest.cell_count, independent.cells);
  assert.equal(sourceManifest.cell_count, independent.cells);
  const expectedRawIds = new Set(independent.rows.map(row => row.source_row_id));
  const rawRows = await allRows(fileId, false);
  assert.equal(rawRows.length, 17612);
  assert.equal(rawRows.filter(row => row._source_row_id).length, 17612);
  assert.equal(new Set(rawRows.map(row => row._source_row_id)).size, 17612, 'physical row IDs must preserve duplicate occurrences');
  function assertRawRowsAgainstIndependent(rows) {
    assert.equal(rows.length, independent.rows.length);
    assert.equal(rows.filter(row => row._source_row_id).length, independent.rows.length);
    assert.equal(new Set(rows.map(row => row._source_row_id)).size, independent.rows.length, 'physical row IDs must preserve duplicate occurrences');
    for (const [index, row] of rows.entries()) {
      const sourceRow = sourceManifest.rows[index];
      assert.equal(row._source_row_id, sourceRow.source_row_id);
      const independentRow = independent.rows[index];
      assert.equal(sourceRow.source_row_id, independentRow.source_row_id);
      assert.equal(sourceRow.record_sha256, independentRow.record_sha256);
      assert.equal(sourceRow.occurrence, independentRow.occurrence);
      for (const cell of independentRow.cells) {
        const raw = row[cell.name];
        const sourceText = cell.text ?? '';
        const normalized = sourceText.replace(/[\0\r\n]/g, '').trim();
        if (cell.type === 'N' && normalized === '') assertFieldEqual(raw, '', `${cell.name} blank numeric at row ${index}`);
        else if (cell.type === 'N') assertFieldEqual(raw, Number(normalized), `${cell.name} numeric at row ${index}`);
        else assertFieldEqual(raw, normalized, `${cell.name} text at row ${index}`);
      }
    }
  }
  assertRawRowsAgainstIndependent(rawRows);
  report.stages.import = { rows: rawRows.length, fields: sourceManifest.field_count, cells: independent.cells, source_ids: new Set(rawRows.map(row => row._source_row_id)).size, mismatches: 0 };

  const { getDb, resetDbInstanceForTests } = await import('../server/sqlite.ts');
  process.env.EDGEVIEW_TEST_MODE = '1';
  process.env.EDGEVIEW_SQLITE_DB = env.EDGEVIEW_SQLITE_DB;
  const database = await getDb();
  const historyCount = await database.get('SELECT COUNT(*) AS count FROM history_data WHERE file_name = ?', ['expconfig.nvl']);
  assert.equal(historyCount.count, 17612);
  const lost = await database.get(`SELECT COUNT(*) AS count FROM history_data WHERE file_name = ? AND (be_link = '' OR be_date = '' OR unit = '')`, ['expconfig.nvl']);
  assert.equal(lost.count, 0, 'all real BE_LINK/BE_DATE/UNT values must survive upload history');
  const nonzeroQty = await database.get(`SELECT COUNT(*) AS count FROM history_data WHERE file_name = ? AND qty <> 0`, ['expconfig.nvl']);
  assert.equal(nonzeroQty.count, 17602, 'all nonzero QTY values must survive upload history');
  const historyRows = await database.all('SELECT be_link, be_date, hs_code, item, importer, exporter, country, tot_fc, qty, unit, agent_name FROM history_data WHERE file_name = ? ORDER BY id', ['expconfig.nvl']);
  for (const [index, history] of historyRows.entries()) {
    const sourceRow = independent.rows[index];
    const expected = Object.fromEntries(sourceRow.cells.map(cell => [cell.name, cell.text ?? '']));
    assertFieldEqual(history.be_link, expected.BE_LINK.replace(/[\0\r\n]/g, '').trim(), `history BE_LINK at row ${index}`);
    assertFieldEqual(history.be_date, expected.BE_DATE.replace(/[\0\r\n]/g, '').trim(), `history BE_DATE at row ${index}`);
    assertFieldEqual(history.hs_code, expected.HS_CODE.replace(/[\0\r\n]/g, '').trim(), `history HS_CODE at row ${index}`);
    assertFieldEqual(history.item, expected.ITEM.replace(/[\0\r\n]/g, '').trim(), `history ITEM at row ${index}`);
    assertFieldEqual(history.importer, expected.IMPORTER.replace(/[\0\r\n]/g, '').trim(), `history IMPORTER at row ${index}`);
    assertFieldEqual(history.exporter, expected.EXPORTER.replace(/[\0\r\n]/g, '').trim(), `history EXPORTER at row ${index}`);
    assertFieldEqual(history.country, expected.COUNTRY.replace(/[\0\r\n]/g, '').trim(), `history COUNTRY at row ${index}`);
    assertFieldEqual(history.tot_fc, expected.TOT_FC.replace(/[\0\r\n]/g, '').trim() === '' ? 0 : Number(expected.TOT_FC.replace(/[\0\r\n]/g, '').trim()), `history TOT_FC at row ${index}`);
    assertFieldEqual(history.qty, expected.QTY.replace(/[\0\r\n]/g, '').trim() === '' ? 0 : Number(expected.QTY.replace(/[\0\r\n]/g, '').trim()), `history QTY at row ${index}`);
    assertFieldEqual(history.unit, expected.UNT.replace(/[\0\r\n]/g, '').trim(), `history UNT at row ${index}`);
    assertFieldEqual(history.agent_name, expected.AGENT_NAME.replace(/[\0\r\n]/g, '').trim(), `history AGENT_NAME at row ${index}`);
  }
  report.stages.history = { rows: historyCount.count, missing_required_fields: lost.count, nonzero_quantities: nonzeroQty.count, value_mismatches: 0 };
  await database.flush();
  resetDbInstanceForTests();
  await stop();
  const restartedHealth = await start();
  const files = await json('/api/files');
  const persisted = files.find(file => file.id === fileId);
  assert.ok(persisted, 'uploaded file must survive process restart');
  const persistedRaw = JSON.parse(fs.readFileSync(env.EDGEVIEW_JSON_DB, 'utf8'));
  assert.equal(persistedRaw.find(file => file.id === fileId)?.file_data?.source_manifest?.file_sha256, originalHash, 'compact manifest must survive restart');
  const subsequentUpload = new FormData();
  subsequentUpload.append('file', new Blob(['Importer,Exporter,Country,Item,TOT_FC\nExample,Supplier,Kenya,Product,100\n']), 'subsequent.csv');
  const subsequentResponse = await fetch(`${base}/api/files/upload`, { method: 'POST', body: subsequentUpload });
  assert.equal(subsequentResponse.status, 201);
  const rewrittenRaw = JSON.parse(fs.readFileSync(env.EDGEVIEW_JSON_DB, 'utf8'));
  assert.equal(rewrittenRaw.find(file => file.id === fileId)?.file_data?.source_manifest?.file_sha256, originalHash, 'later writes must not erase source manifests');
  const rawApi = await allRows(fileId, false);
  assertRawRowsAgainstIndependent(rawApi);
  assert.equal(rawApi.filter(row => row['HS Code']).length, 17612, 'HS Code must be available for every populated source row');
  report.stages.restart_and_raw_api = { rows: rawApi.length, unique_source_ids: new Set(rawApi.map(row => row._source_row_id)).size, build: restartedHealth.app.build.buildId };
  const { groupShipmentRows } = await import('../shared/grouping.ts');
  const expectedGroups = groupShipmentRows(independent.rows.map(row => ({ ...Object.fromEntries(row.cells.map(cell => [cell.name, cell.type === 'N' && (cell.text ?? '').trim() !== '' ? Number(cell.text.trim()) : (cell.text ?? '').replace(/[\0\r\n]/g, '').trim()])), _source_row_id: row.source_row_id })));
  const actualGroups = await allRows(fileId, true);
  assert.equal(actualGroups.length, expectedGroups.length, 'grouped row count must match the named aggregation policy on independent rows');
  for (const [index, expected] of expectedGroups.entries()) {
    const actual = actualGroups[index];
    assert.equal(actual._groupCount, expected._groupCount, `group count at index ${index}`);
    assertFieldEqual(actual.Item, expected.Item, `group item aggregation at index ${index}`);
    assertFieldEqual(actual.Qty, expected.Qty, `group quantity aggregation at index ${index}`);
    assertFieldEqual(actual['Total Value (USD)'], expected['Total Value (USD)'], `group value aggregation at index ${index}`);
    assert.deepEqual(actual._contributors, expected._contributors, `group contributor membership at index ${index}`);
    assert.equal(actual._aggregationPolicy, 'REPEATED_VALUES_ASSUMED_SHIPMENT_TOTAL_V1');
    assert.equal(actual._aggregationAmbiguous, true);
  }
  const contributors = actualGroups.flatMap(row => row._contributors || []);
  assert.equal(contributors.length, independent.rows.length, 'group contributors must cover every raw occurrence');
  assert.equal(new Set(contributors).size, independent.rows.length, 'group contributors must be an exact raw-row partition');
  assert.deepEqual(new Set(contributors), expectedRawIds, 'group contributor IDs must exactly equal the independent source-row ID set');
  for (const row of actualGroups) {
    assert.equal(row._contributors.length, row._groupCount, 'each group must retain every contributor occurrence');
    assert.ok(row._contributors.every(id => expectedRawIds.has(id)), 'every contributor must belong to the independent source set');
  }
  assert.equal(actualGroups.reduce((sum, row) => sum + row._groupCount, 0), independent.rows.length);
  assert.equal(actualGroups.filter(row => row._aggregationAmbiguous === true).length, actualGroups.length, 'inferred aggregation must be explicitly ambiguous');
  report.stages.grouped_api = { grouped_rows: actualGroups.length, contributors: contributors.length, distinct_contributors: new Set(contributors).size, raw_count: independent.rows.length, aggregation_mismatches: 0 };
  const sourceResponse = await fetch(`${base}/api/files/${fileId}/source-export`);
  assert.equal(sourceResponse.status, 200, 'lossless source export must return preserved original bytes');
  const sourceZip = await JSZip.loadAsync(Buffer.from(await sourceResponse.arrayBuffer()));
  const originalBytes = await sourceZip.file('source.dbf').async('nodebuffer');
  assert.equal(originalBytes.length, fs.statSync(sourceCopy).size, 'lossless source export must retain every original byte');
  assert.equal(originalBytes.equals(fs.readFileSync(sourceCopy)), true, 'lossless source bytes must exactly equal the isolated original');
  const sourceManifestExport = JSON.parse(await sourceZip.file('manifest.json').async('string'));
  assert.equal(sourceManifestExport.file_sha256, originalHash, 'lossless export manifest must match original hash');
  report.stages.lossless_source_export = { status: sourceResponse.status, bytes: originalBytes.length, manifest_verified: true };
  const exportResponse = await fetch(`${base}/api/export`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dataset: 'files', title: 'Source reconciliation', file_id: fileId, format: 'csv', filenamePrefix: 'EdgeView_Reconciliation' }) });
  assert.equal(exportResponse.status, 200, 'full raw HTTP export must succeed');
  function parseCsv(text) {
    const rows = [];
    let row = [], field = '', quoted = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (quoted) {
        if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
        else if (ch === '"') quoted = false;
        else field += ch;
      } else if (ch === '"') quoted = true;
      else if (ch === ',') { row.push(field); field = ''; }
      else if (ch === '\r' || ch === '\n') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        row.push(field); field = '';
        if (row.length > 1 || row[0] !== '') { rows.push(row); row = []; }
      } else field += ch;
    }
    if (field || row.length) { row.push(field); rows.push(row); }
    return rows;
  }
  const csvRows = parseCsv(await exportResponse.text());
  assert.equal(csvRows.length, 17613, 'CSV must contain one header and every raw presentation row');
  assert.deepEqual(csvRows[0], ['Date', 'Importer', 'Country', 'Exporter', 'Item', 'Total FC (USD)']);
  const { transformFullDatasetRecords } = await import('../server/export_manager.ts');
  const expectedExport = transformFullDatasetRecords(rawApi);
  for (const [index, expected] of expectedExport.entries()) {
    assertRowEqual(csvRows[index + 1], Object.values(expected), `CSV presentation row ${index}`);
  }
  const filteredPage = await json(`/api/files/${fileId}/data?group_shipments=false&country=Pakistan&limit=1000&offset=0`);
  const filteredRaw = filteredPage.rows;
  assert.equal(filteredPage.total_count, 5, 'the real server country filter must return only matching raw rows');
  const filteredExport = await fetch(`${base}/api/export`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dataset: 'files', title: 'Filtered reconciliation', records: filteredRaw, format: 'csv', filenamePrefix: 'EdgeView_Filtered' }) });
  assert.equal(filteredExport.status, 200, 'filtered raw HTTP export must succeed');
  const filteredRows = parseCsv(await filteredExport.text());
  const expectedFiltered = transformFullDatasetRecords(filteredRaw);
  assert.equal(filteredRows.length - 1, expectedFiltered.length, 'filtered export must retain only matching raw rows');
  for (const [index, expected] of expectedFiltered.entries()) assertRowEqual(filteredRows[index + 1], Object.values(expected), `filtered CSV row ${index}`);
  report.stages.raw_http_export = { status: exportResponse.status, contract: 'six-column presentation export, not a lossless source-byte export', rows: 17612, columns: 6, filtered_rows: expectedFiltered.length, value_mismatches: 0 };
  report.elapsed_ms = Math.round(performance.now() - started);
  report.original_sha256_after = await import('node:crypto').then(crypto => crypto.createHash('sha256').update(fs.readFileSync(source)).digest('hex'));
  assert.equal(report.original_sha256_after, originalHash);
  if (process.env.EDGEVIEW_RECONCILE_REPORT) {
    fs.writeFileSync(process.env.EDGEVIEW_RECONCILE_REPORT, JSON.stringify(report, null, 2) + '\n', { encoding: 'utf8', flag: 'wx' });
  }
  console.log(JSON.stringify(report, null, 2));
} finally {
  await stop();
  fs.rmSync(testRoot, { recursive: true, force: true });
}
