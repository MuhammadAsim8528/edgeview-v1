import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMappingMetadata, recoverMappingDraft, MAPPING_METADATA_LIMIT } from '../src/mapping_recovery';

const data='Date,TOT_FC\n2025-01-01,100\n';
const file=new File([data],'source.csv');
const mapping={column:'TOT_FC',currency:'USD',semantics:'line',reviewed:true} as const;
const asFile=(value:unknown)=>new File([JSON.stringify(value)],'metadata.json');
const headings=['Date','TOT_FC'];

test('source-bound mapping recovery returns a draft only for exact original bytes and parsing format',async()=>{
  const metadata=await createMappingMetadata(file,mapping);
  assert.equal(metadata.schema,2);
  assert.match(metadata.sha256,/^[0-9a-f]{64}$/);
  assert.deepEqual(await recoverMappingDraft(asFile(metadata),new File([data],'renamed.CSV'),headings),mapping);
  await assert.rejects(recoverMappingDraft(asFile(metadata),new File([data.replace('100','999')],'source.csv'),headings),/does not match/);
  await assert.rejects(recoverMappingDraft(asFile(metadata),new File([data],'source.tsv'),headings),/does not match/);
  await assert.rejects(recoverMappingDraft(asFile(metadata),file,['Date']),/column is not present/);
  await assert.rejects(recoverMappingDraft(asFile({...metadata,mapping:null}),file,headings),/no reviewed mapping/);
});
test('mapping recovery fails closed for oversized, legacy, malformed, duplicate and unrecognized JSON metadata',async()=>{
  const metadata=await createMappingMetadata(file,mapping);
  for(const [bad,pattern] of [
    [asFile({...metadata,schema:1}),/Legacy/],
    [asFile({...metadata,schema:3}),/schema/],
    [asFile({...metadata,extra:'unexpected'}),/fields/],
    [asFile({...metadata,mapping:{...mapping,reviewed:false}}),/Invalid reviewed/],
    [asFile({...metadata,mapping:{...mapping,currency:{toString:'bad'}}}),/Invalid reviewed/],
    [asFile({...metadata,mapping:{...mapping,extra:'unexpected'}}),/fields/],
    [asFile({...metadata,sha256:'bad'}),/Invalid source binding/],
    [new File(['{"schema":2,'+JSON.stringify(metadata).slice(1)],'duplicate.json'),/Duplicate/],
    [new File([new Uint8Array([255])],'invalid.json'),/UTF-8 JSON/],
    [new File([' '.repeat(MAPPING_METADATA_LIMIT+1)],'large.json'),/16 KiB/],
    [new File(['{"schema":2, "__proto__":{"polluted":true}}'],'malicious.json'),/fields/],
  ] as const) await assert.rejects(recoverMappingDraft(bad,file,headings),pattern);
  assert.equal(Object.hasOwn(Object.prototype,'polluted'),false);
});
