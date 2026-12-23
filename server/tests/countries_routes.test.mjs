import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { unusedTestPort } from '../../scripts/test-server-port.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'edgeview-countries-routes-'));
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
async function waitForHealthCheck() { for (let i = 0; i < 120; i++) { try { return await healthCheck(); } catch { await new Promise(r => setTimeout(r, 250)); } } throw new Error(`countries routes server did not start: ${stderr}`); }
async function getCountries() { const response = await fetch(`${base}/api/countries`); return { status: response.status, body: await response.json() }; }
async function getCountrySummary(country) { const response = await fetch(`${base}/api/countries/${encodeURIComponent(country)}/summary`); return { status: response.status, body: await response.json() }; }
async function getCountryImporters(country) { const response = await fetch(`${base}/api/countries/${encodeURIComponent(country)}/importers`); return { status: response.status, body: await response.json() }; }
async function getCountryImporterDetails(country, importer) { const response = await fetch(`${base}/api/countries/${encodeURIComponent(country)}/${encodeURIComponent(importer)}/details`); return { status: response.status, body: await response.json() }; }
try {
  await waitForHealthCheck();

  // GET /api/countries returns an array (may be empty initially)
  const list = await getCountries();
  assert.equal(list.status, 200);
  assert.ok(Array.isArray(list.body), 'countries list must be an array');

  // GET /api/countries/:country/summary for nonexistent country returns empty result (not error)
  const summary = await getCountrySummary('NonexistentCountry');
  assert.equal(summary.status, 200);
  assert.equal(summary.body.country, 'NonexistentCountry');
  assert.equal(summary.body.importers_count, 0);

  // GET /api/countries/:country/importers for nonexistent country returns empty array
  const importers = await getCountryImporters('NonexistentCountry');
  assert.equal(importers.status, 200);
  assert.ok(Array.isArray(importers.body));
  assert.equal(importers.body.length, 0);

  // GET /api/countries/:country/:importer/details for nonexistent returns empty array
  const details = await getCountryImporterDetails('NonexistentCountry', 'NonexistentImporter');
  assert.equal(details.status, 200);
  assert.ok(Array.isArray(details.body));
  assert.equal(details.body.length, 0);

  console.log('PASS /api/countries contract: list, summary, importers, details endpoints respond correctly');
} finally {
  if (child.exitCode === null && child.signalCode === null) {
    const stopped = new Promise(resolve => child.once('exit', resolve));
    child.kill('SIGTERM'); await stopped;
  }
  fs.rmSync(root, { recursive: true, force: true });
}
