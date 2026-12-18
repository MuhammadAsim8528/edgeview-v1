import { spawn } from 'node:child_process';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { extractPdfText } from '../server/tests/pdf_inspect.ts';
import { processAndValidateExportResponse } from '../src/utils/exportValidator.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { unusedTestPort } from './test-server-port.mjs';

const port = Number(process.env.EDGEVIEW_RELEASE_TEST_PORT || await unusedTestPort());
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid isolated test port.');
const base = `http://127.0.0.1:${port}`;
const testRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'edgeview-release-smoke-'));
const isolatedEnv = {
  ...process.env,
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
  stdio: ['ignore', 'pipe', 'pipe'],
});

child.stdout.resume();
let stderr = '';
child.stderr.on('data', chunk => { stderr += String(chunk); });

async function waitForHealth() {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) throw new Error('Isolated release server exited before becoming healthy.');
    let response;
    try {
      response = await fetch(`${base}/api/health`);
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

async function get(route) {
  const response = await fetch(base + route);
  assert.equal(response.status, 200, route);
  return response.json();
}


const totalRows = 6000;
const marker = i => 'Product-' + String(i).padStart(6,'0');
const tail = i => 'TAIL-' + String(i).padStart(6,'0');
const csvCell = v => '"' + String(v).replaceAll('"','""') + '"';
let maxRss = 0;
function sampleRss() {
  try {
    const match = /VmRSS:\s+(\d+)/.exec(fs.readFileSync('/proc/' + child.pid + '/status', 'utf8'));
    if (match) maxRss = Math.max(maxRss, Number(match[1])*1024);
  } catch { /* unavailable outside Linux */ }
}
const sampling = setInterval(sampleRss, 100);
const expectedRaw = Array.from({length:totalRows}, (_,i)=>i+1);
const expectedFiltered = expectedRaw.filter(i=>i%10===0);
const sizeMB = bytes => Number((bytes/1024/1024).toFixed(2));
const timings = [];
async function requestExport(source, format) {
  const start = performance.now();
  const response = await fetch(base + '/api/export', { method:'POST', headers:{'Content-Type':'application/json','Connection':'close'},
    body:JSON.stringify({ dataset:'files', title:'Synthetic & exact export', format, records:[], fileSource:source }),
    signal:AbortSignal.timeout(180000),
  });
  if (!response.ok) throw new Error(format + ' HTTP ' + response.status + ': ' + (await response.text()).slice(0,500));
  const bytes = Buffer.from(await response.arrayBuffer());
  timings.push({scope:source.mode,format,bytes:bytes.length,seconds:Number(((performance.now()-start)/1000).toFixed(2)),peakServerMiB:sizeMB(maxRss)});
  return {bytes, headers:response.headers};
}
function assertMarkers(text, expected, label) {
  const actual = [...text.matchAll(/Product-(\d{6})/g)].map(m=>Number(m[1]));
  assert.deepEqual(actual, expected, label + ' exact ordered row markers');
}
async function checkArtifact(format, bytes, expected, mode) {
  const raw = mode === 'raw';
  if (format === 'csv') {
    const csv = bytes.toString('utf8');
    assert.equal(csv.split('\r\n').length, expected.length+1);
    assertMarkers(csv, expected, 'CSV');
    assert.equal((csv.match(/12\.000001/g)||[]).length, expected.length);
    if(raw) assert.deepEqual([...csv.matchAll(/TAIL-(\d{6})/g)].map(m=>Number(m[1])),expected,'CSV tail markers');
    assert.ok(csv.includes(raw ? '"Original note"' : '"Amount status"'));
  } else if (format === 'xlsx') {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(bytes);
    const sheet = workbook.worksheets[0];
    assert.equal(sheet.rowCount, expected.length+1);
    const column = sheet.getRow(1).values.indexOf('Item');
    assert.ok(column>0);
    const notes = sheet.getRow(1).values.indexOf('Original note');
    const amount = sheet.getRow(1).values.indexOf('Total Value (USD)');
    assert.ok(amount > 0);
    for (let offset=0;offset<expected.length;offset++) {
      const row=sheet.getRow(offset+2);
      assert.equal(row.getCell(column).text, marker(expected[offset]));
      assert.equal(row.getCell(amount).text, '12.000001');
      if(raw) assert.ok(row.getCell(notes).text.endsWith(tail(expected[offset])));
    }
  } else if (format === 'docx') {
    const zip = await JSZip.loadAsync(bytes);
    const x = await zip.file('word/document.xml').async('string');
    assertMarkers(x,expected,'DOCX');
    assert.equal((x.match(/12\.000001/g)||[]).length, expected.length);
    assert.equal((x.match(/<w:tr>/g)||[]).length, expected.length+2);
    if(raw) {
      assert.ok(x.includes('Original note'));
      assert.ok(x.includes('Safe &amp; original &lt;literal&gt;'));
      assert.ok(!x.includes('Safe &amp;amp;'));
      assert.deepEqual([...x.matchAll(/TAIL-(\d{6})/g)].map(m=>Number(m[1])),expected,'DOCX tail markers');
    }
  } else if (format === 'pdf') {
    assert.ok(bytes.toString('ascii',0,5).startsWith('%PDF-'));
    // The existing inspector reads actual text-show operators. Remove spaces
    // inserted by table wrapping; every ordered marker must still be present.
    const txt=extractPdfText(bytes).replace(/\s/g,'');
    assertMarkers(txt,expected,'PDF');
    assert.equal((txt.match(/12\.000001/g)||[]).length, expected.length);
    if(raw) {
      const tails=[...txt.matchAll(/TAIL-(\d{6})/g)].map(m=>Number(m[1]));
      assert.deepEqual(tails,expected,'PDF retained entire long source cell');
    }
  }
}
try {
  await waitForHealth();
  const note = 'Safe & original <literal> ' + 'a realistic synthetic shipment description with no customer information '.repeat(14);
  const header = ['Date','Importer','Exporter','Country','Item','Invoice_No','Total Value (USD)','Original note'];
  const fixture = [header.map(csvCell).join(','), ...expectedRaw.map(i=>[
    '2026-01-01','Synthetic Buyer','Synthetic Exporter',i%10===0?'Kenya':'Uganda',
    marker(i),'INV-'+i,'12.000001',note+tail(i),
  ].map(csvCell).join(','))].join('\n');
  assert.ok(Buffer.byteLength(fixture)>5*1024*1024);
  const upload=new FormData(); upload.append('file',new Blob([fixture]),'heavy-synthetic.csv');
  const inserted=await fetch(base+'/api/files/upload',{method:'POST',headers:{'Connection':'close'},body:upload});
  const body=await inserted.json(); assert.equal(inserted.status,201, JSON.stringify(body));
  const id=body.data.id;
  const mapPath='/api/files/'+id+'/amount-mapping';
  const state=await get(mapPath);
  const mapping=await fetch(base+mapPath,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({
    expected_source_revision:state.source_revision,expected_mapping_revision:state.mapping_revision,
    mapping:{column:'Total Value (USD)',currency:'USD',semantics:'line',reviewed:true},
  })});
  assert.equal(mapping.status,200,await mapping.text());
  const filters={country:'Kenya',group_shipments:'true'};
  const view=await get('/api/files/'+id+'/data?'+new URLSearchParams(filters));
  assert.equal(view.total_count, expectedFiltered.length);
  const raw={fileId:id,mode:'raw',expectedCount:totalRows};
  const filtered={fileId:id,mode:'view',expectedCount:expectedFiltered.length,revision:view.view_revision,filters};
  for(const [source,expected] of [[raw,expectedRaw],[filtered,expectedFiltered]]) {
    for(const format of ['csv','xlsx','docx','pdf']) {
      const result=await requestExport(source,format);
      await checkArtifact(format,result.bytes,expected,source.mode);
      console.log(JSON.stringify(timings.at(-1)));
    }
  }
  const all=await requestExport(filtered,'all');
  assert.equal(all.headers.get('X-Export-Failed-Formats'),null);
  const zip=await JSZip.loadAsync(all.bytes);
  const members=Object.keys(zip.files).filter(k=>!zip.files[k].dir);
  assert.equal(members.length,4);
  for(const format of ['csv','xlsx','docx','pdf']) {
    const member=members.find(name=>name.endsWith('.'+format)); assert.ok(member);
    await checkArtifact(format,await zip.file(member).async('nodebuffer'),expectedFiltered,'view');
  }
  console.log(JSON.stringify(timings.at(-1)));
  const stale=await fetch(base+'/api/export',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
    dataset:'files',format:'csv',records:[],fileSource:{...filtered,revision:'a'.repeat(64)},
  })});
  assert.equal(stale.status,400);
  // CSV content can legitimately contain markup-like text in quoted cells.
  const accepted=await processAndValidateExportResponse(new Response('"Column"\r\n"<script>literal</script>"',{headers:{'Content-Type':'text/csv'}}),'csv');
  assert.ok((await accepted.blob.text()).includes('<script>literal</script>'));
  console.log('PASS heavy export reconciliation: '+totalRows+' raw, '+expectedFiltered.length+' filtered, '+sizeMB(Buffer.byteLength(fixture))+' MiB source; peak server RSS '+sizeMB(maxRss)+' MiB');
} catch (error) {
  console.error(JSON.stringify({childExitCode:child.exitCode,childSignal:child.signalCode,peakServerMiB:sizeMB(maxRss),stderrTail:stderr.slice(-3000)}));
  throw error;
} finally {
  clearInterval(sampling);
  if(child.exitCode===null&&child.signalCode===null){child.kill();await new Promise(resolve=>child.once('exit',resolve));}
  fs.rmSync(testRoot,{recursive:true,force:true});
}
