// Positive acceptance across the packaged desktop server's Contacts and
// Research API boundaries. The child runs a fixture-only transport preload.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { unusedTestPort } from './test-server-port.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'edgeview-contact-acceptance-'));
const port = await unusedTestPort();
const base = `http://127.0.0.1:${port}`;
const config = path.join(root, 'config.json');
const company = 'Fixture Cedar Trading';
const expectedEmail = 'orders@fixturecedar.test';
const sourceUrl = 'https://fixturecedar.test/contact';
// Deliberately do not inherit provider keys, NODE_OPTIONS, proxy or DNS config.
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  /^(path|systemroot|windir|ld_library_path|tmp|temp|tmpdir)$/i.test(key)));
Object.assign(env, {
  PORT: String(port), NODE_ENV: 'test', EDGEVIEW_TEST_MODE: '1',
  EDGEVIEW_TEST_DB_DIR: root,
  EDGEVIEW_JSON_DB: path.join(root, 'persistence.json'),
  EDGEVIEW_SQLITE_DB: path.join(root, 'operational.db'),
  EDGEVIEW_V1_DATA_DIR: path.join(root, 'runs'), EDGEVIEW_CONFIG: config,
});
fs.writeFileSync(config, JSON.stringify({
  groq_enabled: true, groq_api_key: 'synthetic-test-groq', groq_model: 'fixture-model',
  primary_ai_provider: 'GROQ', nvidia_enabled: false,
  serper_enabled: true, serper_api_key: 'synthetic-test-serper', hunter_enabled: false,
}));

let child;
let logs;
function start() {
  logs = '';
  child = spawn(process.execPath, [
    '--require', './scripts/test-fixtures/contact-acceptance-transport.cjs', 'dist/server.cjs',
  ], { cwd: process.cwd(), env, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', chunk => { logs = (logs + String(chunk)).slice(-8000); });
  }
}
async function stop() {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, 'exit');
  const watchdog = setTimeout(() => child.kill('SIGKILL'), 5000);
  try { child.kill(); await exited; } finally { clearTimeout(watchdog); }
}
async function json(route, init, status = 200) {
  const response = await fetch(base + route, { ...init, signal: AbortSignal.timeout(20_000) });
  const body = await response.json();
  assert.equal(response.status, status, JSON.stringify(body));
  return body;
}
async function waitForHealth() {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (child.exitCode !== null || child.signalCode !== null) break;
    const response = await fetch(base + '/api/health', {signal: AbortSignal.timeout(1000)}).catch(() => null);
    if (response?.ok) {
      assert.equal((await response.json()).app.pid, child.pid, 'refusing to mutate an unrelated process');
      return;
    }
    await delay(100);
  }
  throw new Error('Fixture server did not become healthy');
}

try {
  start();
  await waitForHealth();
  const data = new FormData();
  data.append('file', new Blob([
    'Date,Importer,Exporter,Country,Item,TOT_FC\n' +
    `2026-01-01,${company},Synthetic Exporter,Kenya,Fixture A,100\n` +
    `2026-01-02,${company},Synthetic Exporter,Uganda,Fixture B,200\n`,
  ]), 'synthetic-contact-acceptance.csv');
  await json('/api/files/upload', { method: 'POST', body: data }, 201);
  const contacts = await json('/api/companies');
  const kenya = contacts.find(row => row.company_name === company && row.country === 'Kenya');
  const uganda = contacts.find(row => row.company_name === company && row.country === 'Uganda');
  assert.ok(kenya?.id && uganda?.id && kenya.id !== uganda.id);
  const operation = await json('/api/enrich/company', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ company_name: company, country: 'Kenya', id: kenya.id, entity_key: kenya.entity_key }),
  });
  assert.equal(operation.success, true);
  assert.equal(operation.contact_id, kenya.id);
  assert.equal(operation.run.country, 'Kenya');
  assert.equal(operation.run.status, 'COMPLETED');

  const contactPath = row => '/api/companies/' + encodeURIComponent(row.id);
  const runPath = '/api/v1/runs/' + encodeURIComponent(operation.run.id);
  const selected = await json(contactPath(kenya));
  const { run } = await json(runPath);
  assert.equal(run.identity_resolution.official_domain, 'fixturecedar.test');
  assert.deepEqual(selected.emails_list, [expectedEmail]);
  assert.ok(selected.evidence.some(claim => claim.field === 'email' && claim.value === expectedEmail
    && claim.source_type === 'official' && claim.source_url === sourceUrl && claim.quote.includes(expectedEmail)));
  assert.ok(run.raw_records.some(record => record.kind === 'scrape' && record.request.url === sourceUrl
    && record.response?.body.includes(expectedEmail)));
  assert.ok(run.raw_records.some(record => record.kind === 'scrape' && record.request.url === 'https://fixturecedar.com.ug/contact'
    && record.response?.body.includes('foreign@fixturecedar.com.ug')), 'foreign candidate is captured as evidence, not projected');
  assert.deepEqual(await json(contactPath(uganda)), uganda);

  await stop();
  start();
  await waitForHealth();
  const reopened = await json(contactPath(kenya));
  assert.deepEqual(reopened.emails_list, selected.emails_list);
  assert.deepEqual(reopened.evidence, selected.evidence);
  // Dataset-derived contacts without an overlay get a new build timestamp on startup.
  const withoutTimestamp = row => Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'last_updated'));
  assert.deepEqual(withoutTimestamp(await json(contactPath(uganda))), withoutTimestamp(uganda));
  assert.equal(reopened.edgeview_v1_run_id, operation.run.id);
  assert.deepEqual((await json(runPath)).run, run);
  console.log('PASS exact-country desktop contact enrichment, attributable evidence and restart persistence');
} catch (error) {
  console.error(logs);
  throw error;
} finally {
  await stop();
  fs.rmSync(root, { recursive: true, force: true });
}
