import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { verifyPackage } from './verify-package.mjs';

// Deliberately test the fixed-port Windows launcher, rather than bypassing it
// by launching dist/server.cjs directly. The full API smoke remains separate.
assert.equal(process.platform, 'win32', 'This test requires a Windows runner.');
const base = 'http://127.0.0.1:3901';
const zip = path.resolve('../../outputs/EdgeView-V1-Windows.zip');
const testedZipSha256 = crypto.createHash('sha256').update(fs.readFileSync(zip)).digest('hex');

// PowerShell relaunch checks block this runner's event loop briefly. Use a
// fresh connection for each probe so no assertion can use an expired socket.
async function fetchLocal(route, timeout = 2000) {
  try {
    return await fetch(base + route, { headers:{ Connection:'close' }, signal:AbortSignal.timeout(timeout) });
  } catch (cause) { throw new Error('Launcher probe failed at ' + route, { cause }); }
}

async function portIsFree() {
  const probe = net.createServer();
  return new Promise((resolve, reject) => {
    probe.once('error', error => {
      if (error.code === 'EADDRINUSE') resolve(false);
      else reject(error);
    });
    probe.listen({ host: '127.0.0.1', port: 3901, exclusive: true }, () =>
      probe.close(error => error ? reject(error) : resolve(true)));
  });
}
assert.ok(await portIsFree(), 'Port 3901 is occupied; refusing to start or stop another installation.');

