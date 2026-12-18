import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { verifyPackage, isSensitivePackagePath, trackedPackageSources, assertRegularPackageSource } from './verify-package.mjs';

const root = process.cwd();
const deliverables = path.resolve(root, '..', '..', 'outputs');
const destinationStage = path.join(deliverables, 'EdgeView-V1-Windows');
const destinationZip = path.join(deliverables, 'EdgeView-V1-Windows.zip');
const excludedNames = new Set([
  '.git', '.agent', '.antigravity', '.vscode', '.npm-cache', '.test-cache', 'node_modules', 'data', 'uploads', 'backups', 'logs', 'AGENTS.md',
  'config.json', 'edgeview.db', 'edgeview.db.lock', 'edgeview_db.json', 'pharma_db.json',
]);
const excludedPatterns = [/^\.env(?:\.|$)/i, /^edgeview\.db(?:[-.].*)?$/i, /^(?:edgeview_db|pharma_db)\.json(?:\..*)?$/i, /\.log$/i, /\.tmp$/i];
const includedDirectories = ['assets', 'dist', 'public', 'server', 'shared', 'src', 'docs'];
const includedFiles = [
  '.gitignore', 'EDGEVIEW_ARCHITECTURE.md', 'EDGEVIEW_ENGINEERING_AUDIT.md', 'EDGEVIEW_CONTROL_AUDIT.md', 'EDGEVIEW_LICENSING_DESIGN.md', 'EDGEVIEW_OPERATIONS.md',
  'EDGEVIEW_QA_REPORT.md', 'EDGEVIEW_SECURITY_AUDIT.md', 'EDGEVIEW_V1_VERIFICATION.md', 'EdgeView.bat', 'README.md', 'LICENSE', 'index.html',
  'package-lock.json', 'package.json', 'tsconfig.json', 'vite.config.ts', 'server.ts', 'eslint.config.js',
];

function generatedPackagePaths() {
  const required = ['dist/index.html', 'dist/server.cjs', 'dist/build-info.json', 'dist/.vite/manifest.json'];
  const optional = ['dist/server.cjs.map', 'dist/edgeview-mark.png'];
  for (const name of required) assertRegularPackageSource(root, name);
  const html = fs.readFileSync(path.join(root, 'dist/index.html'), 'utf8');
  const metadata = JSON.parse(fs.readFileSync(path.join(root, 'dist/.vite/manifest.json'), 'utf8'));
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata) || !Object.keys(metadata).length) throw new Error('Invalid Vite build manifest.');
  const paths = new Set(required.concat(optional.filter(name => fs.existsSync(path.join(root, name)))));
  let entry = false;
  const add = name => {
    if (typeof name !== 'string' || !/^assets\/[A-Za-z0-9_.-]+-[A-Za-z0-9_-]{8,}\.(?:js|css|map|png|svg|webp|woff2?|ico)$/.test(name)) throw new Error('Invalid generated asset path in Vite manifest.');
    const target = 'dist/' + name;
    assertRegularPackageSource(root, target);
    paths.add(target);
  };
  for (const [key, record] of Object.entries(metadata)) {
    if (!record || typeof record !== 'object' || Array.isArray(record) || typeof record.file !== 'string') throw new Error('Invalid Vite manifest entry.');
    add(record.file);
    for (const field of ['css', 'assets']) {
      if (record[field] !== undefined && !Array.isArray(record[field])) throw new Error('Invalid Vite manifest asset list.');
      for (const item of record[field] || []) add(item);
    }
    for (const field of ['imports', 'dynamicImports']) {
      if (record[field] !== undefined && (!Array.isArray(record[field]) || record[field].some(item => typeof item !== 'string' || !Object.hasOwn(metadata, item)))) throw new Error('Invalid Vite manifest import list.');
    }
    if (record.isEntry === true && key === 'index.html' && (html.includes('"/' + record.file + '"') || html.includes('"./' + record.file + '"'))) entry = true;
  }
  if (!entry) throw new Error('Vite manifest does not match the generated application entry.');
  for (const match of html.matchAll(/(?:src|href)=["'](?:\.\/|\/)?(assets\/[^"']+)["']/g)) {
    if (!paths.has('dist/' + match[1])) throw new Error('Generated entry references an unlisted asset.');
  }
  const walk = (directory, relative) => {
    const stat = fs.lstatSync(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Unexpected generated output directory.');
    for (const item of fs.readdirSync(directory, { withFileTypes: true })) {
      const name = relative + '/' + item.name;
      if (item.isDirectory()) {
        if (![...paths].some(file => file.startsWith(name + '/'))) throw new Error('Unexpected generated output directory.');
        walk(path.join(directory, item.name), name);
      } else {
        if (!paths.has(name) || isSensitivePackagePath(name)) throw new Error('Unexpected generated output file.');
        assertRegularPackageSource(root, name);
      }
    }
  };
  walk(path.join(root, 'dist'), 'dist');
  return paths;
}

function copyFile(source, target) {
  assertRegularPackageSource(root, path.relative(root, source));
  fs.copyFileSync(source, target);
  const stat = fs.statSync(source);
  fs.utimesSync(target, stat.atime, stat.mtime);
}

