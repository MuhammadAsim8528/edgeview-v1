import assert from 'node:assert/strict';
import { test } from 'node:test';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { deleteSavedWorkspace, deletionRevisionFor, readDeletionRevision, metadataFor, originalFile, readSavedWorkspace, saveWorkspace, snapshotFor, validateSnapshot, WORKSPACE_DB, WORKSPACE_STORE, WORKSPACE_KEY } from '../src/workspace_store';
import { parseLocalFile, projectLocalDataset, type Mapping } from '../src/local_projection';

const data = new TextEncoder().encode('Shipment ID,Date,Country,Importer,Exporter,Item,TOT_FC\r\nS1,2026-09-01,Kenya,Buyer,Seller,A,100\r\nS1,2026-09-01,Kenya,Buyer,Seller,B,100\r\n');
const file = new File([data], 'synthetic.csv', { type: 'text/csv', lastModified: 123 });
const mapping: Mapping = { column: 'TOT_FC', currency: 'USD', semantics: 'repeated-header', reviewed: true };
const newFactory = () => new IDBFactory() as unknown as globalThis.IDBFactory;

test('explicit write commits original bytes, mapping and version; reopen reparses and preserves both', async () => {
  const db = newFactory();
  assert.deepEqual(await db.databases(), [], 'no store opened before explicit action');
  const first = snapshotFor(file, mapping);
  await saveWorkspace(first, null, db);
  const raw = await readSavedWorkspace(db);
  const restored = validateSnapshot(raw);
  assert.equal(restored.schema, 1);
  assert.equal(restored.revision, first.revision);
  assert.deepEqual(restored.mapping, mapping);
  const original = originalFile(raw);
  assert.equal(original.name, file.name);
  assert.equal(original.lastModified, file.lastModified);
  assert.deepEqual(new Uint8Array(await original.arrayBuffer()), data);
  assert.equal(projectLocalDataset(await parseLocalFile(original), restored.mapping)[0].amount, '100');
  assert.deepEqual(metadataFor(raw), { schema:1, savedAt: first.savedAt, name: file.name, bytes: data.length, mapping });
  await deleteSavedWorkspace(deletionRevisionFor(await readSavedWorkspace(db)), db);
  assert.equal(await readSavedWorkspace(db), null);
});

test('a browser that rejects Blob storage falls back to exact bytes without weakening revision checks', async () => {
  const db = newFactory();
  const first = snapshotFor(file, mapping);
  await saveWorkspace(first, null, db);
  const replacement = snapshotFor(file, { ...mapping, semantics: 'line' });
  const put = IDBObjectStore.prototype.put;
  let blobAttempts = 0;
  try {
    IDBObjectStore.prototype.put = function (value, key) {
      if (value.original instanceof Blob) {
        blobAttempts++;
        throw new DOMException('Fixture browser cannot prepare Blob storage','UnknownError');
      }
      return put.call(this,value,key);
    };
    await assert.rejects(saveWorkspace(replacement, null, db), /already exists/);
    assert.equal(blobAttempts,0);
    await saveWorkspace(replacement, first.revision, db);
  } finally { IDBObjectStore.prototype.put = put; }
  assert.equal(blobAttempts,1);
  const raw = await readSavedWorkspace(db) as {original: ArrayBuffer};
  assert.ok(raw.original instanceof ArrayBuffer);
  assert.deepEqual(new Uint8Array(await originalFile(raw).arrayBuffer()), data);
  assert.equal(originalFile(raw).type,file.type);
  assert.equal(validateSnapshot(raw).revision,replacement.revision);
  assert.throws(()=>validateSnapshot({ ...raw, original:new ArrayBuffer(0) }),/metadata or bytes are invalid/);
});

test('same-store replacement requires exact revision and concurrent writers cannot overwrite silently', async () => {
  const db = newFactory();
  const first = snapshotFor(file, mapping);
  await saveWorkspace(first, null, db);
  const second = snapshotFor(file, { ...mapping, semantics:'line' });
  await assert.rejects(saveWorkspace(second, null, db), /already exists/);
  assert.equal(validateSnapshot(await readSavedWorkspace(db)).revision, first.revision);
  const third = snapshotFor(file, null);
  const attempts = await Promise.allSettled([
    saveWorkspace(second, first.revision, db),
    saveWorkspace(third, first.revision, db),
  ]);
  assert.equal(attempts.filter(result => result.status === 'fulfilled').length, 1);
  const current = validateSnapshot(await readSavedWorkspace(db));
  assert.ok([second.revision, third.revision].includes(current.revision));
  await assert.rejects(saveWorkspace(first, '00000000-0000-0000-0000-000000000000', db), /changed/);
  assert.equal(validateSnapshot(await readSavedWorkspace(db)).revision, current.revision);
});

test('transaction quota failure aborts and retains prior bytes; blocked storage is explicit', async () => {
  const db = newFactory();
  const first = snapshotFor(file, mapping);
  await saveWorkspace(first, null, db);
  const put = IDBObjectStore.prototype.put;
  try {
    IDBObjectStore.prototype.put = function () { throw new DOMException('Fixture quota', 'QuotaExceededError'); };
    await assert.rejects(saveWorkspace(snapshotFor(file, null), first.revision, db), /quota was exceeded/i);
  } finally { IDBObjectStore.prototype.put = put; }
  const current = validateSnapshot(await readSavedWorkspace(db));
  assert.equal(current.revision, first.revision);
  assert.deepEqual(new Uint8Array(await current.original.arrayBuffer()), data);
  const unavailable = { open() { throw new DOMException('Fixture disabled', 'SecurityError'); } } as unknown as globalThis.IDBFactory;
  await assert.rejects(readSavedWorkspace(unavailable), /unavailable or blocked/);
  const request: { onblocked?: () => void } = {};
  const blocked = { open() { queueMicrotask(() => request.onblocked?.()); return request; } } as unknown as globalThis.IDBFactory;
  await assert.rejects(readSavedWorkspace(blocked), /blocked by another tab/);
});

