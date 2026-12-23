import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { unusedTestPort } from './test-server-port.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'edgeview-loopback-host-'));
const port = await unusedTestPort();
const child = spawn(process.execPath, ['dist/server.cjs'], {
  cwd: process.cwd(),
  env: {
    ...process.env, PORT: String(port), HOST: '0.0.0.0', NODE_ENV: 'production',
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
const exit = await new Promise(resolve => {
  const timer = setTimeout(() => resolve('timeout'), 15000);
  child.once('exit', code => { clearTimeout(timer); resolve(code); });
});
try {
  assert.notEqual(exit, 0, 'a non-loopback inherited HOST must abort rather than expose the application');
  assert.match(output, /must bind to loopback/);
  const response = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(1000) }).catch(() => null);
  assert.equal(response, null, 'the refused server must not answer a local request');
  console.log('PASS non-loopback inherited HOST fails closed before listening');
} finally {
  if (exit === 'timeout') child.kill('SIGTERM');
  fs.rmSync(root, { recursive: true, force: true });
}
