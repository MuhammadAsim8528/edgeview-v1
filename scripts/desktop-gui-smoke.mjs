import { spawn, spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { unusedTestPort } from './test-server-port.mjs';

const port = await unusedTestPort();
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid isolated test port.');
const base = `http://127.0.0.1:${port}`;
const testRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'edgeview-release-smoke-'));
const isolatedEnv = {
  ...process.env,
  HOST: '127.0.0.1',
  PORT: String(port),
  NODE_ENV: 'test',
  EDGEVIEW_TEST_MODE: '1',
  EDGEVIEW_TEST_DB_DIR: testRoot,
  EDGEVIEW_JSON_DB: path.join(testRoot, 'persistence.json'),
  EDGEVIEW_SQLITE_DB: path.join(testRoot, 'operational.db'),
  EDGEVIEW_V1_DATA_DIR: path.join(testRoot, 'runs'),
  EDGEVIEW_CONFIG: path.join(testRoot, 'config.json'),
  SERPER_API_KEY: '',
  HUNTER_API_KEY: '',
  NVIDIA_API_KEY: '',
  GROQ_API_KEY: '',
  FIRECRAWL_API_KEY: '',
  TAVILY_API_KEY: '',
  EXA_API_KEY: '',
  LINKUP_API_KEY: '',
  APIFY_API_KEY: '',
  GEMINI_API_KEY: '',
};
const child = spawn(process.execPath, ['dist/server.cjs'], {
  cwd: process.cwd(),
  env: isolatedEnv,
  stdio: ['ignore', 'ignore', 'pipe'],
});

let stderr = '';
child.stderr.on('data', chunk => { stderr = (stderr + String(chunk)).slice(-4000); });

async function waitForHealth() {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) throw new Error('Isolated release server exited before becoming healthy.');
    let response;
    try {
      response = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(2000) });
    } catch {}
    if (response?.ok) {
      const identity = await response.clone().json();
      if (identity.app?.pid !== child.pid) throw new Error('Test port belongs to a different process; no mutations permitted.');
      return response;
    }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error(`release server did not become healthy: ${stderr.slice(-1000)}`);
}

const filename = 'desktop-gui-synthetic.csv';
const fixture = [
  'Date,Importer,Exporter,Country,Item,TOT_FC',
  '2026-01-01,Alpha,Exporter One,Niger,Product One,100',
  '2026-01-02,Alpha Trading,Exporter Two,Niger,Product Two,200',
  '2026-01-03,Alpha,Exporter Three,Nigeria,Product Three,300',
].join('\n') + '\n';
let browser;
async function until(predicate, message) {
  const end = Date.now() + 15_000;
  while (Date.now() < end) {
    if (await predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 75));
  }
  throw new Error(message);
}
try {
  const health = await (await waitForHealth()).json();
  assert.equal(fs.realpathSync(health.app.project_root), fs.realpathSync(process.cwd()));
  assert.ok(Object.values(health.providers).every(provider => !provider.configured), 'No active provider keys in GUI QA');
  browser = await chromium.launch({ headless: true, timeout: 20_000 });
  const page = await browser.newPage({ acceptDownloads: true, viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(15_000);
  const unexpected = [], errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route(/^https?:/, route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === base && (['GET', 'HEAD'].includes(request.method()) ||
        (request.method() === 'POST' && ['/api/files/upload', '/api/export'].includes(url.pathname)))) return route.continue();
    unexpected.push(request.method() + ' ' + (url.origin === base ? url.pathname : '<external>'));
    return route.abort();
  });

  assert.equal((await page.goto(base)).status(), 200);
  const sidebar = page.locator('#edgeview-sidebar');
  await sidebar.getByText('EdgeView', { exact: true }).waitFor();
  await page.locator('#nav-tab-files').click();
  await page.locator('#file-upload-input').setInputFiles({ name: filename, mimeType: 'text/csv', buffer: Buffer.from(fixture) });
  await page.getByRole('heading', { name: filename, exact: true }).waitFor();
  const body = page.locator('main tbody');
  await body.getByText('Product Three', { exact: true }).waitFor();

  const select = value => page.locator('main select').filter({ has: page.locator('option[value="' + value + '"]') });
  await select('Niger').selectOption('Niger');
  await select('Alpha').selectOption('Alpha');
  const filtered = page.getByRole('button', { name: 'Export Filtered', exact: true });
  await until(async () => await filtered.isEnabled() && await body.locator('tr').count() === 1 &&
    await body.getByText('Product One', { exact: true }).isVisible(), 'Filtered view did not resolve to Niger / Alpha.');
  await filtered.click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Proceed / Export', exact: true }).click(),
  ]);
  assert.match(download.suggestedFilename(), /_Filtered.*\.csv$/i);
  const csv = fs.readFileSync(await download.path(), 'utf8');
  assert.match(csv, /Product One/);
  assert.doesNotMatch(csv, /Product Two|Product Three|Alpha Trading|Nigeria/);
  await page.getByRole('button', { name: 'Close export dialog' }).waitFor({ state: 'hidden' });

  await filtered.click();
  await page.locator('input[name="export_format"][value="pdf"]').check();
  const [pdfDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Proceed / Export', exact: true }).click(),
  ]);
  assert.match(pdfDownload.suggestedFilename(), /_Filtered.*\.pdf$/i);
  const pdfPath = await pdfDownload.path();
  assert.ok(fs.readFileSync(pdfPath).subarray(0, 5).equals(Buffer.from('%PDF-')));
  const pdfText = spawnSync('pdftotext', ['-layout', pdfPath, '-'], { encoding: 'utf8', timeout: 10_000 });
  assert.equal(pdfText.status, 0, pdfText.error?.message || pdfText.stderr || 'PDF text extraction failed.');
  assert.match(pdfText.stdout, /Product\s+One/);
  assert.doesNotMatch(pdfText.stdout, /Product\s+(?:Two|Three)|Alpha\s+Trading|Nigeria/);
  await page.getByRole('button', { name: 'Close export dialog' }).waitFor({ state: 'hidden' });

  await page.locator('#nav-tab-country').click();
  await page.getByPlaceholder('Search country by name (e.g. Afghanistan, Bangladesh, Bahrain)...').fill('Niger');
  await page.getByText('Niger', { exact: true }).click();
  await page.getByText('Importer: Alpha', { exact: true }).click();
  const detail = page.getByRole('row').filter({ hasText: 'Product One' });
  await detail.getByText('Source: ' + filename, { exact: true }).waitFor();
  assert.equal(await page.getByRole('row').filter({ hasText: /Product Two|Product Three/ }).count(), 0);
  assert.deepEqual(unexpected, []);
  assert.deepEqual(errors, []);
  console.log('PASS original EdgeView GUI import, exact country/importer filter, CSV and PDF downloads, and visible source filename');
} finally {
  try {
    await browser?.close();
  } finally {
    if (child.exitCode === null && child.signalCode === null && child.pid) {
      const stopped = new Promise(resolve => child.once('exit', resolve));
      const hardStop = setTimeout(() => child.kill('SIGKILL'), 5000);
      try { child.kill('SIGTERM'); await stopped; } finally { clearTimeout(hardStop); }
    }
    fs.rmSync(testRoot, { recursive: true, force: true });
  }
}
