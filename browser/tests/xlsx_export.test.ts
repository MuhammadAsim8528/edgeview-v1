import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BlobReader, ZipReader, TextWriter } from '@zip.js/zip.js/index-native.js';
import { exportReviewedXlsx } from '../src/xlsx_export';
import { parseLocalFile, projectLocalDataset, filterLocalRows, type DisplayRow } from '../src/local_projection';
import { XLSX_EXPORT_LIMITS as limits } from '../src/limits';
import { fixtureFile, zipParts, xlsxParts } from './xlsx_fixture';

const mapping = {column:'TOT_FC',currency:'USD',semantics:'line',reviewed:true} as const;
async function fixture() { return parseLocalFile(fixtureFile(await zipParts(xlsxParts()))); }
const decode = (blob: Blob) => parseLocalFile(new File([blob],'reviewed.xlsx'));
async function worksheetXml(blob: Blob) {
  const zip = new ZipReader(new BlobReader(blob), {useWebWorkers:false});
  try {
    const entries = await zip.getEntries();
    assert.ok(entries.every(entry=>!entry.filename.includes('externalLinks')));
    const sheet = entries.find(e=>e.filename === 'xl/worksheets/sheet1.xml');
    assert.ok(sheet && !sheet.directory);
    return await sheet.getData!(new TextWriter(),{useWebWorkers:false});
  } finally { await zip.close(); }
}

test('reviewed XLSX filtered groups preserve exact decimal, blank review state, worksheet and cached formula provenance', async () => {
  const src = await fixture();
  const projected = projectLocalDataset(src,mapping);
  const filtered = filterLocalRows(projected,{country:'Kenya',importer:'',product:''});
  assert.equal(filtered.length,2);
  const blob = await exportReviewedXlsx(filtered,src.sourceInfo);
  const xml = await worksheetXml(blob);
  assert.doesNotMatch(xml,/<f(?:[ >\/])/);
  assert.equal((xml.match(/ t="s"/g) ?? []).length,35); // 12 headers and two data rows with one empty reason cell
  const decoded = await decode(blob);
  assert.equal(decoded.rows.length,2);
  assert.deepEqual(decoded.rows.map(r=>r.Country),['Kenya','Kenya']);
  assert.equal(decoded.rows[0]['Exact amount (USD)'],'9007199254740993.000003');
  assert.equal(decoded.rows[0]['Source row indices (zero-based)'],'1;4');
  assert.equal(decoded.rows[1]['Exact amount (USD)'],'Needs review');
  assert.equal(decoded.rows[1]['Source row indices (zero-based)'],'99999');
  assert.ok(decoded.rows.every(r=>r['Source worksheet']==='Visible source' && String(r['Worksheet formula cache provenance']).includes('3 formula cell(s), 1 without saved value')));
  assert.equal(decoded.sourceInfo?.formulas,0);
});

test('literal text formula prefixes and negative exact decimals never become XLSX formulas', async () => {
  const src = await fixture();
  const row = projectLocalDataset(src,mapping)[2];
  const blob = await exportReviewedXlsx([{...row, importer:'+hello', exporter:'@literal', amount:'-9007199254740993.000001'}],src.sourceInfo);
  const xml = await worksheetXml(blob);
  assert.doesNotMatch(xml,/<f(?:[ >\/])/);
  const decoded = await decode(blob);
  assert.equal(decoded.rows[0].Products,'=cached text');
  assert.equal(decoded.rows[0].Importer,'+hello');
  assert.equal(decoded.rows[0].Exporter,'@literal');
  assert.equal(decoded.rows[0]['Exact amount (USD)'],'-9007199254740993.000001');
});

test('XLSX export preflight rejects unsupported text, outsize cells, total text and row counts',async()=>{
  const row:DisplayRow = projectLocalDataset(await fixture(),mapping)[0];
  const fail = /safe local limits or contains unsupported text/;
  await assert.rejects(exportReviewedXlsx(Array(limits.rows+1).fill(row)),fail);
  await assert.rejects(exportReviewedXlsx([{...row,item:'x'.repeat(limits.cellLength+1)}]),fail);
  await assert.rejects(exportReviewedXlsx(Array(200).fill({...row,item:'x'.repeat(limits.cellLength)})),fail);
  for (const value of ['bad\u0001','bad\r','bad_x000A_','bad\ud800','bad\uFFFD','bad\u007F','bad\uFDD0','bad\u{1FFFF}']) {
    await assert.rejects(exportReviewedXlsx([{...row,item:value}]),fail);
  }
});
