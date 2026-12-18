import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'edgeview-package-preservation-'));
const project = path.join(root,'project','work'); fs.mkdirSync(project, { recursive: true });
const outputs = path.join(root,'outputs');
const stage = path.join(outputs,'EdgeView-V1-Windows'); fs.mkdirSync(stage, { recursive: true });
const zip = path.join(outputs,'EdgeView-V1-Windows.zip');
const original = 'prior release';
fs.writeFileSync(path.join(stage,'README.md'), original);
fs.writeFileSync(path.join(stage,'PACKAGE_MANIFEST.json'), JSON.stringify({ format: 1, files: [{ path: 'README.md', bytes: Buffer.byteLength(original), sha256: crypto.createHash('sha256').update(original).digest('hex') }] }));
fs.writeFileSync(zip, original);
const script = path.resolve('scripts/package-windows.mjs');
try {
  const run = () => spawnSync(process.execPath, [script], { cwd: project, encoding: 'utf8' });
  fs.writeFileSync(path.join(stage,'config.json'), '{"synthetic_private_data":true}');
  const withData = run();
  assert.notEqual(withData.status, 0); assert.match(withData.stderr, /Unexpected package file/);
  assert.ok(fs.existsSync(path.join(stage,'config.json')));
  assert.equal(fs.readFileSync(zip,'utf8'), original);
  fs.unlinkSync(path.join(stage,'config.json'));
  fs.writeFileSync(path.join(stage,'README.md'), 'operator edited this file');
  const edited = run();
  assert.notEqual(edited.status, 0); assert.match(edited.stderr, /integrity mismatch/);
  assert.equal(fs.readFileSync(path.join(stage,'README.md'),'utf8'), 'operator edited this file');
  fs.writeFileSync(path.join(stage,'README.md'), original);
  const failedBuild = run(); // This fixture intentionally has no source/assets.
  assert.notEqual(failedBuild.status, 0);
  assert.equal(fs.readFileSync(path.join(stage,'README.md'),'utf8'), original);
  assert.equal(fs.readFileSync(zip,'utf8'), original, 'copy/archive failure must preserve the previous ZIP');
  assert.equal(fs.readdirSync(outputs).some(name => name.startsWith('.edgeview-package-')), false);
  // A successful release must include the repository's license, not only its source.
  const directories = ['assets', 'dist', 'public', 'server', 'shared', 'src', 'docs'];
  for (const directory of directories) {
    fs.mkdirSync(path.join(project, directory), { recursive: true });
    fs.writeFileSync(path.join(project, directory, 'fixture.txt'), 'synthetic');
  }
  const scripts = ['build-if-needed.mjs','verify-package.mjs','dev-server.mjs','ensure-dependencies.mjs','doctor.mjs','backup-runtime.mjs','build-metadata.mjs'];
  fs.mkdirSync(path.join(project, 'scripts'));
  for (const file of scripts) fs.writeFileSync(path.join(project, 'scripts',file), 'synthetic');
  for (const file of [
    '.gitignore', 'EDGEVIEW_ARCHITECTURE.md', 'EDGEVIEW_ENGINEERING_AUDIT.md', 'EDGEVIEW_CONTROL_AUDIT.md', 'EDGEVIEW_LICENSING_DESIGN.md', 'EDGEVIEW_OPERATIONS.md',
    'EDGEVIEW_QA_REPORT.md', 'EDGEVIEW_SECURITY_AUDIT.md', 'EDGEVIEW_V1_VERIFICATION.md', 'EdgeView.bat', 'README.md', 'index.html',
    'package-lock.json', 'package.json', 'tsconfig.json', 'vite.config.ts', 'server.ts', 'eslint.config.js',
  ]) fs.writeFileSync(path.join(project, file), 'synthetic');
  const license = fs.readFileSync('LICENSE');
  fs.writeFileSync(path.join(project, 'LICENSE'), license);
  const completeBuild = run();
  assert.equal(completeBuild.status, 0, completeBuild.stderr);
  assert.ok(fs.existsSync(path.join(stage, 'LICENSE')), 'the staged distribution must include LICENSE');
  assert.deepEqual(fs.readFileSync(path.join(stage, 'LICENSE')), license);
  const manifest = JSON.parse(fs.readFileSync(path.join(stage, 'PACKAGE_MANIFEST.json'), 'utf8'));
  assert.equal(manifest.files.find(entry => entry.path === 'LICENSE')?.sha256, crypto.createHash('sha256').update(license).digest('hex'));
  const extracted = path.join(root, 'extracted');
  fs.mkdirSync(extracted);
  const unpack = spawnSync('tar', ['-xf', zip, '-C', extracted], { encoding: 'utf8' });
  assert.equal(unpack.status, 0, unpack.stderr);
  assert.deepEqual(fs.readFileSync(path.join(extracted,'EdgeView-V1-Windows','LICENSE')), license);
  console.log('PASS packaging preserves runtime data, operator edits and previous artifacts on build failure, and includes the license in the staged and archived release.');
} finally { fs.rmSync(root, { recursive: true, force: true }); }
