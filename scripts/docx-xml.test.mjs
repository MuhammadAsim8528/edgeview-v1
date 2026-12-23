import assert from 'node:assert/strict';
import { SaxesParser } from 'saxes';
import JSZip from 'jszip';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'edge-docx-'));
Object.assign(process.env, { EDGEVIEW_TEST_MODE: '1', EDGEVIEW_TEST_DB_DIR: root,
  EDGEVIEW_SQLITE_DB: path.join(root, 'test.db'), EDGEVIEW_JSON_DB: path.join(root, 'rows.json'),
  EDGEVIEW_CONFIG: path.join(root, 'config.json'), EDGEVIEW_V1_DATA_DIR: path.join(root, 'runs') });
const docx = await import('../server/docx_stream.ts');
const label = 'A & B <test>';
const reports = [
  await docx.generateGenericDocxReportStream(label, [{ header: label, key: 'item' }],
    [{ item: label + '\0\u000b\u{1f4e6}' }]),
  await docx.generateDocxReportStream([], 'importer', new Map()),
  await docx.generateInternationalImporterDirectoryDocx([], new Map(), {
    title: label, countrySections: [{ country: 'Trinidad & Tobago', importers: [] }],
  }),
];
let parsed = 0;
for (const bytes of reports) {
  const archive = await JSZip.loadAsync(bytes, { checkCRC32: true });
  assert.ok(archive.file('word/document.xml'));
  for (const entry of archive.file(/\.(xml|rels)$/)) {
    const content = await entry.async('string');
    const parser = new SaxesParser({ xmlns: true });
    let text = '';
    let headingSpacing = false;
    parser.on('opentag', node => {
      if (node.name === 'w:spacing' && node.attributes['w:before']?.value === '300'
        && node.attributes['w:after']?.value === '120') headingSpacing = true;
    });
    parser.on('text', value => { text += value; });
    parser.write(content).close();
    if (bytes === reports[2] && entry.name === 'word/document.xml') {
      assert.ok(text.includes('TRINIDAD & TOBAGO'));
      assert.ok(headingSpacing);
    }
    if (bytes === reports[0] && entry.name === 'word/document.xml') {
      assert.equal(text.split(label).length - 1, 3);
      assert.ok(text.includes('\ufffd\ufffd\u{1f4e6}'));
    }
    parsed++;
  }
}
console.log('PASS 3 DOCX containers, XML parts:', parsed);
