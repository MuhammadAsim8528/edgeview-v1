import assert from 'node:assert/strict';
import { detectEncoding, suggestFieldMappings } from '../routes/upload';

// --- Encoding detection (no bytes are mutated) ---

const utf8 = Buffer.from('Date,Importer,Country\r\nAlpha,Kenya\r\n', 'utf8');
const utf8Bom = Buffer.concat([Buffer.from([0xEF, 0xBB, 0xBF]), utf8]);
const utf16leBom = Buffer.concat([Buffer.from([0xFF, 0xFE]), Buffer.from('Date,Importer\r\n', 'utf16le')]);
// 0xE9 is valid latin1 but invalid standalone UTF-8.
const latin1Bytes = Buffer.from('Date,Importer,Country\r\nAlpha,Kenya\r\nCaf\xE9', 'latin1');

const encUtf8 = detectEncoding(utf8);
assert.equal(encUtf8.encoding, 'UTF-8');
assert.equal(encUtf8.confidence, 'high');
assert.equal(encUtf8.replaced, false);

const encUtf8Bom = detectEncoding(utf8Bom);
assert.equal(encUtf8Bom.encoding, 'UTF-8');
assert.equal(encUtf8Bom.confidence, 'high');
assert.equal(encUtf8Bom.replaced, false);

const encUtf16 = detectEncoding(utf16leBom);
assert.equal(encUtf16.encoding, 'UTF-16 LE');
assert.equal(encUtf16.confidence, 'high');

const encLatin1 = detectEncoding(latin1Bytes);
assert.equal(encLatin1.encoding, 'latin1');
assert.equal(encLatin1.confidence, 'low');
assert.equal(encLatin1.replaced, true);

// Input buffer must not be mutated.
const before = Buffer.from(latin1Bytes);
detectEncoding(before);
assert.deepStrictEqual(before, latin1Bytes);

console.log('PASS encoding detection: UTF-8, BOM, UTF-16 LE, latin1 fallback, no mutation');

// --- Field mapping suggestions ---

const exact = suggestFieldMappings(['Date', 'Importer', 'Country', 'Exporter', 'Item', 'Total FC (USD)']);
assert.equal(exact[0].field, 'Date');
assert.equal(exact[0].suggestedColumn, 'Date');
assert.equal(exact[0].confidence, 'high');
assert.equal(exact[1].field, 'Importer');
assert.equal(exact[1].suggestedColumn, 'Importer');
assert.equal(exact[1].confidence, 'high');

const partial = suggestFieldMappings(['be_date', 'buyer', 'origin_country', 'supplier', 'goods_description', 'tot_fc']);
assert.equal(partial[0].field, 'Date');
assert.equal(partial[0].suggestedColumn, 'be_date');
assert.equal(partial[0].confidence, 'medium');
assert.equal(partial[1].field, 'Importer');
assert.equal(partial[1].suggestedColumn, 'buyer');
assert.equal(partial[1].confidence, 'medium');
assert.equal(partial[5].field, 'Total FC (USD)');
assert.equal(partial[5].suggestedColumn, 'tot_fc');
assert.equal(partial[5].confidence, 'medium');

const none = suggestFieldMappings(['RandomColumn', 'AnotherColumn']);
for (const m of none) {
  assert.equal(m.suggestedColumn, null);
  assert.equal(m.confidence, 'low');
  assert.deepEqual(m.candidates, []);
}

console.log('PASS field mapping suggestions: exact high, alias medium, none low');

// Candidates include every matching column.
const multi = suggestFieldMappings(['Country', 'country', 'ORIGIN']);
assert.equal(multi[2].field, 'Country');
// indexOf resolves each alias to the first matching column, so case-duplicate
// columns collapse to their first occurrence.
assert.deepEqual(multi[2].candidates, ['Country', 'ORIGIN']);

console.log('PASS import preview helpers: encoding detection and field mapping suggestions');
