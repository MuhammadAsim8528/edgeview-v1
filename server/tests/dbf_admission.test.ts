import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import express from 'express';
import { parseDBFBuffer, parseFile } from '../parsers';
import { groupShipmentRows } from '../grouping';
import { makeDbfFixture, dbfRecordOffset, dbfRecordLength, dbfFields, dbfFieldOffset } from '../../browser/tests/dbf_fixture';

const mapping={amountColumn:'TOT_FC',amountCurrency:'USD',amountSemantics:'line'} as const;
function malformedFixtures(): [string,Buffer,RegExp][] {
  const source=makeDbfFixture(), bad: [string,Buffer,RegExp][]=[];
  bad.push(['missing last declared record',source.subarray(0,source.length-1-dbfRecordLength),/record count/]);
  bad.push(['partial record',source.subarray(0,source.length-2),/record count/]);
  const under=Buffer.from(source); under.writeUInt32LE(3,4); bad.push(['underdeclared records',under,/record count/]);
  const zero=Buffer.from(source); zero.writeUInt32LE(0,4); bad.push(['zero declared but records present',zero,/record count/]);
  const eof=Buffer.from(source); eof[eof.length-1]=0; bad.push(['unexpected trailing byte',eof,/record count/]);
  const flag=Buffer.from(source); flag[dbfRecordOffset(1)]=0x21; bad.push(['invalid deletion flag',flag,/deletion marker/]);
  const width=Buffer.from(source); width[dbfFieldOffset(dbfFields.length-1)+16]=2; bad.push(['invalid field width',width,/field type or width|field widths/]);
  const terminator=Buffer.from(source); terminator[terminator.readUInt16LE(8)-1]=0; bad.push(['invalid header terminator',terminator,/descriptor length or terminator/]);
  const dup=Buffer.from(source); dup.fill(0,dbfFieldOffset(7),dbfFieldOffset(7)+11); dup.write('TOT_FC',dbfFieldOffset(7)); bad.push(['duplicate field heading',dup,/duplicate/]);
  const embedded=Buffer.from(source), amount=dbfRecordOffset(0)+1+dbfFields.slice(0,6).reduce((sum,field)=>sum+field.width,0);
  embedded.fill(0x20,amount,amount+20); embedded.set([0x31,0x00,0x32],amount+17); bad.push(['embedded NUL in numeric value',embedded,/control/]);
  const invalidNumeric=Buffer.from(source); invalidNumeric.fill(0x20,amount,amount+20); invalidNumeric.write('1e3',amount+17); bad.push(['unsupported numeric lexeme',invalidNumeric,/numeric value/]);
  const unknownEncoding=Buffer.from(source); unknownEncoding[29]=0x57; bad.push(['unverified language driver',unknownEncoding,/encoding/]);
  const unmarkedHigh=Buffer.from(source); unmarkedHigh[29]=0; bad.push(['unmarked non-ASCII bytes',unmarkedHigh,/encoding byte/]);
  const version=Buffer.from(source); version[0]=0x83; bad.push(['unsupported memo marker',version,/header/]);
  return bad;
}

test('explicit standard DBF preserves CP1252 source text, blank/zero, decimals and active record parity',async()=>{
  const source=makeDbfFixture();
  const result=parseDBFBuffer(source);
  assert.equal(result.rows.length,4);
  assert.equal(result.rows[0].ITEM,'Café €');
  assert.deepEqual(result.rows.map(row=>row.TOT_FC),['9007199254740993.01','0.10','','0.00']);
  const parsed=await parseFile('synthetic.dbf',source);
  assert.equal(parsed.error,undefined);
  assert.deepEqual(parsed.source_columns,dbfFields.map(field=>field.name));
  assert.deepEqual(groupShipmentRows(parsed.rows,mapping).map(row=>row._edgeview_amount_decimal),['9007199254740993.11',null,'0']);
  assert.deepEqual(parseDBFBuffer(source.subarray(0,source.length-1)),result,'optional EOF may be absent');
  // Compatibility: the existing binary NVL route retains its historical decoder.
  const nvl=await parseFile('synthetic.nvl',source);
  assert.equal(nvl.error,undefined);
  assert.equal(nvl.rows.length,4);
  assert.equal(nvl.rows[0].ITEM,'Café '+String.fromCharCode(128));
});

