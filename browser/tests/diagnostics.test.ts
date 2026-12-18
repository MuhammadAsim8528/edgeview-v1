import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LocalDiagnostics } from '../src/diagnostics';

test('diagnostic report is fixed-schema local categorical evidence, no sensitive details',()=>{
  let time=0;
  const local=new LocalDiagnostics(()=>time);
  const initial=local.report();
  assert.equal(initial.appVersion,'0.1.0');
  assert.deepEqual(Object.keys(initial).sort(),['app','appVersion','capabilities','capabilityChecks','operations','schema','semantics'].sort());
  assert.deepEqual(Object.keys(initial.capabilities).sort(),['fileBlobApi','workerApi','textDecoderApi','indexedDbApi','secureContext','secureCryptoDigestApi','rawDeflateConstructor'].sort());
  assert.ok(Object.values(initial.capabilities).every(value=>['present','absent','unknown'].includes(value)));
  for(const result of Object.values(initial.operations)) assert.deepEqual(result,{status:'not-run',duration:null});
  local.start('import'); time=120; local.finish('import','completed');
  local.start('reviewedMapping'); time=140; local.finish('reviewedMapping','processing-failed');
  local.start('groupedExport'); time=2300;
  local.start('savedCopy'); time=23000; local.finish('savedCopy','storage-failed');
  // A future caller's arbitrary context/status cannot become a report field.
  local.start('SECRET-FILENAME' as never);
  local.finish('groupedExport','SECRET-ROW-VALUE' as never);
  const observed=local.report();
  assert.deepEqual(observed.operations,{
    import:{status:'completed',duration:'100ms-to-under-1s'},
    reviewedMapping:{status:'processing-failed',duration:'under-100ms'},
    groupedExport:{status:'in-progress',duration:'10s-or-more'},
    savedCopy:{status:'storage-failed',duration:'10s-or-more'},
  });
  assert.doesNotMatch(JSON.stringify(observed),/SECRET|filename|sourceRows|timestamp|userAgent|revision|sha256/i);
  local.finish('groupedExport','cancelled');
  assert.equal(local.report().operations.groupedExport.status,'cancelled');
  local.clear();
  local.finish('import','completed'); // stale completion after reset cannot revive.
  assert.deepEqual(local.report().operations,initial.operations);
});
test('duration never exposes arbitrary timing values; unavailable and in-progress are explicit',()=>{
  let time=NaN;
  const local=new LocalDiagnostics(()=>time);
  local.start('import'); local.finish('import','worker-error');
  assert.deepEqual(local.report().operations.import,{status:'worker-error',duration:'unavailable'});
  time=0; local.start('import'); time=1300;
  assert.deepEqual(local.report().operations.import,{status:'in-progress',duration:'1s-to-under-10s'});
  time=-100; local.finish('import','cancelled');
  assert.deepEqual(local.report().operations.import,{status:'cancelled',duration:'unavailable'});
});
