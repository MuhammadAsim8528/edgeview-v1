import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'edgeview-health-cache-'));
process.env.EDGEVIEW_TEST_MODE = '1';
process.env.EDGEVIEW_TEST_DB_DIR = root;
process.env.EDGEVIEW_JSON_DB = path.join(root, 'persistence.json');
process.env.EDGEVIEW_SQLITE_DB = path.join(root, 'operational.db');
process.env.EDGEVIEW_CONFIG = path.join(root, 'config.json');
process.env.EDGEVIEW_V1_DATA_DIR = path.join(root, 'runs');

try {
  const persistence = await import('../sqlite_persistence');
  const originalRead = fs.readFileSync;
  let fullStoreReads = 0;
  fs.readFileSync = function (file: any, ...args: any[]) {
    if (path.resolve(String(file)) === path.resolve(process.env.EDGEVIEW_JSON_DB!)) fullStoreReads++;
    return originalRead.call(this, file, ...args);
  } as typeof fs.readFileSync;
  try {
    fs.writeFileSync(process.env.EDGEVIEW_JSON_DB!, JSON.stringify([{ id: 'valid', file_name: 'valid.csv', file_hash: 'hash', row_count: 0, total_value: 0, unique_countries: 0, unique_importers: 0, uploaded_at: new Date().toISOString(), source: 'test', file_type: 'CSV', size: 0, file_data: { columns: [], rows: [], summary: {} } }]));
    assert.equal(await persistence.checkPersistenceHealth(), null);
    assert.equal(fullStoreReads, 1, 'first valid health check reads the store once');
    for (let i = 0; i < 5; i++) assert.equal(await persistence.checkPersistenceHealth(), null);
    assert.equal(fullStoreReads, 1, 'unchanged valid store must not be reparsed on repeated health checks');

    fs.writeFileSync(process.env.EDGEVIEW_JSON_DB!, '{broken');
    const original = originalRead(process.env.EDGEVIEW_JSON_DB!, 'utf8');
    assert.equal((await persistence.checkPersistenceHealth())?.code, 'PERSISTENCE_READ_FAILED');
    assert.equal(fullStoreReads, 2, 'externally changed store must be checked once');
    for (let i = 0; i < 5; i++) assert.equal((await persistence.checkPersistenceHealth())?.code, 'PERSISTENCE_READ_FAILED');
    assert.equal(fullStoreReads, 2, 'unchanged broken store must not be reparsed on repeated health checks');
    assert.equal(originalRead(process.env.EDGEVIEW_JSON_DB!, 'utf8'), original, 'health checks must not mutate broken data');

    fs.rmSync(process.env.EDGEVIEW_JSON_DB!);
    assert.equal(await persistence.checkPersistenceHealth(), null, 'removing broken storage must clear degraded health');
    assert.equal(fullStoreReads, 2, 'removal must not require another full read');
    console.log('PASS change-aware persistence health checks detect external corruption without reparsing unchanged data');
  } finally {
    fs.readFileSync = originalRead;
  }
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
