import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDBFBuffer, parseFile } from '../parsers';

function amountsDbf() {
  const b = Buffer.alloc(65 + 3 * 9);
  b[0] = 0x03;
  b.writeUInt32LE(3, 4);
  b.writeUInt16LE(65, 8);
  b.writeUInt16LE(9, 10);
  b.write('TOT_FC', 32, 'ascii');
  b[43] = 'N'.charCodeAt(0);
  b[48] = 8;
  b[64] = 0x0d;
  b.write('                  ', 65, 'ascii');
  b[82] = '0'.charCodeAt(0);
  b.write(' 12.00001', 83, 'ascii');
  return b;
}

test('DBF preserves a blank numeric field separately from a reported zero', async () => {
  const b = amountsDbf();
  assert.deepEqual(parseDBFBuffer(b).rows.map(r => r.TOT_FC), ['', 0, '12.00001']);
  assert.deepEqual((await parseFile('fixture.dbf', b)).rows.map(r => r.TOT_FC), ['', 0, '12.00001']);
});

test('text NVL source columns survive alias normalization in either order', async () => {
  for (const [head, row] of [
    ['TOT_FC,Total Value (USD)', '100,200'],
    ['Total Value (USD),TOT_FC', '200,100'],
    ['Total Value (USD),TOT_FC', ',100'],
  ]) {
    const [record] = (await parseFile('fixture.nvl', Buffer.from(
      `IMPORTER,${head}\nBuyer,${row}\n`
    ))).rows;
    assert.equal(record.TOT_FC, '100');
    assert.equal(record['Total Value (USD)'], row.startsWith(',') ? '' : '200');
  }
});

test('normalization does not invent a USD invoice amount or turn text into zero', async () => {
  const [unknownCurrency] = (await parseFile('fixture.nvl', Buffer.from('IMPORTER,Invoice_Value\nBuyer,123.456789123456789\n'))).rows;
  assert.equal(unknownCurrency.Invoice_Value, '123.456789123456789');
  assert.ok(!unknownCurrency['Total Value (USD)']);
  const [unknown] = (await parseFile('fixture.nvl', Buffer.from('IMPORTER,TOT_FC\nBuyer,unknown\n'))).rows;
  assert.equal(unknown.TOT_FC, 'unknown');
  assert.ok(!unknown['Total FC (USD)']);
});
