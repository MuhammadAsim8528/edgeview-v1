import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import initSqlJs from 'sql.js';
import { getDb, resetDbInstanceForTests, getOperationalDatabaseStatus } from '../sqlite';
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'edgeview-schema-safety-'));
process.env.EDGEVIEW_TEST_MODE = '1';
const SQL = await initSqlJs();
async function scenario(name: string, sql: string | null, succeeds: boolean) {
  const file = path.join(root, `${name}.db`);
  process.env.EDGEVIEW_SQLITE_DB = file;
  resetDbInstanceForTests();
  assert.equal(getOperationalDatabaseStatus().status, 'unknown');
  if (sql === null) fs.writeFileSync(file, name === 'empty' ? Buffer.alloc(0) : 'not a SQLite database');
  else { const db = new SQL.Database(); db.run(sql); fs.writeFileSync(file, db.export()); db.close(); }
  const before = fs.readFileSync(file);
  if (!succeeds) {
    await assert.rejects(getDb());
    assert.equal(getOperationalDatabaseStatus().status, 'degraded');
    assert.deepEqual(fs.readFileSync(file), before, `${name}: failed initialization must not rename/replace/partially overwrite the original`);
  } else {
    const db = await getDb();
    assert.equal(getOperationalDatabaseStatus().status, 'ok');
    assert.equal((await db.get('SELECT email FROM contact_cache WHERE company_name = ?', ['Synthetic Legacy Company'])).email, 'fixture@example.invalid');
    const reopened = new SQL.Database(fs.readFileSync(file));
    assert.equal(reopened.exec('PRAGMA integrity_check')[0].values[0][0], 'ok');
    assert.equal(reopened.exec('PRAGMA user_version')[0].values[0][0], 1);
    reopened.close();
    const backups = fs.readdirSync(root).filter(entry => entry.startsWith(`${name}.db.pre-migration-`));
    assert.equal(backups.length, 1);
    assert.deepEqual(fs.readFileSync(path.join(root, backups[0])), before);
    resetDbInstanceForTests();
    await getDb();
    assert.equal(fs.readdirSync(root).filter(entry => entry.startsWith(`${name}.db.pre-migration-`)).length, 1, 'idempotent restart must not create another migration backup');
  }
}
try {
  await scenario('corrupt', null, false);
  await scenario('empty', null, false);
  await scenario('future', 'PRAGMA user_version=2; CREATE TABLE retained(value TEXT);', false);
  await scenario('snapshot-version', 'PRAGMA user_version=3; CREATE TABLE retained(value TEXT);', false);
  await scenario('partial-schema-failure', 'CREATE VIEW research_jobs AS SELECT 1 AS id;', false);
  await scenario('legacy', "CREATE TABLE contact_cache (id INTEGER PRIMARY KEY, company_name TEXT UNIQUE, email TEXT); INSERT INTO contact_cache VALUES (1, 'Synthetic Legacy Company', 'fixture@example.invalid');", true);
  const legacyFile = path.join(root, 'legacy-v1-tables.db');
  const old = new SQL.Database();
  old.run(`PRAGMA user_version=1;
    CREATE TABLE research_campaigns (id TEXT PRIMARY KEY, status TEXT, name TEXT);
    CREATE TABLE research_campaign_events (id INTEGER PRIMARY KEY, campaign_id TEXT, payload TEXT);
    INSERT INTO research_campaigns VALUES ('synthetic-campaign', 'archived', 'Synthetic Legacy Campaign');
    INSERT INTO research_campaign_events VALUES (1, 'synthetic-campaign', 'synthetic-event');
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
    INSERT INTO settings VALUES ('synthetic-setting', 'preserved');
    CREATE TABLE history_data (id INTEGER PRIMARY KEY AUTOINCREMENT, be_link TEXT, be_date TEXT, hs_code TEXT, item TEXT, importer TEXT, exporter TEXT, country TEXT, tot_fc REAL, qty REAL, unit TEXT, agent_name TEXT, file_name TEXT, source TEXT DEFAULT 'real', uploaded_at DATETIME DEFAULT CURRENT_TIMESTAMP);
    INSERT INTO history_data (be_link, item, importer, exporter, country) VALUES ('synthetic-link', 'synthetic-item', 'Synthetic Importer', 'Synthetic Exporter', 'Pakistan');`);
  fs.writeFileSync(legacyFile, old.export());
  old.close();
  process.env.EDGEVIEW_SQLITE_DB = legacyFile;
  resetDbInstanceForTests();
  const current = await getDb();
  assert.equal(getOperationalDatabaseStatus().status, 'ok');
  assert.deepEqual(await current.all('SELECT id, status FROM research_campaigns'), [{ id: 'synthetic-campaign', status: 'archived' }]);
  assert.deepEqual(await current.all('SELECT campaign_id, payload FROM research_campaign_events'), [{ campaign_id: 'synthetic-campaign', payload: 'synthetic-event' }]);
  assert.deepEqual(await current.all("SELECT value FROM settings WHERE key = 'synthetic-setting'"), [{ value: 'preserved' }]);
  assert.deepEqual(await current.all('SELECT be_link, item FROM history_data'), [{ be_link: 'synthetic-link', item: 'synthetic-item' }]);
  assert.deepEqual(await current.all('SELECT email FROM contact_cache'), []);
  const reopenedOld = new SQL.Database(fs.readFileSync(legacyFile));
  assert.equal(reopenedOld.exec('PRAGMA integrity_check')[0].values[0][0], 'ok');
  assert.deepEqual(reopenedOld.exec('SELECT id, status FROM research_campaigns')[0].values, [['synthetic-campaign', 'archived']]);
  reopenedOld.close();
  console.log('PASS corrupt/future/failed-schema bytes retained; legacy rows, backup, integrity, idempotent reopen and legacy-table database compatibility');
} finally { resetDbInstanceForTests(); fs.rmSync(root, { recursive: true, force: true }); }
