import { get } from 'node:http';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import ExcelJS from 'exceljs';
import { SaxesParser } from 'saxes';
import { unusedTestPort } from './test-server-port.mjs';
import { extractPdfText, pdfTextContains } from '../server/tests/pdf_inspect.ts';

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

try {
  const healthResponse = await waitForHealth();
  const health = await healthResponse.json();
  assert.equal(fs.realpathSync(health.app.project_root), fs.realpathSync(process.cwd()), 'isolated server must resolve the installation being tested');
  assert.deepEqual(Object.keys(health.providers).sort(), ['groq', 'hunter', 'nvidia', 'serper']);
  assert.equal(healthResponse.headers.get('x-content-type-options'), 'nosniff');
  assert.match(healthResponse.headers.get('content-security-policy') || '', /frame-ancestors 'none'/);
  assert.doesNotMatch(healthResponse.headers.get('content-security-policy') || '', /script-src[^;]*unsafe-inline/);

  const shellResponse = await fetch(`${base}/`);
  const shell = await shellResponse.text();
  assert.equal(shellResponse.status, 200);
  assert.doesNotMatch(shell, /@vite\/client|react-refresh|24678/i, 'release shell must not contain Vite HMR code');
  assert.match(shell, /\/assets\/index-[^"']+\.js/, 'release shell must reference a built JavaScript asset');

  const badOrigin = await fetch(`${base}/api/health`, { headers: { Origin: 'https://evil.example' } });
  assert.equal(badOrigin.status, 403);
  const spoofedHost = await new Promise((resolve, reject) => {
    get(base + '/api/health', { headers: { Host: 'outside.example' } }, response => {
      response.resume();
      resolve(response.statusCode);
    }).on('error', reject);
  });
  assert.equal(spoofedHost, 403);
  assert.match(fs.readFileSync('EdgeView.bat', 'utf8'), /^set HOST=127\.0\.0\.1\s*$/mi);

  const diagnosticsResponse = await fetch(`${base}/api/diagnostics/bundle`);
  assert.equal(diagnosticsResponse.status, 200, 'diagnostics bundle must be available locally');
  const diagnostics = await diagnosticsResponse.json();
  assert.equal(diagnostics.privacy.raw_trade_rows, false);
  assert.equal(diagnostics.privacy.evidence_contents, false);
  assert.equal(diagnostics.privacy.provider_responses, false);
  assert.equal(diagnostics.privacy.credentials, false);
  assert.equal(diagnostics.privacy.config_values, false);
  assert.deepEqual(Object.keys(diagnostics.health.app).sort(), ['name', 'runtime_mode']);
  assert.ok(diagnostics.logs.every(entry => Object.keys(entry).every(key => ['timestamp', 'level', 'subsystem'].includes(key))));
  assert.ok(diagnostics.runtime.jobs.every(job => Object.keys(job).every(key => ['status', 'started_at'].includes(key))));
  assert.deepEqual(Object.keys(diagnostics.health.database).sort(), ['files', 'operational', 'persistence', 'status']);
  assert.deepEqual(Object.keys(diagnostics.health.database.operational).sort(), ['code', 'status']);
  assert.deepEqual(Object.keys(diagnostics.health.providers).sort(), ['groq', 'hunter', 'nvidia', 'serper']);
  for (const provider of Object.values(diagnostics.health.providers)) {
    assert.deepEqual(Object.keys(provider).sort(), ['configured', 'enabled', 'reachable', 'status']);
  }
  for (const capability of Object.values(diagnostics.capabilities)) {
    assert.deepEqual(Object.keys(capability).sort(), ['available', 'status']);
  }
  assert.ok(!JSON.stringify(diagnostics).includes(path.basename(testRoot)));
  assert.equal(diagnostics.health.app.name, 'edgeview');
  assert.ok(diagnostics.capabilities && diagnostics.runtime && Array.isArray(diagnostics.logs));

  const sampleSeed = await fetch(`${base}/api/sample-data/seed`, { method: 'POST' });
  assert.equal(sampleSeed.status, 404, 'sample-data mutation must be unavailable in release mode');

  const jsonGet = async route => {
    const response = await fetch(`${base}${route}`);
    assert.equal(response.status, 200, route); return response.json();
  };
  const malformedUpload = new FormData();
  malformedUpload.append('file', new Blob(['not an xlsx archive']), 'malformed.xlsx');
  const malformedResponse = await fetch(`${base}/api/files/upload`, { method: 'POST', body: malformedUpload });
  const malformedBody = await malformedResponse.json();
  assert.equal(malformedResponse.status, 422);
  assert.equal(malformedBody.code, 'FILE_PARSE_FAILED');
  assert.equal(Object.hasOwn(malformedBody, 'details'), false, 'parse failure must not disclose local internals');

  const filesBeforeWide = await (await fetch(`${base}/api/files`)).json();
  const wideUpload = new FormData();
  wideUpload.append('file', new Blob([`${Array.from({ length: 513 }, (_, i) => `Field${i}`).join(',')}\nx\nx`]), 'wide.csv');
  const wideResponse = await fetch(`${base}/api/files/upload`, { method: 'POST', body: wideUpload });
  const wideBody = await wideResponse.json();
  assert.equal(wideResponse.status, 422);
  assert.equal(wideBody.code, 'FILE_PARSE_FAILED');
  assert.equal(Object.hasOwn(wideBody, 'details'), false);
  assert.deepEqual(await (await fetch(`${base}/api/files`)).json(), filesBeforeWide, 'rejected expansion must not persist a partial file');

  const invalidPersistence = path.join(testRoot, 'persistence.json');
  const invalidOriginal = '{"customer":"preserve"}';
  fs.writeFileSync(invalidPersistence, invalidOriginal, 'utf8');
  const invalidHealth = await jsonGet('/api/health');
  assert.equal(invalidHealth.database.status, 'degraded', 'invalid existing persistence must degrade health');
  const rejectedUpload = new FormData();
  rejectedUpload.append('file', new Blob(['Importer\nExample']), 'rejected-existing-store.csv');
  const rejectedResponse = await fetch(`${base}/api/files/upload`, { method: 'POST', body: rejectedUpload });
  assert.equal(rejectedResponse.status, 507, 'unknown existing persistence must reject rather than overwrite an upload');
  assert.equal((await rejectedResponse.json()).code, 'PERSISTENCE_READ_FAILED', 'the upload error must identify a preservation/read failure, not a write failure');
  assert.equal(fs.readFileSync(invalidPersistence, 'utf8'), invalidOriginal, 'rejected upload must preserve the unknown original bytes');
  fs.rmSync(invalidPersistence);

  const validUpload = new FormData();
  const validName = `release-smoke-${Date.now()}.csv`;
  validUpload.append('file', new Blob(['Date,Importer,Exporter,Country,Item,TOT_FC\n2026-01-01,Alpha,Exporter One,Niger,Product One,100\n2026-01-02,Alpha Trading,Exporter Two,Niger,Product Two,200\n2026-01-03,Alpha,Exporter Three,Nigeria,Product Three,300\n2026-01-04,Unicode Pharma,Exporter Four,Sri Lanka,Product Four,400\n']), validName);
  const validUploadResponse = await fetch(`${base}/api/files/upload`, { method: 'POST', body: validUpload });
  const validUploadBody = await validUploadResponse.json();
  assert.equal(validUploadResponse.status, 201, JSON.stringify(validUploadBody));
  assert.equal(validUploadBody.success, true);
  const uploadedId = validUploadBody.data?.id || validUploadBody.id;
  assert.ok(uploadedId, 'successful upload must return its persisted file id');

  const missingSource = await fetch(`${base}/api/files/${uploadedId}/source-export`);
  assert.equal(missingSource.status, 409, 'CSV has no content-addressed DBF source bytes');
  assert.equal((await missingSource.json()).code, 'SOURCE_BYTES_UNAVAILABLE');
  const traversalId = `${uploadedId}-..-config`;
  const traversal = await fetch(`${base}/api/files/${traversalId}/source-export`);
  assert.equal(traversal.status, 404, 'dataset IDs remain map lookups; the hash-derived source resolver confines filesystem access');
  assert.equal((await traversal.json()).code, 'EXPORT_FILE_NOT_FOUND');

  const validRun = await fetch(`${base}/api/v1/runs/run-mschmr1p-0123456789`);
  assert.equal(validRun.status, 404, 'well-formed absent run identifiers may be looked up');
  const malformedRun = await fetch(`${base}/api/v1/runs/run-..`);
  assert.equal(malformedRun.status, 404, 'path-like run identifiers must not become a storage lookup');

  const fileScope = `file_id=${encodeURIComponent(uploadedId)}`;
  const page = await jsonGet(`/api/files/${uploadedId}/data?limit=1&offset=1&sort_by=Importer&sort_dir=asc`);
  assert.equal(page.rows.length, 1); assert.equal(page.total_count, 4);
  const lowerKeySort = await jsonGet(`/api/files/${uploadedId}/data?sort_by=importer&sort_dir=asc&limit=4`);
  assert.deepEqual(lowerKeySort.rows.map(row => row.Importer), ['Alpha', 'Alpha', 'Alpha Trading', 'Unicode Pharma'], 'UI lowercase importer sort must order normalized raw values');
  const descendingSort = await jsonGet(`/api/files/${uploadedId}/data?sort_by=importer&sort_dir=desc&limit=1`);
  assert.equal(descendingSort.rows[0].Importer, 'Unicode Pharma', 'descending raw sorting must also use the normalized field');
  const aliasedUpload = new FormData();
  aliasedUpload.append('file', new Blob(['Consignee,Supplier,Origin,Item,TOT_FC\nZulu Buyer,Supplier,Kenya,Product,100\nAlpha Buyer,Supplier,Kenya,Product,100\n']), 'buyer-alias-sort.csv');
  const aliasedResponse = await fetch(`${base}/api/files/upload`, { method: 'POST', body: aliasedUpload });
  assert.equal(aliasedResponse.status, 201);
  const aliasedBody = await aliasedResponse.json();
  const aliasedSort = await jsonGet(`/api/files/${aliasedBody.data?.id || aliasedBody.id}/data?sort_by=importer&sort_dir=asc`);
  assert.equal(aliasedSort.rows[0].Consignee, 'Alpha Buyer', 'UI importer sort must resolve source aliases such as Consignee');
  const filtered = await jsonGet(`/api/files/${uploadedId}/data?country=Niger&importer=Alpha`);
  assert.equal(filtered.total_count, 1, 'file filters must retain exact country/company scope');
  for (const query of ['limit=-1','limit=0','limit=1001','limit=abc','limit=1.5','offset=-1','limit=1&limit=2']) {
    assert.equal((await fetch(`${base}/api/files/${uploadedId}/data?${query}`)).status, 400, `invalid pagination: ${query}`);
  }
  const countries = await jsonGet(`/api/countries?${fileScope}`);
  assert.equal(countries.find(row => row.country === 'Niger').importers_count, 2);
  const niger = await jsonGet(`/api/countries/Niger/summary?${fileScope}`);
  assert.equal(niger.total_export_value, 300, 'Niger must not include Nigeria');
  const importers = await jsonGet(`/api/countries/Niger/importers?${fileScope}`);
  assert.equal(importers.length, 2);
  const alpha = await jsonGet(`/api/countries/Niger/Alpha/details?${fileScope}`);
  assert.equal(alpha.length, 1, 'Alpha must not include Alpha Trading or Nigerian records');
  assert.equal(alpha[0].total_value, 100);
  const statsAlpha = await jsonGet(`/api/stats/importers/Alpha/summary?country=Niger&${fileScope}`);
  assert.equal(statsAlpha.total_export_value, 100); assert.equal(statsAlpha.total_shipments, 1);
  const statsImporters = await jsonGet(`/api/stats/countries/Niger/importers?${fileScope}`);
  assert.equal(statsImporters.length, 2);
  assert.deepEqual(await jsonGet('/api/countries?file_id=missing-synthetic-file'), [], 'missing file scope must not silently widen to all files');
  for (const scope of ['file_id=', 'file_id=missing&' + fileScope, '%66ile_id=missing']) {
    assert.deepEqual(await jsonGet('/api/countries?' + scope), []);
    assert.equal((await jsonGet('/api/countries/Niger/summary?' + scope)).importers_count, 0);
    assert.deepEqual(await jsonGet('/api/countries/Niger/importers?' + scope), []);
    assert.deepEqual(await jsonGet('/api/countries/Niger/Alpha/details?' + scope), []);
  }
  const savedHistory = await fetch(`${base}/api/files/${uploadedId}/save-to-history`, { method: 'POST' });
  assert.equal(savedHistory.status, 200);
  const savedHistoryBody = await savedHistory.json();
  assert.equal(savedHistoryBody.success, true); assert.equal(savedHistoryBody.data.row_count, 4);
  assert.ok(JSON.parse(fs.readFileSync(path.join(testRoot, 'persistence.json'), 'utf8')).some(file => file.id === uploadedId && file.row_count === 4), 'history save must be durable');
  const history = await jsonGet('/api/stats/history-files');
  assert.ok(!history.data.some(file => file.file_name === validName), 'test-mode records must remain excluded from the real history listing');

  const shipmentUpload = new FormData();
  shipmentUpload.append('file', new Blob([[
    'Date,Importer,Exporter,Country,Item,TOT_FC,Invoice No',
    '2026-01-01,Alpha Co.,Supplier,PK,Tea,40,001',
    '2026-01-01,Alpha Co,Supplier,Pakistan,Rice,60,001',
    '2026-01-01,Alpha Co,Supplier,PK,Spices,80,002',
    '2026-01-01,Alpha Co,Supplier,AE,Oil,90,001',
  ].join('\n')]), 'shipment-boundaries.csv');
  const shipmentResponse = await fetch(base + '/api/files/upload', { method: 'POST', body: shipmentUpload });
  assert.equal(shipmentResponse.status, 201);
  const shipmentBody = await shipmentResponse.json();
  const shipmentRoute = '/api/files/' + (shipmentBody.data?.id || shipmentBody.id) + '/data';
  const grouped = await jsonGet(shipmentRoute + '?group_shipments=true&limit=1');
  assert.equal(grouped.total_count, 3);
  assert.equal(grouped.rows[0].item, 'Tea, Rice');
  assert.equal(grouped.rows[0].total_fc_usd, 100);
  assert.equal((await jsonGet(shipmentRoute)).total_count, 4);
  const byAlias = await jsonGet(shipmentRoute + '?group_shipments=true&country=Pakistan&importer=Alpha%20Co');
  assert.equal(byAlias.total_count, 2);
  assert.equal(byAlias.rows[0].total_fc_usd, 100);
  assert.equal((await jsonGet(shipmentRoute + '?country=Pakistan')).total_count, 1);

  const fullByFileId = await fetch(`${base}/api/export`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dataset: 'files', file_id: uploadedId, format: 'csv', filenamePrefix: 'EdgeView_By_File' }) });
  assert.equal(fullByFileId.status, 200, 'file-ID export must avoid a full browser-to-server row payload');
  assert.match(await fullByFileId.text(), /Unicode Pharma/);
  const missingFileExport = await fetch(`${base}/api/export`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dataset: 'files', file_id: 'missing', format: 'csv' }) });
  assert.equal(missingFileExport.status, 404, 'missing file export must not produce a wider dataset');

  const groupedForExport = await jsonGet(shipmentRoute + '?group_shipments=true&country=Pakistan&importer=Alpha%20Co&search=Tea');
  assert.equal(groupedForExport.total_count, 1);
  assert.equal(groupedForExport.rows[0].ITEM, 'Tea', 'fixture must preserve the conflicting first raw item');
  assert.ok([40, '40'].includes(groupedForExport.rows[0].TOT_FC), 'fixture must preserve the conflicting first raw value');
  const groupedExportPayload = { dataset: 'files', title: 'Grouped Release Fixture', records: groupedForExport.rows, filenamePrefix: 'EdgeView_Grouped_QA' };
  const assertGroupedCsv = csv => {
    const rows = csv.trim().split('\r\n');
    assert.equal(rows.length, 2, 'grouped CSV must contain one header and exactly one data row');
    assert.equal(rows[1], '"01-01-2026","Alpha Co.","PK","Supplier","Tea, Rice","100.00"', 'grouped CSV must bind the grouped products and value to the same row');
  };
  const assertGroupedPdf = bytes => {
    const text = extractPdfText(bytes);
    const normalized = text.replace(/\s+/g, '');
    assert.ok(normalized.includes('Tea,Rice100.00'), 'PDF must bind the grouped products and value to one row');
    assert.ok(!normalized.includes('Tea40') && !normalized.includes('40.00'), 'PDF must not prefer the first raw line value');
  };
  const assertGroupedDocx = content => {
    new SaxesParser({ xmlns: true }).write(content).close();
    const texts = [...content.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map(match => match[1]);
    assert.ok(texts.includes('Tea, Rice'), 'DOCX must preserve all grouped products');
    assert.ok(texts.includes('100.00'), 'DOCX must preserve the grouped value');
    assert.ok(!texts.includes('40.00') && !texts.includes('40'), 'DOCX must not contain the first raw line value');
    assert.ok(texts.indexOf('100.00') > texts.indexOf('Tea, Rice'), 'DOCX must preserve row field order');
  };
  const assertGroupedXlsx = async bytes => {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(bytes);
    assert.equal(workbook.worksheets.length, 1, 'grouped workbook must have exactly one worksheet');
    const sheet = workbook.worksheets[0];
    assert.deepEqual(sheet.getRow(1).values.slice(1).map(cell => cell?.text ?? cell), ['Date', 'Importer', 'Country', 'Exporter', 'Item', 'Total FC (USD)'], 'grouped workbook must retain the column/cell association');
    assert.equal(sheet.actualRowCount, 2, 'grouped workbook must contain exactly one data row');
    const row = sheet.getRow(2);
    assert.equal(row.getCell(5).text, 'Tea, Rice', 'Item cell must contain the combined products');
    assert.equal(row.getCell(6).text, '100.00', 'the same worksheet row must contain the grouped value');
    assert.ok(![...row.values].includes('40') && ![...row.values].includes(40), 'the grouped worksheet row must not contain the first raw line value');
  };
  for (const format of ['csv', 'xlsx', 'docx', 'pdf', 'all']) {
    const response = await fetch(`${base}/api/export`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...groupedExportPayload, format }) });
    assert.equal(response.status, 200, `grouped export ${format}`);
    assert.equal(response.headers.get('x-export-failed-formats'), null, `every grouped export format must succeed: ${format}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (format === 'csv') assertGroupedCsv(bytes.toString('utf8'));
    else if (format === 'xlsx') await assertGroupedXlsx(bytes);
    else if (format === 'pdf') assertGroupedPdf(bytes);
    else {
      const archive = await JSZip.loadAsync(bytes);
      if (format === 'all') {
        for (const extension of ['csv', 'xlsx', 'docx', 'pdf']) {
          const members = Object.entries(archive.files).filter(([member, data]) => !data.dir && member.endsWith(`.${extension}`));
          assert.equal(members.length, 1, `ZIP must contain exactly one grouped ${extension} artifact`);
          const [member, data] = members[0];
          if (extension === 'csv') assertGroupedCsv(await data.async('string'));
          else if (extension === 'xlsx') await assertGroupedXlsx(await data.async('nodebuffer'));
          else if (extension === 'pdf') assertGroupedPdf(await data.async('nodebuffer'));
          else {
            const document = await JSZip.loadAsync(await data.async('nodebuffer'));
            assertGroupedDocx(await document.file('word/document.xml').async('string'));
          }
        }
      } else {
        const document = await JSZip.loadAsync(bytes);
        assertGroupedDocx(await document.file('word/document.xml').async('string'));
      }
    }
  }

  const exportRecords = [
    { id: 'chosen', Date: '2026-01-01', Importer: 'Chosen Company', Country: 'Niger', Exporter: 'Fixture Exporter', Item: 'Fixture Product', TOT_FC: 100 },
    { id: 'excluded', Date: '2026-01-02', Importer: 'Excluded Company', Country: 'Nigeria', Exporter: 'Fixture Exporter', Item: 'Fixture Product', TOT_FC: 200 },
  ];
  const exportPayload = { dataset: 'files', title: 'Release Fixture', records: exportRecords, selectedRows: ['chosen'], filenamePrefix: 'EdgeView_QA' };
  for (const format of ['csv','xlsx','docx','pdf','all']) {
    const response = await fetch(`${base}/api/export`, { method: 'POST', headers: { 'Content-Type':'application/json' }, body: JSON.stringify({ ...exportPayload, format }) });
    assert.equal(response.status, 200, `export ${format}`);
    assert.ok(response.headers.get('content-disposition')?.includes('attachment'));
    assert.equal(response.headers.get('x-export-failed-formats'), null, `all requested formats must succeed: ${format}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    assert.ok(bytes.length > 50);
    if (format === 'csv') {
      assert.match(bytes.toString('utf8'), /Chosen Company/); assert.doesNotMatch(bytes.toString('utf8'), /Excluded Company/);
    } else if (format === 'pdf') assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
    else {
      const archive = await JSZip.loadAsync(bytes);
      if (format === 'xlsx' || format === 'docx') {
        const member = format === 'docx' ? 'word/document.xml' : 'xl/sharedStrings.xml';
        const content = await archive.file(member).async('string');
        assert.match(content, /Chosen Company/); assert.doesNotMatch(content, /Excluded Company/);
      } else {
        for (const extension of ['csv','xlsx','docx','pdf']) assert.ok(Object.keys(archive.files).some(name => name.endsWith(`.${extension}`)), `ZIP contains ${extension}`);
      }
    }
  }
  for (const patch of [{ selectedRows: ['missing'] }, { selectedRows: ['chosen','missing'] }, { format: 'exe' }, { records: {} }]) {
    const response = await fetch(`${base}/api/export`, { method: 'POST', headers: { 'Content-Type':'application/json' }, body: JSON.stringify({ ...exportPayload, format: 'csv', ...patch }) });
    assert.equal(response.status, 400, 'invalid export or stale selection must not produce a wider download');
  }

  const missingDeleteResponse = await fetch(`${base}/api/files/missing-synthetic-file`, { method: 'DELETE' });
  assert.equal(missingDeleteResponse.status, 404, 'deleting an unknown file id must be a no-op');
  const deleteResponse = await fetch(`${base}/api/files/${encodeURIComponent(uploadedId)}`, { method: 'DELETE' });
  const deleteBody = await deleteResponse.json();
  assert.ok([200, 207].includes(deleteResponse.status), JSON.stringify(deleteBody));
  assert.equal(deleteBody.success, true);
  assert.equal(deleteBody.persisted, true, 'release delete must confirm the primary durable record was removed');
  const remainingShipmentId = shipmentBody.data?.id || shipmentBody.id;
  const filesAfterDelete = await jsonGet('/api/files');
  assert.ok(!filesAfterDelete.some(file => file.id === uploadedId), 'deleted file must disappear from the active file list');
  assert.ok(filesAfterDelete.some(file => file.id === remainingShipmentId), 'deletion must not remove unrelated files');
  const persistedAfterDelete = JSON.parse(fs.readFileSync(path.join(testRoot, 'persistence.json'), 'utf8'));
  assert.ok(!persistedAfterDelete.some(file => file.id === uploadedId), 'deleted file must not remain in durable persistence');
  assert.ok(persistedAfterDelete.some(file => file.id === remainingShipmentId), 'durable deletion must preserve unrelated records');

  const legacyProvider = await fetch(`${base}/api/settings/test`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ service: 'firecrawl' }),
  });
  assert.equal(legacyProvider.status, 400);

  const invalidSettings = await fetch(`${base}/api/settings`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ groq_enabled: 'yes' }),
  });
  assert.equal(invalidSettings.status, 400);
  const unsupportedSettings = await fetch(`${base}/api/settings`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ primary_ai_provider: 'GROQ', provider_weights: { apify: 100 } }),
  });
  assert.equal(unsupportedSettings.status, 400);
  assert.equal((await unsupportedSettings.json()).code, 'UNSUPPORTED_V1_SETTING');
  assert.equal((await (await fetch(`${base}/api/settings`)).json()).primary_ai_provider, 'NVIDIA', 'rejected configuration must not partially save');
  const arraySettings = await fetch(`${base}/api/settings`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '[]' });
  assert.equal(arraySettings.status, 400);

  const oversizedIdentity = await fetch(`${base}/api/enrich/company`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ company_name: 'x'.repeat(301), country: 'Sri Lanka' }),
  });
  assert.equal(oversizedIdentity.status, 400);

  const settings = await (await fetch(`${base}/api/settings`)).json();
  for (const name of ['serper_api_key', 'hunter_api_key', 'nvidia_api_key', 'groq_api_key']) assert.equal(settings[name], '');
  for (const legacy of ['firecrawl_api_key', 'tavily_api_key', 'exa_api_key', 'linkup_api_key', 'apify_api_key', 'gemini_api_key']) {
    assert.equal(Object.hasOwn(settings, legacy), false, `legacy setting leaked through V1 API: ${legacy}`);
  }

  const savedSettingsResponse = await fetch(`${base}/api/settings`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ primary_ai_provider: 'GROQ', hunter_enabled: false }),
  });
  assert.equal(savedSettingsResponse.status, 200);
  const persistedSettings = await (await fetch(`${base}/api/settings`)).json();
  assert.equal(persistedSettings.primary_ai_provider, 'GROQ');
  assert.equal(persistedSettings.hunter_enabled, false);

  const providerMetrics = await (await fetch(`${base}/api/governor/provider-metrics`)).json();
  assert.deepEqual(Object.keys(providerMetrics.report).sort(), ['groq', 'hunter', 'nvidia', 'serper']);
  for (const metric of Object.values(providerMetrics.report)) {
    assert.ok(['available', 'cooldown', 'suppressed', 'disabled', 'unconfigured'].includes(metric.routingState));
    assert.equal(metric.status === 'healthy', false, 'GET telemetry must not fabricate a successful live check');
    assert.equal(metric.successRate === null || (metric.successRate >= 0 && metric.successRate <= 1), true);
    if (metric.requestCount === 0) {
      assert.equal(metric.successRate, null);
      assert.equal(metric.averageLatencyMs, null, 'no completed retrieval samples must not produce an average');
    }
    assert.equal(metric.lastDiagnosticLatencyMs, null, 'passive telemetry must not fabricate a diagnostic timing');
  }

  const systemHealth = await (await fetch(`${base}/api/system/health`)).json();
  assert.deepEqual(Object.keys(systemHealth.providers).sort(), ['groq', 'hunter', 'nvidia', 'serper']);

  const runtimeState = await (await fetch(`${base}/api/runtime/state`)).json();
  assert.deepEqual(Object.keys(runtimeState.providers).sort(), ['groq', 'hunter', 'nvidia', 'serper']);
  assert.equal(runtimeState.capabilities?.company_enrichment?.available, false, 'research must be unavailable without Serper in isolated release smoke');
  assert.equal(runtimeState.capabilities?.company_enrichment?.dependencies?.includes('serper'), true);
  for (const legacy of ['firecrawl', 'tavily', 'exa', 'linkup', 'apify', 'gemini']) {
    assert.equal(Object.hasOwn(runtimeState.resources, legacy), false, `legacy resource appeared in V1 runtime state: ${legacy}`);
  }

  const unavailableResearch = await fetch(`${base}/api/enrich/company`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ company_name: 'Release Smoke Company', country: 'Kenya' }),
  });
  const unavailableResearchBody = await unavailableResearch.json();
  assert.equal(unavailableResearch.status, 503);
  assert.equal(unavailableResearchBody.code, 'CAPABILITY_UNAVAILABLE');
  assert.match(unavailableResearchBody.remediation || '', /Serper/i);

  const logs = await (await fetch(`${base}/api/logs/system?tail=50000`)).json();
  assert.ok(Array.isArray(logs));
  assert.ok(logs.length <= 1000, 'runtime log API must remain bounded');
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const modelResponse = await fetch(`${base}/api/ai/models?provider=unsupported&refresh=true`);
    assert.equal(modelResponse.status, 400);
  }
  const throttledModels = await fetch(`${base}/api/ai/models?refresh=true`);
  assert.equal(throttledModels.status, 429, 'model discovery GET must have a bounded request budget');
  assert.ok(Number(throttledModels.headers.get('retry-after')) > 0);
  const throttledBody = await throttledModels.json();
  assert.equal(throttledBody.code, 'LOCAL_RATE_LIMITED');
  let uploadThrottled = false;
  for (let attempt = 0; attempt <= 120; attempt += 1) {
    const emptyUpload = await fetch(`${base}/upload`, { method: 'POST' });
    if (emptyUpload.status === 429) { uploadThrottled = true; break; }
    assert.equal(emptyUpload.status, 400, 'empty upload must be rejected without storing data');
  }
  assert.equal(uploadThrottled, true, 'non-API upload alias must share the mutation request budget');
  assert.equal((await fetch(`${base}/files/upload`, { method: 'POST' })).status, 429, 'another upload alias cannot bypass the budget');
  console.log('PASS EdgeView production release smoke');
} finally {
  if (child.exitCode === null && child.signalCode === null) {
    const stopped = new Promise(resolve => child.once('exit', resolve));
    child.kill('SIGTERM'); await stopped;
  }
  try { fs.rmSync(testRoot, { recursive: true, force: true }); } catch {}
}
