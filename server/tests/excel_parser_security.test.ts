import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { parseFile } from '../parsers';
import { generateXlsxWorkbook } from '../export_manager';

const workbook = new ExcelJS.Workbook();
const sheet = workbook.addWorksheet('Input');
sheet.addRow(['Company', 'Country', 'Amount']);
sheet.addRow(['Slim Pharmaceuticals', 'Sri Lanka', 1250]);
// Exercise ExcelJS's extended conditional-format path, which calls UUID v4.
sheet.addConditionalFormatting({
  ref: 'C2',
  rules: [{ type: 'iconSet', iconSet: '3Stars', priority: 1, cfvo: [
    { type: 'percent', value: 0 }, { type: 'percent', value: 33 }, { type: 'percent', value: 67 },
  ] }],
});
const input = Buffer.from(await workbook.xlsx.writeBuffer() as ArrayBuffer);
const zip = await JSZip.loadAsync(input);
const sheetXml = await zip.file('xl/worksheets/sheet1.xml')!.async('string');
assert.match(sheetXml, /<x14:cfRule[^>]+id="\{[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\}"/i);
const parsed = await parseFile('fixture.xlsx', input);
assert.equal(parsed.file_type, 'Excel');
assert.deepEqual(parsed.columns, ['Company', 'Country', 'Amount']);
assert.equal(parsed.rows.length, 1);
assert.equal(parsed.rows[0].Company, 'Slim Pharmaceuticals');
assert.equal(parsed.rows[0].Amount, 1250);

const legacy = await parseFile('fixture.xls', Buffer.from('not-a-legacy-workbook'));
assert.match(legacy.error || '', /not accepted/i);

const output = await generateXlsxWorkbook('Safe Export', [
  { key: 'company', header: 'Company' },
  { key: 'note', header: 'Note' },
], [{ company: 'Example Pharma', note: '=HYPERLINK("https://evil.example")' }]);
const check = new ExcelJS.Workbook();
await check.xlsx.load(output as any);
assert.equal(check.worksheets[0].getCell('B2').value, "'=HYPERLINK(\"https://evil.example\")");
console.log('PASS safe XLSX parsing and export');

// Sparse physical rows must not be mistaken for a dense prefix of the sheet.
const sparseWorkbook = new ExcelJS.Workbook();
const sparseSheet = sparseWorkbook.addWorksheet('Sparse');
sparseSheet.addRow(['Company', 'Country', 'Amount']);
sparseSheet.getCell('A3').font = { bold: true }; // Style-only row is not a record.
sparseSheet.getRow(5).values = ['Fixture A', 'PK', 0];
sparseSheet.getRow(9).values = ['Fixture B', 'KE', 42];
sparseSheet.getRow(17).values = ['Fixture C', 'UG', { formula: '1+1', result: 2 }];
const sparseInput = Buffer.from(await sparseWorkbook.xlsx.writeBuffer() as ArrayBuffer);
const sparseParsed = await parseFile('sparse.xlsx', sparseInput);
assert.equal(sparseParsed.error, undefined);
assert.deepEqual(sparseParsed.source_columns, ['Company', 'Country', 'Amount']);
assert.deepEqual(sparseParsed.rows.map(row => [row.Company, row.Country, row.Amount]), [
  ['Fixture A', 'PK', 0], ['Fixture B', 'KE', 42], ['Fixture C', 'UG', 2],
]);
console.log('PASS sparse XLSX rows retained in source order');
