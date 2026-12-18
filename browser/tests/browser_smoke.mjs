import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import os from 'node:os';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../dist/',import.meta.url));
const csp = "default-src 'none'; script-src 'self'; style-src 'self'; worker-src 'self'; connect-src 'none'; img-src 'self' data:; base-uri 'none'; form-action 'none'; object-src 'none'; frame-ancestors 'none'";
const staticPaths = new Set(['/','/index.html',...((await fs.readdir(path.join(root,'assets'))).map(name=>'/assets/'+name))]);
const requests = [];
const server = http.createServer(async (req,res) => {
  requests.push({ method:req.method, url:req.url });
  if (req.method !== 'GET' || !staticPaths.has(req.url)) { res.writeHead(404).end(); return; }
  const location = req.url === '/' ? 'index.html' : req.url.slice(1);
  const type = location.endsWith('.js') ? 'text/javascript' : location.endsWith('.css') ? 'text/css' : 'text/html';
  try {
    res.writeHead(200,{'Content-Type':type,'Content-Security-Policy':csp,'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});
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
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(origin,{waitUntil:'networkidle'});
  const source = Buffer.from('Shipment ID,Date,Country,Importer,Exporter,Item,TOT_FC\r\nS1,2026-09-01,Kenya,Buyer,Seller,A,100\r\nS1,2026-09-01,Kenya,Buyer,Seller,B,100\r\nS1,2026-09-01,Uganda,Buyer,Seller,C,25\r\n');
  await page.locator('#source').setInputFiles({name:'synthetic.csv',mimeType:'text/csv',buffer:source});
  await page.locator('#counts').filter({hasText:'2 grouped records · 2 amounts need review'}).waitFor();
  assert.equal(await page.locator('#rows tr').count(),2);
  await page.locator('#column').selectOption('TOT_FC');
  await page.locator('#currency').selectOption('USD');
  await page.locator('#semantics').selectOption('line');
  await page.locator('#confirmed').check();
  await page.locator('#save').click();
  await page.locator('#counts').filter({hasText:'2 grouped records · 0 amounts need review'}).waitFor();
  assert.equal(await page.locator('#rows tr').first().locator('td').nth(5).textContent(),'200');
  await page.locator('#semantics').selectOption('repeated-header');
  await page.locator('#confirmed').check();
  await page.locator('#save').click();
  await page.locator('#rows tr').first().locator('td').nth(5).filter({hasText:/^100$/}).waitFor();
  await page.locator('#country').fill('Kenya');
  assert.equal(await page.locator('#export').isDisabled(),true,'draft filters cannot export stale scope');
  await page.locator('#filter').click();
  await page.locator('#counts').filter({hasText:'1 grouped records · 0 amounts need review'}).waitFor();
  const [grouped] = await Promise.all([page.waitForEvent('download'),page.locator('#export').click()]);
  const groupedPath = path.join(downloadDir,'grouped.csv'); await grouped.saveAs(groupedPath);
  const groupedCsv = await fs.readFile(groupedPath,'utf8');
  assert.ok(groupedCsv.includes('"Kenya"') && groupedCsv.includes('"100"') && !groupedCsv.includes('Uganda'));
  const [original] = await Promise.all([page.waitForEvent('download'),page.locator('#original').click()]);
  const originalPath = path.join(downloadDir,'original.csv'); await original.saveAs(originalPath);
  assert.deepEqual(await fs.readFile(originalPath),source,'original bytes are unchanged');
  const blocked = await page.evaluate(async ()=>{try{await fetch('/synthetic-csp-check');return false;}catch{return true;}});
  assert.ok(blocked,'CSP connect-src none blocks fetch');
  await page.locator('#clear').click();
  await page.locator('#status').filter({hasText:'Local session cleared'}).waitFor();
  assert.equal(await page.locator('#rows tr').count(),0);
  assert.equal(await page.locator('#original').isDisabled(),true);
  await page.locator('#source').setInputFiles({name:'oversized.csv',mimeType:'text/csv',buffer:Buffer.alloc(10*1024*1024+1,0x31)});
  await page.locator('#status').filter({hasText:'10 MiB local limit'}).waitFor();
  assert.equal(await page.locator('#export').isDisabled(),true);
  await page.locator('#source').setInputFiles({name:'malformed.csv',mimeType:'text/csv',buffer:Buffer.from('A,B\n1\n')});
  await page.locator('#status').filter({hasText:'Row width differs'}).waitFor();
  const large = Buffer.from('Shipment ID,Date,Country,Importer,Exporter,Item,TOT_FC\n'+'S1,2026-09-01,Kenya,Buyer,Seller,A,1\n'.repeat(19000));
  await page.locator('#source').setInputFiles({name:'cancel.csv',mimeType:'text/csv',buffer:large});
  await page.locator('#clear').click();
  await page.locator('#status').filter({hasText:'Local session cleared'}).waitFor();
  assert.equal(await page.locator('#rows tr').count(),0);
  assert.deepEqual(external,[]);
  assert.deepEqual(unexpected,[]);
  assert.ok(requests.every(request=>request.method==='GET' && staticPaths.has(request.url)), 'static GET assets only; no source data requests');
  assert.deepEqual(errors,[]);
  await context.close();
  console.log('PASS Chromium local import, reviewed line/header totals, filter pinning, byte-exact original download, local grouped export, oversized/malformed rejection, cancel/reset, CSP fetch blocked, and no data/network requests.');
} finally {
  await browser?.close();
  await fs.rm(downloadDir,{recursive:true,force:true});
  await new Promise(resolve=>server.close(resolve));
}
