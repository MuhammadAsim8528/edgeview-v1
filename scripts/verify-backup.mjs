import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const fail = reason => { throw new Error('Backup verification failed: ' + reason); };
const rootFiles = new Set(['edgeview.db','edgeview_db.json','pharma_db.json','config.json']);
const trees = new Set(['data','uploads']);
const manifestLimit = 64 * 1024 * 1024;
const entryLimit = 250000;
const forbidden = /[<>:"\\|?*\u0000-\u001f\u007f]/;
const device = /^(?:con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i;
function partsFor(relative) {
  if (typeof relative !== 'string' || !relative || path.isAbsolute(relative)) fail('unsafe relative path');
  const parts = relative.split('/');
  if (parts.some(part => !part || part === '.' || part === '..' || part.length > 255
    || forbidden.test(part) || /[\uD800-\uDFFF]/u.test(part) || /[ .]$/.test(part) || device.test(part))) fail('unsafe relative path');
  return parts;
}
// Conservatively reject cross-platform case/normalization collisions, including
// Unicode uppercase equivalents Windows may treat as the same path.
const folded = relative => relative.normalize('NFC').toUpperCase().toLowerCase().normalize('NFC');
function filePath(relative) {
  const parts = partsFor(relative);
  if (!(parts.length === 1 && rootFiles.has(parts[0]) || parts.length > 1 && trees.has(parts[0]))) fail('file outside standard backup scope');
  return parts;
}
function directoryPath(relative) {
  const parts = partsFor(relative);
  if (!trees.has(parts[0])) fail('unexpected backup directory');
}
function regular(file) {
  const stat=fs.lstatSync(file,{bigint:true});
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1n || stat.ino === 0n) fail('link or unsupported file identity');
  return stat;
}
function unchanged(a,b) {
  return a.isFile() && b.isFile() && a.nlink===1n && b.nlink===1n && a.dev===b.dev && a.ino===b.ino
    && a.size===b.size && a.mtimeNs===b.mtimeNs && a.ctimeNs===b.ctimeNs;
}
function openVerified(file,before) {
  const fd=fs.openSync(file,'r');
  try {
    if (!unchanged(before,fs.fstatSync(fd,{bigint:true}))) fail('file changed during verification');
    return fd;
  } catch (error) { fs.closeSync(fd); throw error; }
}
function closeVerified(fd,file,before) {
  try {
    if (!unchanged(before,fs.fstatSync(fd,{bigint:true})) || !unchanged(before,regular(file))) fail('file changed during verification');
  } finally { fs.closeSync(fd); }
}
function readManifest(root) {
  const file=path.join(root,'manifest.json'), before=regular(file);
  if (!before.size || before.size>BigInt(manifestLimit)) fail('manifest is empty or exceeds 64 MiB');
  const fd=openVerified(file,before);
  const bytes=Buffer.alloc(Number(before.size));
  try {
    let offset=0;
    while (offset<bytes.length) {
      const read=fs.readSync(fd,bytes,offset,bytes.length-offset,offset);
      if (!read) fail('manifest changed during verification');
      offset+=read;
    }
    if (fs.readSync(fd,Buffer.alloc(1),0,1,offset)) fail('manifest changed during verification');
  } finally { closeVerified(fd,file,before); }
  let value,text;
  try { text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes); value=JSON.parse(text); }
  catch { fail('malformed UTF-8 JSON manifest'); }
  // Current and legacy writers both emit this exact canonical representation.
  // Refuse edited/duplicate-key encodings without implementing a second JSON parser.
  if (text!==JSON.stringify(value,null,2)+'\n') fail('noncanonical or duplicate-key manifest; preserve the original generated manifest');
  if (!value || typeof value!=='object' || Array.isArray(value)) fail('unsupported or malformed manifest');
  const keys=Object.keys(value);
  if (value.format!==1 || keys.some(key=>!['format','scope','scope_warning','created_at','files'].includes(key))
    || typeof value.created_at!=='string' || value.created_at.length>100 || !Number.isFinite(Date.parse(value.created_at))
    || !Array.isArray(value.files) || !value.files.length || value.files.length>entryLimit) fail('unsupported or malformed manifest');
  const legacy=!Object.hasOwn(value,'scope');
  if (legacy ? Object.hasOwn(value,'scope_warning') : value.scope!=='standard-installation-root'
    || typeof value.scope_warning!=='string' || !value.scope_warning || value.scope_warning.length>2048) fail('unsupported backup scope');
  const expected=new Map(), names=new Set();
  for (const entry of value.files) {
    if (!entry || typeof entry!=='object' || Array.isArray(entry) || Object.keys(entry).length!==3
      || !Object.hasOwn(entry,'path') || !Object.hasOwn(entry,'bytes') || !Object.hasOwn(entry,'sha256')
      || !Number.isSafeInteger(entry.bytes) || entry.bytes<0
      || typeof entry.sha256!=='string' || !/^[a-f0-9]{64}$/.test(entry.sha256)) fail('malformed manifest file entry');
    filePath(entry.path);
    const key=folded(entry.path);
    if (names.has(key)) fail('duplicate or case-colliding manifest file path');
    names.add(key); expected.set(entry.path,entry);
  }
  return {expected,legacy,manifestStat:before};
}
function inventory(root,expected) {
  const ownRoot=fs.lstatSync(root);
  if (!ownRoot.isDirectory() || ownRoot.isSymbolicLink()) fail('backup root must be a real directory');
  const actual=new Map(), names=new Set(), pending=[{directory:root,relative:''}];
  while (pending.length) {
    const {directory,relative}=pending.pop();
    for (const name of fs.readdirSync(directory)) {
      const next=relative ? relative+'/'+name : name;
      partsFor(next);
      const key=folded(next);
      if (names.has(key)) fail('case-colliding backup paths');
      names.add(key);
      if (names.size>2*entryLimit) fail('backup exceeds path inventory limit');
      const absolute=path.join(directory,name), stat=fs.lstatSync(absolute,{bigint:true});
      if (stat.isSymbolicLink()) fail('symbolic link or junction');
      if (stat.isDirectory()) {
        directoryPath(next);
        pending.push({directory:absolute,relative:next});
        continue;
      }
      if (!stat.isFile() || stat.nlink!==1n || stat.ino===0n) fail('link or unsupported file type');
      if (next==='manifest.json') continue;
      filePath(next);
      if (!expected.has(next)) fail('unexpected file not in manifest');
      actual.set(next,stat);
      if (actual.size>entryLimit) fail('backup exceeds file inventory limit');
    }
  }
  if (actual.size!==expected.size) fail('manifest file is missing');
  return actual;
}
async function hashFile(file,before) {
  const fd=openVerified(file,before), hash=crypto.createHash('sha256');
  try {
    for await (const chunk of fs.createReadStream(file,{fd,autoClose:false})) hash.update(chunk);
    return hash.digest('hex');
  } finally { closeVerified(fd,file,before); }
}
async function verifyBackup(root) {
  const basename=path.basename(root);
  if (/^INCOMPLETE-/i.test(basename) || !/^EdgeView-/i.test(basename)) fail('expected completed EdgeView backup folder (preserve its original name)');
  const rootStat=fs.lstatSync(root);
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) fail('backup root must be a real directory');
  const {expected,legacy,manifestStat}=readManifest(root);
  const actual=inventory(root,expected);
  let bytes=0n;
  for (const [relative,entry] of expected) {
    const before=actual.get(relative);
    if (before.size!==BigInt(entry.bytes)) fail('manifest file size mismatch');
    const file=path.join(root,...filePath(relative));
    if (await hashFile(file,before)!==entry.sha256) fail('manifest file SHA-256 mismatch');
    bytes+=before.size;
  }
  // A backup is assumed stopped/immutable; detect ordinary concurrent edits
  // but do not claim a filesystem transaction against unrelated writers.
  const final=inventory(root,expected);
  if (!unchanged(manifestStat,regular(path.join(root,'manifest.json')))) fail('manifest changed during verification');
  for (const [relative,before] of actual) if (!unchanged(before,final.get(relative))) fail('backup changed during verification');
  return {
    verified:true, format:1, files:expected.size, bytes:String(bytes),
    scope:legacy?'legacy-standard-root-unverified':'standard-installation-root',
    limitation:'Listed bytes and inventory match the manifest only. This does not prove completeness, authenticity, database integrity, credential portability, external state, or a successful restore.',
  };
}
try {
  if (process.argv.length!==3 || !process.argv[2]?.trim()) fail('supply exactly one completed backup directory');
  console.log(JSON.stringify(await verifyBackup(path.resolve(process.argv[2]))));
} catch (error) {
  // Filesystem errors can include operator-specific paths; keep the report
  // categorical. Nothing is written, moved, repaired, or read outside scope.
  console.error(error instanceof Error && error.message.startsWith('Backup verification failed:')
    ? error.message : 'Backup verification failed: unreadable or unavailable backup path/file.');
  process.exitCode=1;
}
