import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { CompanyContact } from '../db';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'edgeview-job-lifecycle-'));
process.env.EDGEVIEW_TEST_MODE = '1';
process.env.EDGEVIEW_TEST_DB_DIR = root;
process.env.EDGEVIEW_SQLITE_DB = path.join(root, 'operational.db');
process.env.EDGEVIEW_JSON_DB = path.join(root, 'files.json');
process.env.EDGEVIEW_CONFIG = path.join(root, 'config.json');
process.env.EDGEVIEW_V1_DATA_DIR = path.join(root, 'runs');
process.env.EDGEVIEW_ENABLE_SAMPLE_DATA = '0';
fs.writeFileSync(process.env.EDGEVIEW_CONFIG, JSON.stringify({
  groq_api_key: 'fixture-ai', groq_enabled: true, groq_model: 'fixture-model', primary_ai_provider: 'GROQ',
  nvidia_enabled: false, serper_api_key: 'fixture-search', serper_enabled: true,
  hunter_enabled: false, firecrawl_enabled: false, gemini_enabled: false, tavily_enabled: false,
  exa_enabled: false, linkup_enabled: false, apify_enabled: false,
}));

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}
async function until(predicate: () => boolean, message: string) {
  const deadline = Date.now() + 5000;
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error(message);
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}

const originalFetch = globalThis.fetch;
const providerEntered = deferred(), providerRelease = deferred();
let aiCalls = 0;
let nextProviderGate: { entered: ReturnType<typeof deferred>; release: ReturnType<typeof deferred> } | undefined;
globalThis.fetch = (async (input: string | URL | Request) => {
  const url = String(input);
  if (url.includes('chat/completions')) {
    aiCalls++;
    if (aiCalls === 1) { providerEntered.resolve(); await providerRelease.promise; }
    if (nextProviderGate) {
      const gate = nextProviderGate;
      nextProviderGate = undefined;
      gate.entered.resolve();
      await gate.release.promise;
    }
    return Response.json({ choices: [{ message: { content: '["Synthetic Fixture Kenya official", "Synthetic Fixture Kenya contact"]' } }] });
  }
  if (url.includes('google.serper.dev')) return Response.json({ organic: [] });
  throw new Error('Unexpected provider URL in isolated lifecycle test');
}) as typeof fetch;

