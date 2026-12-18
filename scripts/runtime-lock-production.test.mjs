import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { unusedTestPort } from './test-server-port.mjs';

// Real compiled production backend and backup script, isolated synthetic root.
// No provider keys, source data, external requests or shared runtime paths.
const source=process.cwd();
const app=fs.mkdtempSync(path.join(os.tmpdir(),'edgeview-runtime-lock-'));
fs.mkdirSync(path.join(app,'dist'));
fs.copyFileSync(path.join(source,'dist/server.cjs'),path.join(app,'dist/server.cjs'));
fs.writeFileSync(path.join(app,'package.json'),JSON.stringify({name:'edgeview',type:'module'}));
fs.mkdirSync(path.join(app,'data'));
const fixtureData=path.join(app,'data','synthetic-fixture.json');
fs.writeFileSync(fixtureData,'{"synthetic":"unchanged"}');
// Copy only the source-only maintenance entry and its exact local modules
// into the isolated installation root. Resolve the TS loader from the checkout.
for(const relative of ['scripts/maintain-v1-evidence.ts','server/v1_evidence_maintenance.ts','server/db_paths.ts','shared/runtime_lock.mjs']){
  fs.mkdirSync(path.dirname(path.join(app,relative)),{recursive:true});
  fs.copyFileSync(path.join(source,relative),path.join(app,relative));
}
const tsx=import.meta.resolve('tsx');
const runs=path.join(app,'data','v1-runs'); fs.mkdirSync(runs);
const broken=path.join(runs,'run-synthetic-broken.json');
fs.writeFileSync(broken,'{"synthetic":');
const index=path.join(runs,'identity-index.jsonl');
const lock=path.join(app,'edgeview.db.lock');
const pause=path.join(app,'.synthetic-backup-paused');
const resume=path.join(app,'.synthetic-backup-release');
const backups=path.join(app,'backups');
const port=await unusedTestPort();
const base='http://127.0.0.1:'+port;
const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>
  /^(Path|PATHEXT|SystemRoot|WINDIR|ComSpec|SystemDrive|TEMP|TMP|HOME|USERPROFILE|USERNAME|HOMEDRIVE|HOMEPATH|APPDATA|LOCALAPPDATA|ProgramData|ProgramFiles|ProgramW6432)$/i.test(key)));
