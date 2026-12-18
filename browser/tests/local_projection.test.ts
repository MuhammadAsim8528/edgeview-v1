import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseLocalFile, parseLocalText, projectLocalDataset, filterLocalRows, summarizeLocalView, summarizeCountries, exportReviewedCsv, LIMITS } from '../src/local_projection';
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

test('country breakdown exact known aliases, unknown/conflict bucket, partial coverage and cross-bucket overlap refusal',()=>{
  const input='Shipment ID,Date,Country,country_name,Item,TOT_FC\nA,2025-01-01,CA,,A,9007199254740993.000003\nB,2025-01-02,Canada,,B,-0.000002\nC,2025-01-03,CAN,,C,\nD,2025-01-04,Mexico,,D,2\nE,2025-01-05,Canada,Uganda,E,3\nF,2025-01-06,N/A,,F,4\nG,2025-01-07,constructor,,G,5\nH,2025-01-08,NA,,H,6\n';
  const dataset=parseLocalText(input,',');
  const mapping={column:'TOT_FC',currency:'USD',semantics:'line',reviewed:true} as const;
  const projected=projectLocalDataset(dataset,mapping);
  const buckets=summarizeCountries(projected);
  assert.deepEqual(buckets.map(bucket=>bucket.country),['Canada','Mexico',null]);
  assert.deepEqual(buckets[0],{country:'Canada',groups:3,sourceRows:3,knownGroups:2,unresolvedGroups:1,knownUsdSubtotal:'9007199254740993.000001',coverage:'partial'});
  assert.equal(buckets[1].knownUsdSubtotal,'2');
  assert.equal(buckets[2].groups,4);
  assert.equal(buckets[2].knownUsdSubtotal,'18');
  const filtered=filterLocalRows(projected,{country:'CA',importer:'',product:''});
  assert.deepEqual(summarizeCountries(filtered).map(bucket=>[bucket.country,bucket.knownUsdSubtotal]),[['Canada','9007199254740993.000003']]);
  const overlap=summarizeCountries([...projected,{...projected[0],country:'Mexico'}]);
  assert.ok(overlap.every(bucket=>bucket.knownUsdSubtotal===null && bucket.sourceRows===null && bucket.coverage==='inconsistent'));
  assert.ok(summarizeCountries(projectLocalDataset(dataset,{...mapping,currency:'non-USD'})).every(bucket=>bucket.knownUsdSubtotal===null && bucket.coverage==='unreviewed'));
  assert.deepEqual(summarizeCountries([]),[]);
});
test('country breakdown reproduces public non-personal U.S. Census monthly export aggregates',()=>{
  // January and February 2025 Canadian exports and January Mexican exports,
  // reported in millions of nominal USD, converted exactly to USD.
  // https://www.census.gov/foreign-trade/balance/c1220.html
  // https://www.census.gov/foreign-trade/balance/c2010.html
  const data=parseLocalText('Date,Country,Item,USD\n2025-01-01,Canada,Monthly exports,27246200000\n2025-02-01,Canada,Monthly exports,28406500000\n2025-01-01,Mexico,Monthly exports,28000900000\n',',');
  const rows=projectLocalDataset(data,{column:'USD',currency:'USD',semantics:'line',reviewed:true});
  assert.deepEqual(summarizeCountries(rows).map(row=>[row.country,row.knownUsdSubtotal]),[['Canada','55652700000'],['Mexico','28000900000']]);
  assert.equal(summarizeLocalView(rows).knownUsdSubtotal,'83653600000');
});

test('ambiguous country labels are not attributed to either similarly named country',()=>{
  const input='Date,Country,Item,USD\n2025-01-01,Congo,A,1\n2025-01-01,Korea,B,1\n2025-01-01,CG,C,2\n2025-01-01,CD,D,3\n2025-01-01,KR,E,4\n2025-01-01,KP,F,5\n';
  const rows=projectLocalDataset(parseLocalText(input,','),{column:'USD',currency:'USD',semantics:'line',reviewed:true});
  const buckets=summarizeCountries(rows);
  assert.deepEqual(buckets.map(row=>[row.country,row.knownUsdSubtotal]),[['Congo','2'],['Congo (Democratic Republic of the)','3'],['North Korea','5'],['South Korea','4'],[null,'2']]);
});

test('collapsed ambiguous labels are withheld before exact alias lookup and explicit multiword aliases resolve',()=>{
  const input='Date,Country,Item,USD\n2025-01-01,Congo.,A,11\n2025-01-01,C O N G O,B,12\n2025-01-01,CG,C,2\n2025-01-01,Republic of the Congo,D,3\n2025-01-01,Congo,E,5\n';
  const mapping={column:'USD',currency:'USD',semantics:'line',reviewed:true} as const;
  const rows=projectLocalDataset(parseLocalText(input,','),mapping);
  assert.deepEqual(summarizeCountries(rows).map(row=>[row.country,row.knownUsdSubtotal]),[['Congo','5'],[null,'28']]);
  const aliases='Date,Country,Item,USD\n2025-01-01,K.O.R.E.A.,A,1\n2025-01-01,N / A,B,1\n2025-01-01,N.A.,C,1\n2025-01-01,N A,D,1\n2025-01-01,Namibia,E,5\n2025-01-01,CD,F,2\n2025-01-01,Democratic Republic of the Congo,G,3\n2025-01-01,KP,H,4\n2025-01-01,North Korea,I,5\n2025-01-01,KR,J,6\n2025-01-01,Republic of Korea,K,7\n2025-01-01,United States of America,L,8\n2025-01-01,USA,M,9\n2025-01-01,Great Britain,N,10\n2025-01-01,GB,O,11\n';
  assert.deepEqual(summarizeCountries(projectLocalDataset(parseLocalText(aliases,','),mapping)).map(row=>[row.country,row.knownUsdSubtotal]),
    [['Congo (Democratic Republic of the)','5'],['Namibia','5'],['North Korea','9'],['South Korea','13'],['United Kingdom','21'],['United States','17'],[null,'4']]);
});

test('canonical heading aliases remain ordered and independent across reviewed projections',()=>{
  const dataset=parseLocalText('BE_LINK,BE_DATE,COUNTRY,IMPORTER,EXPORTER,ITEM,TOT_FC,Tot-FC\nS1,20260901,Canada,Aggregate receiver,Aggregate source,A,9007199254740993.01,999\nS1,20260901,Canada,Aggregate receiver,Aggregate source,B,0.10,999\n',',');
  const original=structuredClone(dataset);
  const mapping={column:'TOT_FC',currency:'USD',semantics:'line',reviewed:true} as const;
  const first=projectLocalDataset(dataset,mapping);
  assert.equal(first.length,1);
  assert.equal(first[0].amount,'9007199254740993.11');
  assert.deepEqual(first[0].sourceIndices,[0,1]);
  assert.deepEqual(dataset,original);
  const different=projectLocalDataset(dataset,{...mapping,column:'Tot-FC'});
  assert.equal(different[0].amount,'1998');
  assert.deepEqual(projectLocalDataset(dataset,mapping),first);
  const conflict=parseLocalText('Date,Country,COUNTRY,Item,TOT_FC\n2026-09-01,Canada,Mexico,Synthetic aggregate,1\n',',');
  assert.equal(projectLocalDataset(conflict,mapping)[0].grouping,'review');
  assert.deepEqual(projectLocalDataset(conflict,mapping)[0].sourceIndices,[0]);
});
