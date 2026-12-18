import fs from 'node:fs';
import path from 'node:path';
import { acquireRuntimeLock } from '../../shared/runtime_lock.mjs';

// Synthetic, deterministic start/mutate/stop attempt between file copies.
// Never change files unless the same production lock admits the second writer.
const copy = fs.copyFileSync;
let attempted = false;
fs.copyFileSync = (source, destination, ...options) => {
  if (!attempted && path.basename(String(source)) === 'edgeview_db.json') {
    attempted = true;
    let lease;
    try { lease = acquireRuntimeLock(path.resolve('edgeview.db.lock')); }
    catch(error) {
      if (error.code !== 'RUNTIME_LOCK_HELD') throw error;
      fs.writeFileSync('race-result.txt', 'blocked');
      return copy(source, destination, ...options);
    }
    try {
      fs.writeFileSync('edgeview.db', 'fixture-generation-2');
      fs.writeFileSync('edgeview_db.json', 'fixture-generation-2');
      fs.writeFileSync('race-result.txt', 'admitted');
    } finally { lease.release(); }
  }
  return copy(source, destination, ...options);
};
