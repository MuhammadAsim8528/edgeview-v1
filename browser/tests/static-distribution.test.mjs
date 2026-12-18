import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DOCUMENT_CSP, SECURITY_HEADERS, DOCUMENT_CACHE, ASSET_CACHE, headersFor, renderNetlifyHeaders } from '../scripts/static-policy.mjs';
import { inspectStaticDistribution, writeStaticManifest, verifyStaticManifest } from '../scripts/static-distribution.mjs';
function fixture() {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'edgeview-static-fixture-'));
  fs.mkdirSync(path.join(root,'assets'));
  fs.writeFileSync(path.join(root,'assets/index-TestHash.js'),'export {};');
  fs.writeFileSync(path.join(root,'assets/index-TestCss1.css'),'body{margin:0}');
  fs.writeFileSync(path.join(root,'THIRD_PARTY_NOTICES.txt'),'Synthetic license fixture');
  fs.writeFileSync(path.join(root,'_headers'),renderNetlifyHeaders());
  fs.writeFileSync(path.join(root,'index.html'),
    '<meta http-equiv="Content-Security-Policy" content="'+DOCUMENT_CSP+'"><meta name="referrer" content="no-referrer">'+
    '<script type="module" src="./assets/index-TestHash.js"></script><link rel="stylesheet" href="./assets/index-TestCss1.css">');
  return root;
}
const clean=root=>fs.rmSync(root,{recursive:true,force:true});
test('static manifest is deterministic and verifies every known byte and policy',()=>{
  const a=fixture(),b=fixture();
  try {
    const first=writeStaticManifest(a),second=writeStaticManifest(b);
    assert.deepEqual(first,second);
    assert.deepEqual(verifyStaticManifest(a),first);
    assert.equal(first.files.find(file=>file.path==='index.html').cacheControl,DOCUMENT_CACHE);
    assert.equal(first.files.find(file=>file.path.endsWith('.js')).cacheControl,ASSET_CACHE);
    assert.equal(first.files.find(file=>file.path.endsWith('.js')).contentType,'text/javascript; charset=utf-8');
    assert.equal(first.securityHeaders['Content-Security-Policy'],SECURITY_HEADERS['Content-Security-Policy']);
    fs.appendFileSync(path.join(a,'assets/index-TestHash.js'),'// tamper');
    assert.throws(()=>verifyStaticManifest(a),/manifest does not match/);
  } finally { clean(a);clean(b); }
});
test('static packaging refuses stray user-like files, source maps, unversioned chunks and foreign or absolute entry URLs',()=>{
  const root=fixture();
  try {
    const extra=path.join(root,'private-fixture.csv');
    fs.writeFileSync(extra,'synthetic only');
    assert.throws(()=>inspectStaticDistribution(root),/Unexpected static output/);
    fs.unlinkSync(extra);
    for(const name of ['index-TestHash.js.map','unversioned.js']) {
      const file=path.join(root,'assets',name);
      fs.writeFileSync(file,'synthetic');
      assert.throws(()=>inspectStaticDistribution(root),/Unexpected\/unversioned asset/);
      fs.unlinkSync(file);
    }
    const index=path.join(root,'index.html'), original=fs.readFileSync(index,'utf8');
    for(const url of ['/assets/index-TestHash.js','https://example.invalid/index-TestHash.js','./assets/missing-TestHash.js']) {
      fs.writeFileSync(index,original.replace('./assets/index-TestHash.js',url));
      assert.throws(()=>inspectStaticDistribution(root),/relative packaged JavaScript/);
    }
  } finally { clean(root); }
});
test('host policy is fail-closed and cache lifetime is confined to hashed assets',()=>{
  const root=fixture();
  try {
    for(const relative of ['index.html','static-manifest.json','THIRD_PARTY_NOTICES.txt']) {
      assert.equal(headersFor(relative)['Cache-Control'],'no-store');
      assert.match(headersFor(relative)['Content-Security-Policy'],/connect-src 'none'/);
    }
    const worker=headersFor('assets/local.worker-TestHash.js');
    for(const [name,value] of Object.entries(SECURITY_HEADERS)) assert.equal(worker[name],value);
    assert.equal(worker['Cache-Control'],ASSET_CACHE);
    assert.throws(()=>headersFor('uploads/private.csv'),/Unsupported static response path/);
    fs.appendFileSync(path.join(root,'_headers'),'\n/*\n  Cache-Control: public, max-age=3600\n');
    assert.throws(()=>inspectStaticDistribution(root),/_headers drifted/);
  } finally { clean(root); }
});
