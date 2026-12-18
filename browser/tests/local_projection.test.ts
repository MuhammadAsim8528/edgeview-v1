import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseLocalFile, parseLocalText, projectLocalDataset, filterLocalRows, exportReviewedCsv, LIMITS } from '../src/local_projection';
const text = 'Shipment ID,Date,Country,Importer,Exporter,Item,TOT_FC\r\n' +
  'S1,2026-09-01,Kenya,Buyer,Seller,"Product A, detail",100.000001\r\n' +
  'S1,2026-09-01,Kenya,Buyer,Seller,"Product B\nextra",100.000002\r\n' +
  'S1,2026-09-01,Uganda,Buyer,Seller,Other,0\r\n';
test('exact grouped lines, unchanged original values and complete filtered projection', () => {
  const dataset = parseLocalText(text, ',');
  const original = structuredClone(dataset);
  assert.equal(dataset.rows.length,3);
  assert.equal(dataset.rows[0].Item,'Product A, detail');
  assert.equal(dataset.rows[1].Item,'Product B\nextra');
  assert.equal(projectLocalDataset(dataset,null).filter(row=>row.amount===null).length,2);
  const projected = projectLocalDataset(dataset,{column:'TOT_FC',currency:'USD',semantics:'line',reviewed:true});
  assert.equal(projected.length,2);
  assert.equal(projected[0].amount,'200.000003');
  assert.equal(projected[1].amount,'0');
  assert.equal(filterLocalRows(projected,{country:'KENYA',importer:'buyer',product:'extra'}).length,1);
  assert.equal(filterLocalRows(projected,{country:'Kenya',importer:'Buy',product:''}).length,0);
  assert.ok(exportReviewedCsv(projected).includes('"200.000003"'));
  assert.deepEqual(dataset,original);
});
test('reviewed header semantics are explicit and currency fails closed', () => {
  const dataset = parseLocalText(text.replace('100.000002','100.000001'), ',');
  const mapping = {column:'TOT_FC',currency:'USD',semantics:'repeated-header',reviewed:true} as const;
  assert.equal(projectLocalDataset(dataset,mapping)[0].amount,'100.000001');
  assert.equal(projectLocalDataset(parseLocalText(text,','),mapping)[0].amount,null);
  assert.equal(projectLocalDataset(dataset,{...mapping,currency:'non-USD'})[0].amountReason,'non-usd-currency');
  assert.equal(projectLocalDataset(dataset,{...mapping,semantics:'unknown'})[0].amountReason,'unknown-semantics');
  assert.throws(()=>projectLocalDataset(dataset,{...mapping,column:'Total Value (USD)'}),/original source amount column/);
});
test('strict UTF-8, source bounds, quoting and duplicate/reserved headers', async () => {
  assert.deepEqual(parseLocalText('A\tB\n1\t\n','\t').rows,[{A:'1',B:''}]);
  assert.throws(()=>parseLocalText('A,A\n1,2\n',','),/unique/);
  assert.throws(()=>parseLocalText('__proto__,B\n1,2\n',','),/Reserved/);
  assert.throws(()=>parseLocalText('A,B\n1\n',','),/width/);
  assert.throws(()=>parseLocalText('A,B\n"x,y\n',','),/Malformed/);
  assert.throws(()=>parseLocalText('A,B\n1,'+'x'.repeat(LIMITS.cellLength+1),','),/character/);
  assert.throws(()=>parseLocalText('A,B\n'+'1,2\n'.repeat(LIMITS.rows+1),','),/row\/cell/);
  await assert.rejects(parseLocalFile(new File([new Uint8Array([0xff,0xfe])],'bad.csv')),/UTF-8/);
  await assert.rejects(parseLocalFile(new File([new Uint8Array(LIMITS.bytes+1)],'large.csv')),/10 MiB/);
  await assert.rejects(parseLocalFile(new File(['A,B\n1,2'],'bad.xls')),/CSV, TSV or standard XLSX/);
  assert.equal((await parseLocalFile(new File([text],'fixture.csv'))).rows.length,3);
});
test('derived export escapes formula-like source values and preserves exact money text', () => {
  const data = parseLocalText('Date,Country,Importer,Exporter,Item,TOT_FC\n2026-09-01,Kenya,Buyer,Seller,=1+1,1.00001\n',',');
  const csv = exportReviewedCsv(projectLocalDataset(data,{column:'TOT_FC',currency:'USD',semantics:'line',reviewed:true}));
  assert.ok(csv.includes(String.fromCharCode(39) + '=1+1'));
  assert.ok(csv.includes('"1.00001"'));
});
