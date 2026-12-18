import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseLocalFile, parseLocalText, projectLocalDataset, filterLocalRows, summarizeLocalView, exportReviewedCsv, LIMITS } from '../src/local_projection';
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
  await assert.rejects(parseLocalFile(new File(['A,B\n1,2'],'bad.xls')),/CSV, TSV, standard XLSX or bounded dBASE III DBF/);
  assert.equal((await parseLocalFile(new File([text],'fixture.csv'))).rows.length,3);
});
test('derived export escapes formula-like source values and preserves exact money text', () => {
  const data = parseLocalText('Date,Country,Importer,Exporter,Item,TOT_FC\n2026-09-01,Kenya,Buyer,Seller,=1+1,1.00001\n',',');
  const csv = exportReviewedCsv(projectLocalDataset(data,{column:'TOT_FC',currency:'USD',semantics:'line',reviewed:true}));
  assert.ok(csv.includes(String.fromCharCode(39) + '=1+1'));
  assert.ok(csv.includes('"1.00001"'));
});

test('filtered summary uses exact grouped USD amounts, distinct rows, unresolved coverage and rejects overlap',()=>{
  const dataset=parseLocalText('Shipment ID,Date,Country,Item,TOT_FC\nA,2026-09-01,Canada,A,9007199254740993.000003\nB,2026-09-02,Canada,B,-0.000002\nC,2026-09-03,Canada,C,\nD,2026-09-04,Mexico,D,2\n',',');
  const mapping={column:'TOT_FC',currency:'USD',semantics:'line',reviewed:true} as const;
  const projected=projectLocalDataset(dataset,mapping);
  const rows=filterLocalRows(projected,{country:'Canada',importer:'',product:''});
  assert.deepEqual(summarizeLocalView(rows),{groups:3,sourceRows:3,knownGroups:2,unresolvedGroups:1,knownUsdSubtotal:'9007199254740993.000001',coverage:'partial'});
  assert.equal(summarizeLocalView([...rows,rows[0]]).coverage,'inconsistent');
  assert.equal(summarizeLocalView([...rows,rows[0]]).knownUsdSubtotal,null);
  assert.equal(summarizeLocalView(projectLocalDataset(dataset,{...mapping,currency:'non-USD'})).knownUsdSubtotal,null);
  assert.equal(summarizeLocalView(projectLocalDataset(dataset,null)).coverage,'unreviewed');
  assert.equal(summarizeLocalView([]).coverage,'empty');
  assert.equal(summarizeLocalView([{...rows[0],amount:'1e50'}]).coverage,'inconsistent');
  const huge='9'.repeat(90);
  const hugeRows=projectLocalDataset(parseLocalText('Date,Country,Item,TOT_FC\n2026-01-01,Canada,A,'+huge+'e50\n',','),mapping);
  assert.equal(summarizeLocalView(hugeRows).knownUsdSubtotal,huge+'0'.repeat(50));
});

test('public US Census monthly Canada exports aggregate, converted from millions of USD',()=>{
  // US Census trade balance table https://www.census.gov/foreign-trade/balance/c1220.html
  // Jan/Feb 2025 published aggregate exports 27,246.2 and 28,406.5 million USD;
  // intentionally use only separate months, never also annual/quarterly totals.
  const dataset=parseLocalText('Date,Country,Item,USD\n2025-01-01,Canada,Monthly exports,27246200000\n2025-02-01,Canada,Monthly exports,28406500000\n',',');
  const rows=projectLocalDataset(dataset,{column:'USD',currency:'USD',semantics:'line',reviewed:true});
  assert.deepEqual(summarizeLocalView(rows),{groups:2,sourceRows:2,knownGroups:2,unresolvedGroups:0,knownUsdSubtotal:'55652700000',coverage:'resolved'});
});

test('canonical summary supports simultaneous extreme integer and fractional group extents',()=>{
  const large='9'.repeat(90)+'e50', small='0.'+'0'.repeat(88)+'1e-50';
  const expected='9'.repeat(90)+'0'.repeat(50)+'.'+'0'.repeat(138)+'1';
  const mapping={column:'TOT_FC',currency:'USD',semantics:'line',reviewed:true} as const;
  for (const id of ['A','B']) {
    const text='Shipment ID,Date,Country,Importer,Exporter,Item,TOT_FC\nA,2026-09-01,Canada,Buyer,Seller,A,'+large+'\n'+id+',2026-09-01,Canada,Buyer,Seller,B,'+small+'\n';
    const rows=projectLocalDataset(parseLocalText(text,','),mapping);
    assert.equal(rows.length,id==='A'?1:2);
    assert.equal(summarizeLocalView(rows).knownUsdSubtotal,expected);
  }
});