test('malformed explicit DBF rejects entire table, never returning partial rows or transformed amounts',async()=>{
  for(const [name,bytes,pattern] of malformedFixtures()) {
    assert.throws(()=>parseDBFBuffer(bytes),pattern,name);
    const parsed=await parseFile('synthetic.dbf',bytes);
    assert.match(parsed.error??'',pattern,name);
    assert.equal(parsed.file_type,'DBF');
    assert.deepEqual(parsed.rows,[],name);
    assert.deepEqual(parsed.columns,[],name);
  }
});

function narrowDeletedTable(records:number,fields=1):Buffer {
  const header=33+32*fields, width=1+fields;
  const bytes=Buffer.alloc(header+records*width);
  bytes[0]=0x03;
  bytes.writeUInt32LE(records,4); bytes.writeUInt16LE(header,8); bytes.writeUInt16LE(width,10);
  for(let i=0;i<fields;i++) {
    const offset=32+32*i; bytes.write('F'+i,offset);
    bytes[offset+11]=0x43; bytes[offset+16]=1;
  }
  bytes[header-1]=0x0d;
  for(let i=0;i<records;i++) bytes[header+i*width]=0x2a;
  return bytes;
}

test('physical DBF expansion is bounded before scanning or materializing rows, even deleted records',async()=>{
  // One physical cell + 24 normalized alias allowances = 25; 80k records
  // reach the existing 2M materialized-cell budget exactly.
  assert.deepEqual(parseDBFBuffer(narrowDeletedTable(80000)),{columns:['F0'],rows:[]});
  for(const malformed of [narrowDeletedTable(80001),narrowDeletedTable(100001),narrowDeletedTable(0,513)]) {
    assert.throws(()=>parseDBFBuffer(malformed),/safe parsing limits/);
    const parsed=await parseFile('bounded.dbf',malformed);
    assert.match(parsed.error??'',/safe parsing limits/);
    assert.deepEqual(parsed.rows,[]);
  }
});

test('malformed DBF upload returns 422 and does not persist partial data',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'edgeview-dbf-admission-'));
  process.env.EDGEVIEW_TEST_MODE='1'; process.env.EDGEVIEW_TEST_DB_DIR=root;
  delete process.env.EDGEVIEW_JSON_DB;
  const {uploadRouter}=await import('../routes/upload');
  const {findFileByHash,computeFileHash,loadAllFilesFromDb}=await import('../sqlite_persistence');
  const app=express(); app.use(uploadRouter);
  const listener=app.listen(0,'127.0.0.1');
  try {
    await once(listener,'listening');
    const address=listener.address(); assert.ok(address && typeof address!=='string');
    for(const [name,bytes] of malformedFixtures().filter(([name])=>['missing last declared record','invalid deletion flag','embedded NUL in numeric value'].includes(name))) {
      const form=new FormData(); form.append('file',new Blob([new Uint8Array(bytes)]),'synthetic-'+name+'.dbf');
      const response=await fetch('http://127.0.0.1:'+address.port+'/upload',{method:'POST',body:form});
      assert.equal(response.status,422,name);
      const payload=await response.json() as {success:boolean;code:string};
      assert.equal(payload.success,false); assert.equal(payload.code,'FILE_PARSE_FAILED');
      assert.equal(await findFileByHash(computeFileHash(bytes)),null);
    }
    assert.deepEqual(await loadAllFilesFromDb(),[]);
  } finally { await new Promise<void>((resolve,reject)=>listener.close(error=>error?reject(error):resolve())); fs.rmSync(root,{recursive:true,force:true}); }
});
