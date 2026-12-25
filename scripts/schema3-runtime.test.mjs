import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import initSqlJs from 'sql.js';
import { spawn } from 'node:child_process';
import { unusedTestPort } from './test-server-port.mjs';
import { SCHEMA3_OPERATIONAL_DDL } from '../server/tests/fixtures/schema3_operational.ts';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'edgeview-v3-runtime-'));
const SQL = await initSqlJs();
const db = new SQL.Database();
db.run(`PRAGMA user_version=3; ${SCHEMA3_OPERATIONAL_DDL.join('; ')};`);
fs.writeFileSync(path.join(root, 'edgeview.db'), db.export()); db.close();
fs.writeFileSync(path.join(root, 'edgeview_db.json'), '[]');
const port = await unusedTestPort();
const child = spawn(process.execPath, ['dist/server.cjs'], { cwd: process.cwd(), env: { ...process.env, PORT: String(port), NODE_ENV: 'test', EDGEVIEW_TEST_MODE: '1', EDGEVIEW_TEST_DB_DIR: root, EDGEVIEW_JSON_DB: path.join(root, 'edgeview_db.json'), EDGEVIEW_SQLITE_DB: path.join(root, 'edgeview.db'), EDGEVIEW_CONFIG: path.join(root, 'config.json'), EDGEVIEW_V1_DATA_DIR: path.join(root, 'runs'), SERPER_API_KEY: '', HUNTER_API_KEY: '', NVIDIA_API_KEY: '', GROQ_API_KEY: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
let stderr = ''; child.stdout.on('data', chunk => { stderr += String(chunk); }); child.stderr.on('data', chunk => { stderr += String(chunk); });
try {
  let health;
  for (let attempt = 0; attempt < 200; attempt++) {
    if (child.exitCode !== null || child.signalCode !== null) throw new Error(`schema-3 child exited: ${stderr.slice(-1500)}`);
    try { const response = await fetch(`http://127.0.0.1:${port}/api/health`); if (response.ok) { health = await response.json(); break; } } catch {}
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  assert.ok(health, `v3-compatible server did not start: ${stderr.slice(-1500)}`);
  assert.equal(health.app.pid, child.pid);
  assert.equal(health.database.operational.status, 'ok');
  const reopened = new SQL.Database(fs.readFileSync(path.join(root, 'edgeview.db')));
  assert.equal(reopened.exec('PRAGMA user_version')[0].values[0][0], 3);
  assert.equal(reopened.exec('PRAGMA integrity_check')[0].values[0][0], 'ok'); reopened.close();
  console.log('PASS isolated schema-3 runtime startup, healthy DB and preserved version/integrity');
} finally {
  if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
  const outcome = await Promise.race([
    new Promise(resolve => child.once('exit', (code, signal) => resolve({ code, signal }))),
    new Promise(resolve => setTimeout(() => resolve({ code: null, signal: 'TIMEOUT' }), 10_000)),
  ]);
  const normal = outcome.code === 0 && outcome.signal === null || outcome.code === null && outcome.signal === 'SIGTERM';
  assert.ok(normal, `schema-3 child must exit normally or by requested SIGTERM: ${JSON.stringify(outcome)} ${stderr.slice(-1000)}`);
  fs.rmSync(root, { recursive: true, force: true });
}
