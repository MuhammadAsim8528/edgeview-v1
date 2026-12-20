// node --experimental-test-module-mocks --import tsx scripts/job-lifecycle.test.mjs
import { mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'edgeview-lifecycle-'));
Object.assign(process.env, {
  NODE_ENV: 'test', EDGEVIEW_TEST_MODE: '1', EDGEVIEW_TEST_DB_DIR: root,
  EDGEVIEW_SQLITE_DB: path.join(root, 'test.db'), EDGEVIEW_JSON_DB: path.join(root, 'rows.json'),
  EDGEVIEW_CONFIG: path.join(root, 'config.json'), EDGEVIEW_V1_DATA_DIR: path.join(root, 'runs'),
});
globalThis.fetch = async () => { throw Error('offline'); };
let attempts = 0;
let gate;
mock.module('../server/v1_engine.ts', { namedExports: {
  listV1RunIdentityHeaders: () => [], getV1Run: () => null,
  runV1Enrichment: async (company_name, country) => {
    attempts++;
    if (gate) await gate.promise;
    return { id: 'synthetic-' + attempts, company_name, country, results: [], raw_records: [],
      status: 'FAILED', timeline: [{ error: 'fetch failed' }] };
  },
} });
const jobs = await import('../server/job_manager.ts');
const { db } = await import('../server/db.ts');
const sql = await import('../server/sqlite.ts');
const contact = { id: 'sample', company_name: 'Example Laboratories', country: 'Kenya' };
db.contactIdIndex.set(contact.id, contact);
async function until(check) {
  for (let i = 0; i < 500; i++) {
    if (await check()) return;
    await wait(25);
  }
  throw Error('Timed out');
}
const create = () => jobs.createJob([contact.id], 'importer');
const id = await create();
gate = Promise.withResolvers();
assert.equal(await jobs.runJobLoop(id), true);
await until(() => attempts === 1);
assert.equal(await jobs.runJobLoop(id), false);
await jobs.stopJob(id);
const overlap = await jobs.runJobLoop(id);
gate.resolve();
assert.equal(overlap, false, 'cannot resume while old work is draining');
await wait(2200);
assert.equal(attempts, 1, 'cancelled run must not retry');
assert.equal((await jobs.getJob(id)).completed_companies, 0);
assert.equal(contact.website, undefined, 'late result must not change profile');
gate = undefined;
assert.equal(await jobs.runJobLoop(id), true);
await until(async () => (await jobs.getJob(id)).status === 'COMPLETED');
assert.equal(attempts, 4);
assert.equal((await jobs.getJob(id)).completed_companies, 1);
const interrupted = await create();
const state = (await jobs.getJob(interrupted)).company_states;
state.sample.status = 'processing';
await jobs.updateJob(interrupted, { status: 'DISCOVERING', company_states: state }, true);
sql.resetDbInstanceForTests();
await jobs.initializeJobsState();
assert.equal((await jobs.getJob(interrupted)).status, 'PAUSED');
assert.equal((await jobs.getJob(interrupted)).company_states.sample.status, 'pending');
assert.equal((await jobs.getJob(id)).completed_companies, 1);
await jobs.stopJobsForShutdown();
sql.resetDbInstanceForTests();
console.log('PASS duplicate start, cancellation, stale result, bounded retry, resume, interrupted database reopen');
