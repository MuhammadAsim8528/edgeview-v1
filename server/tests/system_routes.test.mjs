import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { unusedTestPort } from '../../scripts/test-server-port.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'edgeview-system-routes-'));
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
async function waitForHealthCheck() { for (let i = 0; i < 120; i++) { try { return await healthCheck(); } catch { await new Promise(r => setTimeout(r, 250)); } } throw new Error(`system routes server did not start: ${stderr}`); }
async function getLog(route) { const response = await fetch(`${base}/api/logs/${route}`); return { status: response.status, body: await response.json() }; }
async function postLogClear(route) { const response = await fetch(`${base}/api/logs/${route}/clear`, { method: 'POST' }); return { status: response.status, body: await response.json() }; }
try {
  await waitForHealthCheck();

  const system = await getLog('system');
  assert.equal(system.status, 200);
  assert.ok(Array.isArray(system.body), 'system logs must be an array');
  assert.ok(system.body.length <= 1000, 'system logs must remain bounded');

  const systemClear = await postLogClear('system');
  assert.equal(systemClear.status, 409);
  assert.equal(systemClear.body.success, false);
  assert.match(String(systemClear.body.error), /immutable/);

  const enrichment = await getLog('enrichment');
  assert.equal(enrichment.status, 200);
  assert.ok(Array.isArray(enrichment.body), 'enrichment logs must be an array');

  const enrichmentClear = await postLogClear('enrichment');
  assert.equal(enrichmentClear.status, 409);
  assert.equal(enrichmentClear.body.success, false);

  const sync = await getLog('sync');
  assert.equal(sync.status, 200);
  assert.ok(Array.isArray(sync.body));
  assert.equal(sync.body.length, 0);

  const syncClear = await postLogClear('sync');
  assert.equal(syncClear.status, 409);
  assert.equal(syncClear.body.success, false);

  console.log('PASS /api/logs/* system routes contract: bounded arrays, immutable 409 clears, empty sync');
} finally {
  if (child.exitCode === null && child.signalCode === null) {
    const stopped = new Promise(resolve => child.once('exit', resolve));
    child.kill('SIGTERM'); await stopped;
  }
  fs.rmSync(root, { recursive: true, force: true });
}
