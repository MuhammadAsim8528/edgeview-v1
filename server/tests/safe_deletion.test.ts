import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'edgeview-safe-deletion-'));
const mainPersistence = path.join(root, 'persistence.json');
process.env.EDGEVIEW_TEST_MODE = '1';
process.env.EDGEVIEW_TEST_DB_DIR = root;
process.env.EDGEVIEW_JSON_DB = mainPersistence;
process.env.EDGEVIEW_SQLITE_DB = path.join(root, 'operational.db');
process.env.EDGEVIEW_CONFIG = path.join(root, 'config.json');
process.env.EDGEVIEW_V1_DATA_DIR = path.join(root, 'runs');

const makeRecord = (id: string, name: string, country: string, company: string) => ({
  id,
  name,
  file_type: 'CSV' as const,
  size: 64,
  upload_time: new Date().toISOString(),
  columns: ['Item', 'Importer', 'Exporter', 'Country'],
  rows: [{ Item: 'Product', Importer: company, Exporter: `${company} Exporter`, Country: country }],
  summary: { exporters_list: [`${company} Exporter`], importers_list: [company] },
});

try {
  const persistence = await import('../sqlite_persistence');
  const { db } = await import('../db');
  const { canonicalEntityIdentityKey } = await import('../company_identity');
  const { getDb, resetDbInstanceForTests } = await import('../sqlite');
  const { hasSiblingFileWithName, purgeHistoryRowsForFile, clearPartialUploadHistory } = await import('../history_cleanup');
  const recordA = makeRecord('safe-delete-a', 'safe-delete-a.csv', 'Kenya', 'Safe Delete Shared');
  const recordB = makeRecord('safe-delete-b', 'safe-delete-b.csv', 'Thailand', 'Safe Delete Shared');
  await persistence.saveFileToDb(recordA as any, 'safe-delete-hash-a', 'real');
  await persistence.saveFileToDb(recordB as any, 'safe-delete-hash-b', 'real');

  let loaded = await persistence.loadAllFilesFromDb();
  assert.deepEqual(loaded.map(item => item.id).sort(), ['safe-delete-a', 'safe-delete-b']);
  const beforeNowhere = fs.readFileSync(mainPersistence, 'utf8');
  assert.equal(await persistence.deleteFileFromHistory('safe-delete-missing'), false, 'unknown id must be a no-op');
  assert.equal(fs.readFileSync(mainPersistence, 'utf8'), beforeNowhere, 'deleting an unknown id must not rewrite persistence bytes');

  assert.equal(await persistence.deleteFileFromHistory('safe-delete-a'), true, 'target deletion must be durable');
  const afterTarget = fs.readFileSync(mainPersistence, 'utf8');
  loaded = await persistence.loadAllFilesFromDb();
  assert.deepEqual(loaded.map(item => item.id), ['safe-delete-b'], 'deletion must remove only the target record');
  assert.equal(loaded[0].name, 'safe-delete-b.csv', 'other records must survive the deletion');
  assert.equal(await persistence.deleteFileFromHistory('safe-delete-a'), false, 'second deletion must be idempotent');
  assert.equal(fs.readFileSync(mainPersistence, 'utf8'), afterTarget, 'idempotent repeat must not rewrite persistence bytes');

  const corruptBytes = '{"unknown":"preserve-me"}';
  const corruptPath = path.join(root, 'corrupt-persistence.json');
  fs.writeFileSync(corruptPath, corruptBytes, 'utf8');
  process.env.EDGEVIEW_JSON_DB = corruptPath;
  await assert.rejects(
    persistence.deleteFileFromHistory('safe-delete-b'),
    error => error instanceof persistence.PersistenceReadError,
    'deletion against malformed persistence must fail closed',
  );
  assert.equal(fs.readFileSync(corruptPath, 'utf8'), corruptBytes, 'failed deletion must preserve unknown persistence bytes');
  assert.equal(fs.readdirSync(root).some(name => name.endsWith('.tmp')), false, 'failed deletion must not leave partial temp files');
  process.env.EDGEVIEW_JSON_DB = mainPersistence;

  const originalFiles = new Set(db.files.keys());
  const originalContacts = new Set(db.contacts.keys());
  try {
    const fileKenya = makeRecord('safe-delete-prune-kenya', 'safe-delete-prune-kenya.csv', 'Kenya', 'Safe Delete Prune Co');
    const fileThailand = makeRecord('safe-delete-prune-thailand', 'safe-delete-prune-thailand.csv', 'Thailand', 'Safe Delete Prune Co');
    db.files.set(fileKenya.id, fileKenya as any);
    db.files.set(fileThailand.id, fileThailand as any);
    db.syncCompaniesFromFiles();
    db.pruneOrphanedContacts();
    const kenyaKey = canonicalEntityIdentityKey('Safe Delete Prune Co', 'Kenya');
    const thailandKey = canonicalEntityIdentityKey('Safe Delete Prune Co', 'Thailand');
    assert.ok(db.contacts.has(kenyaKey) && db.contacts.has(thailandKey), 'both country entities must exist before deletion');
    db.files.delete(fileKenya.id);
    db.syncCompaniesFromFiles();
    db.pruneOrphanedContacts();
    assert.ok(!db.contacts.has(kenyaKey), 'deleting one source must prune its orphaned country entity');
    assert.ok(db.contacts.has(thailandKey), 'shared exporter company in another country must survive deletion');
    assert.ok(db.contacts.has(canonicalEntityIdentityKey('Safe Delete Prune Co Exporter')), 'exporter still sourced by remaining file must survive');
  } finally {
    for (const id of Array.from(db.files.keys())) if (!originalFiles.has(id)) db.files.delete(id);
    for (const key of Array.from(db.contacts.keys())) if (!originalContacts.has(key)) db.contacts.delete(key);
    db.rebuildIndexes();
  }

  const sqlDb = await getDb();
  await sqlDb.run('DELETE FROM history_data');
  const insertHistory = async (fileName: string, fileId: string | null, item: string) => {
    await sqlDb.run('INSERT INTO history_data (file_name, file_id, item) VALUES (?, ?, ?)', [fileName, fileId, item]);
  };
  await insertHistory('duplicate.csv', 'same-a', 'A');
  await insertHistory('duplicate.csv', 'same-b', 'B');
  await insertHistory('duplicate.csv', null, 'legacy');
  await insertHistory('other.csv', 'other-id', 'O');
  await sqlDb.flush();
  assert.equal(hasSiblingFileWithName([{ id: 'same-a', name: 'duplicate.csv' }, { id: 'same-b', name: 'duplicate.csv' }], 'same-a', 'duplicate.csv'), true);
  assert.equal(hasSiblingFileWithName([{ id: 'same-a', name: 'duplicate.csv' }], 'same-a', 'duplicate.csv'), false);
  await purgeHistoryRowsForFile(sqlDb, 'same-a', 'duplicate.csv', true);
  let rows = await sqlDb.all('SELECT item FROM history_data ORDER BY id');
  assert.deepEqual(rows.map(row => row.item), ['B', 'legacy', 'O'], 'same-name sibling deletion must remove only the target file_id rows');
  await purgeHistoryRowsForFile(sqlDb, 'same-b', 'duplicate.csv', false);
  rows = await sqlDb.all('SELECT item FROM history_data ORDER BY id');
  assert.deepEqual(rows.map(row => row.item), ['O'], 'legacy filename fallback removes legacy rows only when no sibling remains and keeps unrelated names');
  await insertHistory('partial.csv', 'partial-d', 'D');
  await insertHistory('partial.csv', 'partial-e', 'E');
  await clearPartialUploadHistory(sqlDb, 'partial-d');
  rows = await sqlDb.all('SELECT item FROM history_data ORDER BY id');
  assert.deepEqual(rows.map(row => row.item), ['O', 'E'], 'failed-upload cleanup must remove only rows for the failed file id');
  await sqlDb.flush();

  const originalSqlitePath = process.env.EDGEVIEW_SQLITE_DB!;
  const blockedSqliteParent = path.join(root, 'blocked-sqlite');
  fs.writeFileSync(blockedSqliteParent, 'blocks sqlite directory creation', 'utf8');
  process.env.EDGEVIEW_SQLITE_DB = path.join(blockedSqliteParent, 'operational.db');
  resetDbInstanceForTests();
  const baselineIds = (await persistence.loadAllFilesFromDb()).map(file => file.id).sort();
  const { uploadRouter } = await import('../routes/upload');
  const app = express();
  app.use('/api/files', uploadRouter);
  const httpServer = await new Promise<any>(resolve => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  try {
    const address = httpServer.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    const form = new FormData();
    form.append('file', new Blob(['Date,Importer,Exporter,Country,Item,TOT_FC\n2026-01-01,Rollback,Rollback Exporter,Kenya,Product,10\n']), 'rollback-safe-delete.csv');
    const failedUpload = await fetch(`http://127.0.0.1:${port}/api/files/upload`, { method: 'POST', body: form });
    assert.equal(failedUpload.status, 507, 'unwritable operational DB must fail the upload');
    const afterRollback = (await persistence.loadAllFilesFromDb()).map(file => file.id).sort();
    assert.deepEqual(afterRollback, baselineIds, 'failed upload must roll back its durably written JSON record');
    assert.equal(Array.from(db.files.values()).some(file => file.name === 'rollback-safe-delete.csv'), false, 'failed upload must not publish memory state');
  } finally {
    await new Promise(resolve => httpServer.close(resolve));
    process.env.EDGEVIEW_SQLITE_DB = originalSqlitePath;
    resetDbInstanceForTests();
  }

  const serverSource = fs.readFileSync('server/routes/files.ts', 'utf8');
  const routeStart = serverSource.indexOf("filesRouter.delete('/api/files/:id'");
  const routeEnd = serverSource.indexOf("filesRouter.post('/api/sample-data/seed'", routeStart);
  assert.ok(routeStart >= 0 && routeEnd > routeStart, 'delete route must remain explicit');
  const route = serverSource.slice(routeStart, routeEnd);
  assert.match(route, /if \(!db\.files\.has\(id\)\)[\s\S]*status\(404\)/, 'unknown id must return 404 before mutation');
  const primaryDelete = route.indexOf('await deleteFileFromHistory(id)');
  const derivedDelete = route.indexOf('purgeHistoryRowsForFile(');
  const memoryDelete = route.indexOf('db.files.delete(id)');
  assert.ok(primaryDelete >= 0 && derivedDelete > primaryDelete && memoryDelete > derivedDelete, 'delete order must be primary persistence, derived history flush, then memory');
  assert.ok(route.includes('hasSiblingFileWithName(db.files.values(), id, file.name)'), 'delete route must scope derived cleanup when same-name siblings exist');
  assert.ok(route.includes('await sqliteDb.flush()'), 'derived history deletion must cross a durability barrier');
  assert.ok(route.includes('partial: true') && route.includes('status(207)'), 'derived cleanup failure must report partial rather than full cleanup');
  assert.ok(route.includes('db.syncCompaniesFromFiles()') && route.includes('db.pruneOrphanedContacts()'), 'successful deletion must resync and prune contacts');

  const statsSource = fs.readFileSync('server/stats_router.ts', 'utf8');
  const statsStart = statsSource.indexOf("statsRouter.delete('/history-files/:id'");
  assert.ok(statsStart >= 0, 'history-file delete route must remain explicit');
  const statsRoute = statsSource.slice(statsStart);
  assert.ok(statsRoute.includes('if (!deletedFromDisk && !fileInMem)') && statsRoute.includes('status(404)'), 'history delete must reject unknown ids');
  assert.ok(statsRoute.includes('hasSiblingFileWithName(db.files.values(), fileId, fileName)') && statsRoute.includes('purgeHistoryRowsForFile('), 'history delete must use file-id-scoped cleanup');

  const uploadSource = fs.readFileSync('server/routes/upload.ts', 'utf8');
  assert.match(uploadSource, /if \(jsonPersisted\)[\s\S]*deleteFileFromHistory\(fileRecord\.id\)/, 'failed upload rollback must remove only the failed primary record');
  assert.ok(uploadSource.includes('clearPartialUploadHistory(sqlDb, fileRecord.id)'), 'failed upload rollback must remove only its derived rows');
  assert.equal(uploadSource.includes('DELETE FROM history_data WHERE file_name'), false, 'upload must not clear derived rows by filename');

  const operations = fs.readFileSync('EDGEVIEW_OPERATIONS.md', 'utf8');
  for (const required of ['## Safe deletion', '`DELETE /api/files/:id`', '`deleteFileFromHistory`', '`history_data`', '`file_id`', 'same-named files', '207', '`data/v1-runs/`', 'Immutable source/evidence', 'quarantine', 'Repository file cleanup']) {
    assert.ok(operations.includes(required), `safe deletion documentation must cover: ${required}`);
  }

  console.log('PASS safe deletion: target-scoped durable deletion, file-id history scoping, failed-upload rollback, idempotency, fail-closed unknown persistence, contact pruning and route ordering are verified');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
