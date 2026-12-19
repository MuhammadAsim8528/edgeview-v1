import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import os from 'node:os';
import { firefox, webkit } from 'playwright';
import { fileURLToPath } from 'node:url';
import { parseLocalFile } from '../src/local_projection.ts';
import { makeDbfFixture } from '../../server/tests/fixtures/dbf_fixture.ts';
import { xlsxParts, zipParts } from './xlsx_fixture.ts';

import { headersFor } from '../scripts/static-policy.mjs';
import { verifyStaticManifest } from '../scripts/static-distribution.mjs';

const root = fileURLToPath(new URL('../dist/',import.meta.url));
const manifest=verifyStaticManifest(root);
const mount='/release/worksheet/';
const staticPaths=new Map();
for(const prefix of ['/',mount]) {
  staticPaths.set(prefix,'index.html');
  for(const file of manifest.files) staticPaths.set(prefix+file.path,file.path);
  staticPaths.set(prefix+'static-manifest.json','static-manifest.json');
}
const requests = [];
const server = http.createServer(async (req,res) => {
  requests.push({ method:req.method, url:req.url });
  if (req.method !== 'GET' || !staticPaths.has(req.url)) { res.writeHead(404).end(); return; }
  const location=staticPaths.get(req.url);
  try {
    res.writeHead(200,headersFor(location));
    res.end(await fs.readFile(path.join(root,location)));
  } catch { res.writeHead(404).end(); }
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin = 'http://127.0.0.1:'+server.address().port;
const downloadDir = await fs.mkdtemp(path.join(os.tmpdir(),'edgeview-browser-smoke-'));
const engine = process.env.EDGEVIEW_TEST_ENGINE ?? 'webkit';
assert.ok(engine === 'webkit' || engine === 'firefox', 'Expected webkit or firefox');
let browser;
try {
  browser = await (engine === 'webkit' ? webkit : firefox).launch({headless:true,timeout:30000});
  const context = await browser.newContext({acceptDownloads:true});
  const external = [];
  // WebKit's interception can mis-handle local blob reads. Observe actual
  // server traffic instead; the host refuses unlisted paths and CSP stays strict.
  context.on('request',req=>{
    const url=new URL(req.url());
    if(url.origin!==origin) external.push(req.url());
  });
  const page=await context.newPage({viewport:{width:390,height:844}});
  page.setDefaultTimeout(30000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(origin+mount);
  const xlsx = Buffer.from(await zipParts(xlsxParts(),6));
  const xlsxSource=path.join(downloadDir,'synthetic-exact.xlsx'); await fs.writeFile(xlsxSource,xlsx);
  await page.locator('#source').setInputFiles(xlsxSource);
  await page.locator('#source-info').filter({hasText:'First visible worksheet: Visible source'}).waitFor();
  assert.match(await page.locator('#table-provenance').textContent(),/Visible source.*physical row indices.*not recalculated/);
  await page.locator('#column').selectOption('TOT_FC');
  await page.locator('#currency').selectOption('USD');
  await page.locator('#semantics').selectOption('line');
  await page.locator('#confirmed').check();
  await page.locator('#save').click();
  await page.locator('#rows tr').first().locator('td').nth(5).filter({hasText:/^9007199254740993\.000003$/}).waitFor();
  assert.equal(await page.locator('#rows tr').first().locator('td').nth(8).textContent(),'1;4');
  assert.ok(!requests.some(r=>r.url.includes('universal-single-thread-')), 'writer is not loaded on import');
  await page.locator('#country').fill('Kenya');
  assert.equal(await page.locator('#export-xlsx').isDisabled(),true, 'draft filter disables XLSX export');
  await page.locator('#filter').click();
  await page.locator('#counts').filter({hasText:'2 grouped records · 1 amount needs review'}).waitFor();
  const [reviewedXlsx] = await Promise.all([page.waitForEvent('download'),page.locator('#export-xlsx').click()]);
  const reviewedPath=path.join(downloadDir,'reviewed.xlsx'); await reviewedXlsx.saveAs(reviewedPath);
  const reviewed=await parseLocalFile(new File([await fs.readFile(reviewedPath)],'reviewed.xlsx'));
  assert.deepEqual(reviewed.rows.map(row=>row.Country),['Kenya','Kenya']);
  assert.deepEqual(reviewed.rows.map(row=>row['Exact amount (USD)']),['9007199254740993.000003','Needs review']);
  assert.deepEqual(reviewed.rows.map(row=>row['Source row indices (zero-based)']),['1;4','99999']);
  assert.ok(reviewed.rows.every(row=>row['Source worksheet']==='Visible source' && row['Worksheet formula cache provenance'].includes('not recalculated and may be stale')));
  assert.equal(reviewed.sourceInfo.formulas,0);
  await page.locator('#persist-confirm').check();
  await page.locator('#persist').click();
  await page.locator('#workspace-status').filter({hasText:'Local workspace saved on this browser'}).waitFor();
  await page.reload();
  await page.locator('#resume').click();
  await page.locator('#workspace-status').filter({hasText:'Saved workspace resumed with its reviewed mapping'}).waitFor();
  await page.locator('#rows tr').first().locator('td').nth(5).filter({hasText:/^9007199254740993\.000003$/}).waitFor();
  const [savedOriginal]=await Promise.all([page.waitForEvent('download'),page.locator('#saved-original').click()]);
  const savedPath=path.join(downloadDir,'backup.xlsx');await savedOriginal.saveAs(savedPath);
  assert.deepEqual(await fs.readFile(savedPath),xlsx);
  await page.locator('#delete-confirm').check();await page.locator('#delete-workspace').click();
  await page.locator('#workspace-status').filter({hasText:'No saved workspace remains'}).waitFor();
  // The DBF raw-byte parser remains lazy and runs inside the restricted worker.
  await page.locator('#clear').click();
  const dbfBytes=makeDbfFixture();
  assert.ok(!requests.some(r=>r.url.includes('dbf_local-')), 'other formats do not fetch DBF parser');
  const unsupported=path.join(downloadDir,'unknown.nvl');await fs.writeFile(unsupported,dbfBytes);
  await page.locator('#source').setInputFiles(unsupported);
  await page.locator('#status').filter({hasText:'NVL format is not inferred'}).waitFor();
  assert.ok(!requests.some(r=>r.url.includes('dbf_local-')));
  const dbfSource=path.join(downloadDir,'synthetic.dbf'); await fs.writeFile(dbfSource,dbfBytes);
  await page.locator('#source').setInputFiles(dbfSource);
  await page.locator('#source-info').filter({hasText:'5 physical records, 1 deleted record(s) excluded'}).waitFor();
  assert.match(await page.locator('#table-provenance').textContent(),/physical record indices including gaps/);
  assert.match(await page.locator('#source-info').textContent(),/Windows-1252/);
  assert.ok(requests.some(r=>r.url.includes('dbf_local-')), 'DBF worker lazy asset fetched');
  await page.locator('#counts').filter({hasText:'3 grouped records · 3 amounts need review'}).waitFor();
  await page.locator('#column').selectOption('TOT_FC'); await page.locator('#currency').selectOption('USD');
  await page.locator('#semantics').selectOption('line'); await page.locator('#confirmed').check(); await page.locator('#save').click();
  await page.locator('#rows tr').first().locator('td').nth(5).filter({hasText:/^9007199254740993\.11$/}).waitFor();
  await page.locator('#counts').filter({hasText:'3 grouped records · 1 amount needs review'}).waitFor();
  assert.match(await page.locator('#rows').textContent(),/Café €/);
  await page.locator('#rows button[data-evidence="0"]').click();
  await page.locator('#evidence-status').filter({hasText:'Source index 0'}).waitFor();
  assert.ok((await page.locator('#evidence-fields dd').allTextContents()).includes('Café €'));
  await page.locator('#evidence-next-row').click();
  await page.locator('#evidence-status').filter({hasText:'Source index 2'}).waitFor();
  assert.ok((await page.locator('#evidence-fields dd').allTextContents()).includes('0.10'));
  await page.locator('#evidence-close').click();
  await page.locator('#rows button[data-evidence="1"]').click();
  await page.locator('#evidence-status').filter({hasText:'Source index 3'}).waitFor();
  assert.ok((await page.locator('#evidence-fields dd[data-blank="true"]').allTextContents()).includes('(blank)'));
  await page.locator('#evidence-close').click();
  await page.locator('#rows button[data-evidence="2"]').click();
  await page.locator('#evidence-status').filter({hasText:'Source index 4'}).waitFor();
  assert.ok((await page.locator('#evidence-fields dd').allTextContents()).includes('0.00'));
  assert.ok((await page.locator('#evidence-fields dd').allTextContents()).includes('=literal'));
  await page.locator('#evidence-close').click();
  const [dbfCsv]=await Promise.all([page.waitForEvent('download'),page.locator('#export').click()]);
  const dbfCsvPath=path.join(downloadDir,'dbf-grouped.csv');await dbfCsv.saveAs(dbfCsvPath);
  const exported=await fs.readFile(dbfCsvPath,'utf8');
  assert.match(exported,/9007199254740993\.11/);
  assert.match(exported,/Café €/);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
  assert.deepEqual(requests.filter(req=>req.method!=='GET'||!staticPaths.has(req.url)),[]);
  console.log('PASS',engine,browser.version(),'phone layout, XLSX import and exact filtered XLSX export, DBF source evidence and CSV export, no outbound requests or errors.');
} finally {
  if(browser)await browser.close();
  server.close();
  await fs.rm(downloadDir,{recursive:true,force:true});
}