Object.assign(env,{NODE_ENV:'production',HOST:'127.0.0.1',PORT:String(port),NODE_PATH:path.join(source,'node_modules')});
const backup=path.join(source,'scripts/backup-runtime.mjs');
const pauseFixture=pathToFileURL(path.join(source,'scripts/test-fixtures/backup-copy-pause.mjs')).href;
const shutdownFixture=pathToFileURL(path.join(source,'scripts/test-fixtures/normal-shutdown.mjs')).href;
const children=new Set();
function launch(args,ipc=false){
  const child=spawn(process.execPath,args,{cwd:app,env,stdio:['ignore','pipe','pipe',...(ipc?['ipc']:[])]});
  children.add(child);
  let stdout='',stderr='';
  child.stdout.on('data',data=>stdout+=String(data)); child.stderr.on('data',data=>stderr+=String(data));
  const result=new Promise((resolve,reject)=>{
    child.once('error',reject);
    child.once('exit',(code,signal)=>{children.delete(child);resolve({code,signal,stdout,stderr});});
  });
  return {child,result};
}
async function waitUntil(predicate,ms=20000){
  const deadline=Date.now()+ms;
  while(Date.now()<deadline){if(await predicate()) return; await delay(50);}
  throw new Error('Timed out waiting for synthetic lock test stage');
}
async function awaitExit(run,ms=20000){
  let timer;
  try { return await Promise.race([run.result,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Synthetic child did not exit')),ms);})]); }
  finally { clearTimeout(timer); }
}
function backendRefused(){
  const attempt=spawnSync(process.execPath,['dist/server.cjs'],{cwd:app,env,encoding:'utf8',timeout:10000});
  assert.ok(!attempt.error,'blocked backend must exit instead of starting/hanging');
  assert.notEqual(attempt.status,0);
  assert.match(attempt.stderr,/runtime lock already exists/);
}
function maintenance(args=[],extraEnv={},cwd=app){
  return spawnSync(process.execPath,['--import',tsx,path.join(app,'scripts/maintain-v1-evidence.ts'),...args],{cwd,env:{...env,...extraEnv},encoding:'utf8',timeout:15000});
}
function maintenanceRefused(){
  const attempted=maintenance(['--quarantine']);
  assert.ok(!attempted.error);
  assert.notEqual(attempted.status,0); assert.match(attempted.stderr,/runtime lock already exists/);
}
async function startBackend(){
  const run=launch(['--import',shutdownFixture,'dist/server.cjs'],true);
  await waitUntil(async()=>{
    assert.equal(run.child.exitCode,null,'backend exited before readiness');
    let response; try {response=await fetch(base+'/api/health',{signal:AbortSignal.timeout(1000)});}catch{}
    if(!response?.ok)return false;
    const health=await response.json();
    assert.equal(health.app.pid,run.child.pid,'wrong process: do not proceed');
    assert.equal(fs.realpathSync(health.app.project_root),fs.realpathSync(app));
    assert.equal(health.database.status,'ok');
    for(const provider of Object.values(health.providers))assert.equal(provider.configured,false);
    return true;
  });
  return run;
}
async function stopBackend(run){
  run.child.send('edgeview-test-normal-shutdown');
  const result=await awaitExit(run);
  assert.equal(result.code,0,result.stderr);
  assert.equal(fs.existsSync(lock),false,'normal backend shutdown releases its owned lock');
}
try {
  // Stale/invalid lock R1: no auto reclamation by a new compiled backend.
  fs.writeFileSync(lock,'invalid-stale-fixture');
  backendRefused();
  assert.equal(fs.readFileSync(lock,'utf8'),'invalid-stale-fixture');
  assert.equal(fs.existsSync(path.join(app,'edgeview.db')),false);
  fs.unlinkSync(lock); // known synthetic lock only

  // Actual backup pauses mid-copy; a real backend and competing backup are
  // both denied before creating or touching operational files.
  const snapshot=launch(['--import',pauseFixture,backup]);
  await waitUntil(()=>fs.existsSync(pause));
  assert.equal(Number(fs.readFileSync(lock,'utf8')),snapshot.child.pid);
  backendRefused();
  maintenanceRefused();
  const alternateCwd=path.join(app,'other-synthetic-cwd');fs.mkdirSync(alternateCwd);
  const readOnly=maintenance([],{},alternateCwd);
  assert.equal(readOnly.status,0,readOnly.stderr);
  assert.equal(JSON.parse(readOnly.stdout).invalid.length,1);
  assert.equal(fs.readFileSync(broken,'utf8'),'{"synthetic":');
  assert.equal(fs.existsSync(index),false);
  const competing=spawnSync(process.execPath,[backup],{cwd:app,env,encoding:'utf8',timeout:10000});
  assert.notEqual(competing.status,0); assert.match(competing.stderr,/runtime lock already exists/);
  assert.equal(fs.existsSync(path.join(app,'edgeview.db')),false);
  assert.equal(Number(fs.readFileSync(lock,'utf8')),snapshot.child.pid);
  fs.writeFileSync(resume,'continue');
  const completed=await awaitExit(snapshot);
  assert.equal(completed.code,0,completed.stderr);
  assert.equal(fs.existsSync(lock),false);
  const result=JSON.parse(completed.stdout);
  assert.equal(fs.readFileSync(path.join(result.backup,'data','synthetic-fixture.json'),'utf8'),'{"synthetic":"unchanged"}');
  const manifest=fs.readFileSync(path.join(result.backup,'manifest.json'));
  fs.unlinkSync(pause); fs.unlinkSync(resume);
  const applied=maintenance(['--quarantine'],{},alternateCwd);
  assert.equal(applied.status,0,applied.stderr);
  assert.equal(fs.existsSync(lock),false,'maintenance completes and releases its lock');
  const report=JSON.parse(applied.stdout);
  assert.equal(fs.existsSync(broken),false);
  assert.equal(fs.readFileSync(path.join(report.quarantine,'run-synthetic-broken.json'),'utf8'),'{"synthetic":');
  assert.equal(fs.readFileSync(index,'utf8'),'');
  const failedApply=maintenance(['--quarantine'],{EDGEVIEW_V1_DATA_DIR:path.join(app,'missing-synthetic-directory')});
  assert.notEqual(failedApply.status,0);
  assert.equal(fs.existsSync(lock),false,'maintenance failure releases only its owned lock');


  // Crash leaves a stale owned lock and only INCOMPLETE output. Backend and
  // backup fail closed until a verified human recovery; don't remove it here
  // until the test has explicitly proved the creating process exited.
  const interrupted=launch(['--import',pauseFixture,backup]);
  await waitUntil(()=>fs.existsSync(pause));
  assert.equal(Number(fs.readFileSync(lock,'utf8')),interrupted.child.pid);
  interrupted.child.kill('SIGKILL');
  await awaitExit(interrupted);
  assert.equal(Number(fs.readFileSync(lock,'utf8')),interrupted.child.pid);
  backendRefused();
  assert.equal(Number(fs.readFileSync(lock,'utf8')),interrupted.child.pid);
  assert.equal(fs.readdirSync(backups).filter(name=>!name.startsWith('INCOMPLETE-')).length,1);
  fs.unlinkSync(lock); // only the proven exited disposable fixture
  fs.unlinkSync(pause);

  // A real running backend holds the same admission path. Backup must refuse
  // without changing the prior completed snapshot. Normal stop/restart works.
  const backend=await startBackend();
  assert.equal(Number(fs.readFileSync(lock,'utf8')),backend.child.pid);
  const indexBefore=fs.readFileSync(index);
  maintenanceRefused();
  assert.deepEqual(fs.readFileSync(index),indexBefore,'refused maintenance cannot rebuild the index');
  const attempted=spawnSync(process.execPath,[backup],{cwd:app,env,encoding:'utf8',timeout:10000});
  assert.notEqual(attempted.status,0); assert.match(attempted.stderr,/runtime lock already exists/);
  assert.deepEqual(fs.readFileSync(path.join(result.backup,'manifest.json')),manifest);
  assert.equal(Number(fs.readFileSync(lock,'utf8')),backend.child.pid);
  await stopBackend(backend);
  const restarted=await startBackend();
  await stopBackend(restarted);
  assert.equal(fs.readFileSync(fixtureData,'utf8'),'{"synthetic":"unchanged"}');
  console.log('PASS real production backend, backup and evidence maintenance share exclusive admission; stale/invalid/crash lock retained, concurrent startup/backup refused, completed snapshot preserved, normal restart succeeds.');
} finally {
  for(const child of children) { try{child.kill('SIGKILL');}catch{} }
  await Promise.all([...children].map(child=>new Promise(resolve=>{if(child.exitCode!==null||child.signalCode!==null)resolve();else child.once('exit',resolve);})));
  fs.rmSync(app,{recursive:true,force:true,maxRetries:10,retryDelay:100});
}
