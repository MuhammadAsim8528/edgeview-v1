import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import os from 'node:os';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { parseLocalFile } from '../src/local_projection.ts';
import { makeDbfFixture } from '../../server/tests/fixtures/dbf_fixture.ts';
import { DOC_REL, normalWorksheet, xlsxParts, zipParts } from './xlsx_fixture.ts';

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
let browser;
try {
  browser = await chromium.launch({ headless:true, executablePath: process.env.CHROMIUM_PATH || undefined });
  const context = await browser.newContext({acceptDownloads:true});
  const external = [], unexpected = [];
  await context.route('**/*',route=>{
    const url = new URL(route.request().url());
    if(url.origin !== origin) { external.push(url.origin); return route.abort(); }
    if(route.request().method() !== 'GET' || !staticPaths.has(url.pathname) || url.search) {
      unexpected.push({method:route.request().method(),path:url.pathname}); return route.abort();
    }
    return route.continue();
  });
  const errors=[], headerFailures=[], headerChecks=[];
  const observed=new Set();
  context.on('response',response=>{
    const url=new URL(response.url()), relative=staticPaths.get(url.pathname);
    if(url.origin!==origin || !relative) return;
    observed.add(url.pathname);
    headerChecks.push((async()=>{
      try {
        const actual=await response.allHeaders();
        for(const [name,value] of Object.entries(headersFor(relative))) {
          if(actual[name.toLowerCase()]!==value) headerFailures.push({path:url.pathname,name,actual:actual[name.toLowerCase()]});
        }
        if(response.status()!==200) headerFailures.push({path:url.pathname,status:response.status()});
      } catch(error) { headerFailures.push({path:url.pathname,error:String(error)}); }
    })());
  });
  // Root and nested mount load the same artifact without a host-specific build.
  const rootPage=await context.newPage();
  rootPage.on('pageerror',error=>errors.push(error.message));
  await rootPage.goto(origin+'/',{waitUntil:'networkidle'});
  await rootPage.locator('#source').waitFor({state:'attached'});
  assert.ok(observed.has('/'),'root document loaded');
  assert.ok([...observed].some(url=>url.startsWith('/assets/index-')&&url.endsWith('.js')),'root JavaScript entry loaded');
  await rootPage.close();

  const page=await context.newPage();
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(origin+mount,{waitUntil:'networkidle'});
  assert.equal(new URL(page.url()).pathname,mount);
  await page.getByRole('region',{name:'Grouped worksheet records'}).waitFor();
  assert.equal(await page.locator('#worksheet-scroll').getAttribute('tabindex'),'0');
  assert.equal(await page.locator('#worksheet-scroll table th[scope="col"]').count(),10);
  assert.match(await page.locator('#view-status').textContent(),/Open a local file/);
  assert.equal(await page.locator('#page').textContent(),'No pages');
  assert.ok(!(await page.evaluate(async()=>await indexedDB.databases())).some(db=>db.name==='edgeview-local-workspace'), 'no workspace database is opened by default');
  async function diagnosticReport() {
    const [reportDownload]=await Promise.all([page.waitForEvent('download'),page.locator('#download-diagnostics').click()]);
    assert.equal(reportDownload.suggestedFilename(),'edgeview-local-diagnostics.json');
    const reportText=await fs.readFile(await reportDownload.path(),'utf8');
    const report=JSON.parse(reportText);
    assert.deepEqual(Object.keys(report).sort(),['app','appVersion','capabilities','capabilityChecks','operations','schema','semantics'].sort());
    assert.deepEqual(Object.keys(report.operations).sort(),['import','reviewedMapping','groupedExport','savedCopy'].sort());
    assert.deepEqual(Object.keys(report.capabilities).sort(),['fileBlobApi','workerApi','textDecoderApi','indexedDbApi','secureContext','secureCryptoDigestApi','rawDeflateConstructor'].sort());
    assert.ok(Object.values(report.capabilities).every(value=>['present','absent','unknown'].includes(value)));
    for(const result of Object.values(report.operations)) {
      assert.deepEqual(Object.keys(result).sort(),['duration','status']);
      assert.ok(result.duration===null || ['under-100ms','100ms-to-under-1s','1s-to-under-10s','10s-or-more','unavailable'].includes(result.duration));
    }
    assert.doesNotMatch(reportText,/synthetic\.csv|TOT_FC|Kenya|Uganda|Buyer|Seller|Shipment ID|Synthetic quota|SECRET-|userAgent|timestamp|sha256|sourceRows/i);
    assert.match(report.capabilityChecks,/Not a readiness/);
    assert.match(report.semantics,/not a saved download/);
    return report;
  }
  const emptyDiagnostics=await diagnosticReport();
  for(const operation of Object.values(emptyDiagnostics.operations)) assert.deepEqual(operation,{status:'not-run',duration:null});
  // API inspection distinguishes an inaccessible getter from an absent API,
  // does not open IndexedDB or query its availability by writing test data.
  await page.evaluate(()=>{window.fixtureIdbDescriptor=Object.getOwnPropertyDescriptor(globalThis,'indexedDB');Object.defineProperty(globalThis,'indexedDB',{configurable:true,get(){throw new Error('SECRET-GETTER');}});});
  try { assert.equal((await diagnosticReport()).capabilities.indexedDbApi,'unknown'); }
  finally { await page.evaluate(()=>{Object.defineProperty(globalThis,'indexedDB',window.fixtureIdbDescriptor);delete window.fixtureIdbDescriptor;}); }
  assert.ok(!(await page.evaluate(async()=>await indexedDB.databases())).some(db=>db.name==='edgeview-local-workspace'),'diagnostics must not open workspace storage');
  const source = Buffer.from('Shipment ID,Date,Country,Importer,Exporter,Item,TOT_FC\r\nS1,2026-09-01,Kenya,Buyer,Seller,A,100\r\nS1,2026-09-01,Kenya,Buyer,Seller,B,100\r\nS1,2026-09-01,Uganda,Buyer,Seller,C,25\r\n');
  await page.locator('#source').setInputFiles({name:'synthetic.csv',mimeType:'text/csv',buffer:source});
  await page.locator('#counts').filter({hasText:'2 grouped records · 2 amounts need review'}).waitFor();
  assert.equal(await page.locator('#rows tr').count(),2);
  assert.match(await page.locator('#view-summary').textContent(),/3 distinct source rows.*2 unresolved groups.*No known USD subtotal/);
  assert.match(await page.locator('#source-name').textContent(),/synthetic\.csv/);
  assert.match(await page.locator('#table-provenance').textContent(),/Zero-based parsed record indices/);
  assert.equal(await page.locator('#evidence-panel').isVisible(),false);
  await page.locator('#rows button[data-evidence="0"]').focus();
  await page.keyboard.press('Enter');
  await page.locator('#evidence-status').filter({hasText:'Source index 0'}).waitFor();
  assert.equal(await page.evaluate(()=>document.activeElement?.id),'evidence-heading');
  assert.ok((await page.locator('#evidence-fields dd').allTextContents()).includes('A'));
  assert.ok(!(await page.locator('#evidence-fields dd').allTextContents()).includes('C'));
  await page.locator('#evidence-next-row').click();
  await page.locator('#evidence-status').filter({hasText:'Source index 1'}).waitFor();
  assert.ok((await page.locator('#evidence-fields dd').allTextContents()).includes('B'));
  await page.locator('#evidence-close').click();
  assert.equal(await page.locator('#evidence-panel').isVisible(),false);
  assert.equal(await page.locator('#evidence-fields dd').count(),0);
  assert.equal(await page.evaluate(()=>document.activeElement?.getAttribute('data-evidence')),'0');
  await page.locator('#rows button[data-evidence="0"]').click();
  await page.locator('#evidence-status').filter({hasText:'Source index 0'}).waitFor();
  await page.locator('#column').selectOption('TOT_FC');
  assert.equal(await page.locator('#evidence-panel').isVisible(),false);
  assert.equal(await page.locator('#rows button[data-evidence="0"]').isDisabled(),true);
  await page.locator('#currency').selectOption('USD');
  await page.locator('#semantics').selectOption('line');
  await page.locator('#confirmed').check();
  // Synthetic synchronous message failure is classified generically without
  // retaining the injected raw exception. The same action can be retried.
  await page.evaluate(()=>{window.fixturePost=Worker.prototype.postMessage;Worker.prototype.postMessage=function(){throw new Error('SECRET-MAPPING');};});
  try {
    await page.locator('#save').click();
    await page.locator('#status').filter({hasText:'Local worker request could not be sent'}).waitFor();
    assert.equal((await diagnosticReport()).operations.reviewedMapping.status,'worker-error');
  } finally { await page.evaluate(()=>{Worker.prototype.postMessage=window.fixturePost;delete window.fixturePost;}); }
  await page.locator('#save').focus(); await page.keyboard.press('Enter');
  await page.locator('#counts').filter({hasText:'2 grouped records · 0 amounts need review'}).waitFor();
  assert.equal(await page.evaluate(()=>document.activeElement?.id),'save','keyboard focus survives chained mapping and view updates');
  assert.equal(await page.locator('#rows tr').first().locator('td').nth(5).textContent(),'200');
  assert.match(await page.locator('#view-summary').textContent(),/Known USD subtotal: 225 /);
  await page.locator('#country-breakdown summary').click();
  assert.deepEqual(await page.locator('#country-buckets tr').first().locator('td').allTextContents(),['Kenya','1','2','1','0','200','All group amounts resolved']);
  assert.deepEqual(await page.locator('#country-buckets tr').last().locator('td').allTextContents(),['Uganda','1','1','1','0','25','All group amounts resolved']);
  await page.locator('#semantics').selectOption('repeated-header');
  await page.locator('#confirmed').check();
  await page.locator('#save').click();
  await page.locator('#rows tr').first().locator('td').nth(5).filter({hasText:/^100$/}).waitFor();
  await page.locator('#country').fill('Kenya');
  assert.equal(await page.locator('#export').isDisabled(),true,'draft filters cannot export stale scope');
  assert.match(await page.locator('#view-status').textContent(),/Draft filters not applied/);
  await page.locator('#filter').click();
  await page.locator('#counts').filter({hasText:'1 grouped record · 0 amounts need review'}).waitFor();
  await page.evaluate(()=>{window.fixturePost=Worker.prototype.postMessage;Worker.prototype.postMessage=function(){throw new Error('SECRET-EXPORT');};});
  try {
    await page.locator('#export').click();
    await page.locator('#status').filter({hasText:'Local worker request could not be sent'}).waitFor();
    assert.equal((await diagnosticReport()).operations.groupedExport.status,'worker-error');
  } finally { await page.evaluate(()=>{Worker.prototype.postMessage=window.fixturePost;delete window.fixturePost;}); }
  const [grouped] = await Promise.all([page.waitForEvent('download'),page.locator('#export').click()]);
  const groupedPath = path.join(downloadDir,'grouped.csv'); await grouped.saveAs(groupedPath);
  const groupedCsv = await fs.readFile(groupedPath,'utf8');
  assert.match(await page.locator('#view-summary').textContent(),/1 group.*2 distinct source rows.*Known USD subtotal: 100 /);
  assert.equal(await page.locator('#country-buckets tr').count(),1);
  assert.deepEqual(await page.locator('#country-buckets tr').first().locator('td').allTextContents(),['Kenya','1','2','1','0','100','All group amounts resolved']);
  assert.ok(groupedCsv.includes('"Kenya"') && groupedCsv.includes('"100"') && !groupedCsv.includes('Uganda'));
  const [original] = await Promise.all([page.waitForEvent('download'),page.locator('#original').click()]);
  const originalPath = path.join(downloadDir,'original.csv'); await original.saveAs(originalPath);
  assert.deepEqual(await fs.readFile(originalPath),source,'original bytes are unchanged');
  assert.ok(!(await page.evaluate(async()=>await indexedDB.databases())).some(db=>db.name==='edgeview-local-workspace'), 'import, mapping and downloads must remain session-only before opt-in');
  assert.equal(await page.locator('#persist').isDisabled(),true);
  await page.locator('#persist-confirm').check();
  await page.locator('#persist').click();
  await page.locator('#workspace-status').filter({hasText:'Local workspace saved on this browser'}).waitFor();

  const successfulDiagnostics=await diagnosticReport();
  for(const operation of Object.values(successfulDiagnostics.operations)) assert.equal(operation.status,'completed');
  await page.locator('#clear-diagnostics').click();
  assert.deepEqual((await diagnosticReport()).operations,emptyDiagnostics.operations);
  assert.equal(await page.locator('#rows tr').count(),1,'diagnostic reset leaves applied dataset intact');
  // A new page must not automatically expose saved content. Explicit resume
  // reparses original bytes and reapplies only the committed reviewed mapping.
  await page.reload({waitUntil:'networkidle'});
  assert.deepEqual((await diagnosticReport()).operations,emptyDiagnostics.operations,'reload starts with no diagnostic history');
  assert.equal(await page.locator('#rows tr').count(),0);
  assert.equal(await page.locator('#original').isDisabled(),true);
  await page.locator('#resume').click();
  await page.locator('#workspace-status').filter({hasText:'Saved workspace resumed with its reviewed mapping'}).waitFor();
  await page.locator('#counts').filter({hasText:'2 grouped records · 0 amounts need review'}).waitFor();
  assert.equal(await page.locator('#rows tr').first().locator('td').nth(5).textContent(),'100');
  assert.equal(await page.locator('#semantics').inputValue(),'repeated-header');
  assert.equal(await page.locator('#country').inputValue(),'','filters are not persisted');
  const [backup] = await Promise.all([page.waitForEvent('download'),page.locator('#saved-original').click()]);
  const backupPath = path.join(downloadDir,'saved-original.csv'); await backup.saveAs(backupPath);
  assert.deepEqual(await fs.readFile(backupPath),source);
  const [metadata] = await Promise.all([page.waitForEvent('download'),page.locator('#saved-mapping').click()]);
  const metadataPath = path.join(downloadDir,'saved-mapping.json'); await metadata.saveAs(metadataPath);
  const metadataJson = JSON.parse(await fs.readFile(metadataPath,'utf8'));
  assert.deepEqual(metadataJson.mapping,{column:'TOT_FC',currency:'USD',semantics:'repeated-header',reviewed:true});
  assert.equal(metadataJson.bytes,source.length);
  assert.equal(metadataJson.schema,2);
  assert.match(metadataJson.sha256,/^[a-f0-9]{64}$/);
  assert.equal(metadataJson.format,'csv');
  const [currentMetadata] = await Promise.all([page.waitForEvent('download'),page.locator('#current-mapping').click()]);
  const currentMetadataPath=path.join(downloadDir,'current-mapping.json'); await currentMetadata.saveAs(currentMetadataPath);
  assert.equal(JSON.parse(await fs.readFile(currentMetadataPath,'utf8')).sha256,metadataJson.sha256);
  // Simulate a recovered original with a different filename and no live mapping.
  await page.locator('#clear').click();
  const mismatch=Buffer.from(source.toString().replace(',100',',900'));
  assert.equal(mismatch.length,source.length);
  await page.locator('#source').setInputFiles({name:'changed.csv',mimeType:'text/csv',buffer:mismatch});
  await page.locator('#counts').filter({hasText:'2 grouped records · 2 amounts need review'}).waitFor();
  await page.locator('#recover-mapping').setInputFiles(metadataPath);
  await page.locator('#recovery-status').filter({hasText:'does not match'}).waitFor();
  assert.equal(await page.locator('#confirmed').isChecked(),false);
  assert.equal(await page.locator('#column').inputValue(),'');
  await page.locator('#clear').click();
  await page.locator('#source').setInputFiles({name:'restored-original.csv',mimeType:'text/csv',buffer:source});
  await page.locator('#counts').filter({hasText:'2 grouped records · 2 amounts need review'}).waitFor();
  await page.locator('#recover-mapping').setInputFiles({name:'legacy.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({...metadataJson,schema:1}))});
  await page.locator('#recovery-status').filter({hasText:'Legacy mapping'}).waitFor();
  await page.locator('#recover-mapping').setInputFiles({name:'oversized.json',mimeType:'application/json',buffer:Buffer.alloc(16385,32)});
  await page.locator('#recovery-status').filter({hasText:'at most 16 KiB'}).waitFor();
  await page.locator('#recover-mapping').setInputFiles(metadataPath);
  await page.locator('#recovery-status').filter({hasText:'No mapping has been applied or saved'}).waitFor();
  assert.equal(await page.locator('#column').inputValue(),'TOT_FC');
  assert.equal(await page.locator('#semantics').inputValue(),'repeated-header');
  assert.equal(await page.locator('#confirmed').isChecked(),false);
  assert.equal(await page.locator('#save').isDisabled(),true);
  assert.equal(await page.locator('#export').isDisabled(),true);
  await page.locator('#counts').filter({hasText:'2 grouped records · 2 amounts need review'}).waitFor();
  await page.locator('#confirmed').check(); await page.locator('#save').click();
  await page.locator('#counts').filter({hasText:'2 grouped records · 0 amounts need review'}).waitFor();
  assert.equal(await page.locator('#rows tr').first().locator('td').nth(5).textContent(),'100');
  // Cancellation before an async metadata read finishes cannot revive the tab.
  await page.evaluate(json=>{
    const input=document.getElementById('recover-mapping');
    const transfer=new DataTransfer(); transfer.items.add(new File([JSON.stringify(json)],'cancel.json',{type:'application/json'}));
    input.files=transfer.files; input.dispatchEvent(new Event('change',{bubbles:true}));
    document.getElementById('clear').click();
  },metadataJson);
  await page.waitForTimeout(200);
  assert.equal(await page.locator('#rows tr').count(),0);
  assert.equal(await page.locator('#column').inputValue(),'');
  assert.equal(await page.locator('#recover-mapping').isDisabled(),true);

  // An async IndexedDB read canceled in the same event-loop turn must never
  // populate the cleared tab, even when the read itself completes later.
  await page.locator('#clear').click();
  await page.evaluate(()=>{
    document.getElementById('resume').click();
    document.getElementById('clear').click();
  });
  await page.waitForTimeout(200);
  assert.equal(await page.locator('#rows tr').count(),0);
  assert.equal(await page.locator('#original').isDisabled(),true);
  await page.locator('#resume').click();
  await page.locator('#counts').filter({hasText:'2 grouped records · 0 amounts need review'}).waitFor();

  // Inject only synthetic browser storage failures; committed snapshot survives.
  await page.evaluate(()=>{
    window.fixturePut = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function(){throw new DOMException('Synthetic quota','QuotaExceededError');};
  });
  await page.locator('#semantics').selectOption('line');
  assert.equal(await page.locator('#persist').isDisabled(),true,'draft mapping cannot be persisted');
  await page.locator('#confirmed').check();
  await page.locator('#save').click();
  await page.locator('#rows tr').first().locator('td').nth(5).filter({hasText:/^200$/}).waitFor();
  await page.locator('#persist-confirm').check();
  await page.locator('#persist').click();
  await page.locator('#workspace-status').filter({hasText:'quota was exceeded'}).waitFor();
  assert.equal((await diagnosticReport()).operations.savedCopy.status,'storage-failed');
  await page.evaluate(()=>{IDBObjectStore.prototype.put=window.fixturePut;delete window.fixturePut;});
  await page.locator('#resume').click();
  await page.locator('#rows tr').first().locator('td').nth(5).filter({hasText:/^100$/}).waitFor();

  // Corrupt synthetic metadata in native IndexedDB; resume must fail closed
  // without silently remapping or deleting the original backup.
  await page.locator('#clear').click();
  await page.evaluate(async()=>{
    const request=indexedDB.open('edgeview-local-workspace',1);
    const db=await new Promise((resolve,reject)=>{request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
    const tx=db.transaction('workspaces','readwrite');
    const store=tx.objectStore('workspaces');
    const get=store.get('current');
    get.onsuccess=()=>{const record=get.result; record.mapping.currency='EUR'; store.put(record,'current');};
    await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);});
    db.close();
  });
  await page.locator('#resume').click();
  await page.locator('#workspace-status').filter({hasText:'mapping is invalid'}).waitFor();
  assert.equal(await page.locator('#rows tr').count(),0);
  const [recovery] = await Promise.all([page.waitForEvent('download'),page.locator('#saved-original').click()]);
  const recoveryPath=path.join(downloadDir,'recovery.csv');await recovery.saveAs(recoveryPath);
  assert.deepEqual(await fs.readFile(recoveryPath),source);
  assert.equal(await page.locator('#delete-workspace').isDisabled(),true);
  await page.locator('#delete-confirm').check();
  await page.locator('#delete-workspace').click();
  await page.locator('#workspace-status').filter({hasText:'No saved workspace remains'}).waitFor();
  await page.reload({waitUntil:'networkidle'});
  await page.locator('#resume').click();
  await page.locator('#workspace-status').filter({hasText:'No saved local workspace exists'}).waitFor();
  assert.equal((await diagnosticReport()).operations.savedCopy.status,'no-saved-copy');
  assert.equal(await page.locator('#rows tr').count(),0);

  const blocked = await page.evaluate(async ()=>{try{await fetch('/synthetic-csp-check');return false;}catch{return true;}});
  assert.ok(blocked,'CSP connect-src none blocks fetch');
  await page.locator('#clear').click();
  await page.locator('#status').filter({hasText:'Local session cleared'}).waitFor();
  assert.equal(await page.locator('#rows tr').count(),0);
  assert.equal(await page.locator('#original').isDisabled(),true);
  await page.locator('#source').setInputFiles({name:'oversized.csv',mimeType:'text/csv',buffer:Buffer.alloc(10*1024*1024+1,0x31)});
  await page.locator('#status').filter({hasText:'10 MiB local limit'}).waitFor();
  assert.equal((await diagnosticReport()).operations.import.status,'input-limit');
  assert.equal(await page.locator('#export').isDisabled(),true);
  await page.locator('#source').setInputFiles({name:'malformed.csv',mimeType:'text/csv',buffer:Buffer.from('A,B\n1\n')});
  await page.locator('#status').filter({hasText:'Row width differs'}).waitFor();
  assert.equal((await diagnosticReport()).operations.import.status,'processing-failed');
  await page.evaluate(()=>{window.fixtureWorker=window.Worker;window.Worker=class{constructor(){throw new Error('SECRET-WORKER');}};});
  try {
    await page.locator('#source').setInputFiles({name:'SECRET-LOCAL.csv',mimeType:'text/csv',buffer:Buffer.from('Date,Country\n2026-09-01,Example')});
    await page.locator('#status').filter({hasText:'Local worker could not start'}).waitFor();
    assert.equal((await diagnosticReport()).operations.import.status,'worker-error');
  } finally { await page.evaluate(()=>{window.Worker=window.fixtureWorker;delete window.fixtureWorker;}); }
  assert.equal(await page.locator('#status').getAttribute('data-tone'),'error');
  assert.equal(await page.locator('#source-name').isHidden(),true);
  const large = Buffer.from('Shipment ID,Date,Country,Importer,Exporter,Item,TOT_FC\n'+'S1,2026-09-01,Kenya,Buyer,Seller,A,1\n'.repeat(19000));
  await page.evaluate(payload=>{
    const input=document.getElementById('source');
    const transfer=new DataTransfer(); transfer.items.add(new File([payload],'cancel.csv',{type:'text/csv'}));
    input.files=transfer.files; input.dispatchEvent(new Event('change',{bubbles:true}));
    document.getElementById('clear').click();
  },large.toString());
  assert.equal((await diagnosticReport()).operations.import.status,'cancelled');
  await page.locator('#status').filter({hasText:'Local session cleared'}).waitFor();
  assert.equal(await page.locator('#rows tr').count(),0);
  // XLSX is loaded lazily only when selected, and supports an independent
  // standard workbook generated by openpyxl with no user data.
  assert.ok(!requests.some(request=>request.url.includes('xlsx_local-')), 'CSV/TSV session must not fetch XLSX parser assets');
  const officeBytes = Buffer.from(await fs.readFile(new URL('./fixtures/openpyxl-standard.xlsx.base64',import.meta.url),'utf8'),'base64');
  await page.locator('#source').setInputFiles({name:'synthetic-office.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:officeBytes});
  await page.locator('#source-info').filter({hasText:'First visible worksheet: Visible office-generated'}).waitFor();
  await page.locator('#source-info').filter({hasText:'1 uncached formula(s) blank'}).waitFor();
  await page.locator('#counts').filter({hasText:'2 grouped records · 2 amounts need review'}).waitFor();
  assert.ok(requests.some(request=>request.url.includes('xlsx_local-')), 'XLSX parser loads as a static local asset');
  await page.locator('#column').selectOption('TOT_FC');
  await page.locator('#currency').selectOption('USD');
  await page.locator('#semantics').selectOption('line');
  await page.locator('#confirmed').check();
  await page.locator('#save').click();
  await page.locator('#rows tr').first().locator('td').nth(5).filter({hasText:/^200$/}).waitFor();
  await page.locator('#counts').filter({hasText:'2 grouped records · 1 amount needs review'}).waitFor();
  assert.equal(await page.locator('#rows tr').first().locator('td').nth(8).textContent(),'1;4');
  await page.locator('#rows button[data-evidence="0"]').click();
  await page.locator('#evidence-status').filter({hasText:'Source index 1'}).waitFor();
  await page.locator('#evidence-next-row').click();
  await page.locator('#evidence-status').filter({hasText:'Source index 4'}).waitFor();
  assert.ok((await page.locator('#evidence-fields dd').allTextContents()).includes('Synthetic B'));
  await page.locator('#evidence-close').click();
  const [officeGroups] = await Promise.all([page.waitForEvent('download'),page.locator('#export').click()]);
  const officeGroupPath = path.join(downloadDir,'office-grouped.csv'); await officeGroups.saveAs(officeGroupPath);
  const officeCsv = await fs.readFile(officeGroupPath,'utf8');
  assert.ok(officeCsv.includes('"200"') && officeCsv.includes('"1;4"') && officeCsv.includes('"Visible office-generated"'));
  assert.ok(officeCsv.includes('Worksheet formula cache provenance') && officeCsv.includes('not recalculated and may be stale'));
  const [officeOriginal] = await Promise.all([page.waitForEvent('download'),page.locator('#original').click()]);
  const officeRawPath = path.join(downloadDir,'original-office.xlsx');await officeOriginal.saveAs(officeRawPath);
  assert.deepEqual(await fs.readFile(officeRawPath),officeBytes);
  await page.locator('#persist-confirm').check(); await page.locator('#persist').click();
  await page.locator('#workspace-status').filter({hasText:'Local workspace saved on this browser'}).waitFor();
  await page.reload({waitUntil:'networkidle'});
  assert.equal(await page.locator('#rows tr').count(),0);
  await page.locator('#resume').click();
  await page.locator('#workspace-status').filter({hasText:'Saved workspace resumed with its reviewed mapping'}).waitFor();
  await page.locator('#source-info').filter({hasText:'Visible office-generated'}).waitFor();
  await page.locator('#rows tr').first().locator('td').nth(5).filter({hasText:/^200$/}).waitFor();
  const [officeSaved] = await Promise.all([page.waitForEvent('download'),page.locator('#saved-original').click()]);
  const officeSavedPath = path.join(downloadDir,'saved-office.xlsx');await officeSaved.saveAs(officeSavedPath);
  assert.deepEqual(await fs.readFile(officeSavedPath),officeBytes);
  await page.locator('#delete-confirm').check();await page.locator('#delete-workspace').click();
  await page.locator('#workspace-status').filter({hasText:'No saved workspace remains'}).waitFor();
  await page.locator('#clear').click();

  // Independently built OOXML fixture includes >2^53 numeric text, hidden
  // sheets, and stale/missing formula caches. None is evaluated or fetched.
  const xlsx = Buffer.from(await zipParts(xlsxParts(),6));
  await page.locator('#source').setInputFiles({name:'synthetic-exact.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:xlsx});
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
  assert.ok(requests.some(r=>r.url.includes('universal-single-thread-')), 'writer loads only on explicit XLSX download');
  await page.locator('#country').fill('Uganda'); await page.locator('#filter').click();
  await page.locator('#counts').filter({hasText:'1 grouped record'}).waitFor();
  const [inertXlsx]=await Promise.all([page.waitForEvent('download'),page.locator('#export-xlsx').click()]);
  const inertPath=path.join(downloadDir,'inert.xlsx'); await inertXlsx.saveAs(inertPath);
  const inert=await parseLocalFile(new File([await fs.readFile(inertPath)],'inert.xlsx'));
  assert.equal(inert.rows[0].Products,'=cached text');
  assert.equal(inert.sourceInfo.formulas,0);
  await page.locator('#clear').click();
  const contradictory=xlsxParts(normalWorksheet.replace('<c r="G2"><v>100</v></c>',
    '<c r="G2" t="inlineStr"><is><t>999</t></is><v>100</v></c>'));
  await page.locator('#source').setInputFiles({name:'synthetic-contradictory.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:Buffer.from(await zipParts(contradictory))});
  await page.locator('#status').filter({hasText:'Invalid XLSX inline-string cell'}).waitFor();
  assert.equal(await page.locator('#rows tr').count(),0);
  assert.equal(await page.locator('#export').isDisabled(),true);
  const ambiguousRich=xlsxParts(normalWorksheet.replace('<c r="G2"><v>100</v></c>',
    '<c r="G2" t="inlineStr"><is><t>100</t><junk><t>999</t></junk></is></c>'));
  await page.locator('#source').setInputFiles({name:'synthetic-ambiguous-rich.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:Buffer.from(await zipParts(ambiguousRich))});
  await page.locator('#status').filter({hasText:'Malformed or unsupported XLSX rich text'}).waitFor();
  assert.equal(await page.locator('#rows tr').count(),0);
  assert.equal(await page.locator('#export').isDisabled(),true);
  const unsafe=xlsxParts();
  unsafe['xl/_rels/workbook.xml.rels']=unsafe['xl/_rels/workbook.xml.rels'].replace('Target="worksheets/sheet3.xml"','TargetMode="External" Target="https://example.invalid/never-fetch"');
  await page.locator('#source').setInputFiles({name:'synthetic-external.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:Buffer.from(await zipParts(unsafe))});
  await page.locator('#status').filter({hasText:'External or unsupported XLSX relationships'}).waitFor();
  assert.equal(await page.locator('#rows tr').count(),0);
  assert.equal(await page.locator('#export').isDisabled(),true);
  // Exercise the same production artifact at phone widths. Every request is
  // still constrained to the static manifest by the existing context route.
  const responsiveSource=Buffer.from('Shipment ID,Date,Country,Importer,Exporter,Item,TOT_FC\n'+Array.from({length:55},(_,index)=>
    `S${index},2026-09-01,Kenya,Synthetic Buyer,Synthetic Seller,Product ${index},${index===0?'9007199254740993.123456':'1'}`).join('\n'));
  for(const width of [390,320]) {
    await page.setViewportSize({width,height:width===390?844:568});
    await page.locator('#source').setInputFiles({name:'synthetic-responsive.csv',mimeType:'text/csv',buffer:responsiveSource});
    await page.locator('#counts').filter({hasText:'55 grouped records · 55 amounts need review'}).waitFor();
    await page.locator('#column').selectOption('TOT_FC'); await page.locator('#currency').selectOption('USD');
    await page.locator('#semantics').selectOption('line'); await page.locator('#confirmed').check();
    await page.locator('#save').focus(); await page.keyboard.press('Enter');
    await page.locator('#counts').filter({hasText:'55 grouped records · 0 amounts need review'}).waitFor();
    assert.equal(await page.evaluate(()=>document.activeElement?.id),'save');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),true,'no whole-page horizontal overflow');
    const amount=page.locator('#rows tr').first().locator('td').nth(5);
    assert.equal(await amount.textContent(),'9007199254740993.123456');
    assert.equal(await amount.evaluate(el=>getComputedStyle(el).whiteSpace),'nowrap','exact decimal not broken across lines');
    assert.equal(await amount.evaluate(el=>el.scrollWidth<=el.clientWidth),true,'exact amount not clipped');
    assert.equal(await page.locator('#rows tr').first().locator('td').nth(7).textContent(),'Document identity supplied');
    await page.locator('#filter').focus(); await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(()=>document.activeElement?.id),'worksheet-scroll','named table region is in keyboard order');
    const region=page.locator('#worksheet-scroll');
    assert.equal(await region.evaluate(el=>el.scrollWidth>el.clientWidth && el.scrollHeight>el.clientHeight),true);
    const pageTop=await page.evaluate(()=>scrollY);
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(()=>document.getElementById('worksheet-scroll').scrollLeft>0);
    await page.keyboard.press('ArrowDown');
    await page.waitForFunction(()=>document.getElementById('worksheet-scroll').scrollTop>0);
    assert.equal(await page.evaluate(()=>scrollY),pageTop,'table scroll is independent of document scroll');
    // Chromium keyboard scroll animation runs on the compositor. Settle it
    // before the separate pagination assertion to avoid measuring old motion.
    await page.waitForTimeout(300);
    await region.evaluate(el=>{el.scrollTo({top:150,behavior:'instant'});});
    assert.ok(await region.evaluate(el=>Math.abs(el.querySelector('th').getBoundingClientRect().top-el.getBoundingClientRect().top)<=2),'headers stick during table scrolling');
    await page.locator('#next').focus(); await page.keyboard.press('Enter');
    await page.locator('#page').filter({hasText:'Page 2 of 2'}).waitFor();
    assert.equal(await page.evaluate(()=>document.activeElement?.id),'prev','pagination retains nearby focus when Next becomes disabled');
    await page.waitForTimeout(300);
    assert.equal(await region.evaluate(el=>el.scrollTop),0,'a new page starts at its first row');
    assert.match(await page.locator('#view-status').textContent(),/Showing 51–55 of 55 groups/);
    await page.locator('#rows button[data-evidence="0"]').click();
    await page.locator('#evidence-status').filter({hasText:'Source index 50'}).waitFor();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),true,'evidence does not overflow phone viewport');
    assert.ok((await page.locator('#evidence-fields dd').allTextContents()).includes('Product 50'));
    await page.locator('#evidence-close').click();
    await page.locator('#country').fill('Never matches');
    assert.match(await page.locator('#view-status').textContent(),/Draft filters not applied/);
    assert.equal(await page.locator('#export').isDisabled(),true);
    assert.equal(await page.evaluate(()=>{document.getElementById('filter').click();return document.getElementById('worksheet-scroll').getAttribute('aria-busy');}),'true');
    await page.locator('#counts').filter({hasText:'0 grouped records'}).waitFor();
    assert.equal(await page.locator('#rows tr').count(),0);
    assert.equal(await page.locator('#page').textContent(),'No pages');
    assert.match(await page.locator('#view-status').textContent(),/No grouped records match/);
    assert.equal(await page.locator('#worksheet-scroll').getAttribute('aria-busy'),'false');
  }
  // The DBF raw-byte parser remains lazy and runs inside the restricted worker.
  await page.locator('#clear').click();
  const dbfBytes=makeDbfFixture();
  assert.ok(!requests.some(r=>r.url.includes('dbf_local-')), 'other formats do not fetch DBF parser');
  await page.locator('#source').setInputFiles({name:'unknown.nvl',mimeType:'application/octet-stream',buffer:dbfBytes});
  await page.locator('#status').filter({hasText:'NVL format is not inferred'}).waitFor();
  assert.equal((await diagnosticReport()).operations.import.status,'unsupported-input');
  assert.ok(!requests.some(r=>r.url.includes('dbf_local-')));
  await page.locator('#source').setInputFiles({name:'synthetic.dbf',mimeType:'application/octet-stream',buffer:dbfBytes});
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
  const dbfCsvPath=path.join(downloadDir,'dbf-grouped.csv'); await dbfCsv.saveAs(dbfCsvPath);
  const dbfCsvText=await fs.readFile(dbfCsvPath,'utf8');
  assert.match(dbfCsvText,/9007199254740993\.11/);
  assert.match(dbfCsvText,/0;2/);
  assert.match(dbfCsvText,/DBF physical record provenance/);
  const [dbfXlsx]=await Promise.all([page.waitForEvent('download'),page.locator('#export-xlsx').click()]);
  const dbfXlsxPath=path.join(downloadDir,'dbf-grouped.xlsx'); await dbfXlsx.saveAs(dbfXlsxPath);
  const dbfReport=await parseLocalFile(new File([await fs.readFile(dbfXlsxPath)],'dbf-grouped.xlsx'));
  assert.deepEqual(dbfReport.rows.map(row=>row['Exact amount (USD)']),['9007199254740993.11','Needs review','0']);
  assert.deepEqual(dbfReport.rows.map(row=>row['Source row indices (zero-based)']),['0;2','3','4']);
  const [dbfOriginal]=await Promise.all([page.waitForEvent('download'),page.locator('#original').click()]);
  const dbfOriginalPath=path.join(downloadDir,'original.dbf'); await dbfOriginal.saveAs(dbfOriginalPath);
  assert.deepEqual(await fs.readFile(dbfOriginalPath),dbfBytes);
  await page.locator('#persist-confirm').check(); await page.locator('#persist').click();
  await page.locator('#workspace-status').filter({hasText:'Local workspace saved on this browser'}).waitFor();
  await page.reload({waitUntil:'networkidle'});
  assert.equal(await page.locator('#rows tr').count(),0);
  await page.locator('#resume').click();
  await page.locator('#workspace-status').filter({hasText:'Saved workspace resumed with its reviewed mapping'}).waitFor();
  await page.locator('#rows tr').first().locator('td').nth(5).filter({hasText:/^9007199254740993\.11$/}).waitFor();
  await page.locator('#source-info').filter({hasText:'1 deleted record(s) excluded'}).waitFor();
  const [dbfSaved]=await Promise.all([page.waitForEvent('download'),page.locator('#saved-original').click()]);
  const dbfSavedPath=path.join(downloadDir,'saved.dbf'); await dbfSaved.saveAs(dbfSavedPath);
  assert.deepEqual(await fs.readFile(dbfSavedPath),dbfBytes);
  await page.locator('#delete-confirm').check(); await page.locator('#delete-workspace').click();
  await page.locator('#workspace-status').filter({hasText:'No saved workspace remains'}).waitFor();
  const corruptDbf=Buffer.from(dbfBytes); corruptDbf[29]=0;
  await page.locator('#source').setInputFiles({name:'unsupported.dbf',mimeType:'application/octet-stream',buffer:corruptDbf});
  await page.locator('#status').filter({hasText:'Unsupported or unmarked encoding'}).waitFor();
  assert.equal(await page.locator('#rows tr').count(),0);
  assert.equal(await page.locator('#export').isDisabled(),true);
  // Server evidence covers dedicated worker requests as well as document
  // requests, even on Chromium builds that don't expose every worker response.
  for(const file of manifest.files.filter(file=>file.path.startsWith('assets/'))) {
    assert.ok(requests.some(request=>request.url===mount+file.path),'missing nested asset request: '+file.path);
  }
  assert.ok(observed.has(mount),'nested document loaded');
  await Promise.all(headerChecks);
  assert.deepEqual(headerFailures,[],'actual browser responses must carry canonical CSP, MIME and cache policy');
  await page.locator('#clear').click();
  // Published US Census January and February 2025 Canada export aggregates,
  // converted from millions of nominal USD. No personal data or source requests.
  const publicMonthly=Buffer.from('Date,Country,Item,USD\n2025-01-01,Canada,Monthly exports,27246200000\n2025-02-01,Canada,Monthly exports,28406500000\n');
  await page.locator('#source').setInputFiles({name:'public-monthly.csv',mimeType:'text/csv',buffer:publicMonthly});
  await page.locator('#counts').filter({hasText:'2 grouped records · 2 amounts need review'}).waitFor();
  await page.locator('#column').selectOption('USD');
  await page.locator('#currency').selectOption('USD');
  await page.locator('#semantics').selectOption('line');
  await page.locator('#confirmed').check();
  await page.locator('#save').click();
  await page.locator('#view-summary').filter({hasText:'Known USD subtotal: 55652700000'}).waitFor();
  assert.deepEqual(await page.locator('#country-buckets tr').first().locator('td').allTextContents(),['Canada','2','2','2','0','55652700000','All group amounts resolved']);
  await page.locator('#country').fill('Mexico');
  await page.locator('#filter').click();
  await page.locator('#view-summary').filter({hasText:'No matching records; no subtotal'}).waitFor();
  await page.locator('#clear').click();
  assert.equal(await page.locator('#view-summary').textContent(),'No applied view summary yet.');
  await page.locator('#clear').click();
  const ambiguousCountries=Buffer.from('Date,Country,Item,USD\n2025-01-01,Congo.,A,11\n2025-01-01,C O N G O,B,12\n2025-01-01,CG,C,2\n2025-01-01,Republic of the Congo,D,3\n2025-01-01,Congo,E,5\n');
  await page.locator('#source').setInputFiles({name:'synthetic-ambiguous-countries.csv',mimeType:'text/csv',buffer:ambiguousCountries});
  await page.locator('#counts').filter({hasText:'5 grouped records · 5 amounts need review'}).waitFor();
  await page.locator('#column').selectOption('USD'); await page.locator('#currency').selectOption('USD'); await page.locator('#semantics').selectOption('line');
  await page.locator('#confirmed').check(); await page.locator('#save').click();
  await page.locator('#counts').filter({hasText:'5 grouped records · 0 amounts need review'}).waitFor();
  if (!(await page.locator('#country-breakdown').evaluate(el=>el.open))) await page.locator('#country-breakdown summary').click();
  assert.deepEqual(await page.locator('#country-buckets tr').first().locator('td').allTextContents(),['Congo','2','2','2','0','5','All group amounts resolved']);
  assert.deepEqual(await page.locator('#country-buckets tr').last().locator('td').allTextContents(),['Unknown or ambiguous','3','3','3','0','28','All group amounts resolved']);
  assert.match(await page.locator('#view-summary').textContent(),/Known USD subtotal: 33 /);
  await page.locator('#clear').click();
  const fixtureCountries=['CA','Canada','CAN','Mexico','NA','Afghanistan','Albania','Algeria','Andorra','Angola','Argentina','Armenia','Australia','Austria','Azerbaijan','Bahamas','Bahrain','Bangladesh','Barbados','Belarus','Belgium','Belize','Benin','Bhutan',"Côte d'Ivoire"];
  const countryWide=Buffer.from('Date,Country,Item,USD\n'+fixtureCountries.map((value,index)=>'2025-01-01,'+value+',Monthly exports,'+(index===2?'':index===0?'9007199254740993.000003':index===1?'-0.000002':'1')).join('\n'));
  await page.setViewportSize({width:320,height:568});
  await page.locator('#source').setInputFiles({name:'synthetic-countries.csv',mimeType:'text/csv',buffer:countryWide});
  await page.locator('#counts').filter({hasText:'25 grouped records'}).waitFor();
  await page.locator('#column').selectOption('USD'); await page.locator('#currency').selectOption('USD'); await page.locator('#semantics').selectOption('line');
  await page.locator('#confirmed').check(); await page.locator('#save').click();
  await page.locator('#country-page').filter({hasText:'Countries 1–20 of 23'}).waitFor({state:'attached'});
  if (!(await page.locator('#country-breakdown').evaluate(el=>el.open))) await page.locator('#country-breakdown summary').click();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),true,'country table does not overflow phone viewport');
  assert.equal(await page.locator('#country-buckets tr').count(),20);
  await page.locator('#country-next').click();
  await page.locator('#country-page').filter({hasText:'Countries 21–23 of 23'}).waitFor();
  assert.ok((await page.locator('#country-buckets tr').last().locator('td').allTextContents()).includes('Unknown or ambiguous'));
  // Native printing is a user action; only all applied country aggregates are printable.
  await page.evaluate(()=>{ window.print=()=>window.dispatchEvent(new Event('beforeprint')); });
  await page.locator('#print-countries').click();
  assert.equal(await page.locator('#print-country-rows tr').count(),23);
  assert.match(await page.locator('#print-country-rows').textContent(),/Côte d'Ivoire/);
  assert.match(await page.locator('#print-overall').textContent(),/Partial known USD subtotal/);
  await page.emulateMedia({media:'print'});
  assert.equal(await page.locator('main').isVisible(),false);
  assert.equal(await page.locator('#country-print-report').isVisible(),true);
  assert.doesNotMatch(await page.locator('#country-print-report').textContent(),/Monthly exports|synthetic-countries.csv/);
  const printPdf=await page.pdf({preferCSSPageSize:true,displayHeaderFooter:false});
  assert.equal(printPdf.subarray(0,5).toString(),'%PDF-');
  if (process.env.EDGEVIEW_PRINT_QA_DIR) await fs.writeFile(path.join(process.env.EDGEVIEW_PRINT_QA_DIR,'country-all.pdf'),printPdf);
  await page.emulateMedia({media:'screen'});
  await page.locator('#country').fill('CA');
  assert.equal(await page.locator('#print-countries').isDisabled(),true);
  assert.equal(await page.locator('#print-country-rows tr').count(),0);
  assert.equal(await page.locator('#country-breakdown').isVisible(),false);
  await page.locator('#filter').click();
  await page.locator('#country-page').filter({hasText:'Countries 1–1 of 1'}).waitFor();
  assert.deepEqual(await page.locator('#country-buckets tr').first().locator('td').allTextContents(),['Canada','1','1','1','0','9007199254740993.000003','All group amounts resolved']);
  await page.locator('#print-countries').click();
  assert.equal(await page.locator('#print-country-rows tr').count(),1);
  assert.match(await page.locator('#print-country-rows').textContent(),/9007199254740993\.000003/);
  assert.doesNotMatch(await page.locator('#print-country-rows').textContent(),/Uganda|Mexico|Monthly exports/);
  await page.emulateMedia({media:'print'});
  assert.equal(await page.locator('main').isVisible(),false);
  const filteredPdf=await page.pdf({preferCSSPageSize:true,displayHeaderFooter:false});
  if (process.env.EDGEVIEW_PRINT_QA_DIR) await fs.writeFile(path.join(process.env.EDGEVIEW_PRINT_QA_DIR,'country-filtered.pdf'),filteredPdf);
  await page.emulateMedia({media:'screen'});
  await page.locator('#clear').click();
  // Same-origin two-tab delete race: a confirmed deletion must not remove
  // a newer explicit save from another tab.
  const deletionFixture = Buffer.from('Shipment ID,Date,Country,Importer,Exporter,Item,TOT_FC\nS1,2026-09-01,Kenya,Fixture Buyer,Fixture Seller,A,100\n');
  const newerFixture = Buffer.from(deletionFixture.toString().replace(',A,100', ',B,200'));
  await page.locator('#source').setInputFiles({name:'synthetic-delete-old.csv',mimeType:'text/csv',buffer:deletionFixture});
  await page.locator('#persist-confirm').check();
  await page.locator('#persist').click();
  await page.locator('#workspace-status').filter({hasText:'Local workspace saved'}).waitFor();
  const secondTab = await context.newPage();
  secondTab.on('pageerror',error=>errors.push(error.message));
  await secondTab.goto(origin+mount,{waitUntil:'networkidle'});
  await secondTab.locator('#resume').click();
  await secondTab.locator('#workspace-status').filter({hasText:'Saved workspace resumed'}).waitFor();
  await page.locator('#delete-confirm').check();
  await page.locator('#workspace-status').filter({hasText:'Delete is armed'}).waitFor();
  await secondTab.locator('#source').setInputFiles({name:'synthetic-delete-new.csv',mimeType:'text/csv',buffer:newerFixture});
  await secondTab.locator('#persist-confirm').check();
  await secondTab.locator('#persist').click();
  await secondTab.locator('#workspace-status').filter({hasText:'Local workspace saved'}).waitFor();
  await page.locator('#delete-workspace').click();
  await page.locator('#workspace-status').filter({hasText:'Nothing was deleted'}).waitFor();
  assert.equal(await page.locator('#delete-confirm').isChecked(),false);
  const [newerBackup] = await Promise.all([secondTab.waitForEvent('download'),secondTab.locator('#saved-original').click()]);
  const newerPath = path.join(downloadDir,'synthetic-delete-recovery.csv');
  await newerBackup.saveAs(newerPath);
  assert.deepEqual(await fs.readFile(newerPath),newerFixture,'stale delete must preserve the newer original bytes');
  await page.locator('#delete-confirm').check();
  await page.locator('#delete-workspace').click();
  await page.locator('#workspace-status').filter({hasText:'No saved workspace remains'}).waitFor();
  await secondTab.close();
  await page.locator('#clear').click();
  assert.deepEqual(external,[]);
  assert.deepEqual(unexpected,[]);
  assert.ok(requests.every(request=>request.method==='GET' && staticPaths.has(request.url)), 'static GET assets only; no source data requests');
  assert.deepEqual(errors,[]);
  await context.close();
  for(const prefix of ['/',mount]) {
    for(const relative of [...manifest.files.map(file=>file.path),'static-manifest.json']) {
      const response=await fetch(origin+prefix+relative);
      assert.equal(response.status,200);
      for(const [name,value] of Object.entries(headersFor(relative))) assert.equal(response.headers.get(name),value,relative+' '+name);
      await response.arrayBuffer();
    }
  }
  console.log('PASS Chromium root and nested static loading, response headers and lazy asset cache policy, local import, reviewed line/header totals, filter pinning, byte-exact original download, local grouped export, exact filtered subtotal, country breakdown/pagination and public monthly aggregate, source-bound mapping draft recovery and cancellation, explicit bounded source evidence with sparse physical indices and keyboard/mobile controls, explicit IndexedDB save/reload/restore, byte and mapping backup, canceled resume, forced quota rejection, invalid saved metadata recovery, verified deletion, lazy XLSX import/reference positions/exact values, standard XLSX original byte persistence and restore, contradictory cell, malformed rich text and external relationship refusal, worksheet cache provenance, opt-in filtered XLSX export of exact text and inert formula-like values, oversized/malformed rejection, cancel/reset, desktop and 390/320 px independent scroll, keyboard focus, exact amount and provenance readability, draft/empty/error states, bounded DBF lazy import, exact physical positions and totals, CP1252, byte backup, snapshot restore, CSV/XLSX export, unknown NVL and unmarked encoding refusal, explicit sanitized diagnostic report with no source strings, worker/import/export/storage failure categories, unknown capability and coarse durations, diagnostic clear/reload reset, CSP fetch blocked, and no data/network requests.');
} finally {
  await browser?.close();
  await fs.rm(downloadDir,{recursive:true,force:true});
  await new Promise(resolve=>server.close(resolve));
}
