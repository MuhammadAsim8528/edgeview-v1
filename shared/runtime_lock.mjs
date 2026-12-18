import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

// Shared cooperative exclusion for the desktop backend and stopped-app backup.
// Publish a completely written PID atomically. Never reclaim an existing path:
// checking a stale PID then unlinking can remove a subsequent owner's lock.
export function acquireRuntimeLock(lockPath) {
  const temp = path.join(path.dirname(lockPath), '.edgeview-lock-' + crypto.randomUUID() + '.tmp');
  const pid = String(process.pid);
  let fd, ownerFd, identity, created = false, acquired = false;
  const fail = (message, code, cause) => Object.assign(new Error(message, { cause }), { code });
  try {
    fd = fs.openSync(temp, 'wx', 0o600);
    created = true;
    fs.writeFileSync(fd, pid, 'utf8');
    fs.fsyncSync(fd);
    identity = fs.fstatSync(fd, { bigint: true });
    if (!identity.isFile() || identity.ino === 0n) throw new Error('Stable lock file identity is unavailable.');
    fs.closeSync(fd); fd = undefined;
    // Keep a handle to the original inode until release. Even if an unrelated
    // actor removes/replaces the path, the OS cannot reuse that inode while
    // this handle remains open. CreateHardLink uses the closed temporary path.
    ownerFd = fs.openSync(temp, 'r');
    const ownerIdentity = fs.fstatSync(ownerFd, { bigint: true });
    if (ownerIdentity.dev !== identity.dev || ownerIdentity.ino !== identity.ino) throw new Error('Lock staging identity changed.');
    fs.linkSync(temp, lockPath); // exclusive; the destination cannot already exist
    acquired = true;
  } catch (error) {
    if (error?.code === 'EEXIST' && created) throw fail(
      'EdgeView runtime lock already exists. Stop the backend or backup normally. If left after an abnormal exit, verify no operation is running before manual recovery; never automatically remove a lock.',
      'RUNTIME_LOCK_HELD', error);
    throw fail('EdgeView could not acquire an exclusive runtime lock. A writable local filesystem with atomic hard links and stable file identity is required; no unsafe fallback is used.', 'RUNTIME_LOCK_UNAVAILABLE', error);
  } finally {
    if (!acquired && ownerFd !== undefined) { try { fs.closeSync(ownerFd); } catch { /* no authoritative lock owned */ } }
    if (fd !== undefined) { try { fs.closeSync(fd); } catch { /* retain uncertain state */ } }
    if (created) { try { fs.unlinkSync(temp); } catch { /* orphan temp never grants ownership */ } }
  }
  let held = true;
  function ownsPath() {
    let readFd;
    try {
      const same = stat => stat.isFile() && stat.dev === identity.dev && stat.ino === identity.ino;
      if (!same(fs.lstatSync(lockPath, { bigint: true }))) return false;
      readFd = fs.openSync(lockPath, 'r');
      return same(fs.fstatSync(readFd, { bigint: true })) && fs.readFileSync(readFd, 'utf8') === pid;
    } catch { return false; }
    finally { if (readFd !== undefined) { try { fs.closeSync(readFd); } catch { /* no writes */ } } }
  }
  return {
    assertOwned() {
      if (!held || !ownsPath()) throw fail('EdgeView runtime lock ownership changed. Preserve the current lock and stop the operation.', 'RUNTIME_LOCK_LOST');
    },
    release() {
      if (!held) return true;
      held = false;
      try {
        if (!ownsPath()) return false;
        fs.unlinkSync(lockPath);
        return true;
      } catch { return false; }
      finally { try { fs.closeSync(ownerFd); } catch { /* no further ownership claim */ } }
    },
  };
}
