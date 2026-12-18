import assert from 'node:assert/strict';
import { test } from 'node:test';
import Papa from 'papaparse';
import { parseLocalFile, projectLocalDataset, summarizeLocalView, exportReviewedCsv, type Mapping } from '../src/local_projection';
import { exportReviewedXlsx } from '../src/xlsx_export';
import { makeDbfFixture, dbfFieldOffset, dbfFields, dbfHeaderLength, dbfRecordLength, dbfRecordOffset } from '../../server/tests/fixtures/dbf_fixture';

const mapping: Mapping={column:'TOT_FC',currency:'USD',semantics:'line',reviewed:true};
const file=(buffer:Buffer,name='synthetic.dbf')=>new File([buffer as unknown as Uint8Array<ArrayBuffer>],name);

test('bounded DBF preserves physical indices, CP1252, exact numeric lexemes, blank and deleted records',async()=>{
  const original=makeDbfFixture(), source=file(original);
  const dataset=await parseLocalFile(source);
  assert.deepEqual(dataset.columns,dbfFields.map(field=>field.name));
  assert.deepEqual(dataset.sourceIndices,[0,2,3,4]);
  assert.deepEqual(dataset.rows.map(row=>row.TOT_FC),['9007199254740993.01','0.10','','0.00']);
  assert.equal(dataset.rows[0].ITEM,'Café €');
  assert.deepEqual(dataset.rows.map(row=>row.ACTIVE),['T','Y','?','F']);
  assert.deepEqual(dataset.dbfInfo,{format:'dBASE III-compatible 0x03',encoding:'Windows-1252 (LDID 0x03)',physicalRecords:5,deletedRecords:1});
  assert.deepEqual(Buffer.from(await source.arrayBuffer()),original,'input bytes untouched');
  const projected=projectLocalDataset(dataset,mapping);
  assert.equal(projected.length,3);
  assert.equal(projected[0].amount,'9007199254740993.11');
  assert.deepEqual(projected[0].sourceIndices,[0,2]);
  assert.equal(projected[1].amount,null,'blank not zero');
  assert.equal(projected[2].amount,'0','explicit zero remains known');
  const summary=summarizeLocalView(projected);
  assert.equal(summary.sourceRows,4);
  assert.equal(summary.knownUsdSubtotal,'9007199254740993.11');
  assert.equal(summary.unresolvedGroups,1);
  const csv=Papa.parse<Record<string,string>>(exportReviewedCsv(projected,undefined,dataset.dbfInfo),{header:true});
  assert.deepEqual(csv.data.map(row=>row['Exact amount (USD)']),['9007199254740993.11','Needs review','0']);
  assert.deepEqual(csv.data.map(row=>row['Source row indices (zero-based)']),['0;2','3','4']);
  assert.equal(csv.data[0]['DBF source format and encoding'],'dBASE III-compatible 0x03; Windows-1252 (LDID 0x03)');
  assert.match(csv.data[0]['DBF physical record provenance'],/1 deleted record\(s\) excluded of 5 physical records/);
  assert.match(exportReviewedCsv([],undefined,dataset.dbfInfo),/DBF physical record provenance/);
  const xlsx=await exportReviewedXlsx(projected,undefined,dataset.dbfInfo);
  const reopened=await parseLocalFile(new File([xlsx],'report.xlsx'));
  assert.deepEqual(reopened.rows.map(row=>row['Exact amount (USD)']),['9007199254740993.11','Needs review','0']);
  assert.equal(reopened.rows[2].Products,'=literal','derived XLSX formula-like value stored inertly');
  assert.equal(reopened.sourceInfo?.formulas,0);
  assert.deepEqual(reopened.rows.map(row=>row['Source row indices (zero-based)']),['0;2','3','4']);
  assert.equal(reopened.rows[0]['DBF source format and encoding'],'dBASE III-compatible 0x03; Windows-1252 (LDID 0x03)');
  assert.throws(()=>projectLocalDataset({...dataset,sourceIndices:[0,2,2,4]},mapping),/Invalid original DBF record positions/);
});

