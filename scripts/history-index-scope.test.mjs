import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import initSqlJs from 'sql.js';
import { unusedTestPort } from './test-server-port.mjs';

const testRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'edgeview-history-id-'));
const jsonPath = path.join(testRoot, 'datasets.json');
const sqlitePath = path.join(testRoot, 'operational.db');
const SQL = await initSqlJs();
const displayName = 'same.csv';
const columns = ['Date','Country','Importer','Exporter','Item','TOT_FC'];
const sourceRow = item => ({Date:'2026-01-01',Country:'Kenya',Importer:'Synthetic buyer',Exporter:'Synthetic seller',Item:item,TOT_FC:'100'});
function fixture(id,item) {
  return {id,file_name:displayName,file_hash:'fixture-hash-'+id,row_count:1,total_value:100,unique_countries:1,unique_importers:1,
    uploaded_at:'2026-01-01T00:00:00Z',source:'real',provenance_version:1,file_type:'CSV',size:100,
    file_data:{columns,rows:[sourceRow(item)],summary:{}}};
}
const initialRecords = [fixture('legacy-a','Legacy A'),fixture('legacy-b','Legacy B')];
fs.writeFileSync(jsonPath, JSON.stringify(initialRecords));
const old = new SQL.Database();
old.run("PRAGMA user_version=1; CREATE TABLE history_data (id INTEGER PRIMARY KEY AUTOINCREMENT, be_link TEXT, be_date TEXT, hs_code TEXT, item TEXT, importer TEXT, exporter TEXT, country TEXT, tot_fc REAL, qty REAL, unit TEXT, agent_name TEXT, file_name TEXT, source TEXT DEFAULT 'real', uploaded_at DATETIME DEFAULT CURRENT_TIMESTAMP);");
old.run('INSERT INTO history_data(item,file_name,tot_fc,source) VALUES (?,?,?,?)',['Unassigned older record',displayName,17,'real']);
const oldBytes = Buffer.from(old.export()); old.close(); fs.writeFileSync(sqlitePath,oldBytes);
let child, output = '';
let base = '';

