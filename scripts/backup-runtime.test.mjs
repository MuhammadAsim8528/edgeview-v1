import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import initSqlJs from 'sql.js';
import { acquireRuntimeLock } from '../shared/runtime_lock.mjs';
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'edgeview-backup-'));
const script = process.argv[2] ? path.resolve(process.argv[2]) : fileURLToPath(new URL('./backup-runtime.mjs', import.meta.url));
const backupEnv = { ...process.env };
delete backupEnv.EDGEVIEW_CONFIG; delete backupEnv.EDGEVIEW_V1_DATA_DIR;
const runWithEnv = (env, ...args) => spawnSync(process.execPath, [...args, script], { cwd: root, env, encoding: 'utf8', timeout: 15000, maxBuffer: 1024 * 1024 });
const run = (...args) => runWithEnv(backupEnv, ...args);
try {
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'not-edgeview' }));
  assert.notEqual(run().status, 0, 'wrong working directory must not be backed up');
  assert.equal(fs.existsSync(path.join(root, 'backups')), false);
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'edgeview' }));
  fs.writeFileSync(path.join(root, 'edgeview.db.lock'), String(process.pid));
  assert.notEqual(run().status, 0);
  assert.equal(fs.existsSync(path.join(root, 'backups')), false, 'live-lock refusal precedes writes');
  assert.equal(fs.readFileSync(path.join(root, 'edgeview.db.lock'),'utf8'),String(process.pid));
  fs.unlinkSync(path.join(root, 'edgeview.db.lock'));
  // Visible redirects outside the supported standard root are rejected before
  // lock/staging and never cause the redirected file/tree to be read or copied.
  const outsideTree=path.join(root,'external-synthetic'); fs.mkdirSync(outsideTree);
  const redirectedConfig=path.join(outsideTree,'custom-config.json');
  fs.writeFileSync(redirectedConfig,'{"synthetic":"not-inspected"}');
  for(const [name,value] of [['EDGEVIEW_V1_DATA_DIR',outsideTree],['EDGEVIEW_CONFIG',redirectedConfig]]){
    const refused=runWithEnv({...backupEnv,[name]:value});
    assert.notEqual(refused.status,0); assert.match(refused.stderr,/Standard root backup refused/);
    assert.equal(fs.existsSync(path.join(root,'edgeview.db.lock')),false);
    assert.equal(fs.existsSync(path.join(root,'backups')),false);
    assert.equal(fs.readFileSync(redirectedConfig,'utf8'),'{"synthetic":"not-inspected"}');
  }
  // Empty, invalid and stale-looking locks are never reclaimed by guessing.
  for (const value of ['', 'invalid-owner', '999999999']) {
    const lock = path.join(root, 'edgeview.db.lock');
    fs.writeFileSync(lock,value);
    const refused = run();
    assert.notEqual(refused.status,0); assert.match(refused.stderr,/runtime lock already exists/);
    assert.equal(fs.readFileSync(lock,'utf8'),value);
    assert.equal(fs.existsSync(path.join(root,'backups')),false);
    fs.unlinkSync(lock); // only an explicitly created synthetic test fixture
  }
  const unavailableFixture = new URL('./test-fixtures/backup-link-unavailable.mjs',import.meta.url).href;
  const unavailable=run('--import',unavailableFixture);
  assert.notEqual(unavailable.status,0); assert.match(unavailable.stderr,/atomic hard links/);
  assert.equal(fs.existsSync(path.join(root,'edgeview.db.lock')),false);
  assert.equal(fs.existsSync(path.join(root,'backups')),false);
  assert.equal(fs.readdirSync(root).some(name=>name.startsWith('.edgeview-lock-')),false);
  // A replaced lock with the very same PID spelling is not ours. The held
  // descriptor prevents file-identity reuse; leave the replacement untouched.
  const replacementLock=path.join(root,'edgeview.db.lock');
  const replaced=acquireRuntimeLock(replacementLock);
  fs.unlinkSync(replacementLock);
  fs.writeFileSync(replacementLock,String(process.pid),{flag:'wx'});
  assert.throws(()=>replaced.assertOwned(),/ownership changed/);
  assert.equal(replaced.release(),false);
  assert.equal(fs.readFileSync(replacementLock,'utf8'),String(process.pid));
  fs.unlinkSync(replacementLock);
  assert.notEqual(run().status, 0, 'empty snapshot must fail');
  assert.ok(fs.readdirSync(path.join(root, 'backups')).every(name => name.startsWith('INCOMPLETE-')));
  // Older installations may have only pharma_db.json. It is still the
  // runtime fallback when edgeview_db.json does not exist.
  const legacyOnly = path.join(root, 'legacy-only');
  fs.mkdirSync(legacyOnly);
  fs.writeFileSync(path.join(legacyOnly, 'package.json'), JSON.stringify({ name: 'edgeview' }));
  const legacyBytes = Buffer.from(JSON.stringify([{ id: 'legacy-fixture', file_name: 'synthetic.csv', rows: [{ importer: 'Legacy Importer' }] }]));
  fs.writeFileSync(path.join(legacyOnly, 'pharma_db.json'), legacyBytes);
  fs.writeFileSync(path.join(legacyOnly, '.env'), 'SYNTHETIC_PRIVATE=not-in-backup');
  fs.writeFileSync(path.join(legacyOnly, 'unrelated.json'), '{"synthetic":"not-in-backup"}');
  const legacyBackup = spawnSync(process.execPath, [script], { cwd: legacyOnly, env: backupEnv, encoding: 'utf8', timeout: 15000 });
  assert.equal(legacyBackup.status, 0, 'legacy-only snapshot must succeed: ' + legacyBackup.stderr);
  const legacyResult = JSON.parse(legacyBackup.stdout);
  assert.equal(legacyResult.scope,'standard-installation-root');
  assert.match(legacyResult.scope_warning,/external state is not verified/);
  const legacyManifest = JSON.parse(fs.readFileSync(path.join(legacyResult.backup, 'manifest.json')));
  assert.equal(legacyManifest.scope,'standard-installation-root');
  assert.match(legacyManifest.scope_warning,/\.env and config\.prev\.json are excluded/);
  assert.deepEqual(legacyManifest.files, [{ path: 'pharma_db.json', bytes: legacyBytes.length, sha256: crypto.createHash('sha256').update(legacyBytes).digest('hex') }]);
  const legacyRestore = path.join(root, 'legacy-restore'); fs.mkdirSync(legacyRestore);
  fs.copyFileSync(path.join(legacyResult.backup, 'pharma_db.json'), path.join(legacyRestore, 'pharma_db.json'), fs.constants.COPYFILE_EXCL);
  assert.deepEqual(fs.readFileSync(path.join(legacyRestore, 'pharma_db.json')), legacyBytes);
  assert.deepEqual(fs.readFileSync(path.join(legacyOnly, 'pharma_db.json')), legacyBytes);
  assert.equal(fs.existsSync(path.join(legacyRestore, 'edgeview_db.json')), false, 'restore must not silently relabel legacy data');

  const race = path.join(root,'race'); fs.mkdirSync(race);
  fs.writeFileSync(path.join(race,'package.json'),JSON.stringify({name:'edgeview'}));
  for(const file of ['edgeview.db','edgeview_db.json']) fs.writeFileSync(path.join(race,file),'fixture-generation-1');
  const inside=path.join(race,'data','custom-synthetic');fs.mkdirSync(inside,{recursive:true});
  fs.writeFileSync(path.join(inside,'fixture.txt'),'included data tree');
  const raceFixture = new URL('./test-fixtures/backup-copy-race.mjs',import.meta.url).href;
  const guarded=spawnSync(process.execPath,['--import',raceFixture,script],{cwd:race,env:{...backupEnv,EDGEVIEW_V1_DATA_DIR:inside,EDGEVIEW_CONFIG:path.join(race,'config.json')},encoding:'utf8',timeout:15000});
  assert.equal(guarded.status,0,guarded.stderr);
  assert.equal(fs.readFileSync(path.join(race,'race-result.txt'),'utf8'),'blocked','interleaved cooperating mutation must be rejected');
  const raceBackup=JSON.parse(guarded.stdout).backup;
  assert.equal(fs.readFileSync(path.join(raceBackup,'data','custom-synthetic','fixture.txt'),'utf8'),'included data tree');
  for(const file of ['edgeview.db','edgeview_db.json']){
    assert.equal(fs.readFileSync(path.join(raceBackup,file),'utf8'),'fixture-generation-1');
    assert.equal(fs.readFileSync(path.join(race,file),'utf8'),'fixture-generation-1');
  }
  assert.equal(fs.existsSync(path.join(race,'edgeview.db.lock')),false);

  const SQL = await initSqlJs(); const db = new SQL.Database();
  db.run("CREATE TABLE fixture(value TEXT); INSERT INTO fixture VALUES ('retained');");
  fs.writeFileSync(path.join(root, 'edgeview.db'), db.export()); db.close();
  fs.writeFileSync(path.join(root, 'edgeview_db.json'), JSON.stringify({ rows: [{ importer: 'Synthetic Importer' }] }));
  fs.writeFileSync(path.join(root, 'pharma_db.json'), legacyBytes);
  fs.mkdirSync(path.join(root, 'data', 'v1-runs'), { recursive: true });
  fs.writeFileSync(path.join(root, 'data', 'v1-runs', 'fixture.json'), '{"immutable":"evidence"}');
  fs.writeFileSync(path.join(root, 'config.json'), '{"synthetic":"local-only"}');
  const fixture = new URL('./test-fixtures/backup-copy-failure.mjs', import.meta.url).href;
  const failed = run('--import', fixture);
  assert.notEqual(failed.status, 0);
  assert.match(failed.stderr, /Controlled backup copy failure/);
  assert.equal(fs.existsSync(path.join(root,'edgeview.db.lock')),false,'failed copy releases its owned lock');
  assert.ok(fs.readdirSync(path.join(root, 'backups')).every(name => name.startsWith('INCOMPLETE-')), 'partial copy cannot publish a completed backup');
  const completed = run(); assert.equal(completed.status, 0, completed.stderr);
  const result = JSON.parse(completed.stdout);
  assert.ok(!path.basename(result.backup).startsWith('INCOMPLETE-'));
  const manifest = JSON.parse(fs.readFileSync(path.join(result.backup, 'manifest.json')));
  const restore = path.join(root, 'isolated-restore'); fs.mkdirSync(restore);
  for (const entry of manifest.files) {
    const bytes = fs.readFileSync(path.join(result.backup, entry.path));
    assert.equal(bytes.length, entry.bytes);
    assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), entry.sha256);
    const target = path.join(restore, entry.path); fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, bytes, { flag: 'wx' });
  }
  const restored = new SQL.Database(fs.readFileSync(path.join(restore, 'edgeview.db')));
  assert.equal(restored.exec('PRAGMA integrity_check')[0].values[0][0], 'ok');
  assert.equal(restored.exec('SELECT value FROM fixture')[0].values[0][0], 'retained'); restored.close();
  assert.equal(JSON.parse(fs.readFileSync(path.join(restore, 'edgeview_db.json'))).rows[0].importer, 'Synthetic Importer');
  assert.deepEqual(fs.readFileSync(path.join(restore, 'pharma_db.json')), legacyBytes, 'coexisting legacy evidence must remain distinct');
  assert.equal(fs.readFileSync(path.join(restore, 'data/v1-runs/fixture.json'), 'utf8'), '{"immutable":"evidence"}');
  assert.equal(fs.readFileSync(path.join(restore, 'config.json'), 'utf8'), '{"synthetic":"local-only"}');
  const priorManifest = fs.readFileSync(path.join(result.backup, 'manifest.json'));
  const outside = path.join(root, 'linked-fixture'); fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'must-not-copy.txt'), 'not a supported runtime tree');
  fs.symlinkSync(outside, path.join(root, 'uploads'), 'junction');
  const linked = run();
  assert.notEqual(linked.status, 0); assert.match(linked.stderr, /links are not supported/);
  assert.deepEqual(fs.readFileSync(path.join(result.backup, 'manifest.json')), priorManifest, 'later failure must not alter a completed backup');
  console.log('PASS root-scope external override refusal and included custom data, live/stale/invalid-lock refusal, unavailable hardlink filesystem, replacement ownership, cross-file mutation exclusion, incomplete publication, manifest hashes and isolated SQLite/current JSON/legacy JSON/evidence restore');
} finally { fs.rmSync(root, { recursive: true, force: true }); }
