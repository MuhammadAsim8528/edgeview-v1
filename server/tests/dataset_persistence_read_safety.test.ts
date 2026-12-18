import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  loadAllFilesFromDb, saveFileToDb, getHistoryFilesFromDb, findFileByHash,
  deleteFileFromHistory, getDatasetPersistenceStatus, PersistenceReadError,
} from '../sqlite_persistence';
import type { FileRecord } from '../db';

const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'edgeview-dataset-read-safety-'));
const filename = path.join(folder, 'dataset.json');
const previous = process.env.EDGEVIEW_JSON_DB;
process.env.EDGEVIEW_JSON_DB = filename;
const file: FileRecord = { id: 'file-recovery-fixture', name: 'fixture.csv', file_type: 'CSV',
  size: 20, upload_time: '2026-12-18', columns: ['Item'], rows: [{ Item: 'synthetic' }],
  summary: {} as FileRecord['summary'] };
try {
  assert.deepEqual(await loadAllFilesFromDb(), [], 'absent storage is a fresh install');
  for (const bytes of ['', ' ', '{"rows":[{"A":"old synthetic record"}]}', '[{', '[null]', '[{"id":"a","file_data":{"rows":{"a":1}}}]']) {
    fs.writeFileSync(filename, bytes);
    await assert.rejects(loadAllFilesFromDb(), PersistenceReadError);
    assert.equal(getDatasetPersistenceStatus().status, 'degraded');
    await assert.rejects(saveFileToDb(file, 'hash', 'test'), PersistenceReadError);
    await assert.rejects(deleteFileFromHistory('a'), PersistenceReadError);
    await assert.rejects(findFileByHash('hash'), PersistenceReadError);
    await assert.rejects(getHistoryFilesFromDb(), PersistenceReadError);
    assert.equal(fs.readFileSync(filename, 'utf8'), bytes, 'no destructive repair or overwrite');
    assert.deepEqual(fs.readdirSync(folder), ['dataset.json'], 'no automatic rename or partial output');
  }
  fs.unlinkSync(filename);
  fs.mkdirSync(filename);
  await assert.rejects(loadAllFilesFromDb(), PersistenceReadError);
  await assert.rejects(saveFileToDb(file, 'hash', 'test'), PersistenceReadError);
  assert.ok(fs.statSync(filename).isDirectory(), 'unreadable storage is not treated as absent');
  fs.rmdirSync(filename);
  fs.writeFileSync(filename, '[]');
  assert.deepEqual(await loadAllFilesFromDb(), []);
  await saveFileToDb(file, 'hash', 'test');
  assert.equal(getDatasetPersistenceStatus().status, 'ok');
  assert.deepEqual((await loadAllFilesFromDb())[0].rows, file.rows);
  console.log('PASS fail-closed dataset reads and mutations preserve corrupt, empty and unreadable stored data; explicit valid recovery works');
} finally {
  if (previous === undefined) delete process.env.EDGEVIEW_JSON_DB;
  else process.env.EDGEVIEW_JSON_DB = previous;
  fs.rmSync(folder, { recursive: true, force: true });
}