function copyTree(source, target, relative = '') {
  const sourceStat = fs.lstatSync(source);
  if (!sourceStat.isDirectory() || sourceStat.isSymbolicLink()) throw new Error('Unsafe package source directory.');
  fs.mkdirSync(target, { recursive: true });
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    if (excludedNames.has(entry.name) || excludedPatterns.some(pattern => pattern.test(entry.name))) continue;
    const childRelative = relative ? `${relative}/${entry.name}` : entry.name;
    if (childRelative === 'server/tests' || childRelative.startsWith('server/tests/') || childRelative === 'src/components/Settings.tsx' || childRelative === 'src/components/SettingsTab.tsx') continue;
    if (childRelative === 'dist/server-proof.cjs' || childRelative === 'dist/server-meta.json') continue;
    const from = path.join(source, entry.name);
    const to = path.join(target, entry.name);
    if (isSensitivePackagePath(childRelative)) continue;
    if (entry.isSymbolicLink() && (tracked.has(childRelative) || [...tracked].some(name => name.startsWith(childRelative + '/')) || childRelative.startsWith('dist/'))) throw new Error('Unsafe package source link.');
    if (entry.isDirectory()) {
      if (childRelative.startsWith('dist/') && ![...generated].some(name => name.startsWith(childRelative + '/'))) continue;
      if (childRelative.startsWith('dist/') || [...tracked].some(name => name.startsWith(childRelative + '/'))) copyTree(from, to, childRelative);
    } else if (entry.isFile()) {
      if (childRelative.startsWith('dist/') ? generated.has(childRelative) : tracked.has(childRelative)) copyFile(from, to);
    }
  }
  const stat = fs.statSync(source);
  fs.utimesSync(target, stat.atime, stat.mtime);
}

fs.mkdirSync(deliverables, { recursive: true });
if (fs.existsSync(destinationStage)) verifyPackage(destinationStage, { rejectUnexpected: true });
const tracked = trackedPackageSources(root);
const generated = generatedPackagePaths();
const buildRoot = fs.mkdtempSync(path.join(deliverables, '.edgeview-package-'));
const stage = path.join(buildRoot, 'EdgeView-V1-Windows');
const zip = path.join(buildRoot, 'EdgeView-V1-Windows.zip');
let retainRecovery = false;
try {
fs.mkdirSync(stage, { recursive: true });
for (const directory of includedDirectories) copyTree(path.join(root, directory), path.join(stage, directory), directory);
fs.mkdirSync(path.join(stage, 'scripts'), { recursive: true });
for (const script of ['build-if-needed.mjs','verify-package.mjs','dev-server.mjs','ensure-dependencies.mjs','doctor.mjs','backup-runtime.mjs','verify-backup.mjs','build-metadata.mjs']) { if (!tracked.has('scripts/' + script)) throw new Error('Required package script is not tracked.'); copyFile(path.join(root,'scripts',script), path.join(stage,'scripts',script)); }
for (const file of includedFiles) { if (!tracked.has(file)) throw new Error('Required package source is not tracked.'); copyFile(path.join(root, file), path.join(stage, file)); }

const prohibited = [];
function audit(directory, relative = '') {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const child = relative ? `${relative}/${entry.name}` : entry.name;
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) audit(absolute, child);
    else if (isSensitivePackagePath(child) || /(^|\/)config\.json$|(^|\/)\.env(?:\.|$)|\.db(?:[-.].*)?$|(^|\/)(?:edgeview_db|pharma_db)\.json(?:\..*)?$/i.test(child)) prohibited.push(child);
  }
}
audit(stage);
if (prohibited.length) throw new Error(`Package contains prohibited sensitive/state files: ${prohibited.join(', ')}`);

const manifest = [];
function hashTree(directory, relative = '') {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const child = relative ? `${relative}/${entry.name}` : entry.name;
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) hashTree(absolute, child);
    else if (entry.isFile()) {
      const bytes = fs.readFileSync(absolute);
      manifest.push({ path: child.replace(/\\/g, '/'), bytes: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex') });
    }
  }
}
hashTree(stage);
fs.writeFileSync(path.join(stage, 'PACKAGE_MANIFEST.json'), `${JSON.stringify({ format: 1, files: manifest }, null, 2)}\n`, 'utf8');

const archived = spawnSync('tar', ['-a', '-c', '-f', zip, '-C', buildRoot, path.basename(stage)], { encoding: 'utf8' });
if (archived.status !== 0) throw new Error(archived.stderr || 'Failed to create Windows ZIP');
verifyPackage(stage, { rejectUnexpected: true });
if (fs.existsSync(destinationStage)) verifyPackage(destinationStage, { rejectUnexpected: true });
const oldStage = path.join(buildRoot, 'previous-stage');
const oldZip = path.join(buildRoot, 'previous.zip');
let publishedStage = false;
try {
  if (fs.existsSync(destinationStage)) fs.renameSync(destinationStage, oldStage);
  if (fs.existsSync(destinationZip)) fs.renameSync(destinationZip, oldZip);
  fs.renameSync(stage, destinationStage); publishedStage = true;
  fs.renameSync(zip, destinationZip);
} catch (error) {
  retainRecovery = true;
  if (publishedStage) fs.renameSync(destinationStage, stage);
  if (fs.existsSync(oldStage)) fs.renameSync(oldStage, destinationStage);
  if (fs.existsSync(oldZip)) fs.renameSync(oldZip, destinationZip);
  retainRecovery = false;
  throw error;
}
console.log(JSON.stringify({ stage: destinationStage, zip: destinationZip }));
} finally {
  if (!retainRecovery) fs.rmSync(buildRoot, { recursive: true, force: true });
  else console.error(`Packaging recovery files retained at ${buildRoot}`);
}