const env = {
  ...process.env, NODE_ENV:'test', EDGEVIEW_TEST_MODE:'1', EDGEVIEW_ENABLE_SAMPLE_DATA:'0',
  EDGEVIEW_TEST_DB_DIR:testRoot, EDGEVIEW_JSON_DB:jsonPath, EDGEVIEW_SQLITE_DB:sqlitePath,
  EDGEVIEW_CONFIG:path.join(testRoot,'config.json'), EDGEVIEW_V1_DATA_DIR:path.join(testRoot,'runs'),
  HOST:'127.0.0.1', SERPER_API_KEY:'', HUNTER_API_KEY:'', NVIDIA_API_KEY:'', GROQ_API_KEY:'',
  FIRECRAWL_API_KEY:'', TAVILY_API_KEY:'', EXA_API_KEY:'', LINKUP_API_KEY:'', APIFY_API_KEY:'', GEMINI_API_KEY:'',
};
async function start() {
  const port = await unusedTestPort(); base = 'http://127.0.0.1:' + port;
  output = '';
  child = spawn(process.execPath,['dist/server.cjs'],{cwd:process.cwd(),env:{...env,PORT:String(port)},stdio:['ignore','pipe','pipe']});
  child.stdout.on('data',chunk=>{output += String(chunk);});
  child.stderr.on('data',chunk=>{output += String(chunk);});
  const deadline = Date.now()+30000;
  while(Date.now()<deadline) {
    if(child.exitCode!==null || child.signalCode!==null) throw new Error('Isolated backend exited: '+output.slice(-1200));
    let response;
    try {response=await fetch(base+'/api/health');} catch {}
    if(response?.ok) {
      const health=await response.json();
      assert.equal(health.app.pid,child.pid,'isolated server identity');
      assert.equal(fs.realpathSync(health.app.project_root),fs.realpathSync(process.cwd()));
      assert.equal(health.database.operational.status,'ok');
      return;
    }
    await new Promise(resolve=>setTimeout(resolve,150));
  }
  throw new Error('Isolated backend did not become healthy: '+output.slice(-1500));
}
async function stop() {
  if(!child || child.exitCode!==null || child.signalCode!==null) return;
  const exited=once(child,'exit');
  child.kill('SIGTERM');
  let timer;
  try {
    await Promise.race([exited,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Backend did not stop')),10000);})]);
  } catch(error) {child.kill('SIGKILL'); await exited; throw error;}
  finally {clearTimeout(timer);}
}
function snapshot() {
  const sqlite=new SQL.Database(fs.readFileSync(sqlitePath));
  try {
    const q=sql=>sqlite.exec(sql)[0]?.values || [];
    return {
      version:q('PRAGMA user_version')[0][0],
      legacy:q('SELECT item,file_name,tot_fc,source,dataset_id FROM history_data WHERE dataset_id IS NULL ORDER BY id'),
      scoped:q('SELECT dataset_id,source_row_index,item,file_name,tot_fc FROM history_data WHERE dataset_id IS NOT NULL ORDER BY dataset_id,source_row_index'),
      manifests:q('SELECT dataset_id,row_count FROM history_dataset_index ORDER BY dataset_id'),
    };
  } finally {sqlite.close();}
}
function rowsFor(index,id) {return index.scoped.filter(row=>row[0]===id);}
async function upload(item) {
  const data=new FormData();
  data.append('file',new Blob([columns.join(',')+'\n2026-01-01,Kenya,Synthetic buyer,Synthetic seller,'+item+',100\n']),displayName);
  const res=await fetch(base+'/api/files/upload',{method:'POST',body:data});
  const body=await res.json(); assert.equal(res.status,201,JSON.stringify(body)); return body.data.id;
}
async function deleteFile(route) {
  const res=await fetch(base+route,{method:'DELETE'}); const body=await res.json();
  assert.equal(res.status,207,JSON.stringify(body));
  assert.equal(body.code,'LEGACY_HISTORY_UNASSIGNED'); assert.equal(body.legacy_unassigned_retained,1);
}
async function jsonGet(route) {const response=await fetch(base+route);assert.equal(response.status,200,route);return response.json();}
const legacyExpected=[['Unassigned older record',displayName,17,'real',null]];
try {
  await start();
  let index=snapshot();
  assert.equal(index.version,2);
  assert.deepEqual(index.legacy,legacyExpected);
  assert.deepEqual(rowsFor(index,'legacy-a'),[['legacy-a',0,'Legacy A',displayName,null]]);
  assert.deepEqual(rowsFor(index,'legacy-b'),[['legacy-b',0,'Legacy B',displayName,null]]);
  const backups=fs.readdirSync(testRoot).filter(name=>name.startsWith('operational.db.pre-migration-v1-'));
  assert.equal(backups.length,1); assert.deepEqual(fs.readFileSync(path.join(testRoot,backups[0])),oldBytes);
  const first=await upload('Uploaded A'); const second=await upload('Uploaded B');
  assert.notEqual(first,second);
  index=snapshot(); assert.deepEqual(index.legacy,legacyExpected);
  assert.deepEqual(rowsFor(index,first),[[first,0,'Uploaded A',displayName,null]]);
  assert.deepEqual(rowsFor(index,second),[[second,0,'Uploaded B',displayName,null]]);
  const hash=JSON.parse(fs.readFileSync(jsonPath,'utf8')).find(record=>record.id===first).file_hash;
  const saved=await fetch(base+'/api/files/'+first+'/save-to-history',{method:'POST'});
  assert.equal(saved.status,200,await saved.text());
  assert.equal(JSON.parse(fs.readFileSync(jsonPath,'utf8')).find(record=>record.id===first).file_hash,hash,'original upload hash preserved');
  assert.deepEqual(rowsFor(snapshot(),first),[[first,0,'Uploaded A',displayName,null]],'idempotent save does not duplicate');
  await deleteFile('/api/files/'+first);
  index=snapshot(); assert.deepEqual(rowsFor(index,first),[]);
  assert.deepEqual(rowsFor(index,second),[[second,0,'Uploaded B',displayName,null]]);
  assert.deepEqual(rowsFor(index,'legacy-a'),[['legacy-a',0,'Legacy A',displayName,null]]);
  await deleteFile('/api/stats/history-files/legacy-a');
  index=snapshot(); assert.deepEqual(rowsFor(index,'legacy-a'),[]);
  assert.deepEqual(index.legacy,legacyExpected);
  assert.equal((await jsonGet('/api/files/'+second+'/data')).rows[0].Item,'Uploaded B');
  await stop();
  const durablePrimary=fs.readFileSync(jsonPath);
  // Simulate only derived index damage from interrupted cleanup/rebuild.
  const offline=new SQL.Database(fs.readFileSync(sqlitePath));
  offline.run("DELETE FROM history_data WHERE dataset_id='legacy-b'");
  offline.run("DELETE FROM history_dataset_index WHERE dataset_id='legacy-b'");
  offline.run('INSERT INTO history_data(dataset_id,source_row_index,item,file_name,source) VALUES (?,?,?,?,?)',['interrupted-delete',0,'Orphan scoped row',displayName,'real']);
  offline.run('INSERT INTO history_dataset_index(dataset_id,source_revision,row_count,source) VALUES (?,?,?,?)',['interrupted-delete','stale',1,'real']);
  fs.writeFileSync(sqlitePath,offline.export()); offline.close();
  await start();
  index=snapshot();
  assert.deepEqual(fs.readFileSync(jsonPath),durablePrimary,'derived repair never mutates authoritative file data');
  assert.deepEqual(index.legacy,legacyExpected);
  assert.deepEqual(rowsFor(index,'legacy-b'),[['legacy-b',0,'Legacy B',displayName,null]]);
  assert.deepEqual(rowsFor(index,second),[[second,0,'Uploaded B',displayName,null]]);
  assert.deepEqual(rowsFor(index,'interrupted-delete'),[]);
  assert.deepEqual(rowsFor(index,first),[]);
  assert.deepEqual(rowsFor(index,'legacy-a'),[]);
  const active=await jsonGet('/api/files');
  assert.deepEqual(active.map(file=>file.id).sort(),['legacy-b',second].sort());
  assert.equal(fs.readdirSync(testRoot).filter(name=>name.startsWith('operational.db.pre-migration-v1-')).length,1);
  await stop();
  console.log('PASS schema v1→v2 preserves ambiguous legacy rows and backup; backfill, same-name distinct live uploads, both delete routes, idempotent save/hash retention, restart repair, and no cross-dataset mutations.');
} finally {
  await stop();
  fs.rmSync(testRoot,{recursive:true,force:true});
}
