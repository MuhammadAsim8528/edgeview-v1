import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { acquireRuntimeLock } from '../shared/runtime_lock.mjs';

const root = process.cwd();
if (JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).name !== 'edgeview') throw new Error('Expected EdgeView installation.');
const stamp = `${new Date().toISOString().replace(/[:.]/g, '-')}-${crypto.randomUUID()}`;
const destination = path.join(root, 'backups', `EdgeView-${stamp}`);
const staging = path.join(root, 'backups', `INCOMPLETE-EdgeView-${stamp}`);
// Keep the legacy read fallback as a separate file, even when current JSON also exists.
const included = ['edgeview.db', 'edgeview_db.json', 'pharma_db.json', 'config.json', 'data', 'uploads'];
const manifest = { format: 1, created_at: new Date().toISOString(), files: [] };

async function sha256File(file) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

async function copyTree(source, target, relative) {
  const stat = fs.lstatSync(source);
  if (stat.isSymbolicLink()) throw new Error('Runtime links are not supported in backups.');
  if (stat.isDirectory()) {
    fs.mkdirSync(target, { recursive: true });
    for (const entry of fs.readdirSync(source)) await copyTree(path.join(source, entry), path.join(target, entry), `${relative}/${entry}`);
    return;
  }
  if (!stat.isFile()) throw new Error('Unsupported runtime file type.');
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL);
  const digest = await sha256File(target);
  if (fs.statSync(source).size !== stat.size || fs.statSync(target).size !== stat.size || await sha256File(source) !== digest) throw new Error('Runtime file changed during backup.');
  manifest.files.push({ path: relative.replace(/\\/g, '/'), bytes: stat.size, sha256: digest });
}

// Hold the exact backend admission lock for the complete multi-file copy,
// verification and publication. No backend can start midway through it.
const lease = acquireRuntimeLock(path.join(root, 'edgeview.db.lock'));
const releaseOnExit = () => { lease.release(); };
const interrupt = () => process.exit(130);
const terminate = () => process.exit(143);
process.once('exit', releaseOnExit);
process.once('SIGINT', interrupt);
process.once('SIGTERM', terminate);
try {
  const parent = path.dirname(destination);
  if (fs.existsSync(parent) && fs.lstatSync(parent).isSymbolicLink()) throw new Error('Backup destination links are not supported.');
  fs.mkdirSync(parent, { recursive: true });
  fs.mkdirSync(staging, { recursive: false });
  for (const item of included) {
    lease.assertOwned();
    const source = path.join(root, item);
    if (fs.existsSync(source)) await copyTree(source, path.join(staging, item), item);
  }
  if (!manifest.files.length) throw new Error('No EdgeView runtime files were found to back up.');
  lease.assertOwned();
  fs.writeFileSync(path.join(staging, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
  lease.assertOwned();
  fs.renameSync(staging, destination);
} finally {
  process.removeListener('exit', releaseOnExit);
  process.removeListener('SIGINT', interrupt);
  process.removeListener('SIGTERM', terminate);
  if (!lease.release()) throw new Error('Backup runtime lock ownership changed or cleanup failed. Check the retained state; no other lock was removed.');
}
console.log(JSON.stringify({ backup: destination, files: manifest.files.length, bytes: manifest.files.reduce((sum, file) => sum + file.bytes, 0) }));
