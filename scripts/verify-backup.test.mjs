import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const suite=fs.mkdtempSync(path.join(os.tmpdir(),'edgeview-backup-verify-'));
const script=process.argv[2]?path.resolve(process.argv[2]):fileURLToPath(new URL('./verify-backup.mjs',import.meta.url));
const run=root=>spawnSync(process.execPath,[script,root],{encoding:'utf8',timeout:15000});
const sha=data=>crypto.createHash('sha256').update(data).digest('hex');
let counter=0;
function fixture(options={}){
  const root=path.join(suite,options.name||'EdgeView-fixture-'+(++counter));
  fs.mkdirSync(path.join(root,'data','empty'),{recursive:true});
  const files=[['edgeview.db','synthetic database'],['data/fixture.txt','synthetic evidence'],['pharma_db.json','[]']];
  for(const [relative,data] of files) fs.writeFileSync(path.join(root,relative),data);
  const manifest={format:1,...(options.legacy?{}:{scope:'standard-installation-root',scope_warning:'Synthetic standard root only'}),
    created_at:'2026-09-01T00:00:00.000Z',files:files.map(([relative,data])=>({path:relative,bytes:Buffer.byteLength(data),sha256:sha(data)}))};
  const write=()=>fs.writeFileSync(path.join(root,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
  write(); return {root,manifest,write};
}
function rejected(root,pattern){
  const outcome=run(root);
  assert.notEqual(outcome.status,0,root);
  assert.match(outcome.stderr,pattern);
  assert.equal(outcome.stdout,'');
}
try{
  const good=fixture();
  const manifestBefore=fs.readFileSync(path.join(good.root,'manifest.json'));
  const originalBefore=fs.readFileSync(path.join(good.root,'edgeview.db'));
  const ok=run(good.root);assert.equal(ok.status,0,ok.stderr);
  const report=JSON.parse(ok.stdout);
  assert.equal(report.verified,true);assert.equal(report.scope,'standard-installation-root');
  assert.equal(report.files,3);assert.match(report.limitation,/does not prove completeness/);
  assert.deepEqual(fs.readFileSync(path.join(good.root,'manifest.json')),manifestBefore);
  assert.deepEqual(fs.readFileSync(path.join(good.root,'edgeview.db')),originalBefore);
  const legacy=fixture({legacy:true});
  const old=run(legacy.root);assert.equal(old.status,0,old.stderr);
  assert.equal(JSON.parse(old.stdout).scope,'legacy-standard-root-unverified');
  rejected(fixture({name:'INCOMPLETE-EdgeView-fixture'}).root,/completed EdgeView backup/);
  rejected(fixture({name:'renamed-fixture'}).root,/completed EdgeView backup/);
  for(const bad of [
    '../outside','data/../outside','/data/fixture.txt','C:/data/fixture.txt','data\\fixture.txt',
    'data//fixture.txt','uploads/COM1.txt','uploads/NUL','data/trailing.','data/trailing ',
    'data/stream:alternate','data/\u0000bad','config.prev.json','.env','data',
  ]){
    const item=fixture();item.manifest.files[0].path=bad;item.write();rejected(item.root,/unsafe relative path|outside standard backup scope/);
  }
  const duplicate=fixture();duplicate.manifest.files.push({...duplicate.manifest.files[0]});duplicate.write();
  rejected(duplicate.root,/duplicate or case-colliding/);
  const colliding=fixture();colliding.manifest.files.push({...colliding.manifest.files[1],path:'data/FIXTURE.txt'});colliding.write();
  rejected(colliding.root,/duplicate or case-colliding/);
  const unicode=fixture();unicode.manifest.files.push({...unicode.manifest.files[1],path:'data/I.txt'},{...unicode.manifest.files[1],path:'data/ı.txt'});unicode.write();
  rejected(unicode.root,/duplicate or case-colliding/);
  const wrongScope=fixture();wrongScope.manifest.scope='unknown';wrongScope.write();rejected(wrongScope.root,/unsupported backup scope/);
  const malformed=fixture();malformed.manifest.files[0].bytes=-1;malformed.write();rejected(malformed.root,/malformed manifest file entry/);
  const unknownFormat=fixture();unknownFormat.manifest.format=2;unknownFormat.write();rejected(unknownFormat.root,/unsupported or malformed manifest/);
  const empty=fixture();empty.manifest.files=[];empty.write();rejected(empty.root,/unsupported or malformed manifest/);
  const wrongDate=fixture();wrongDate.manifest.created_at='not-a-date';wrongDate.write();rejected(wrongDate.root,/unsupported or malformed manifest/);
  const duplicateJson=fixture();fs.writeFileSync(path.join(duplicateJson.root,'manifest.json'),JSON.stringify(duplicateJson.manifest,null,2).replace('"format": 1,','"format": 1,\n  "format": 1,')+'\n');rejected(duplicateJson.root,/duplicate-key manifest/);
  const invalidJson=fixture();fs.writeFileSync(path.join(invalidJson.root,'manifest.json'),'{');rejected(invalidJson.root,/malformed UTF-8 JSON/);
  const missing=fixture();fs.unlinkSync(path.join(missing.root,'edgeview.db'));rejected(missing.root,/manifest file is missing/);
  const extra=fixture();fs.writeFileSync(path.join(extra.root,'data','unexpected.txt'),'not-listed');rejected(extra.root,/unexpected file not in manifest/);
  const extraDir=fixture();fs.mkdirSync(path.join(extraDir.root,'unexpected'));rejected(extraDir.root,/unexpected backup directory/);
  const wrongSize=fixture();fs.appendFileSync(path.join(wrongSize.root,'edgeview.db'),'x');rejected(wrongSize.root,/size mismatch/);
  const wrongHash=fixture();fs.writeFileSync(path.join(wrongHash.root,'edgeview.db'),'SYNTHETIC DATABASE');rejected(wrongHash.root,/SHA-256 mismatch/);
  const hard=fixture();const outside=path.join(suite,'outside-fixture');fs.writeFileSync(outside,'synthetic database');fs.unlinkSync(path.join(hard.root,'edgeview.db'));fs.linkSync(outside,path.join(hard.root,'edgeview.db'));rejected(hard.root,/link or unsupported file type/);
  assert.equal(fs.readFileSync(outside,'utf8'),'synthetic database');
  const linkRoot=path.join(suite,'EdgeView-linked-root');fs.symlinkSync(good.root,linkRoot,'junction');rejected(linkRoot,/real directory/);
  const nested=fixture();fs.symlinkSync(good.root,path.join(nested.root,'data','linked'),'junction');rejected(nested.root,/symbolic link or junction/);
  console.log('PASS read-only backup manifest verification, legacy scope, incomplete/unsafe/duplicate/edited manifest refusal, missing/unexpected files, size/hash mismatch, links/hardlinks, source preservation');
}finally{fs.rmSync(suite,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