test('DBF rejects unsupported variants, encodings, field metadata and malformed files before projection',async()=>{
  const cases: Array<[string,(bytes:Buffer)=>Buffer,RegExp]>=[
    ['memo',bytes=>{bytes[0]=0x83;return bytes},/Unsupported format marker/],
    ['unknown encoding',bytes=>{bytes[29]=0;return bytes},/Unsupported or unmarked encoding/],
    ['ambiguous encoding',bytes=>{bytes[29]=0x57;return bytes},/Unsupported or unmarked encoding/],
    ['encrypted flag',bytes=>{bytes[15]=1;return bytes},/extended, encrypted/],
    ['bad terminator',bytes=>{bytes[dbfHeaderLength-1]=0;return bytes},/header length or terminator/],
    ['bad count',bytes=>{bytes.writeUInt32LE(6,4);return bytes},/does not match/],
    ['zero count',bytes=>{bytes.writeUInt32LE(0,4);return bytes},/No physical data records/],
    ['count limit',bytes=>{bytes.writeUInt32LE(20001,4);return bytes},/row\/cell limit/],
    ['duplicate heading',bytes=>{bytes.fill(0,dbfFieldOffset(1),dbfFieldOffset(1)+11);bytes.write('be_link',dbfFieldOffset(1),'ascii');return bytes},/Duplicate, reserved/],
    ['reserved heading',bytes=>{bytes.fill(0,dbfFieldOffset(0),dbfFieldOffset(0)+11);bytes.write('__proto__',dbfFieldOffset(0),'ascii');return bytes},/Duplicate, reserved/],
    ['unsupported field',bytes=>{bytes[dbfFieldOffset(6)+11]='M'.charCodeAt(0);return bytes},/Unsupported field type/],
    ['invalid precision',bytes=>{bytes[dbfFieldOffset(6)+17]=20;return bytes},/Invalid field width/],
    ['extended field',bytes=>{bytes[dbfFieldOffset(2)+18]=1;return bytes},/Unsupported extended field flags/],
    ['width mismatch',bytes=>{bytes[dbfFieldOffset(2)+16]=7;return bytes},/Field widths do not match/],
    ['wrong flag',bytes=>{bytes[dbfRecordOffset(0)]=0;return bytes},/Invalid physical record deletion marker/],
    ['undefined codepoint',bytes=>{bytes[dbfRecordOffset(0)+1]=0x81;return bytes},/undefined Windows-1252 byte/],
    ['numeric overflow marker',bytes=>{bytes.fill(0x2a,dbfRecordOffset(0)+dbfRecordLength-21,dbfRecordOffset(0)+dbfRecordLength-1);return bytes},/Invalid or overflowing fixed numeric/],
    ['bad date',bytes=>{bytes.write('20260231',dbfRecordOffset(0)+1+12,'ascii');return bytes},/Invalid fixed date/],
    ['all deleted',bytes=>{for(let i=0;i<5;i++)bytes[dbfRecordOffset(i)]=0x2a;return bytes},/No active data records/],
    ['truncated',bytes=>bytes.subarray(0,bytes.length-2),/does not match/],
    ['trailing bytes',bytes=>Buffer.concat([bytes,Buffer.from([0])]),/does not match/],
  ];
  for(const [label,mutate,pattern] of cases) await assert.rejects(parseLocalFile(file(mutate(makeDbfFixture()))),pattern,label);
  await assert.rejects(parseLocalFile(file(makeDbfFixture(),'unknown.nvl')),/NVL format is not inferred/);
  await assert.rejects(parseLocalFile(file(Buffer.from('ordinary text'),'not-a-table.dbf')),/truncated/);
  const noEof=makeDbfFixture(); assert.equal((await parseLocalFile(file(noEof.subarray(0,noEof.length-1)))).rows.length,4);
});
