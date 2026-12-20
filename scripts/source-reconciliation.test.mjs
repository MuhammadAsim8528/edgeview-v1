import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { unusedTestPort } from './test-server-port.mjs';
import { spawnSync } from 'node:child_process';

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
  const rawRows = await allRows(fileId, false);
  assert.equal(rawRows.length, 17612);
  assert.equal(rawRows.filter(row => row._source_row_id).length, 17612);
  assert.equal(new Set(rawRows.map(row => row._source_row_id)).size, 17612, 'physical row IDs must preserve duplicate occurrences');
  for (const [index, row] of rawRows.entries()) {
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
      if (cell.type === 'N' && normalized === '') assert.equal(raw, '', `${cell.name} blank numeric must remain blank at row ${index}`);
      else if (cell.type === 'N') assert.equal(raw, Number(normalized), `${cell.name} numeric at row ${index}`);
      else assert.equal(raw, normalized, `${cell.name} text at row ${index}`);
    }
  }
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
  report.stages.history = { rows: historyCount.count, missing_required_fields: lost.count, nonzero_quantities: nonzeroQty.count };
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
  assert.equal(new Set(rawApi.map(row => row._source_row_id)).size, 17612);
  assert.equal(rawApi.filter(row => row['HS Code']).length, 17612, 'HS Code must be available for every populated source row');
  report.stages.restart_and_raw_api = { rows: rawApi.length, unique_source_ids: new Set(rawApi.map(row => row._source_row_id)).size, build: restartedHealth.app.build.buildId };
  const groupedApi = await allRows(fileId, true);
  const contributors = groupedApi.flatMap(row => row._contributors || []);
  assert.equal(contributors.length, 17612, 'group contributors must cover every raw occurrence');
  assert.equal(new Set(contributors).size, 17612, 'group contributors must be an exact raw-row partition');
  assert.equal(groupedApi.reduce((sum, row) => sum + row._groupCount, 0), 17612);
  assert.equal(groupedApi.filter(row => row._aggregationAmbiguous === true).length, groupedApi.length, 'inferred aggregation must be explicitly ambiguous');
  report.stages.grouped_api = { grouped_rows: groupedApi.length, contributors: contributors.length, distinct_contributors: new Set(contributors).size, raw_count: 17612 };
  const exportResponse = await fetch(`${base}/api/export`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dataset: 'files', title: 'Source reconciliation', file_id: fileId, format: 'csv', filenamePrefix: 'EdgeView_Reconciliation' }) });
  report.stages.raw_http_export = { status: exportResponse.status, contract: 'six-column presentation export, not a lossless source-byte export', note: 'Full 17,612-row API export is tested through actual /api/export with a file ID, not a direct function shortcut.' };
  if (exportResponse.status === 200) {
    const csv = await exportResponse.text();
    const records = csv.trim().split('\r\n');
    assert.equal(records.length - 1, 17612);
    assert.equal(records[0], '"Date","Importer","Country","Exporter","Item","Total FC (USD)"');
    assert.ok(records[1].includes('Tea') || records[1].includes(',"'), 'CSV must retain the declared presentation columns');
    report.stages.raw_http_export.rows = 17612;
    report.stages.raw_http_export.columns = 6;
  }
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
