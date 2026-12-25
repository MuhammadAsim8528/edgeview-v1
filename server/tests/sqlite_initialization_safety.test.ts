import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import initSqlJs from 'sql.js';
import { getDb, resetDbInstanceForTests, getOperationalDatabaseStatus, normalizeOperationalDdl } from '../sqlite';
import { SCHEMA3_OPERATIONAL_DDL } from './fixtures/schema3_operational';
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
  await scenario('snapshot-incompatible', 'PRAGMA user_version=3; CREATE TABLE retained(value TEXT);', false);
  await scenario('legacy', "CREATE TABLE contact_cache (id INTEGER PRIMARY KEY, company_name TEXT UNIQUE, email TEXT); INSERT INTO contact_cache VALUES (1, 'Synthetic Legacy Company', 'fixture@example.invalid');", true);
  const legacyCampaignTables = ['research_campaigns', 'research_campaign_events', 'research_campaign_tasks', 'research_campaign_sources', 'research_campaign_claims', 'research_campaign_observations', 'research_campaign_candidate_facts'];
  const legacyFile = path.join(root, 'legacy-v1-tables.db');
  const old = new SQL.Database();
  old.run(`PRAGMA user_version=1;
    CREATE TABLE research_campaigns (id TEXT PRIMARY KEY, status TEXT, name TEXT);
    CREATE TABLE research_campaign_events (id INTEGER PRIMARY KEY, campaign_id TEXT, payload TEXT);
    CREATE TABLE research_campaign_tasks (id TEXT PRIMARY KEY, campaign_id TEXT, objective TEXT);
    CREATE TABLE research_campaign_sources (id TEXT PRIMARY KEY, campaign_id TEXT, canonical_url TEXT);
    CREATE TABLE research_campaign_claims (id TEXT PRIMARY KEY, campaign_id TEXT, predicate TEXT);
    CREATE TABLE research_campaign_observations (id TEXT PRIMARY KEY, campaign_id TEXT, content_hash TEXT);
    CREATE TABLE research_campaign_candidate_facts (id TEXT PRIMARY KEY, campaign_id TEXT, raw_value TEXT);
    INSERT INTO research_campaigns VALUES ('synthetic-campaign', 'archived', 'Synthetic Legacy Campaign');
    INSERT INTO research_campaign_events VALUES (1, 'synthetic-campaign', 'synthetic-event');
    INSERT INTO research_campaign_tasks VALUES ('synthetic-task', 'synthetic-campaign', 'Synthetic Task');
    INSERT INTO research_campaign_sources VALUES ('synthetic-source', 'synthetic-campaign', 'https://example.invalid/source');
    INSERT INTO research_campaign_claims VALUES ('synthetic-claim', 'synthetic-campaign', 'synthetic-predicate');
    INSERT INTO research_campaign_observations VALUES ('synthetic-observation', 'synthetic-campaign', 'synthetic-hash');
    INSERT INTO research_campaign_candidate_facts VALUES ('synthetic-fact', 'synthetic-campaign', 'synthetic-value');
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
  for (const table of legacyCampaignTables.slice(2)) assert.equal((await current.all(`SELECT * FROM ${table}`)).length, 1, `${table} legacy row preserved`);
  assert.deepEqual(await current.all("SELECT value FROM settings WHERE key = 'synthetic-setting'"), [{ value: 'preserved' }]);
  assert.deepEqual(await current.all('SELECT be_link, item FROM history_data'), [{ be_link: 'synthetic-link', item: 'synthetic-item' }]);
  assert.deepEqual(await current.all('SELECT email FROM contact_cache'), []);
  const reopenedOld = new SQL.Database(fs.readFileSync(legacyFile));
  assert.equal(reopenedOld.exec('PRAGMA integrity_check')[0].values[0][0], 'ok');
  assert.deepEqual(reopenedOld.exec('SELECT id, status FROM research_campaigns')[0].values, [['synthetic-campaign', 'archived']]);
  for (const table of legacyCampaignTables.slice(1)) assert.equal((reopenedOld.exec(`SELECT COUNT(*) FROM ${table}`)[0].values[0][0]), 1, `${table} preserved on reopen`);
  reopenedOld.close();
  const freshFile = path.join(root, 'fresh-schema.db');
  process.env.EDGEVIEW_SQLITE_DB = freshFile;
  resetDbInstanceForTests();
  const fresh = await getDb();
  assert.deepEqual(await fresh.all("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'research_campaign%'"), []);
  const operationalTables = new Set((await fresh.all("SELECT name FROM sqlite_master WHERE type = 'table'")).map(row => row.name));
  for (const table of ['settings', 'history_data', 'research_jobs', 'contact_cache']) assert.equal(operationalTables.has(table), true, `${table} operational schema exists`);

  // V1 can read a documented older superset without downgrading its schema stamp.
  // An incomplete v3 table layout was already rejected byte-for-byte above.
  const compatibleFile = path.join(root, 'compatible-v3-superset.db');
  const compatible = new SQL.Database();
  compatible.run(`PRAGMA user_version=3; ${SCHEMA3_OPERATIONAL_DDL.join('; ')};`);
  compatible.run(`INSERT INTO history_data (be_link, item) VALUES ('synthetic-v3', 'preserved');
    INSERT INTO settings VALUES ('synthetic', 'preserved');`);
  fs.writeFileSync(compatibleFile, compatible.export()); compatible.close();
  const beforeCompatible = fs.readFileSync(compatibleFile);
  process.env.EDGEVIEW_SQLITE_DB = compatibleFile;
  resetDbInstanceForTests();
  const upgraded = await getDb();
  assert.deepEqual((await upgraded.get('SELECT item FROM history_data WHERE be_link = ?', ['synthetic-v3'])), { item: 'preserved' });
  await upgraded.run('INSERT INTO settings (key, value) VALUES (?, ?)', ['write-check', 'preserved']);
  await upgraded.flush();
  const diskCompatible = new SQL.Database(fs.readFileSync(compatibleFile));
  assert.equal(diskCompatible.exec('PRAGMA user_version')[0].values[0][0], 3, 'compatible read/write must not downgrade legacy schema stamp');
  assert.deepEqual(diskCompatible.exec("SELECT value FROM settings WHERE key = 'write-check'")[0].values, [['preserved']]);
  assert.equal(diskCompatible.exec('PRAGMA integrity_check')[0].values[0][0], 'ok');
  assert.deepEqual(fs.readFileSync(compatibleFile).subarray(0, 16), beforeCompatible.subarray(0, 16), 'SQLite format remains intact');
  diskCompatible.close();
  resetDbInstanceForTests();
  await getDb();
  assert.equal(fs.readdirSync(root).filter(entry => entry.startsWith('compatible-v3-superset.db.pre-migration-')).length, 0, 'compatible superset must not trigger a migration or backup');
  const actualHistoryDdl = new SQL.Database(fs.readFileSync(compatibleFile));
  const historyRow = actualHistoryDdl.exec("SELECT sql FROM sqlite_master WHERE name = 'history_data'")[0].values[0];
  assert.equal(normalizeOperationalDdl(String(historyRow[0])), normalizeOperationalDdl(SCHEMA3_OPERATIONAL_DDL[0]));
  actualHistoryDdl.close();
  for (const bad of [
    'PRAGMA user_version=3; CREATE VIEW research_jobs AS SELECT 1 AS id;',
    'PRAGMA user_version=3; CREATE TABLE research_jobs (id TEXT PRIMARY KEY, status TEXT NOT NULL);',
    'PRAGMA user_version=3; CREATE TABLE research_jobs (id TEXT PRIMARY KEY, status TEXT NOT NULL) STRICT;',
    `PRAGMA user_version=3; ${SCHEMA3_OPERATIONAL_DDL.filter(sql => !sql.startsWith('CREATE TABLE research_jobs ')).join('; ')}; CREATE TABLE research_jobs (id TEXT PRIMARY KEY, status TEXT NOT NULL, importer_exporter_mode TEXT, total_companies INTEGER, completed_companies INTEGER, current_company TEXT, current_stage TEXT, company_ids TEXT, company_states TEXT, resource_usage TEXT, error_message TEXT, is_pilot INTEGER DEFAULT 0, pilot_authorized INTEGER DEFAULT 0, created_at DATETIME DEFAULT CURRENT_TIMESTAMP, updated_at DATETIME DEFAULT CURRENT_TIMESTAMP) WITHOUT ROWID;`,
  ]) {
    const badFile = path.join(root, `bad-v3-${bad.length}.db`);
    const badDb = new SQL.Database(); badDb.run(bad); fs.writeFileSync(badFile, badDb.export()); badDb.close();
    const before = fs.readFileSync(badFile); process.env.EDGEVIEW_SQLITE_DB = badFile; resetDbInstanceForTests();
    await assert.rejects(getDb());
    assert.deepEqual(fs.readFileSync(badFile), before, 'incompatible v3 shape must remain rejected and unchanged');
  }
  console.log('PASS corrupt/future/failed-schema bytes retained; all seven legacy campaign tables, settings/history rows, backup, integrity, idempotent reopen, fresh schema absence, legacy-table database compatibility and read-compatible schema-3 superset');
} finally { resetDbInstanceForTests(); fs.rmSync(root, { recursive: true, force: true }); }
