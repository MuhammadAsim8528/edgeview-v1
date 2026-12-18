import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { unusedTestPort } from './test-server-port.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'edgeview-dataset-degraded-'));
const persistence = path.join(root, 'fixture.json');
const original = '{"rows":[{"A":"synthetic legacy object"}]}';
fs.writeFileSync(persistence, original);
const port = await unusedTestPort();
const base = 'http://127.0.0.1:' + port;
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  /^(Path|PATHEXT|SystemRoot|WINDIR|ComSpec|SystemDrive|TEMP|TMP|HOME|USERPROFILE|USERNAME|HOMEDRIVE|HOMEPATH|APPDATA|LOCALAPPDATA|ProgramData|ProgramFiles|ProgramW6432)$/i.test(key)));
Object.assign(env, { NODE_ENV:'test', EDGEVIEW_TEST_MODE:'1', EDGEVIEW_TEST_DB_DIR: root,
  EDGEVIEW_JSON_DB: persistence, EDGEVIEW_SQLITE_DB: path.join(root,'operational.db'),
  EDGEVIEW_V1_DATA_DIR: path.join(root, 'runs'), EDGEVIEW_CONFIG: path.join(root,'config.json'),
  PORT: String(port), HOST:'127.0.0.1' });
const child = spawn(process.execPath, ['dist/server.cjs'], {env, stdio:['ignore','pipe','pipe'],windowsHide:true});
let diagnostics = '';
for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { diagnostics = (diagnostics + chunk.toString()).slice(-10000); });
try {
  const deadline = Date.now()+45000;
  let health;
  while (Date.now()<deadline && child.exitCode===null) {
    try {
      const response = await fetch(base+'/api/health',{signal:AbortSignal.timeout(2000)});
      if (response.ok) { health=await response.json(); break; }
    } catch {}
    await delay(200);
  }
  assert.equal(health?.app?.pid, child.pid, diagnostics);
  assert.equal(health.database.status,'degraded');
  assert.equal(health.database.datasets.code,'DATASET_DATABASE_UNAVAILABLE');
  const files = await fetch(base+'/api/files');
  assert.equal(files.status,503);
  assert.equal((await files.json()).code,'DATASET_DATABASE_UNAVAILABLE');
  const form = new FormData();
  form.append('file',new Blob(['Item\nnew synthetic row']),'synthetic.csv');
  const upload = await fetch(base+'/api/files/upload',{method:'POST',body:form});
  assert.equal(upload.status,503);
  assert.equal((await upload.json()).code,'DATASET_DATABASE_UNAVAILABLE');
  assert.equal(fs.readFileSync(persistence,'utf8'),original);
  assert.ok(!fs.readdirSync(root).some(name=>name.startsWith('fixture.json.corrupt')));
  console.log('PASS corrupt dataset startup reports degraded health, blocks reads and writes, preserves original bytes');
} finally {
  if(child.exitCode===null && child.signalCode===null){const stopped=new Promise(resolve=>child.once('exit',resolve));child.kill();await stopped;}
  fs.rmSync(root,{recursive:true,force:true,maxRetries:10,retryDelay:200});
}
