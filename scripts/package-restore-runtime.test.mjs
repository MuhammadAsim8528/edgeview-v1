import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { verifyPackage } from './verify-package.mjs';
import { unusedTestPort } from './test-server-port.mjs';

// Real packaged production backend in fresh isolated roots. Only invented
// trade rows and local loopback file/history/export APIs, no provider calls.
const source=process.cwd(), zip=path.resolve('../../outputs/EdgeView-V1-Windows.zip');
const args=process.argv.slice(2);
assert.ok(args.length===0 || (args.length===3 && /^[0-9a-f]{40}$/.test(args[1])
  && /^[0-9a-f]{40}$/.test(args[2]) && args[1]!==args[2]),
  'Usage: node scripts/package-restore-runtime.test.mjs [older-zip older-commit candidate-commit]');
const [olderZip,olderCommit,candidateCommit]=args;
const fromZip=olderZip ? path.resolve(olderZip) : zip;
const root=fs.mkdtempSync(path.join(os.tmpdir(),'edgeview-package-restore-'));
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const zipSha256=sha(fs.readFileSync(zip));
const sourceZipSha256=sha(fs.readFileSync(fromZip));
const shutdown=pathToFileURL(path.join(source,'scripts/test-fixtures/normal-shutdown.mjs')).href;
const children=new Set();
const envBase=Object.fromEntries(Object.entries(process.env).filter(([key])=>
  /^(Path|PATHEXT|SystemRoot|WINDIR|ComSpec|SystemDrive|TEMP|TMP|HOME|USERPROFILE|USERNAME|HOMEDRIVE|HOMEPATH|APPDATA|LOCALAPPDATA|ProgramData|ProgramFiles|ProgramW6432)$/i.test(key)));