const { db: pharmaDb } = await import('../db');
const { getDb } = await import('../sqlite');
const { createJob, getJob, runJobLoop, stopJob, isJobActive, stopJobsForShutdown } = await import('../job_manager');
const contact: CompanyContact = {
  id: 'fixture-1', company_name: 'Synthetic Fixture', country: 'Kenya', type: 'Importer',
  ceo: '', email: '', phone: '', whatsapp: '', linkedin: '', message_sent: false, last_updated: '',
};
pharmaDb.contacts.set(contact.id, contact);
pharmaDb.rebuildIndexes();
let stopped: Promise<void> | undefined;
try {
  const database = await getDb();
  const id = await createJob([contact.id], 'importer');
  assert.equal(await runJobLoop(id), true);
  let entered = false;
  void providerEntered.promise.then(() => { entered = true; });
  await until(() => entered, 'synthetic provider did not start');
  stopped = stopJob(id);
  const repeatedStop = stopJob(id);
  assert.equal(isJobActive(id), true, 'stopping must retain ownership until deferred provider finishes');
  assert.equal(await runJobLoop(id, true), false, 'restart must not overlap a draining execution');
  assert.notEqual((await getJob(id))?.status, 'STOPPED', 'terminal status is not visible before the worker drains');
  providerRelease.resolve();
  await Promise.all([stopped, repeatedStop]);
  assert.equal(isJobActive(id), false);
  const checkpoint = await getJob(id);
  assert.equal(checkpoint?.status, 'STOPPED');
  assert.equal(checkpoint?.completed_companies, 1);
  assert.equal(aiCalls, 1);
  assert.equal(await runJobLoop(id), true);
  await until(() => !isJobActive(id), 'resumed job did not finish');
  assert.equal((await getJob(id))?.status, 'COMPLETED');
  assert.equal((await getJob(id))?.completed_companies, 1);
  assert.equal(aiCalls, 1, 'resume must not rerun terminal company states');
  await stopJob(id);
  assert.equal((await getJob(id))?.status, 'COMPLETED', 'late stop must not regress a terminal job');
  console.log('PASS deferred provider stop/restart ownership and checkpoint');

  const initialFailure = await createJob([contact.id], 'importer');
  const originalGet = database.get;
  database.get = async () => { throw new Error('synthetic setup read failure'); };
  try { await assert.rejects(runJobLoop(initialFailure), /synthetic setup read failure/); }
  finally { database.get = originalGet; }
  assert.equal(isJobActive(initialFailure), false, 'setup read failure releases ownership');
  const originalFlush = database.flush;
  database.flush = async () => { throw new Error('synthetic initial flush failure'); };
  try { await assert.rejects(runJobLoop(initialFailure), /synthetic initial flush failure/); }
  finally { database.flush = originalFlush; }
  assert.equal(isJobActive(initialFailure), false, 'setup persistence failure releases ownership');
  await stopJob(initialFailure);
  assert.equal((await getJob(initialFailure))?.status, 'STOPPED');
  assert.equal(await runJobLoop('not-a-job'), false);
  assert.equal(isJobActive('not-a-job'), false);
  console.log('PASS initial read and durable checkpoint failures release reservations');

  const setupRace = await createJob([contact.id], 'importer');
  const setupEntered = deferred(), setupRelease = deferred();
  let firstRead = true;
  database.get = async (...args) => {
    if (firstRead) { firstRead = false; setupEntered.resolve(); await setupRelease.promise; }
    return originalGet(...args);
  };
  try {
    const start = runJobLoop(setupRace);
    await setupEntered.promise;
    const stop = stopJob(setupRace);
    assert.equal(await runJobLoop(setupRace), false);
    setupRelease.resolve();
    assert.equal(await start, false);
    await stop;
  } finally { setupRelease.resolve(); database.get = originalGet; }
  assert.equal(isJobActive(setupRace), false);
  assert.equal((await getJob(setupRace))?.status, 'STOPPED');
  assert.equal(aiCalls, 1, 'stop during setup must not reach a provider');
  console.log('PASS stop racing initial read drains and prevents provider work');

  const invalid: CompanyContact = { ...contact, id: 'fixture-invalid', country: 'Unknown', normalized_country: 'N/A' };
  pharmaDb.contacts.set(invalid.id, invalid);
  pharmaDb.rebuildIndexes();
  const mixed = await createJob([contact.id, contact.id.toUpperCase(), ` ${contact.id} `, 'removed-id', invalid.id], 'importer');
  let mixedJob = await getJob(mixed);
  assert.equal(mixedJob?.total_companies, 3);
  assert.equal(mixedJob?.completed_companies, 1, 'already failed stale selection is included in processed count');
  assert.equal(mixedJob?.company_states['removed-id'].status, 'failed');
  const beforeMixed = aiCalls;
  assert.equal(await runJobLoop(mixed), true);
  await until(() => !isJobActive(mixed), 'mixed job did not finish');
  mixedJob = await getJob(mixed);
  assert.equal(mixedJob?.completed_companies, 3);
  assert.equal(mixedJob?.company_states[invalid.id].status, 'failed');
  assert.match(mixedJob?.company_states[invalid.id].error || '', /Exact country/);
  assert.match(mixedJob?.current_stage || '', /2 failed/);
  assert.equal(aiCalls, beforeMixed + 1, 'only the single valid canonical selection reaches a provider');
  console.log('PASS duplicate, stale and invalid-country selections are accounted without duplicate provider calls');

  const other: CompanyContact = { ...contact, id: 'fixture-2', company_name: 'Synthetic Other' };
  pharmaDb.contacts.set(other.id, other);
  pharmaDb.rebuildIndexes();
  const siblings = await createJob([contact.id, other.id], 'importer');
  const siblingGate = { entered: deferred(), release: deferred() };
  const checkpointFailed = deferred();
  nextProviderGate = siblingGate;
  const originalRun = database.run;
  let inject = true;
  database.run = async (sql, params = []) => {
    if (inject && sql.includes('UPDATE research_jobs SET') && params[0] === 'DISCOVERING' && params[1] === 1) {
      inject = false;
      checkpointFailed.resolve();
      throw new Error('synthetic worker checkpoint failure');
    }
    return originalRun(sql, params);
  };
  try {
    assert.equal(await runJobLoop(siblings), true);
    await siblingGate.entered.promise;
    await checkpointFailed.promise;
    assert.equal(isJobActive(siblings), true, 'failed sibling must not release live provider ownership');
    assert.equal(await runJobLoop(siblings), false);
    siblingGate.release.resolve();
    await until(() => !isJobActive(siblings), 'siblings did not drain');
    assert.equal((await getJob(siblings))?.status, 'FAILED');
  } finally { siblingGate.release.resolve(); database.run = originalRun; }
  console.log('PASS worker checkpoint failure does not release ownership before all siblings settle');

  const shutdownRace = await createJob([contact.id], 'importer');
  const shutdownEntered = deferred(), shutdownRelease = deferred();
  firstRead = true;
  database.get = async (...args) => {
    if (firstRead) { firstRead = false; shutdownEntered.resolve(); await shutdownRelease.promise; }
    return originalGet(...args);
  };
  try {
    const beforeShutdown = aiCalls;
    const start = runJobLoop(shutdownRace);
    await shutdownEntered.promise;
    let drained = false;
    const drain = stopJobsForShutdown().then(() => { drained = true; });
    await Promise.resolve();
    assert.equal(drained, false, 'shutdown must track setup before first DB read finishes');
    shutdownRelease.resolve();
    assert.equal(await start, false);
    await drain;
    assert.equal(aiCalls, beforeShutdown);
  } finally { shutdownRelease.resolve(); database.get = originalGet; }
  assert.equal(isJobActive(shutdownRace), false);
  assert.equal((await getJob(shutdownRace))?.status, 'STOPPED');
  console.log('PASS shutdown drains reserved initialization before allowing process exit');
} finally {
  providerRelease.resolve();
  await stopped?.catch(() => undefined);
  await stopJobsForShutdown();
  globalThis.fetch = originalFetch;
  await (await getDb()).flush();
  fs.rmSync(root, { recursive: true, force: true });
}