test('invalid mapping and schema are not accepted; valid source bytes can still be recovered independently', async () => {
  const saved = snapshotFor(file, mapping);
  const invalid = { ...saved, mapping: { ...mapping, currency: 'EUR' } };
  assert.throws(() => validateSnapshot(invalid), /mapping is invalid/);
  assert.deepEqual(new Uint8Array(await originalFile(invalid).arrayBuffer()), data);
  assert.throws(() => validateSnapshot({ ...saved, schema:2 }), /schema is unsupported/);
  assert.throws(() => validateSnapshot({ ...saved, original:new Blob([]) }), /invalid/);
  assert.throws(() => validateSnapshot({ ...saved, name:'../synthetic.csv' }), /invalid/);
  const mismatched = { ...saved, mapping: { ...mapping, column:'Missing' } };
  assert.throws(() => projectLocalDataset({ columns:['TOT_FC'], rows:[] }, validateSnapshot(mismatched).mapping), /Review one original/);
});

test('delete removes only the saved workspace key, not unrelated origin records', async () => {
  const db = newFactory();
  await saveWorkspace(snapshotFor(file, mapping), null, db);
  const opened = db.open(WORKSPACE_DB,1);
  const connection = await new Promise<IDBDatabase>((resolve,reject) => {
    opened.onsuccess = () => resolve(opened.result); opened.onerror = () => reject(opened.error);
  });
  const tx = connection.transaction(WORKSPACE_STORE,'readwrite');
  tx.objectStore(WORKSPACE_STORE).put('unrelated-fixture','unrelated');
  await new Promise<void>((resolve,reject) => { tx.oncomplete=()=>resolve(); tx.onabort=()=>reject(tx.error); });
  connection.close();
  await deleteSavedWorkspace(deletionRevisionFor(await readSavedWorkspace(db)), db);
  assert.equal(await readSavedWorkspace(db),null);
  const reOpened = db.open(WORKSPACE_DB,1);
  const check = await new Promise<IDBDatabase>((resolve,reject) => {
    reOpened.onsuccess=()=>resolve(reOpened.result); reOpened.onerror=()=>reject(reOpened.error);
  });
  const read = check.transaction(WORKSPACE_STORE,'readonly');
  const store = read.objectStore(WORKSPACE_STORE);
  const unrelated = store.get('unrelated'), deleted = store.get(WORKSPACE_KEY);
  await new Promise<void>((resolve,reject)=>{read.oncomplete=()=>resolve();read.onabort=()=>reject(read.error);});
  assert.equal(unrelated.result,'unrelated-fixture');
  assert.equal(deleted.result,undefined); check.close();
});

test('delete confirmation is atomic and bound to the observed revision, including absent and invalid copies', async () => {
  const db = newFactory();
  const first = snapshotFor(file, mapping);
  const second = snapshotFor(file, null);
  const absent = await readDeletionRevision(db);
  assert.equal(absent, null);
  await saveWorkspace(first, null, db);
  await assert.rejects(deleteSavedWorkspace(absent, db), /Nothing was deleted/);
  const stale = await readDeletionRevision(db);
  await saveWorkspace(second, first.revision, db);
  await assert.rejects(deleteSavedWorkspace(stale, db), /Nothing was deleted/);
  assert.equal(validateSnapshot(await readSavedWorkspace(db)).revision, second.revision);
  assert.deepEqual(new Uint8Array(await originalFile(await readSavedWorkspace(db)).arrayBuffer()), data);
  const exact = deletionRevisionFor(await readSavedWorkspace(db));
  await deleteSavedWorkspace(exact, db);
  assert.equal(await readSavedWorkspace(db), null);
  assert.equal(deletionRevisionFor({ ...first, mapping: 'corrupt' }), first.revision);
  for (const malformed of ['bad', 'a'.repeat(36), '-'.repeat(36), '12345678-1234-1234-8234-123456789abc', '12345678-1234-4234-7234-123456789abc']) {
    assert.throws(() => deletionRevisionFor({ ...first, revision: malformed }), /site-data controls/);
  }
  // Inject two synthetic malformed records. A valid v4 revision still
  // identifies the exact invalid mapping copy; a malformed revision does not.
  async function putRaw(raw: unknown) {
    const request = db.open(WORKSPACE_DB, 1);
    const connection = await new Promise<IDBDatabase>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
    });
    const tx = connection.transaction(WORKSPACE_STORE, 'readwrite');
    tx.objectStore(WORKSPACE_STORE).put(raw, WORKSPACE_KEY);
    await new Promise<void>((resolve,reject) => { tx.oncomplete=()=>resolve(); tx.onabort=()=>reject(tx.error); });
    connection.close();
  }
  await putRaw({ ...first, mapping: 'invalid' });
  assert.equal(await readDeletionRevision(db), first.revision);
  await deleteSavedWorkspace(first.revision, db);
  assert.equal(await readSavedWorkspace(db), null);
  await putRaw({ ...first, revision: '-'.repeat(36) });
  await assert.rejects(readDeletionRevision(db), /site-data controls/);
  await assert.rejects(deleteSavedWorkspace(null, db), /site-data controls/);
  assert.equal((await readSavedWorkspace(db) as { revision: string }).revision, '-'.repeat(36));
  assert.throws(() => deletionRevisionFor('invalid'), /site-data controls/);
});
