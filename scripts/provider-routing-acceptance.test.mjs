import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { unusedTestPort } from './test-server-port.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'edgeview-provider-routing-'));
const requestLog = path.join(root, 'provider-requests.json');
fs.writeFileSync(requestLog, '[]', 'utf8');
const port = await unusedTestPort();
const base = `http://127.0.0.1:${port}`;
const env = {
  ...process.env,
  PORT: String(port),
  HOST: '127.0.0.1',
  NODE_ENV: 'test',
  EDGEVIEW_TEST_MODE: '1',
  EDGEVIEW_TEST_DB_DIR: root,
  EDGEVIEW_JSON_DB: path.join(root, 'persistence.json'),
  EDGEVIEW_SQLITE_DB: path.join(root, 'operational.db'),
  EDGEVIEW_CONFIG: path.join(root, 'config.json'),
  EDGEVIEW_V1_DATA_DIR: path.join(root, 'runs'),
  EDGEVIEW_PROVIDER_REQUEST_LOG: requestLog,
  SERPER_API_KEY: '', HUNTER_API_KEY: '', NVIDIA_API_KEY: '', GROQ_API_KEY: ''
};
const child = spawn(process.execPath, [
  '--import', pathToFileURL(path.resolve('server/tests/fixtures/provider-transport-mock.mjs')).href,
  'dist/server.cjs',
], { cwd: process.cwd(), env, stdio: ['ignore', 'pipe', 'pipe'] });
let stderr = '';
child.stderr.on('data', chunk => { stderr += String(chunk); });
const snapshot = () => {
  try { return JSON.parse(fs.readFileSync(requestLog, 'utf8') || '[]'); } catch { return []; }
};
const countBy = (requests, provider, model) => requests.filter(r => r.provider === provider && r.model === model).length;
async function healthCheck() { const response = await fetch(`${base}/api/health`); assert.equal(response.status, 200); return response.json(); }
async function waitForHealthCheck() { for (let i = 0; i < 120; i++) { try { return await healthCheck(); } catch { await new Promise(r => setTimeout(r, 250)); } } throw new Error(`provider test server did not start: ${stderr}`); }
async function saveSettings(payload) { const response = await fetch(`${base}/api/settings`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }); assert.equal(response.status, 200, JSON.stringify(payload)); return response.json(); }
async function runEnrichmentCheck() { const response = await fetch(`${base}/api/enrich/company`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ company_name: 'Acme Pharma', country: 'Kenya' }) }); assert.equal(response.status, 200); return response.json(); }
async function verifyProviderRouting() {
  assert.equal((await waitForHealthCheck()).app.pid, child.pid);
  const baseSettings = {
    serper_api_key: 'disposable-serper', serper_enabled: true, hunter_enabled: false,
    nvidia_enabled: true, groq_enabled: true,
    nvidia_api_key: 'disposable-nvidia', groq_api_key: 'disposable-groq',
    nvidia_base_url: 'https://provider.test/v1', nvidia_model: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
    groq_model: 'openai/gpt-oss-120b', primary_ai_provider: 'NVIDIA',
  };
  await saveSettings(baseSettings);

  const nvidiaModel = baseSettings.nvidia_model;
  const groqModel = baseSettings.groq_model;
  const assertRunEngaged = status => assert.ok(['COMPLETED', 'PARTIAL'].includes(status), `enrichment must engage providers, got ${status}`);

  // NVIDIA primary: NVIDIA chat must be dispatched, Groq must not be used.
  const startNvidia = snapshot();
  const nvidiaPrimary = await runEnrichmentCheck();
  assertRunEngaged(nvidiaPrimary.run.status);
  const afterNvidia = snapshot();
  const nvidiaChatDelta = countBy(afterNvidia, 'nvidia-chat', nvidiaModel) - countBy(startNvidia, 'nvidia-chat', nvidiaModel);
  const groqChatDeltaNvidia = countBy(afterNvidia, 'groq-chat', groqModel) - countBy(startNvidia, 'groq-chat', groqModel);
  assert.ok(nvidiaChatDelta >= 1, 'NVIDIA primary must dispatch NVIDIA chat');
  assert.equal(groqChatDeltaNvidia, 0, 'Groq must not be called while NVIDIA primary succeeds');

  // GROQ primary: Groq chat must be dispatched directly.
  await saveSettings({ ...baseSettings, primary_ai_provider: 'GROQ' });
  const startGroq = snapshot();
  const groqPrimary = await runEnrichmentCheck();
  assertRunEngaged(groqPrimary.run.status);
  const afterGroq = snapshot();
  const groqChatDelta = countBy(afterGroq, 'groq-chat', groqModel) - countBy(startGroq, 'groq-chat', groqModel);
  assert.ok(groqChatDelta >= 1, 'GROQ primary must dispatch Groq chat');

  // Groq disabled: Groq must not receive requests.
  await saveSettings({ ...baseSettings, primary_ai_provider: 'NVIDIA', groq_enabled: false });
  const startDisabled = snapshot();
  const disabled = await runEnrichmentCheck();
  assertRunEngaged(disabled.run.status);
  const afterDisabled = snapshot();
  const groqChatDeltaDisabled = countBy(afterDisabled, 'groq-chat', groqModel) - countBy(startDisabled, 'groq-chat', groqModel);
  assert.equal(groqChatDeltaDisabled, 0, 'disabled Groq must not receive requests');

  // Force failure only after the success and disabled cases to avoid cooldown effects.
  await saveSettings(baseSettings);
  fs.writeFileSync(requestLog + '.fail-primary', '1');
  const fallback = await runEnrichmentCheck();
  assertRunEngaged(fallback.run.status);
  const chats = requests => requests.filter(r => r.provider.endsWith('-chat')).map(r => r.provider);
  assert.deepEqual(chats(afterNvidia), ['nvidia-chat']);
  assert.deepEqual(chats(afterGroq.slice(afterNvidia.length)), ['groq-chat']);
  assert.deepEqual(chats(afterDisabled.slice(afterGroq.length)), ['nvidia-chat']);
  assert.deepEqual(chats(snapshot().slice(afterDisabled.length)), ['nvidia-chat', 'groq-chat']);

  // Stored provider keys are masked in the public settings response.
  const publicSettings = await (await fetch(`${base}/api/settings`)).json();
  assert.equal(publicSettings.primary_ai_provider, 'NVIDIA');
  assert.equal(publicSettings.nvidia_api_key, '');
  assert.equal(publicSettings.groq_api_key, '');
  assert.equal(publicSettings.has_nvidia_key, true);
  assert.equal(publicSettings.has_groq_key, true);

  // Zero external calls: every captured request targets only the isolated mock hosts,
  // never a real provider host such as integrate.api.nvidia.com.
  const final = snapshot();
  console.log('Child dispatch:', final.map(r => r.provider).join(' '));
  assert.ok(final.some(r => r.provider === 'synthetic-dns'));
  for (const request of final) {
    if (request.provider === 'synthetic-dns') continue;
    assert.ok(!request.provider.startsWith('unexpected-'), request.provider);
    assert.ok(
      request.url.startsWith('https://provider.test/') ||
      request.url.startsWith('https://api.groq.com/openai/v1/') ||
      request.url.startsWith('https://google.serper.dev/') ||
      request.url.startsWith('https://acme.example/'),
      `no real external provider call allowed: ${request.url}`
    );
    assert.ok(!request.url.includes('integrate.api.nvidia.com'), 'real NVIDIA host must not be called');
  }
  console.log('PASS provider selection, transport model dispatch, fallback isolation and masked settings persistence');
}

try {
  await verifyProviderRouting();
} finally {
  child.kill('SIGTERM');
  fs.rmSync(root, { recursive: true, force: true });
}
