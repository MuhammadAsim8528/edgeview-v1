import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { sameCheckoutDirectory, trackedPackageSources } from './verify-package.mjs';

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
  // A previously produced manifest may have mistakenly listed runtime data.
  // Even a matching hash must not authorize replacing that folder.
  const originalManifest = fs.readFileSync(path.join(stage, 'PACKAGE_MANIFEST.json'));
  const legacyBytes = Buffer.from('{"synthetic":"private legacy dataset"}');
  fs.writeFileSync(path.join(stage, 'pharma_db.json'), legacyBytes);
  const legacyManifest = JSON.parse(originalManifest);
  legacyManifest.files.push({ path: 'pharma_db.json', bytes: legacyBytes.length,
    sha256: crypto.createHash('sha256').update(legacyBytes).digest('hex') });
  fs.writeFileSync(path.join(stage,'PACKAGE_MANIFEST.json'), JSON.stringify(legacyManifest));
  const legacyStage = run();
  assert.notEqual(legacyStage.status, 0);
  assert.match(legacyStage.stderr, /runtime dataset state/i, 'even a valid legacy-data manifest must be refused before build');
  assert.deepEqual(fs.readFileSync(path.join(stage, 'pharma_db.json')), legacyBytes);
  assert.equal(fs.readFileSync(zip,'utf8'), original);
  fs.unlinkSync(path.join(stage, 'pharma_db.json'));
  fs.writeFileSync(path.join(stage, 'PACKAGE_MANIFEST.json'), originalManifest);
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
  const scripts = ['build-if-needed.mjs','launcher-owner.mjs','verify-package.mjs','dev-server.mjs','ensure-dependencies.mjs','doctor.mjs','backup-runtime.mjs','verify-backup.mjs','build-metadata.mjs'];
  fs.mkdirSync(path.join(project, 'scripts'));
  for (const file of scripts) fs.writeFileSync(path.join(project, 'scripts',file), 'synthetic');
  const verifierBytes = Buffer.from('synthetic read-only backup verifier fixture');
  fs.writeFileSync(path.join(project, 'scripts', 'verify-backup.mjs'), verifierBytes);
  const launcherBytes = fs.readFileSync('scripts/launcher-owner.mjs');
  fs.writeFileSync(path.join(project, 'scripts', 'launcher-owner.mjs'), launcherBytes);
  for (const file of [
    '.gitignore', 'EDGEVIEW_ARCHITECTURE.md', 'EDGEVIEW_LICENSING_DESIGN.md', 'EDGEVIEW_OPERATIONS.md',
    'EdgeView.bat', 'README.md', 'index.html',
    'package-lock.json', 'package.json', 'tsconfig.json', 'vite.config.ts', 'server.ts', 'eslint.config.js',
  ]) fs.writeFileSync(path.join(project, file), 'synthetic');
  const license = fs.readFileSync('LICENSE');
  fs.writeFileSync(path.join(project, 'LICENSE'), license);
  // Legacy data in the source tree is local runtime state, not product source.
  const legacySourcePaths = ['pharma_db.json', 'docs/pharma_db.json', 'docs/pharma_db.json.corrupt.123', 'docs/edgeview_db.json.corrupt.123'];
  for (const relative of legacySourcePaths) fs.writeFileSync(path.join(project, relative), legacyBytes);
  const projectGit = args => spawnSync('git', args, { cwd: project, encoding: 'utf8' });
  assert.equal(projectGit(['init']).status, 0);
  assert.equal(projectGit(['add', '-f', '.']).status, 0);
  const gitRoot = projectGit(['rev-parse', '--show-toplevel']);
  assert.equal(gitRoot.status, 0, 'Git must resolve the synthetic checkout root');
  assert.ok(sameCheckoutDirectory(project, gitRoot.stdout.trim()), 'Git and Node must refer to the same checkout directory');
  const tracked = trackedPackageSources(project);
  assert.ok(tracked.has('README.md'));
  assert.throws(() => trackedPackageSources(path.join(project, 'src')), /root identity differs/, 'an interior directory is not a checkout root');
  assert.equal(sameCheckoutDirectory(project, path.join(project, 'src')), false);
  if (process.platform === 'win32') {
    const caseVariant = path.join(path.dirname(project), 'WORK');
    if (fs.existsSync(caseVariant)) {
      assert.ok(sameCheckoutDirectory(project, caseVariant), 'alternate capitalization must identify the same Windows directory');
      assert.deepEqual(trackedPackageSources(caseVariant), tracked);
    }
  }

  const extraPaths = ['docs/customer.nvl', 'docs/customer.xlsx', 'assets/config.prev.json', 'src/unknown-private.json', 'docs/customer.db-wal', 'docs/customer.sqlite-wal', 'docs/v1-coverage-audit.json', 'docs/customer.lock', 'docs/.edgeview-build-backup-fixture/customer.json', 'docs/Data/customer.dbf'];
  for (const relative of extraPaths) {
    fs.mkdirSync(path.dirname(path.join(project, relative)), { recursive: true });
    fs.writeFileSync(path.join(project, relative), 'SYNTHETIC PRIVATE FIXTURE');
  }
  assert.equal(projectGit(['add', '-f', 'docs/customer.nvl']).status, 0);
  fs.unlinkSync(path.join(project, 'dist/fixture.txt'));
  fs.mkdirSync(path.join(project, 'dist/assets'), { recursive: true });
  fs.mkdirSync(path.join(project, 'dist/.vite'), { recursive: true });
  fs.writeFileSync(path.join(project, 'dist/index.html'), '<script src="/assets/index-AbCd1234.js"></script>');
  fs.writeFileSync(path.join(project, 'dist/assets/index-AbCd1234.js'), 'Synthetic build asset');
  fs.writeFileSync(path.join(project, 'dist/server.cjs'), 'Synthetic server');
  fs.writeFileSync(path.join(project, 'dist/build-info.json'), '{}');
  const viteManifest = path.join(project, 'dist/.vite/manifest.json');
  assert.notEqual(run().status, 0, 'missing generated manifest must fail closed');
  fs.writeFileSync(viteManifest, JSON.stringify({'index.html': {file:'assets/index-AbCd1234.js',isEntry:true}}));
  const injectedAsset = path.join(project, 'dist/assets/private-12345678.png');
  fs.writeFileSync(injectedAsset, 'SYNTHETIC PRIVATE FILE');
  assert.notEqual(run().status, 0, 'unlisted hash-shaped generated file must fail closed');
  assert.equal(fs.readFileSync(zip, 'utf8'), original);
  fs.unlinkSync(injectedAsset);
  const generatedAsset = path.join(project, 'dist/assets/index-AbCd1234.js');
  const linkedSource = path.join(root, 'synthetic-linked-source');
  fs.linkSync(generatedAsset, linkedSource);
  assert.notEqual(run().status, 0, 'hardlinked generated artifact must fail closed');
  assert.equal(fs.readFileSync(zip, 'utf8'), original);
  fs.unlinkSync(linkedSource);
  assert.equal(projectGit(['rm', '--cached', 'scripts/verify-backup.mjs']).status, 0);
  const missingVerifier = run();
  assert.notEqual(missingVerifier.status, 0, 'required verifier must be tracked, not merely present on disk');
  assert.match(missingVerifier.stderr, /Required package script is not tracked/);
  assert.equal(fs.readFileSync(zip, 'utf8'), original, 'missing required verifier must preserve the previous ZIP');
  assert.equal(projectGit(['add', '-f', 'scripts/verify-backup.mjs']).status, 0);
  const completeBuild = run();
  assert.equal(completeBuild.status, 0, completeBuild.stderr);
  assert.ok(fs.existsSync(path.join(stage, 'LICENSE')), 'the staged distribution must include LICENSE');
  assert.deepEqual(fs.readFileSync(path.join(stage, 'LICENSE')), license);
  const manifest = JSON.parse(fs.readFileSync(path.join(stage, 'PACKAGE_MANIFEST.json'), 'utf8'));
  assert.equal(manifest.files.find(entry => entry.path === 'LICENSE')?.sha256, crypto.createHash('sha256').update(license).digest('hex'));
  assert.deepEqual(fs.readFileSync(path.join(stage, 'scripts', 'verify-backup.mjs')), verifierBytes);
  assert.equal(manifest.files.find(entry => entry.path === 'scripts/verify-backup.mjs')?.sha256, crypto.createHash('sha256').update(verifierBytes).digest('hex'));
  const extracted = path.join(root, 'extracted');
  fs.mkdirSync(extracted);
  const unpack = spawnSync('tar', ['-xf', zip, '-C', extracted], { encoding: 'utf8' });
  assert.equal(unpack.status, 0, unpack.stderr);
  assert.deepEqual(fs.readFileSync(path.join(extracted,'EdgeView-V1-Windows','LICENSE')), license);
  assert.deepEqual(fs.readFileSync(path.join(extracted,'EdgeView-V1-Windows','scripts','verify-backup.mjs')), verifierBytes);
  assert.deepEqual(fs.readFileSync(path.join(extracted,'EdgeView-V1-Windows','scripts','launcher-owner.mjs')), launcherBytes);
  assert.equal(manifest.files.find(entry => entry.path === 'scripts/launcher-owner.mjs')?.sha256, crypto.createHash('sha256').update(launcherBytes).digest('hex'));
  for (const relative of legacySourcePaths) {
    assert.equal(fs.existsSync(path.join(stage,relative)), false, relative + ' must not enter the staged package');
    assert.equal(fs.existsSync(path.join(extracted,'EdgeView-V1-Windows',relative)), false, relative + ' must not enter the ZIP');
    assert.deepEqual(fs.readFileSync(path.join(project,relative)), legacyBytes, relative + ' must not be modified');
  }

  for (const relative of extraPaths) {
    assert.equal(fs.existsSync(path.join(stage, relative)), false, relative + ' must not enter stage');
    assert.equal(fs.existsSync(path.join(extracted, 'EdgeView-V1-Windows', relative)), false, relative + ' must not enter zip');
    assert.equal(fs.readFileSync(path.join(project, relative), 'utf8'), 'SYNTHETIC PRIVATE FIXTURE');
  }
  const safeSource = path.resolve('scripts/package-safe-source.mjs');
  const safe = spawnSync(process.execPath, [safeSource], { cwd: project, encoding: 'utf8', timeout: 30000 });
  assert.equal(safe.status, 0, safe.stderr);
  const safeZip = safe.stdout.trim();
  const safeList = spawnSync('tar', ['-tf', safeZip], { encoding: 'utf8' });
  assert.equal(safeList.status, 0, safeList.stderr);
  assert.doesNotMatch(safeList.stdout, /(?:^|\/)(?:pharma_db|edgeview_db)\.json(?:\.|$)/im);
  assert.ok(safeList.stdout.split(/\r?\n/).includes('scripts/verify-backup.mjs'), 'tracked verifier must enter safe source archive');
  for (const relative of [...legacySourcePaths, ...extraPaths]) assert.ok(!safeList.stdout.includes(relative), relative + ' must not enter safe source zip');
  for (const relative of legacySourcePaths) assert.deepEqual(fs.readFileSync(path.join(project,relative)), legacyBytes);

  // Local Git fixture: normal add must ignore runtime JSON, even when nested,
  // and the existing history gate must reject a deliberately forced add.
  const gitFixture = path.join(root, 'git-fixture'); fs.mkdirSync(gitFixture);
  fs.copyFileSync('.gitignore', path.join(gitFixture, '.gitignore'));
  fs.mkdirSync(path.join(gitFixture, 'nested'));
  for (const relative of ['pharma_db.json','nested/pharma_db.json.corrupt.123']) fs.writeFileSync(path.join(gitFixture, relative), legacyBytes);
  const git = args => spawnSync('git', args, { cwd: gitFixture, encoding: 'utf8', timeout: 15000 });
  assert.equal(git(['init','-q']).status, 0);
  assert.equal(git(['check-ignore','-q','pharma_db.json']).status, 0);
  assert.equal(git(['check-ignore','-q','nested/pharma_db.json.corrupt.123']).status, 0);
  assert.equal(git(['add','-f','pharma_db.json','nested/pharma_db.json.corrupt.123']).status, 0);
  const committed = git(['-c','user.name=Synthetic Fixture','-c','user.email=fixture@example.invalid','-c','commit.gpgsign=false','commit','-qm','Synthetic forced runtime state']);
  assert.equal(committed.status, 0, committed.stderr);
  const audit = spawnSync(process.execPath, [path.resolve('scripts/audit-git-secrets.mjs')], { cwd: gitFixture, encoding: 'utf8', timeout: 15000 });
  assert.notEqual(audit.status, 0, 'historical legacy state must fail audit even if forced into Git');
  assert.deepEqual(JSON.parse(audit.stdout).prohibitedPaths.sort(), ['nested/pharma_db.json.corrupt.123','pharma_db.json']);
  console.log('PASS packaging preserves runtime data, operator edits and previous artifacts on build failure, and includes the license, excludes legacy runtime state from both archives and Git, and refuses replacement of data-bearing prior packages.');
} finally { fs.rmSync(root, { recursive: true, force: true }); }
