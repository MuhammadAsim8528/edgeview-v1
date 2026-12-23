import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

export function resolveRuntimeDataRoot(appRoot, env = process.env) {
  return resolveRuntimeDataRootPath(appRoot, env.EDGEVIEW_DATA_DIR);
}

export function resolveRuntimeDataRootPath(appRoot, configured) {
  const app = path.resolve(appRoot);
  if (configured === undefined || configured === '') return app;
  if (typeof configured !== 'string' || !path.isAbsolute(configured) || configured.trim() !== configured || /[\x00-\x1f]/.test(configured)) throw new Error('EDGEVIEW_DATA_DIR must be an absolute normal path.');
  const root = path.resolve(configured);
  const inside = (parent, child) => { const relative = path.relative(parent, child); return relative === '' || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative)); };
  if (inside(app, root) || inside(root, app)) throw new Error('Installed code and writable data roots must be disjoint.');
  for (let current = root; ; current = path.dirname(current)) {
    try { const stat = fs.lstatSync(current); if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('Runtime data ancestors must be ordinary directories.'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (path.dirname(current) === current) break;
  }
  return root;
}

export function assertMigrationCopyReady(root) {
  const marker = path.join(root, 'migration.json');
  const ready = path.join(root, 'migration.ready.json');
  if (!fs.existsSync(marker) && !fs.existsSync(ready)) return;
  const readyValue = JSON.parse(fs.readFileSync(ready, 'utf8'));
  const manifestFile = path.join(root, 'migration.complete.json');
  if (readyValue.format !== 1 || readyValue.status !== 'COPIED_NOT_ACTIVATED' || !/^[a-f0-9]{64}$/.test(readyValue.manifestSha256)) throw new Error('LEGACY_MIGRATION_INCOMPLETE: This data copy has not passed preparation. Original storage was retained.');
  const digest = createHash('sha256');
  digest.update(fs.readFileSync(manifestFile));
  if (digest.digest('hex') !== readyValue.manifestSha256) throw new Error('LEGACY_MIGRATION_INCOMPLETE: This data copy has not passed preparation. Original storage was retained.');
}