function extract(name, archive){
  const target=path.join(root,name);fs.mkdirSync(target);
  const tar=spawnSync('tar',['-xf',archive,'-C',target],{encoding:'utf8',timeout:120000});
  assert.equal(tar.status,0,tar.stderr);
  const app=path.join(target,'EdgeView-V1-Windows');
  verifyPackage(app,{rejectUnexpected:true});
  assert.equal(fs.existsSync(path.join(app,'.git')),false);
  assert.equal(fs.existsSync(path.join(app,'edgeview.db')),false);
  assert.equal(fs.existsSync(path.join(app,'edgeview_db.json')),false);
  return app;
}
async function start(app){
  const metadata=JSON.parse(fs.readFileSync(path.join(app,'dist/build-info.json'),'utf8'));
  const port=await unusedTestPort(), base='http://127.0.0.1:'+port;
  const env={...envBase,NODE_ENV:'production',HOST:'127.0.0.1',PORT:String(port),NODE_PATH:path.join(source,'node_modules')};
  const child=spawn(process.execPath,['--import',shutdown,'dist/server.cjs'],{cwd:app,env,stdio:['ignore','pipe','pipe','ipc']});
  children.add(child);let output='';
  child.stdout.on('data',data=>output=(output+String(data)).slice(-8000));
  child.stderr.on('data',data=>output=(output+String(data)).slice(-8000));
  const exit=new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',(code,signal)=>{children.delete(child);resolve({code,signal});});});
  const deadline=Date.now()+30000;
  while(Date.now()<deadline){
    assert.equal(child.exitCode,null,'backend exited before readiness: '+output);
    assert.equal(child.signalCode,null);
    let r;try{r=await fetch(base+'/api/health',{signal:AbortSignal.timeout(1000)});}catch{}
    if(r?.ok){
      const h=await r.json();
      assert.equal(h.app.pid,child.pid,'wrong process; no mutations permitted');
      assert.equal(fs.realpathSync(h.app.project_root),fs.realpathSync(app));
      assert.equal(h.app.runtime_mode,'production');
      assert.equal(h.database.status,'ok');
      assert.equal(h.app.build?.buildId,metadata.buildId,'wrong running build identity');
      for(const provider of Object.values(h.providers))assert.equal(provider.configured,false);
      assert.equal(Number(fs.readFileSync(path.join(app,'edgeview.db.lock'),'utf8')),child.pid);
      return {app,base,child,exit};
    }
    await delay(100);
  }
  throw new Error('Synthetic production startup deadline exceeded: '+output);
}
async function stop(run){
  run.child.send('edgeview-test-normal-shutdown');
  let timer;
  try{
    const ended=await Promise.race([run.exit,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Synthetic shutdown deadline exceeded')),20000);})]);
    assert.equal(ended.code,0);assert.equal(ended.signal,null);
    assert.equal(fs.existsSync(path.join(run.app,'edgeview.db.lock')),false,'owned lock must be released before backup/restore');
  }finally{clearTimeout(timer);}
}
async function get(run,route){
  const r=await fetch(run.base+route,{signal:AbortSignal.timeout(10000)});assert.equal(r.status,200,route);return r.json();
}
async function mutate(run,route,method,body,expected=200){
  const r=await fetch(run.base+route,{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
  assert.equal(r.status,expected,route);return r.json();
}
async function exportCsv(run,payload){
  const r=await fetch(run.base+'/api/export',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),signal:AbortSignal.timeout(10000)});
  assert.equal(r.status,200);assert.match(r.headers.get('content-disposition')||'',/attachment/);
  return Buffer.from(await r.arrayBuffer());
}
const fixture=[
  'Date,Importer,Exporter,Country,Item,Invoice_No,TOT_FC,Original marker',
  '2026-09-01,Fixture Buyer,Fixture Supplier,Canada,First line,F1,9007199254740993.01,source one',
  '2026-09-01,Fixture Buyer,Fixture Supplier,Canada,Second line,F1,0.10,source two',
  '2026-09-02,Fixture Buyer,Fixture Supplier,Canada,Unknown,F2,,blank amount',
  '2026-09-03,Fixture Buyer,Fixture Supplier,Canada,Zero,F3,0.00,known zero',
].join('\n')+'\n';
async function capture(run,id){
  const mapping=await get(run,'/api/files/'+id+'/amount-mapping');
  const raw=await get(run,'/api/files/'+id+'?include_rows=true');
  const filters={group_shipments:'true',country:'Canada'};
  const grouped=await get(run,'/api/files/'+id+'/data?'+new URLSearchParams(filters));
  const history=await get(run,'/api/stats/history-files');
  const rawCsv=await exportCsv(run,{dataset:'files',format:'csv',title:'Synthetic restore',records:[],fileSource:{fileId:id,mode:'raw',expectedCount:4}});
  const groupedCsv=await exportCsv(run,{dataset:'files',format:'csv',title:'Synthetic restore',records:[],fileSource:{fileId:id,mode:'view',expectedCount:grouped.total_count,revision:grouped.view_revision,filters}});
  const historyEntry=history.data.find(item=>item.id===id);
  assert.ok(historyEntry,'reviewed file must remain in durable history');
  return {mapping,raw:{columns:raw.columns,source_columns:raw.source_columns,rows:raw.rows},
    grouped:{rows:grouped.rows,revision:grouped.view_revision,visible:grouped.total_count},
    history:{id:historyEntry.id,file_name:historyEntry.file_name,row_count:historyEntry.row_count,source:historyEntry.source},rawCsv,groupedCsv};
}
function verify(app,backup,success=true){
  const result=spawnSync(process.execPath,[path.join(app,'scripts/verify-backup.mjs'),backup],{cwd:app,env:envBase,encoding:'utf8',timeout:30000});
  if(!success){assert.notEqual(result.status,0);assert.match(result.stderr,/Backup verification failed/);return null;}
  assert.equal(result.status,0,result.stderr);
  const report=JSON.parse(result.stdout);assert.equal(report.verified,true);assert.equal(report.scope,'standard-installation-root');return report;
}
function manifestHashes(backup){
  const manifestBytes=fs.readFileSync(path.join(backup,'manifest.json'));
  const manifest=JSON.parse(manifestBytes);
  return {manifest,manifestSha:sha(manifestBytes),files:manifest.files.map(entry=>{
    const bytes=fs.readFileSync(path.join(backup,...entry.path.split('/')));
    assert.equal(bytes.length,entry.bytes);assert.equal(sha(bytes),entry.sha256);
    return [entry.path,entry.sha256];
  })};
}
function assertHashes(app,entries){
  for(const [relative,digest] of entries)assert.equal(sha(fs.readFileSync(path.join(app,...relative.split('/')))),digest,'snapshot member changed');
}
try{
  const original=extract('original',fromZip), restored=extract('restored',zip);
  const originalBuild=JSON.parse(fs.readFileSync(path.join(original,'dist/build-info.json'),'utf8'));
  const candidateBuild=JSON.parse(fs.readFileSync(path.join(restored,'dist/build-info.json'),'utf8'));
  if(olderZip){
    assert.notEqual(sourceZipSha256,zipSha256,'cross-build check must use different archives');
    assert.equal(originalBuild.gitCommit,olderCommit);
    assert.equal(candidateBuild.gitCommit,candidateCommit);
    assert.notEqual(originalBuild.buildId,candidateBuild.buildId);
  }
  assert.equal(JSON.parse(fs.readFileSync(path.join(original,'package.json'),'utf8')).scripts['verify:backup'],'node scripts/verify-backup.mjs');
  // Empty provider configuration is deliberately a synthetic local file;
  // no key migration or portable credential claim.
  fs.writeFileSync(path.join(original,'config.json'),JSON.stringify({serper_enabled:false,hunter_enabled:false,nvidia_enabled:false,groq_enabled:false}));
  const first=await start(original);
  const form=new FormData();form.append('file',new Blob([fixture]),'synthetic-recovery.csv');
  const uploaded=await fetch(first.base+'/api/files/upload',{method:'POST',body:form,signal:AbortSignal.timeout(10000)});
  assert.equal(uploaded.status,201);const id=(await uploaded.json()).data.id;
  const mapping=await get(first,'/api/files/'+id+'/amount-mapping');
  await mutate(first,'/api/files/'+id+'/amount-mapping','PUT',{expected_source_revision:mapping.source_revision,expected_mapping_revision:mapping.mapping_revision,
    mapping:{column:'TOT_FC',currency:'USD',semantics:'line',reviewed:true}});
  const saved=await mutate(first,'/api/files/'+id+'/save-to-history','POST',{});
  assert.equal(saved.data.row_count,4);assert.equal(saved.data.source,'real');
  const expected=await capture(first,id);
  assert.equal(expected.raw.rows.length,4);
  assert.equal(expected.mapping.mapping_status,'reviewed');
  assert.deepEqual(expected.grouped.rows.map(item=>item._edgeview_amount_decimal),['9007199254740993.11',null,'0']);
  assert.deepEqual(expected.grouped.rows.map(item=>item._edgeview_source_row_indices),[[0,1],[2],[3]]);
  assert.match(expected.rawCsv.toString('utf8'),/9007199254740993\.01/);
  assert.match(expected.rawCsv.toString('utf8'),/source one/);
  assert.match(expected.groupedCsv.toString('utf8'),/9007199254740993\.11/);
  await stop(first);
  fs.mkdirSync(path.join(original,'uploads'),{recursive:true});
  fs.writeFileSync(path.join(original,'uploads','synthetic-original.txt'),fixture);
  const backupRun=spawnSync(process.execPath,[path.join(original,'scripts/backup-runtime.mjs')],{cwd:original,env:envBase,encoding:'utf8',timeout:30000});
  assert.equal(backupRun.status,0,backupRun.stderr);
  const backup=JSON.parse(backupRun.stdout).backup;
  assert.equal(fs.existsSync(path.join(original,'edgeview.db.lock')),false);
  const checked=verify(original,backup), snapshot=manifestHashes(backup);
  assert.equal(checked.files,snapshot.files.length);
  assertHashes(original,snapshot.files);
  assert.ok(snapshot.files.some(([name])=>name==='edgeview.db'));
  assert.ok(snapshot.files.some(([name])=>name==='edgeview_db.json'));
  assert.ok(snapshot.files.some(([name])=>name==='uploads/synthetic-original.txt'));

  // Rehearse a damaged backup copy: verification must fail before any restore.
  const tampered=path.join(root,'EdgeView-tampered');fs.cpSync(backup,tampered,{recursive:true});
  fs.appendFileSync(path.join(tampered,'edgeview_db.json'),'x');
  verify(restored,tampered,false);
  verifyPackage(restored,{rejectUnexpected:true});

  // Manual copy into a separate, verified clean installation only. This is
  // test code, not an automatic restore command or an in-place overwrite.
  verify(restored,backup);
  for(const [relative] of snapshot.files){
    const target=path.join(restored,...relative.split('/'));
    fs.mkdirSync(path.dirname(target),{recursive:true});
    fs.copyFileSync(path.join(backup,...relative.split('/')),target,fs.constants.COPYFILE_EXCL);
  }
  assertHashes(restored,snapshot.files); // exact original bytes before startup
  assertHashes(original,snapshot.files);
  assert.deepEqual(manifestHashes(backup),snapshot);

  const second=await start(restored);
  assert.deepEqual(await capture(second,id),expected,'restored original rows, mappings, view revision, history and exports must agree');
  await stop(second);
  const third=await start(restored);
  assert.deepEqual(await capture(third,id),expected,'restored data must survive another complete cold restart');
  // A separate restored root can change without touching the preserved
  // original or backup. Rollback rehearsal is reopening the untouched root.
  await mutate(third,'/api/files/'+id+'/amount-mapping','PUT',{expected_source_revision:expected.mapping.source_revision,
    expected_mapping_revision:expected.mapping.mapping_revision,mapping:null});
  assert.equal((await get(third,'/api/files/'+id+'/amount-mapping')).mapping_status,'unreviewed');
  await stop(third);
  assert.equal(fs.readFileSync(path.join(restored,'uploads','synthetic-original.txt'),'utf8'),fixture);
  assertHashes(original,snapshot.files);
  assert.deepEqual(manifestHashes(backup),snapshot);
  verify(original,backup);
  const rollback=await start(original);
  assert.deepEqual(await capture(rollback,id),expected,'preserved original remains usable as rollback');
  await stop(rollback);
  assert.deepEqual(manifestHashes(backup),snapshot);
  console.log(JSON.stringify({passed:true,mode:olderZip?'cross-build':'same-build',zipSha256,sourceZipSha256,
    sourceCommit:originalBuild.gitCommit,candidateCommit:candidateBuild.gitCommit,filesVerified:snapshot.files.length,
    evidence:'Real extracted production package; synthetic dataset saved, reviewed and backed up while stopped; verified manifest/member hashes; damaged copy refused; new clean root restored exact bytes, reviewed mapping, history, grouping/provenance and raw/grouped CSV; two cold starts; independent mutation; original and backup preserved; original reopened as rollback. No provider calls or in-place restore. Uses checkout locked dependencies; cold install separately verified.'}));
}finally{
  for(const child of children){try{child.kill('SIGKILL');}catch{}}
  await Promise.all([...children].map(child=>new Promise(resolve=>{if(child.exitCode!==null||child.signalCode!==null)resolve();else child.once('exit',resolve);})));
  fs.rmSync(root,{recursive:true,force:true,maxRetries:10,retryDelay:100});
}
