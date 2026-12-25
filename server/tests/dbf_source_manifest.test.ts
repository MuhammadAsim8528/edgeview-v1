import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'edgeview-dbf-manifest-'));
process.env.EDGEVIEW_TEST_MODE = '1';
process.env.EDGEVIEW_TEST_DB_DIR = temp;
process.env.EDGEVIEW_V1_DATA_DIR = path.join(temp, 'runs');
import { createDbfSourceManifest, resolveDbfSourcePath } from '../source_manifest';
import { decodeWindows1252 } from '../text_encoding';
import { parseDBFBuffer, parseFile } from '../parsers';

function makeDbf(deleted = false) {
  const fields = [{ name: 'BE_LINK', type: 'C', length: 8 }, { name: 'QTY', type: 'N', length: 4 }, { name: 'BE_DATE', type: 'D', length: 8 }];
  const recordLength = 1 + fields.reduce((sum, field) => sum + field.length, 0);
  const headerLength = 32 + fields.length * 32 + 1 + 263;
  const buffer = Buffer.alloc(headerLength + recordLength * 2 + 1, 0);
  buffer[0] = 0x30; buffer.writeUInt32LE(2, 4); buffer.writeUInt16LE(headerLength, 8); buffer.writeUInt16LE(recordLength, 10); buffer[29] = 3;
  for (const [index, field] of fields.entries()) {
    const offset = 32 + index * 32;
    buffer.write(field.name, offset, 'ascii'); buffer[offset + 11] = field.type.charCodeAt(0); buffer[offset + 16] = field.length;
  }
  buffer[32 + fields.length * 32] = 0x0d;
  buffer[headerLength + recordLength * 2] = 0x1a;
  for (let index = 0; index < 2; index++) {
    const offset = headerLength + index * recordLength;
    buffer[offset] = deleted && index === 0 ? 0x2a : 0x20;
    buffer.write(`LINK00${index + 1}`, offset + 1, 'latin1');
    buffer.write(String(index + 2).padStart(4, ' '), offset + 9, 'latin1');
    buffer.write('20260101', offset + 13, 'latin1');
  }
  return buffer;
}

const manifest = createDbfSourceManifest(makeDbf(true));
assert.equal(manifest.active_records, 1);
assert.equal(manifest.deleted_records, 1);
const activeId = manifest.rows.find(row => !row.deleted)!.source_row_id;
const parsed = await parseFile('deleted.nvl', makeDbf(true));
assert.equal(parsed.rows.length, 1);
assert.equal(parsed.rows[0]._source_row_id, activeId, 'deleted physical rows must not shift source identity');
assert.equal(parsed.rows[0].QTY, 3);
assert.equal(parsed.rows[0].BE_DATE, '20260101');
assert.equal(resolveDbfSourcePath(parsed.source_manifest!), parsed.source_manifest!.source_file_path);
assert.equal(resolveDbfSourcePath({ ...manifest, file_sha256: '../escape' }), null, 'source resolver must reject non-digest identities');
assert.equal(resolveDbfSourcePath({ ...manifest, source_file_path: path.join(temp, 'outside.dbf') }), path.join(temp, 'runs', 'source-datasets', `${manifest.file_sha256}.dbf`), 'persisted arbitrary path must not control source lookup');
fs.rmSync(temp, { recursive: true, force: true });
assert.throws(() => createDbfSourceManifest(makeDbf(true).subarray(0, 40)), /incomplete|inconsistent/);
assert.equal(decodeWindows1252(Buffer.from([0x80])), '€', 'Windows-1252 Euro sign must not decode as a control character');
const highByte = makeDbf(true);
highByte[manifest.rows[1].offset + 1] = 0x80;
const highByteManifest = createDbfSourceManifest(highByte);
assert.equal(highByteManifest.rows[1].record_sha256.length, 64);
const highByteParsed = await parseFile('high-byte.nvl', highByte);
assert.equal(highByteParsed.rows[0].BE_LINK, '€INK002', 'binary parser must use the declared Windows-1252 code page');
assert.equal(decodeWindows1252(Buffer.from([0xE9])), 'é');
const allDeleted = makeDbf(true);
allDeleted[manifest.rows[1].offset] = 0x2a;
assert.throws(() => createDbfSourceManifest(allDeleted), /no active records/);
console.log('PASS deleted DBF identity and malformed structure rejection');
