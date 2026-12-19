import { LIMITS, supportedLocalFileName } from './limits';
import type { Mapping } from './local_projection';

export const WORKSPACE_DB = 'edgeview-local-workspace';
export const WORKSPACE_STORE = 'workspaces';
export const WORKSPACE_KEY = 'current';
const VERSION = 1;

export type Snapshot = {
  schema: 1;
  revision: string; // One snapshot's optimistic-concurrency token, not an install ID.
  savedAt: string;
  name: string;
  lastModified: number;
  original: Blob;
  mapping: Mapping | null;
};

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Saved workspace has an invalid format.');
  return value as Record<string, unknown>;
}

function validateOriginal(value: unknown): { name: string; original: Blob; lastModified: number } {
  const raw = object(value);
  if (raw.schema !== VERSION) throw new Error('Saved workspace schema is unsupported. Nothing was changed.');
  const { name, original: stored, lastModified } = raw;
  // Browser stores without working Blob serialization can keep bounded bytes
  // instead. Keep legacy Blob snapshots readable and validate both shapes.
  const original = stored instanceof ArrayBuffer && stored.byteLength > 0 && stored.byteLength <= LIMITS.bytes
    && typeof raw.originalType === 'string' && /^[ -~]{0,255}$/.test(raw.originalType)
    ? new Blob([stored], { type: raw.originalType }) : stored;
  if (typeof name !== 'string' || name.length > 300 || !supportedLocalFileName(name) || /[\\/\u0000-\u001f]/.test(name)
    || !(original instanceof Blob) || original.size <= 0 || original.size > LIMITS.bytes
    || typeof lastModified !== 'number' || !Number.isSafeInteger(lastModified) || lastModified < 0) {
    throw new Error('Saved original file metadata or bytes are invalid. Nothing was changed.');
  }
  return { name, original, lastModified };
}

function validateMapping(value: unknown): Mapping | null {
  if (value === null) return null;
  const raw = object(value);
  if (raw.reviewed !== true || typeof raw.column !== 'string' || !raw.column.trim() || raw.column.length > 300
    || typeof raw.currency !== 'string' || !['USD','non-USD','unknown'].includes(raw.currency)
    || typeof raw.semantics !== 'string' || !['line','repeated-header','unknown'].includes(raw.semantics)) {
    throw new Error('Saved reviewed mapping is invalid. Download the saved original or delete the saved copy.');
  }
  return { column: raw.column, currency: raw.currency as Mapping['currency'], semantics: raw.semantics as Mapping['semantics'], reviewed: true };
}

export function validateSnapshot(value: unknown): Snapshot {
  const raw = object(value);
  const original = validateOriginal(raw);
  if (typeof raw.revision !== 'string' || !/^[0-9a-f-]{36}$/i.test(raw.revision)
    || typeof raw.savedAt !== 'string' || !Number.isFinite(Date.parse(raw.savedAt))) {
    throw new Error('Saved workspace metadata is invalid. Nothing was changed.');
  }
  return { schema: VERSION, revision: raw.revision, savedAt: raw.savedAt, ...original, mapping: validateMapping(raw.mapping) };
}

export function snapshotFor(file: File, mapping: Mapping | null): Snapshot {
  return validateSnapshot({ schema: VERSION, revision: crypto.randomUUID(), savedAt: new Date().toISOString(),
    name: file.name, lastModified: file.lastModified, original: file, mapping });
}

export function originalFile(value: unknown): File {
  const { name, original, lastModified } = validateOriginal(value);
  return new File([original], name, { type: original.type, lastModified });
}

export function metadataFor(value: unknown) {
  const saved = validateSnapshot(value);
  return { schema: saved.schema, savedAt: saved.savedAt, name: saved.name, bytes: saved.original.size, mapping: saved.mapping };
}

function storageError(error: unknown): Error {
  const name = error instanceof Error || error instanceof DOMException ? error.name : '';
  if (name === 'QuotaExceededError') return new Error('Browser storage quota was exceeded. The previous saved copy is unchanged. Download the original and mapping instead.');
  if (name === 'SecurityError' || name === 'InvalidStateError' || name === 'NotAllowedError') return new Error('Local browser storage is unavailable or blocked. The current tab can still work in memory.');
  if (name === 'VersionError') return new Error('A newer saved workspace schema exists. This version will not overwrite it.');
  if (name === 'AbortError') return new Error('Local storage transaction was canceled. The previous saved copy is unchanged.');
  return error instanceof Error ? error : new Error('Local storage operation failed. No success was confirmed.');
}

async function openDatabase(factory: IDBFactory): Promise<IDBDatabase> {
  if (!factory) throw new Error('IndexedDB is unavailable in this browser. Use the session-only worksheet and downloads.');
  return new Promise((resolve, reject) => {
    let settled = false;
    let request: IDBOpenDBRequest;
    try { request = factory.open(WORKSPACE_DB, VERSION); }
    catch (error) { reject(storageError(error)); return; }
    const timer = setTimeout(() => fail(new Error('Local browser storage did not open. Another tab or browser storage policy may be blocking it; close other tabs and retry.')), 10000);
    const fail = (error: Error) => { if (!settled) { settled = true; clearTimeout(timer); reject(error); } };
    request.onblocked = () => fail(new Error('Local workspace storage is blocked by another tab. Close the other tab and retry.'));
    request.onerror = () => fail(storageError(request.error));
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(WORKSPACE_STORE)) request.result.createObjectStore(WORKSPACE_STORE);
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      if (settled) { db.close(); return; }
      settled = true; clearTimeout(timer); resolve(db);
    };
  });
}

