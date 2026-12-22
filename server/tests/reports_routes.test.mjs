import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { unusedTestPort } from '../../scripts/test-server-port.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'edgeview-reports-routes-'));
const port = await unusedTestPort();
const base = `http://127.0.0.1:${port}`;
const env = {
  ...process.env,
  PORT: String(port),
  NODE_ENV: 'test',
  EDGEVIEW_TEST_MODE: '1',
  EDGEVIEW_TEST_DB_DIR: root,
  EDGEVIEW_JSON_DB: path.join(root, 'persistence.json'),
  EDGEVIEW_SQLITE_DB: path.join(root, 'operational.db'),
  EDGEVIEW_CONFIG: path.join(root, 'config.json'),
  EDGEVIEW_V1_DATA_DIR: path.join(root, 'runs'),
  SERPER_API_KEY: '', HUNTER_API_KEY: '', NVIDIA_API_KEY: '', GROQ_API_KEY: ''
};
const child = spawn(process.execPath, ['dist/server.cjs'], { cwd: process.cwd(), env, stdio: ['ignore', 'pipe', 'pipe'] });
let stderr = '';
child.stderr.on('data', chunk => { stderr += String(chunk); });
async function healthCheck() { const response = await fetch(`${base}/api/health`); assert.equal(response.status, 200); return response.json(); }
async function waitForHealthCheck() { for (let i = 0; i < 120; i++) { try { return await healthCheck(); } catch { await new Promise(r => setTimeout(r, 250)); } } throw new Error(`reports routes server did not start: ${stderr}`); }
async function getReports() { const response = await fetch(`${base}/api/reports`); return { status: response.status, body: await response.json() }; }
async function postReportUpload(body) { const response = await fetch(`${base}/api/reports/upload`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return { status: response.status, body: await response.json() }; }
try {
  await waitForHealthCheck();

  // GET /api/reports returns an array (initially empty).
  const list = await getReports();
  assert.equal(list.status, 200);
  assert.ok(Array.isArray(list.body), 'reports list must be an array');
  assert.equal(list.body.length, 0, 'reports list should start empty');

  // POST /api/reports/upload creates a report.
  const created = await postReportUpload({ title: 'Synthetic Report', report_type: 'text', content_text: 'hello', source_file: 'test.csv' });
  assert.equal(created.status, 201);
  assert.equal(created.body.success, true);
  assert.equal(created.body.report.title, 'Synthetic Report');
  assert.equal(created.body.report.report_type, 'text');
  assert.ok(created.body.report.id, 'report must have an id');
  assert.equal(created.body.report.created_by, 'EdgeView', 'default created_by');

  // GET /api/reports now includes the created report.
  const list2 = await getReports();
  assert.equal(list2.status, 200);
  assert.equal(list2.body.length, 1, 'reports list should contain 1 report');
  assert.equal(list2.body[0].id, created.body.report.id);

  // POST /api/reports/upload with missing fields uses defaults.
  const created2 = await postReportUpload({});
  assert.equal(created2.status, 201);
  assert.equal(created2.body.report.title, 'EdgeView Report', 'default title');
  assert.equal(created2.body.report.report_type, 'text', 'default report_type');

  console.log('PASS /api/reports contract: list empty initially, create persists, defaults applied');
} finally {
  if (child.exitCode === null && child.signalCode === null) {
    const stopped = new Promise(resolve => child.once('exit', resolve));
    child.kill('SIGTERM'); await stopped;
  }
  fs.rmSync(root, { recursive: true, force: true });
}
