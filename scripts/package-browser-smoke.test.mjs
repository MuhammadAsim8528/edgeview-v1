import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { unusedTestPort } from './test-server-port.mjs';
import { verifyPackage } from './verify-package.mjs';

// The actual packed build is used. The separate package cold-runtime and
// .bat tests already exercise the clean production-only install and launcher.
const source = process.cwd();
const zip = path.resolve('../../outputs/EdgeView-V1-Windows.zip');
const zipSha256 = crypto.createHash('sha256').update(fs.readFileSync(zip)).digest('hex');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'edgeview-browser-smoke-'));
const installed = path.join(root, 'EdgeView-V1-Windows');
let server, browser, page, phase = 'extract';
let serverTail = '';
let serverError;
const errors = [], httpFailures = [], blocked = [], assetRequests = [], providerActions = [];
try {
  const tar = spawnSync('tar', ['-xf', zip, '-C', root], { encoding: 'utf8', timeout: 120000 });
  assert.equal(tar.status, 0, tar.stderr || tar.error?.message);
  verifyPackage(installed, { rejectUnexpected: true });
  const build = JSON.parse(fs.readFileSync(path.join(installed,'dist/build-info.json'), 'utf8'));
  const viteManifest = JSON.parse(fs.readFileSync(path.join(installed,'dist/.vite/manifest.json'),'utf8'));
  const packageManifest = JSON.parse(fs.readFileSync(path.join(installed,'PACKAGE_MANIFEST.json'),'utf8'));
  const routeAssets = Object.fromEntries(['CountryView','StatsTab','SettingsTabV1'].map(name => {
    const key = 'src/components/' + name + '.tsx';
    const entry = viteManifest[key];
    assert.equal(entry?.isDynamicEntry,true,name + ' must be a lazy route entry');
    assert.ok(viteManifest['index.html'].dynamicImports.includes(key));
    assert.ok(packageManifest.files.some(file=>file.path==='dist/'+entry.file),'lazy route packaged with checksum');
    return [name,'/'+entry.file];
  }));
  const port = await unusedTestPort();
  const base = 'http://127.0.0.1:' + port;
  // No credentials, test-data overrides, custom proxies or inherited NODE_OPTIONS.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(Path|PATHEXT|SystemRoot|WINDIR|ComSpec|SystemDrive|TEMP|TMP|HOME|USERPROFILE|USERNAME|HOMEDRIVE|HOMEPATH|APPDATA|LOCALAPPDATA|ProgramData|ProgramFiles|ProgramW6432)$/i.test(key)));
  Object.assign(env, { HOST: '127.0.0.1', PORT: String(port), NODE_ENV: 'production',
    NODE_PATH: path.join(source, 'node_modules') });
  phase = 'start isolated production package';
  server = spawn(process.execPath, ['dist/server.cjs'], { cwd: installed, env, stdio: ['ignore','pipe','pipe'], windowsHide: true });
  const capture = chunk => { serverTail = (serverTail + chunk.toString()).slice(-10000); };
  server.stdout.on('data', capture); server.stderr.on('data', capture);
  server.once('error', error => { serverError = error; });
  const deadline = Date.now() + 60000;
  let health;
  while (Date.now() < deadline) {
    if (serverError) throw serverError;
    assert.equal(server.exitCode, null, 'server exited before startup');
    let response;
    try { response = await fetch(base + '/api/health', { signal: AbortSignal.timeout(2000) }); } catch {}
    if (response?.ok) { health = await response.json(); break; }
    await delay(250);
  }
  assert.equal(health?.app?.pid, server.pid, 'health belongs to a different process or startup failed');
  assert.equal(fs.realpathSync(health.app.project_root), fs.realpathSync(installed));
  assert.equal(health.app.runtime_mode, 'production');
  assert.equal(health.app.build?.buildId, build.buildId);
  assert.equal(health.database?.status, 'ok');
  for (const provider of Object.values(health.providers)) assert.equal(provider.configured, false);
  assert.deepEqual(await (await fetch(base + '/api/files', { signal: AbortSignal.timeout(5000) })).json(), []);

  phase = 'launch headless browser';
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true, serviceWorkers: 'block' });
  await context.route('**/*', route => {
    const url = route.request().url();
    if (url.startsWith(base + '/') || url.startsWith('data:') || url.startsWith('blob:')) return route.continue();
    blocked.push(new URL(url).origin); return route.abort();
  });
  page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('request',request => {
    const url=new URL(request.url());
    if (url.origin !== base) return;
    if (url.pathname.startsWith('/assets/')) assetRequests.push(url.pathname);
    if (request.method() !== 'GET' && /^\/api\/(?:settings\/test|enrich|jobs(?:\/|$))/.test(url.pathname)) providerActions.push(url.pathname);
  });
  page.on('pageerror', error => errors.push('uncaught: ' + error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push('console: ' + message.text()); });
  page.on('response', response => {
    if (response.status() >= 400 && response.url().startsWith(base + '/')) httpFailures.push(response.status() + ' ' + response.url().slice(base.length));
  });
  page.on('requestfailed', request => {
    if (request.url().startsWith(base + '/') && request.failure()?.errorText !== 'net::ERR_ABORTED')
      httpFailures.push(request.failure()?.errorText + ' ' + request.url().slice(base.length));
  });
  const visible = locator => locator.waitFor({ state: 'visible' });
  const present = locator => locator.waitFor({ state: 'attached' });
  const panel = () => page.getByRole('region', { name: 'Dataset amount mapping' });
  async function visibleInViewport(locator) {
    await locator.scrollIntoViewIfNeeded();
    const bounds = await locator.boundingBox();
    const viewport = page.viewportSize();
    assert.ok(bounds && bounds.x >= -1 && bounds.y >= -1 && bounds.x + bounds.width <= viewport.width + 1
      && bounds.y + bounds.height <= viewport.height + 1, 'control is clipped by viewport: ' + JSON.stringify(bounds));
  }
  phase = 'desktop empty start';
  await page.goto(base, { waitUntil: 'domcontentloaded' });
  await visible(page.getByText('No File Loaded in File Viewer', { exact: true }));
  await present(page.locator('#file-upload-input'));
  await visibleInViewport(page.locator('#toggle-sidebar-btn'));
  assert.ok(Object.values(routeAssets).every(asset=>!assetRequests.includes(asset)), 'default Files start must not fetch lazy routes');

  phase = 'synthetic upload and source review';
  const longFilename = 'edgeview-browser-qa-' + 'MonthlyTradeRecords'.repeat(5) + '.csv';
  await page.locator('#file-upload-input').setInputFiles({ name: longFilename, mimeType: 'text/csv',
    buffer: Buffer.from('Date,Importer,Exporter,Country,Item,Invoice_No,TOT_FC\n' +
      '2026-01-01,QA Alpha,QA Supplier,Niger,QA Product One,QA-01,100.000001\n' +
      '2026-01-01,QA Alpha,QA Supplier,Niger,QA Product Two,QA-01,100.000002\n' +
      '2026-01-01,QA Alpha,QA Supplier,Nigeria,QA Product Three,QA-01,300\n') });
  await visible(panel());
  await panel().getByRole('button',{ name: 'Review amounts' }).click();
  await panel().getByLabel('Original amount column').selectOption('TOT_FC');
  await panel().getByLabel('Currency of this column').selectOption('USD');
  await panel().getByLabel('Meaning of the amount').selectOption('line');
  const save = panel().getByRole('button',{ name: 'Save reviewed mapping' });
  assert.equal(await save.isEnabled(), false, 'unconfirmed mapping must not save');
  await panel().getByRole('checkbox').check();
  await save.click();
  await visible(panel().getByText('Reviewed mapping saved.', { exact: false }));
  const groupedRow = page.locator('tr').filter({ hasText: 'QA Product One' }).filter({ hasText: 'QA Product Two' });
  await visible(groupedRow.getByText('200.000003', { exact: true }));
  assert.equal(await groupedRow.count(), 1);
  await visible(groupedRow.getByText('2 items grouped (identified)', { exact: true }));

  phase = 'pending search cannot export previous scope';
  const keyword=page.getByRole('textbox',{name:'Global keyword search'});
  const filteredExport=page.locator('#export-filtered-btn');
  // Pause virtual time so the debounce cannot race the draft assertions.
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now()+1500));
  await keyword.fill('QA Product Three');
  assert.equal(await filteredExport.isEnabled(),false,'draft search must immediately block export');
  await visible(page.locator('#search-apply-status').filter({hasText:'Applying search'}));
  await keyword.fill('QA Product One');
  assert.equal(await filteredExport.isEnabled(),false,'rapid search changes cannot export old scope');
  await page.clock.resume();
  await page.locator('tr').filter({hasText:'QA Product Three'}).waitFor({state:'hidden'});
  await visible(groupedRow);
  await filteredExport.click();
  const filteredDownload=page.waitForEvent('download',{timeout:30000});
  await page.getByRole('button',{name:'Proceed / Export',exact:true}).click();
  const filteredCsv=fs.readFileSync(await (await filteredDownload).path(),'utf8');
  assert.match(filteredCsv,/QA Product One/);
  assert.doesNotMatch(filteredCsv,/QA Product Three/);
  await page.getByRole('button',{name:'Close export dialog'}).waitFor({state:'hidden'});
  await page.clock.pauseAt(new Date(Date.now()+1500));
  await keyword.fill('QA Product Three');
  assert.equal(await filteredExport.isEnabled(),false);
  await page.getByRole('button',{name:'Clear keyword search'}).click();
  assert.equal(await keyword.inputValue(),'');
  assert.equal(await filteredExport.isEnabled(),false,'clear is also an unapplied search change');
  await page.clock.resume();
  await visible(page.locator('tr').filter({hasText:'QA Product Three'}));
  assert.equal(await filteredExport.isEnabled(),true,'current cleared view can export');

  phase = 'country-scoped Stats and real CSV download';
  await page.locator('#nav-tab-stats').click();
  const country = page.locator('select').filter({ has: page.locator('option[value="Niger"]') });
  await country.selectOption('Niger');
  const importer = page.locator('select').filter({ has: page.locator('option[value="QA Alpha"]') });
  await importer.selectOption('QA Alpha');
  await visible(page.getByText('Stats for: QA Alpha',{ exact: true }));
  assert.ok(assetRequests.includes(routeAssets.StatsTab),'Stats route loaded only when selected');
  const exactAmount = page.locator('[title="$200.000003"]').first();
  await visible(exactAmount);
  await page.getByRole('button',{ name: 'Export Selected Scope & Invoices' }).click();
  const proceed = page.getByRole('button',{ name: 'Proceed / Export', exact: true });
  await visible(proceed);
  const downloaded = page.waitForEvent('download', { timeout: 30000 });
  await proceed.click();
  const download = await downloaded;
  assert.match(download.suggestedFilename(), /\.csv$/i);
  const csv = fs.readFileSync(await download.path(), 'utf8');
  assert.match(csv, /"QA-01"/);
  assert.match(csv, /"QA Product One, QA Product Two"/);
  assert.match(csv, /"200\.000003"/);
  assert.doesNotMatch(csv, /Nigeria|QA Product Three/);
  await proceed.waitFor({ state: 'hidden' });

  phase = 'lazy Country loading fallback and unchanged Settings workspace';
  assert.ok(!assetRequests.includes(routeAssets.CountryView) && !assetRequests.includes(routeAssets.SettingsTabV1));
  let releaseCountry;
  const countryReady = new Promise(resolve => { releaseCountry=resolve; });
  const countryAsset = base + routeAssets.CountryView;
  await page.route(countryAsset, async route => { await countryReady; await route.continue(); });
  await page.evaluate(() => localStorage.setItem('edgeview_scroll_country','100'));
  try {
    await page.locator('#nav-tab-country').click();
    await visible(page.getByRole('status').filter({hasText:'Loading workspace view'}));
    assert.equal(await page.evaluate(()=>localStorage.getItem('edgeview_scroll_country')),'100','placeholder cannot erase saved scroll');
  } finally { releaseCountry(); }
  await visible(page.getByText('Country Trade Analytics',{exact:true}));
  await page.unroute(countryAsset);
  assert.ok(assetRequests.includes(routeAssets.CountryView));
  await page.locator('#nav-tab-settings').click();
  await visible(page.getByRole('heading',{name:'EdgeView V1 status'}));
  await visible(page.getByRole('heading',{name:'V1 provider configuration'}));
  await visible(page.getByRole('button',{name:'Save configuration'})); // wait for local settings load, no action
  assert.ok(assetRequests.includes(routeAssets.SettingsTabV1));
  const settingsMain=page.locator('main');
  assert.ok(await settingsMain.evaluate(el=>el.scrollHeight-el.clientHeight>=100),'Settings is scrollable');
  await settingsMain.evaluate(el=>{el.scrollTop=100;});
  await page.waitForFunction(()=>localStorage.getItem('edgeview_scroll_settings')==='100');
  await page.locator('#nav-tab-files').click();
  await visible(panel());
  await page.locator('#nav-tab-settings').click();
  await visible(page.getByRole('heading',{name:'V1 provider configuration'}));
  await page.waitForFunction(()=>document.querySelector('main').scrollTop===100);
  await page.locator('#nav-tab-files').click();
  await visible(panel());
  // Resume a saved nondefault route in a fresh page, still using the exact
  // packaged lazy asset and its section error boundary.
  await page.evaluate(()=>localStorage.setItem('edgeview_activeTab','settings'));
  await page.reload({waitUntil:'domcontentloaded'});
  await visible(page.getByRole('heading',{name:'V1 provider configuration'}));
  await page.locator('#nav-tab-files').click();
  await visible(panel());

  phase = 'narrow workspace sanity';
  await page.setViewportSize({ width: 390, height: 844 });
  await visibleInViewport(page.locator('#toggle-sidebar-btn'));
  // Existing UI uses a collapsible navigation rail; collapse it on small viewports.
  const toggle = page.locator('#toggle-sidebar-btn');
  await toggle.click();
  const rail = page.locator('#edgeview-sidebar');
  await page.waitForFunction(() =>
    document.querySelector('#edgeview-sidebar').getBoundingClientRect().width <= 65);
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
  const railToggle = rail.getByRole('button', { name: 'Expand Sidebar' });
  const railBox = await rail.boundingBox();
  const arrowBox = await railToggle.boundingBox();
  assert.ok(arrowBox.x >= railBox.x && arrowBox.x + arrowBox.width <= railBox.x + railBox.width,
    'collapsed rail toggle must not overlap the main workspace');
  await page.locator('#nav-tab-files').click();
  const headerTitle = page.locator('header h2');
  await visible(headerTitle);
  assert.equal(await headerTitle.getAttribute('title'), longFilename);
  const titleMetrics = await headerTitle.evaluate(el => ({
    clientWidth: el.clientWidth, scrollWidth: el.scrollWidth, right: el.getBoundingClientRect().right,
    overflow: getComputedStyle(el).textOverflow
  }));
  assert.ok(titleMetrics.right <= 390 && titleMetrics.scrollWidth > titleMetrics.clientWidth
    && titleMetrics.overflow === 'ellipsis', 'long filename must truncate inside the viewport');
  await panel().getByRole('button',{ name: 'Change mapping' }).click();
  await visibleInViewport(panel().getByLabel('Original amount column'));
  await visibleInViewport(panel().getByLabel('Currency of this column'));
  await visibleInViewport(panel().getByLabel('Meaning of the amount'));
  assert.equal(await panel().getByRole('button',{ name: 'Save reviewed mapping' }).isEnabled(), false);
  const headerY = (await page.locator('header').boundingBox()).y;
  const railY = (await rail.boundingBox()).y;
  const navScroll = await rail.locator('nav').evaluate(el => el.scrollTop);
  const main = page.locator('main');
  await main.evaluate(el => { el.scrollTop = el.scrollHeight; });
  assert.ok(await main.evaluate(el => el.scrollTop) > 0, 'main view should scroll independently at narrow width');
  assert.equal((await page.locator('header').boundingBox()).y, headerY);
  assert.equal((await rail.boundingBox()).y, railY);
  assert.equal(await rail.locator('nav').evaluate(el => el.scrollTop), navScroll);
  await page.getByRole('button',{ name: 'Close review' }).click();

  phase = 'fresh narrow start defaults to rail';
  await page.evaluate(() => localStorage.setItem('edgeview_sidebarOpen', 'true'));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() =>
    document.querySelector('#edgeview-sidebar')?.getBoundingClientRect().width <= 65);
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
  await visible(panel());
  await visibleInViewport(toggle);

  assert.deepEqual(errors, [], 'uncaught browser errors');
  assert.deepEqual(httpFailures, [], 'local HTTP failures');
  assert.deepEqual(blocked, [], 'unexpected non-loopback requests were blocked');
  assert.deepEqual(providerActions, [], 'lazy local views must not start provider actions');
  console.log(JSON.stringify({ passed: true, zipSha256, buildId: build.buildId,
    browser: browser.version(), platform: process.platform,
    evidence: 'Fresh production package; desktop empty start; real upload; confirmed source mapping; exact grouped row, draft search protection and immutable filtered CSV, selected country Stats and browser CSV with original invoice; narrow default rail, contained toggle, truncated long filename, independently scrolling main view, lazy route admission in the package manifest, Files-only initial load, delayed Country fallback preserving saved scroll, Settings scroll restore and saved-tab reload; no browser errors or provider actions. Uses preinstalled checkout dependencies; separate cold package tests prove clean locked install.' }));
} catch (error) {
  console.error('Failed stage: ' + phase);
  console.error('Browser diagnostics', JSON.stringify({ errors, httpFailures, blocked }));
  console.error('Server diagnostic tail:\n' + serverTail);
  if (page) console.error('Page text (synthetic data only): ' + (await page.locator('body').innerText({ timeout: 3000 }).catch(()=>'unavailable')).slice(-4000));
  throw error;
} finally {
  if (browser) await browser.close();
  if (server && server.exitCode === null && server.signalCode === null && !serverError) {
    const stopped = new Promise(resolve => server.once('exit', resolve));
    server.kill('SIGTERM');
    const ended = await Promise.race([stopped.then(()=>true), delay(10000, false)]);
    if (!ended) { server.kill('SIGKILL'); await stopped; }
  }
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
