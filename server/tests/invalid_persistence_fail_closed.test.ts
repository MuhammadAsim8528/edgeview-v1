import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PersistenceReadError } from '../sqlite_persistence';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'edgeview-invalid-persistence-'));
process.env.EDGEVIEW_TEST_MODE = '1';
process.env.EDGEVIEW_TEST_DB_DIR = root;
process.env.EDGEVIEW_JSON_DB = path.join(root, 'persistence.json');
process.env.EDGEVIEW_SQLITE_DB = path.join(root, 'operational.db');
process.env.EDGEVIEW_CONFIG = path.join(root, 'config.json');
process.env.EDGEVIEW_V1_DATA_DIR = path.join(root, 'runs');

try {
  const { loadAllFilesFromDb, saveFileToDb } = await import('../sqlite_persistence');
  for (const [name, contents] of [['empty', ''], ['object', '{"existing":"customer"}'], ['malformed', '{not-json'] ] as const) {
    fs.writeFileSync(process.env.EDGEVIEW_JSON_DB!, contents, 'utf8');
    const original = fs.readFileSync(process.env.EDGEVIEW_JSON_DB!, 'utf8');
    await assert.rejects(loadAllFilesFromDb(), error => error instanceof PersistenceReadError && error.code === 'PERSISTENCE_READ_FAILED', `${name} must fail closed`);
    assert.equal(fs.readFileSync(process.env.EDGEVIEW_JSON_DB!, 'utf8'), original, `${name} must remain unchanged after a read failure`);
    await assert.rejects(saveFileToDb({ id: 'new-upload', name: 'new.csv', file_type: 'CSV', size: 10, upload_time: new Date().toISOString(), columns: ['Importer'], rows: [{ Importer: 'New' }], summary: {} } as any, 'new-hash', 'test'), error => error instanceof PersistenceReadError, `${name} must reject an upload that could replace unknown data`);
    assert.equal(fs.readFileSync(process.env.EDGEVIEW_JSON_DB!, 'utf8'), original, `${name} must remain unchanged after an attempted upload`);
    assert.ok(!fs.readdirSync(root).some(file => file.includes('.corrupt.') || file.endsWith('.tmp')), `${name} must not be renamed or partially written`);
  }
  console.log('PASS invalid existing persistence fails closed and preserves original bytes');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