const root = fs.mkdtempSync(path.join(os.tmpdir(), "edgeview operator's launcher QA "));
const installed = path.join(root, 'EdgeView-V1-Windows');
let child;
let output = '';
let launchError;
let evidence;
try {
  const extraction = spawnSync('tar', ['-xf', zip, '-C', root], { encoding: 'utf8', timeout: 120000 });
  assert.equal(extraction.status, 0, extraction.stderr || extraction.error?.message);
  verifyPackage(installed, { rejectUnexpected: true });
  assert.equal(fs.existsSync(path.join(installed, 'node_modules')), false);
  const build = JSON.parse(fs.readFileSync(path.join(installed, 'dist/build-info.json'), 'utf8'));
  // No inherited provider keys, test overrides, NODE_OPTIONS, proxy variables,
  // or npm credentials. The launcher performs its own real dependency install.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
    /^(Path|PATHEXT|SystemRoot|WINDIR|ComSpec|SystemDrive|TEMP|TMP|USERPROFILE|USERNAME|HOMEDRIVE|HOMEPATH|APPDATA|LOCALAPPDATA|ProgramData|ProgramFiles(?:\(x86\))?|ProgramW6432)$/i.test(name)));
  Object.assign(env, { NODE_ENV: 'production', HOST: '127.0.0.1', EDGEVIEW_NO_BROWSER: '1' });

  child = spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/c', 'call EdgeView.bat'],
    { cwd: installed, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  const capture = chunk => { output = (output + chunk.toString()).slice(-12000); };
  child.stdout.on('data', capture);
  child.stderr.on('data', capture);
  child.once('error', error => { launchError = error; });

  const deadline = Date.now() + 600000;
  let health;
  console.log(JSON.stringify({ phase: 'actual Windows batch launcher cold start', pid: child.pid }));
  for (;;) {
    if (launchError) throw launchError;
    if (child.exitCode !== null || child.signalCode !== null) throw new Error('Batch launcher exited before health check.');
    if (Date.now() >= deadline) throw new Error('Batch launcher cold start timed out.');
    let response;
    try { response = await fetchLocal('/api/health'); } catch {}
    if (response?.ok) {
      health = await response.json();
      // Refuse success on any port collision; do not mutate another instance.
      assert.equal(fs.realpathSync(health.app.project_root).toLowerCase(), fs.realpathSync(installed).toLowerCase());
      break;
    }
    await delay(500);
  }
  assert.equal(health.status, 'ok');
  assert.equal(health.app.name, 'edgeview');
  assert.equal(health.app.port, 3901);
  assert.equal(health.app.env, 'production');
  assert.equal(health.app.runtime_mode, 'production');
  assert.equal(health.app.build?.buildId, build.buildId, 'running build must match the original package');
  assert.equal(health.database?.status, 'ok');
  assert.ok(Number.isInteger(health.app.pid) && health.app.pid > 0);
  assert.equal(Number(fs.readFileSync(path.join(installed, 'edgeview.db.lock'), 'utf8')), health.app.pid,
    'the process must own the extracted package database lock');
  for (const provider of Object.values(health.providers)) assert.equal(provider.configured, false);
  assert.ok(fs.existsSync(path.join(installed,'node_modules/.edgeview-install.json')), 'launcher must finish locked installation');

  // A second click must reuse this installation, even in an ordinary folder
  // containing spaces and an apostrophe. A different folder must stop early.
  const invokeLauncher = cwd => spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/c', 'call EdgeView.bat'],
    { cwd, env, encoding:'utf8', timeout:20000, windowsHide:true });
  const duplicate = invokeLauncher(installed);
  assert.equal(duplicate.status,0, [duplicate.error?.message, duplicate.stdout, duplicate.stderr].filter(Boolean).join('\n'));
  assert.doesNotMatch(duplicate.stdout || '', /Starting EdgeView|Installing or repairing/);
  const other = path.join(root,'Separate installation');fs.mkdirSync(other);
  fs.copyFileSync(path.join(installed,'EdgeView.bat'),path.join(other,'EdgeView.bat'));
  fs.mkdirSync(path.join(other,'scripts'));
  fs.copyFileSync(path.join(installed,'scripts/launcher-owner.mjs'),path.join(other,'scripts/launcher-owner.mjs'));
  const rejected = invokeLauncher(other);
  assert.equal(rejected.status,2,[rejected.error?.message, rejected.stdout, rejected.stderr].filter(Boolean).join('\n'));
  assert.match(rejected.stdout,/Another EdgeView installation already owns port 3901/);
  console.log(JSON.stringify({ phase:'same-root relaunch and separate-root refusal passed' }));
  const postRelaunch = await fetchLocal('/api/health');
  assert.equal(postRelaunch.status,200);
  const stillRunning = await postRelaunch.json();
  assert.equal(stillRunning.app.pid,health.app.pid,'both launcher checks leave the running process untouched');

  const shellResponse = await fetchLocal('/', 10000);
  assert.equal(shellResponse.status, 200);
  const shell = await shellResponse.text();
  assert.doesNotMatch(shell, /@vite\/client|react-refresh|24678/i);
  const asset = shell.match(/["'](\/assets\/index-[^"']+\.js)["']/)?.[1];
  assert.ok(asset, 'production shell must reference a built JavaScript asset');
  const assetResponse = await fetchLocal(asset, 10000);
  assert.equal(assetResponse.status, 200);
  assert.match(assetResponse.headers.get('content-type') || '', /javascript/i);
  assert.ok((await assetResponse.arrayBuffer()).byteLength > 0);
  const files = await fetchLocal('/api/files', 10000);
  assert.equal(files.status, 200);
  const listed = await files.json();
  assert.ok(Array.isArray(listed));
  assert.equal(listed.length, 0, 'new installation must not seed demonstration records');

  evidence = { passed: true, testedZipSha256, buildId: build.buildId,
    platform: process.platform, node: process.version,
    evidence: 'Fresh ZIP + actual EdgeView.bat + launcher dependency installation + production-owned database lock + same-root relaunch and separate-root collision refusal + health + HTML/JS + no imported customer files. Browser rendering, user interaction and graceful shutdown are not covered.' };
} catch (error) {
  console.error('Launcher diagnostic tail:\n' + output);
  throw error;
} finally {
  if (child?.pid && child.exitCode === null && child.signalCode === null) {
    // Stop only the command process tree created by this test. Never stop a
    // process discovered solely by port number or name.
    const stopped = spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { encoding: 'utf8', timeout: 15000, windowsHide: true });
    assert.equal(stopped.status, 0, 'Could not stop isolated launcher process tree: ' + (stopped.stderr || stopped.error?.message || 'unknown'));
  }
  for (let attempt = 0; attempt < 40 && !(await portIsFree()); attempt++) await delay(250);
  assert.ok(await portIsFree(), 'Fixed port did not become free; refusing to terminate any other process.');
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
console.log(JSON.stringify(evidence));
