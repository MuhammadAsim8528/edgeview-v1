import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { unusedTestPort } from './test-server-port.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'edgeview-production-isolation-'));
const port = await unusedTestPort();
const child = spawn(process.execPath, ['dist/server.cjs'], {
  cwd: process.cwd(),
  env: {
    ...process.env,
    PORT: String(port), HOST: '127.0.0.1', NODE_ENV: 'production', EDGEVIEW_DEV_SERVER: '1',
    EDGEVIEW_TEST_MODE: '1', EDGEVIEW_TEST_DB_DIR: root,
    EDGEVIEW_JSON_DB: path.join(root, 'persistence.json'), EDGEVIEW_SQLITE_DB: path.join(root, 'operational.db'),
    EDGEVIEW_CONFIG: path.join(root, 'config.json'), EDGEVIEW_V1_DATA_DIR: path.join(root, 'runs'),
    SERPER_API_KEY: '', HUNTER_API_KEY: '', NVIDIA_API_KEY: '', GROQ_API_KEY: '',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let output = '';
child.stdout.on('data', chunk => { output += String(chunk); });
child.stderr.on('data', chunk => { output += String(chunk); });
try {
  const deadline = Date.now() + 60_000;
  let health;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) throw new Error(`isolated production child exited: ${output.slice(-1000)}`);
    try { health = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(1000), headers: { connection: 'close' } }); } catch {}
    if (health?.ok) break;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  assert.ok(health?.ok, `production child did not become healthy: ${output.slice(-1000)}`);
  const body = await health.json();
  assert.equal(body.app?.pid, child.pid, 'the health response must belong to the isolated child, not another process on the test port');
  assert.equal(body.app.runtime_mode, 'production', 'explicit production mode must not be overridden by an inherited development flag');
  const shell = await (await fetch(`http://127.0.0.1:${port}/`, { headers: { connection: 'close' } })).text();
  assert.doesNotMatch(shell, /@vite\/client|react-refresh|24678/i);
  console.log('PASS production startup ignores inherited development mode when explicitly launched as production');
  // Allow keep-alive response handling to settle before testing normal shutdown.
  await new Promise(resolve => setTimeout(resolve, 1500));
} finally {
  const exited = new Promise(resolve => child.once('exit', (code, signal) => resolve({ code, signal })));
  child.kill('SIGTERM');
  const outcome = await Promise.race([
    exited,
    new Promise(resolve => setTimeout(() => resolve({ code: null, signal: 'TIMEOUT' }), 10000)),
  ]);
  const normalShutdown = outcome.code === 0 && outcome.signal === null
    || outcome.code === null && outcome.signal === 'SIGTERM';
  assert.ok(normalShutdown, `isolated child must exit normally or from the requested SIGTERM without a crash: ${JSON.stringify(outcome)} ${output.slice(-1000)}`);
  fs.rmSync(root, { recursive: true, force: true });
}

const manifest = JSON.parse(fs.readFileSync('package.json', 'utf8'));
assert.ok(manifest.scripts['test:release:runtime'].includes('scripts/production-isolation.test.mjs'), 'production startup isolation must be in release runtime gate');
