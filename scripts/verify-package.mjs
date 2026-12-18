import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

export function isSensitivePackagePath(relative) {
  const parts = String(relative).replace(/\\/g, '/').split('/').filter(Boolean);
  const file = parts.at(-1) || '';
  return parts.some(part => /^(?:\.git|\.archive|\.agent|\.antigravity|\.test-cache|\.npm-cache|node_modules|data|uploads?|backups?|logs?|snapshots|runtime)$/i.test(part))
    || parts.some(part => /^\.edgeview-(?:build-backup|meta)-/i.test(part))
    || /^(?:v1-coverage-audit\.json|AGENTS\.md)$/i.test(file)
    || /\.lock$/i.test(file)
    || /\.(?:db|sqlite3?)(?:[-.]|$)/i.test(file)
    || /^(?:\.env(?:\.|$)|config(?:\.prev)?\.json$|(?:edgeview_db|pharma_db)\.json(?:\.|$)|EDGEVIEW_SECURITY_AUDIT_FULL\.md$)/i.test(file)
    || (/\.(?:db|sqlite3?|nvl|dbf|csv|tsv|xlsx?|xlsm|docx?|pdf|zip|7z|tar|gz|pem|pfx|key|log|bak|backup|tmp|pid|err)(?:$|\.)/i.test(file)
       && relative !== 'browser/tests/fixtures/openpyxl-standard.xlsx.base64');
}
// Git for Windows and Node may report different casing or slash styles for
// the same checkout. Compare native canonical paths first, then use actual
// directory identity on Windows only; never lowercase distinct path strings.
export function sameCheckoutDirectory(left, right) {
  try {
    const leftReal = fs.realpathSync.native(left);
    const rightReal = fs.realpathSync.native(right);
    if (leftReal === rightReal) return fs.statSync(leftReal).isDirectory();
    if (process.platform !== 'win32') return false;
    const leftStat = fs.statSync(leftReal, { bigint: true });
    const rightStat = fs.statSync(rightReal, { bigint: true });
    return leftStat.isDirectory() && rightStat.isDirectory()
      && leftStat.ino > 0n && rightStat.ino > 0n
      && leftStat.dev === rightStat.dev && leftStat.ino === rightStat.ino;
  } catch {
    return false;
  }
}
export function trackedPackageSources(root) {
  const top = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd: root, encoding: 'utf8' });
  if (top.status !== 0 || !top.stdout?.trim()) {
    throw new Error('Package source must be an explicit Git checkout of the project (Git root lookup failed).');
  }
  if (!sameCheckoutDirectory(top.stdout.trim(), root)) {
    throw new Error('Package source must be an explicit Git checkout of the project (Git root identity differs).');
  }
  const listed = spawnSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  if (listed.status !== 0) throw new Error('Cannot establish tracked package source allowlist.');
  return new Set(listed.stdout.split('\0').filter(Boolean).map(name => name.replace(/\\/g, '/')));
}
export function assertRegularPackageSource(root, name) {
  const relative = String(name).replace(/\\/g, '/');
  const parts = relative.split('/');
  if (parts.some(part => !part || part === '.' || part === '..' || part.startsWith('-')) || /[\r\n]/.test(relative)) throw new Error('Unsafe package source path.');
  let current = root;
  for (const [index, part] of parts.entries()) {
    current = path.join(current, part);
    const stat = fs.lstatSync(current);
    if (stat.isSymbolicLink() || (index === parts.length - 1 ? (!stat.isFile() || stat.nlink !== 1) : !stat.isDirectory())) throw new Error('Unsafe package source link or file type.');
  }
}


export function verifyPackage(directory, { rejectUnexpected = false } = {}) {
const root = path.resolve(directory);
if (fs.lstatSync(root).isSymbolicLink()) throw new Error('Package root must not be a link.');
const manifestPath = path.join(root, 'PACKAGE_MANIFEST.json');
if (!fs.existsSync(manifestPath)) throw new Error(`Package manifest not found at ${manifestPath}`);
if (fs.lstatSync(manifestPath).isSymbolicLink()) throw new Error('Package manifest must not be a link.');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
if (manifest?.format !== 1 || !Array.isArray(manifest.files)) throw new Error('Unsupported package manifest format.');
const expected = new Set(['PACKAGE_MANIFEST.json']);
for (const entry of manifest.files) {
  if (!entry || typeof entry.path !== 'string' || entry.path.includes('..') || path.isAbsolute(entry.path)) throw new Error('Unsafe package manifest path.');
  // A valid checksum proves identity, not that runtime state is safe to
  // overwrite. Reject manifests that accidentally included a dataset file.
  if (/(^|[\/\\])(?:edgeview_db|pharma_db)\.json(?:\..*)?$/i.test(entry.path)) {
    throw new Error('Package manifest includes runtime dataset state. Preserve this runnable folder before rebuilding.');
  }
  if (isSensitivePackagePath(entry.path)) throw new Error('Package manifest includes prohibited sensitive/state path. Preserve this runnable folder before rebuilding.');
  const file = path.resolve(root, entry.path);
  if (!file.startsWith(`${root}${path.sep}`) || !fs.existsSync(file)) throw new Error(`Missing package file: ${entry.path}`);
  assertRegularPackageSource(root, entry.path);
  if (!fs.lstatSync(file).isFile() || fs.lstatSync(file).isSymbolicLink()) throw new Error(`Package entry must be a regular file: ${entry.path}`);
  expected.add(entry.path.replace(/\\/g,'/'));
  const bytes = fs.readFileSync(file);
  const digest = crypto.createHash('sha256').update(bytes).digest('hex');
  if (bytes.length !== entry.bytes || digest !== entry.sha256) throw new Error(`Package integrity mismatch: ${entry.path}`);
}
if (rejectUnexpected) {
  const walk = (directory, relative = '') => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const name = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) throw new Error(`Unexpected package link: ${name}`);
      if (entry.isDirectory()) {
        if (![...expected].some(file => file.startsWith(`${name}/`))) throw new Error(`Unexpected package directory: ${name}. Preserve this runnable folder before rebuilding.`);
        walk(path.join(directory, entry.name), name);
      }
      else if (!expected.has(name)) throw new Error(`Unexpected package file: ${name}. Preserve this runnable folder before rebuilding.`);
    }
  };
  walk(root);
}
return { verified: true, root, files: manifest.files.length };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(verifyPackage(process.argv[2] || process.cwd(), { rejectUnexpected: true })));
}
