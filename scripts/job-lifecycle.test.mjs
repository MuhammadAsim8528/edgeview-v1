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
let failure = 'fetch failed';
let gate;
let sibling;
let pause;
mock.module('../server/v1_engine.ts', { namedExports: {
  listV1RunIdentityHeaders: () => [], getV1Run: () => null,
  runV1Enrichment: async (company_name, country) => {
    if (pause) {
      if (company_name === 'Fixture Company 9') await pause.started.promise;
      if (company_name === 'Fixture Company 10') {
        pause.started.resolve();
        await pause.drain.promise;
      }
      throw Error('Synthetic network error');
    }
    if (sibling) {
      if (company_name === 'Delayed Laboratories') await sibling.promise;
      else throw Error('Synthetic permanent failure');
    }
    attempts++;
    if (gate) await gate.promise;
    return { id: 'synthetic-' + attempts, company_name, country, results: [], raw_records: [],
      status: 'FAILED', timeline: [{ error: failure }] };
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
const delayed = { ...contact, id: 'delayed', company_name: 'Delayed Laboratories' };
db.contactIdIndex.set(delayed.id, delayed);
const pair = await jobs.createJob([contact.id, delayed.id], 'importer');
const database = await sql.getDb();
const originalRun = database.run;
let rejected = false;
database.run = async function (query, params) {
  if (!rejected && params?.[0] === 'DISCOVERING' && params[1] === 1) {
    rejected = true;
    throw Error('Synthetic checkpoint rejection');
  }
  return originalRun.call(this, query, params);
};
sibling = Promise.withResolvers();
await jobs.runJobLoop(pair);
await until(() => rejected);
await wait(75);
assert.equal(await jobs.runJobLoop(pair), false, 'checkpoint failure must drain sibling before restart');
sibling.resolve();
await until(async () => (await jobs.getJob(pair)).status === 'FAILED');
assert.equal(delayed.website, undefined);
assert.equal((await jobs.getJob(pair)).completed_companies, 1);
database.run = originalRun;
sibling = undefined;
const ids = Array.from({ length: 10 }, (_, i) => {
  const id = 'pause-' + i;
  db.contactIdIndex.set(id, { ...contact, id, company_name: 'Fixture Company ' + (i + 1) });
  return id;
});
pause = { started: Promise.withResolvers(), drain: Promise.withResolvers() };
const paused = await jobs.createJob(ids, 'importer');
await jobs.runJobLoop(paused);
await until(async () => (await jobs.getJob(paused)).completed_companies === 9);
await jobs.stopJob(paused);
pause.drain.resolve();
await until(async () => (await jobs.getJob(paused)).company_states[ids[9]].status === 'pending');
assert.equal((await jobs.getJob(paused)).status, 'STOPPED');
pause = undefined;
attempts = 0;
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
// Cancel after the first response, while the worker is sleeping before retry.
const backingOff = await create();
await jobs.runJobLoop(backingOff);
await until(() => attempts === 5);
await jobs.stopJob(backingOff);
await until(async () => (await jobs.getJob(backingOff)).company_states.sample.stage === 'Stopped before result acceptance');
assert.equal(attempts, 5, 'stop during backoff must suppress the next attempt');
assert.equal((await jobs.getJob(backingOff)).completed_companies, 0);
failure = 'Invalid provider configuration';
const permanent = await create();
await jobs.runJobLoop(permanent);
await until(async () => (await jobs.getJob(permanent)).status === 'COMPLETED');
assert.equal(attempts, 6, 'permanent failures must not retry');
assert.equal((await jobs.getJob(permanent)).company_states.sample.status, 'failed');
const interrupted = await create();
const state = (await jobs.getJob(interrupted)).company_states;
state.sample.status = 'processing';
await jobs.updateJob(interrupted, { status: 'DISCOVERING', company_states: state }, true);
sql.resetDbInstanceForTests();
await jobs.initializeJobsState();
assert.equal((await jobs.getJob(interrupted)).status, 'PAUSED');
assert.equal((await jobs.getJob(interrupted)).company_states.sample.status, 'pending');
assert.equal((await jobs.getJob(id)).completed_companies, 1);
assert.equal((await jobs.getJob(backingOff)).status, 'STOPPED');
assert.equal((await jobs.getJob(permanent)).company_states.sample.status, 'failed');
await jobs.stopJobsForShutdown();
sql.resetDbInstanceForTests();
console.log('PASS checkpoint drain, stop precedence, duplicate start, stale result, retry limits, stop during backoff, permanent failure, resume and database reopen');