// All writes resolve only when the encompassing IndexedDB transaction commits.
async function transaction<T>(
  factory: IDBFactory, mode: IDBTransactionMode,
  operation: (store: IDBObjectStore, value: (result: T) => void, abort: (error: unknown) => void) => void,
): Promise<T> {
  const db = await openDatabase(factory);
  return new Promise((resolve, reject) => {
    let tx: IDBTransaction;
    try { tx = db.transaction(WORKSPACE_STORE, mode); }
    catch (error) { db.close(); reject(storageError(error)); return; }
    let result: T;
    let failure: unknown;
    const abort = (error: unknown) => {
      failure = error;
      try { tx.abort(); } catch { /* transaction may already have aborted */ }
    };
    tx.oncomplete = () => { db.close(); resolve(result); };
    tx.onabort = () => { db.close(); reject(storageError(failure ?? tx.error ?? new DOMException('Transaction aborted','AbortError'))); };
    try { operation(tx.objectStore(WORKSPACE_STORE), value => { result = value; }, abort); }
    catch (error) { abort(error); }
  });
}

export async function readSavedWorkspace(factory: IDBFactory = globalThis.indexedDB): Promise<unknown | null> {
  return transaction<unknown | null>(factory, 'readonly', (store, value, abort) => {
    const request = store.get(WORKSPACE_KEY);
    request.onerror = () => abort(request.error);
    request.onsuccess = () => {
      if (request.result === null) { abort(new Error('Saved workspace has an invalid format. Nothing was changed.')); return; }
      value(request.result === undefined ? null : request.result);
    };
  });
}

type StoredSnapshot = Snapshot | (Omit<Snapshot, 'original'> & { original: ArrayBuffer; originalType: string });
class BlobStorageError extends Error {}

function writeWorkspace(checked: StoredSnapshot, expectedRevision: string | null, factory: IDBFactory): Promise<void> {
  return transaction<void>(factory, 'readwrite', (store, value, abort) => {
    const request = store.get(WORKSPACE_KEY);
    request.onerror = () => abort(request.error);
    request.onsuccess = () => {
      try {
        const current = request.result;
        // Read and compare in the same write transaction as the replacement.
        if (current !== undefined ? object(current).revision !== expectedRevision || expectedRevision === null : expectedRevision !== null) {
          throw new Error('Saved workspace changed or already exists. Resume it or explicitly delete it before replacing. Nothing was overwritten.');
        }
        const writeFailed = (error: unknown) => {
          // WebKit can abort a Blob write while supporting ordinary structured
          // cloning. Do not retry quota, permission, or revision failures.
          abort(checked.original instanceof Blob && error instanceof Error && error.name === 'UnknownError'
            ? new BlobStorageError(error.message) : error);
        };
        try {
          const write = store.put(checked, WORKSPACE_KEY);
          write.onerror = () => writeFailed(write.error);
          write.onsuccess = () => value(undefined);
        } catch (error) { writeFailed(error); }
      } catch (error) { abort(error); }
    };
  });
}

export async function saveWorkspace(snapshot: Snapshot, expectedRevision: string | null, factory: IDBFactory = globalThis.indexedDB): Promise<void> {
  const checked = validateSnapshot(snapshot);
  try { await writeWorkspace(checked, expectedRevision, factory); }
  catch (error) {
    if (!(error instanceof BlobStorageError)) throw error;
    const original = await checked.original.arrayBuffer();
    // The first transaction aborted. Retry under the original compare-and-swap
    // condition so a newer version from another tab still cannot be overwritten.
    if (original.byteLength !== checked.original.size) throw new Error('Original file changed before it could be saved.');
    const originalType = checked.original.type.length <= 255 ? checked.original.type : '';
    await writeWorkspace({ ...checked, original, originalType }, expectedRevision, factory);
  }
}

// A damaged mapping/schema can still be deleted if the exact existing copy has
// an identifiable revision. Unknown identity must never authorize a blind delete.
export function deletionRevisionFor(value: unknown | null): string | null {
  if (value === null) return null; // readSavedWorkspace uses null only for an absent key
  const raw = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  if (typeof raw.revision !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(raw.revision)) {
    throw new Error('Saved copy has no valid revision and cannot be safely deleted here. Download the original if possible, then use browser site-data controls if you intend to clear this origin.');
  }
  return raw.revision;
}

export async function readDeletionRevision(factory: IDBFactory = globalThis.indexedDB): Promise<string | null> {
  return transaction<string | null>(factory, 'readonly', (store, value, abort) => {
    const request = store.get(WORKSPACE_KEY);
    request.onerror = () => abort(request.error);
    request.onsuccess = () => {
      try {
        if (request.result === null) throw new Error('Saved copy has no valid revision and cannot be safely deleted here. Use browser site-data controls only if you intend to clear this origin.');
        value(request.result === undefined ? null : deletionRevisionFor(request.result));
      } catch (error) { abort(error); }
    };
  });
}

export async function deleteSavedWorkspace(expectedRevision: string | null, factory: IDBFactory = globalThis.indexedDB): Promise<void> {
  return transaction<void>(factory, 'readwrite', (store, value, abort) => {
    const read = store.get(WORKSPACE_KEY);
    read.onerror = () => abort(read.error);
    read.onsuccess = () => {
      try {
        const current = read.result;
        if (current === null) throw new Error('Saved copy has no valid revision and cannot be safely deleted here. Use browser site-data controls only if you intend to clear this origin.');
        const revision = current === undefined ? null : deletionRevisionFor(current);
        if (revision !== expectedRevision) throw new Error('Saved workspace changed since you confirmed deletion. Nothing was deleted. Check the confirmation again.');
        if (current === undefined) { value(undefined); return; }
        const request = store.delete(WORKSPACE_KEY);
        request.onerror = () => abort(request.error);
        request.onsuccess = () => value(undefined);
      } catch (error) { abort(error); }
    };
  });
}
