import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { processExportRequest } from '../export_manager';
import { extractPdfText, pdfTextContains } from './pdf_inspect';
import { processAndValidateExportResponse } from '../../src/utils/exportValidator';

const columns = [{ key: 'Date', header: 'Date' }, { key: 'Item', header: 'Item' }, { key: 'Note', header: 'Note' }];
const records = [
  { Date: 'DATE-FIRST-001', Item: 'Item A & B <exact>', Note: 'Word '.repeat(250) + 'TAIL-MARKER-XQ77' },
  { Date: 'DATE-LAST-002', Item: 'Item Last', Note: 'Short note' },
];
const common = { dataset: 'files', title: 'Fixture & audit', records, columns };
const pdf = await processExportRequest({ ...common, format: 'pdf' });
const pdfText = extractPdfText(pdf.buffer as Buffer);
assert.ok(pdfTextContains(pdfText, 'TAIL-MARKER-XQ77'), 'long PDF cell must not be clipped');
assert.ok(pdfTextContains(pdfText, 'DATE-LAST-002'), 'following PDF record retained');
const docx = await processExportRequest({ ...common, format: 'docx' });
const xml = await (await JSZip.loadAsync(docx.buffer)).file('word/document.xml')!.async('string');
assert.ok(xml.includes('Item A &amp; B &lt;exact&gt;'));
assert.ok(xml.includes('Fixture &amp; audit'));
assert.ok(!xml.includes('&amp;amp;') && !xml.includes('&amp;lt;'), 'single escaping preserves displayed source text');
const xlsxTooLong = [{ Note: 'x'.repeat(32768) }];
await assert.rejects(processExportRequest({ ...common, records: xlsxTooLong, format: 'xlsx' }), /32,767-character/);
await assert.rejects(processExportRequest({ ...common, records: [{ Note: '医院' }], format: 'pdf' }), /unsupported/);
const unicodeZip = await processExportRequest({ ...common, records: [{ Note: '医院' }], format: 'all' });
assert.deepEqual(unicodeZip.failedFormats, ['PDF']);
const zip = await JSZip.loadAsync(unicodeZip.buffer);
assert.equal(Object.values(zip.files).filter(f=>!f.dir).length, 3);
const partial = await processAndValidateExportResponse(new Response(new Uint8Array(unicodeZip.buffer as Buffer),
  { headers: { 'Content-Type': 'application/zip', 'X-Export-Failed-Formats': 'PDF' } }), 'all');
assert.deepEqual(partial.failedFormats, ['PDF']);
const valid = await processAndValidateExportResponse(new Response('"Column"\r\n"<script>literal</script>"',
  { headers: { 'Content-Type': 'text/csv' } }), 'csv');
assert.ok((await valid.blob.text()).includes('<script>literal</script>'));
console.log('PASS PDF tail preservation, DOCX literal text, format bounds, partial ZIP warning, and quoted CSV markup');
