import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'edgeview-v1-persist-'));
process.env.EDGEVIEW_V1_DATA_DIR = tempRoot;

try {
  const run = {
    id: 'run-atomic-persistence-test',
    company_name: 'Atomic Test Company',
    country: 'Kenya',
    status: 'COMPLETED' as const,
    started_at: '2026-10-19T08:00:00.000Z',
    completed_at: '2026-10-19T08:00:01.000Z',
    queries: ['"Atomic Test Company" Kenya official website'],
    results: [],
    raw_records: [],
    timeline: [{
      at: '2026-10-19T08:00:01.000Z',
      stage: 'storage' as const,
      status: 'success' as const,
      message: 'test persistence',
    }],
    limits: { max_queries: 4, max_results_per_query: 8, max_scrapes: 8, timeout_ms: 120000 },
  };

  const oldRun = { ...run, id: 'run-before-restart', started_at: '2026-10-18T08:00:00.000Z' };
  const missingRun = { ...oldRun, id: 'run-missing-index-header',
    raw_records: [{ synthetic: 'x'.repeat(80 * 1024) }] };
  fs.writeFileSync(path.join(tempRoot, oldRun.id + '.json'), JSON.stringify(oldRun, null, 2));
  fs.writeFileSync(path.join(tempRoot, missingRun.id + '.json'), JSON.stringify(missingRun, null, 2));
  const identityIndex = path.join(tempRoot, 'identity-index.jsonl');
  const oldHeader = { id: oldRun.id, company_name: oldRun.company_name, country: oldRun.country,
    status: oldRun.status, started_at: oldRun.started_at, query_count: 1 };
  fs.writeFileSync(identityIndex, JSON.stringify(oldHeader) + '\n'
    + JSON.stringify({ ...oldHeader, id: 'run-orphan' }) + '\n'
    + JSON.stringify({ ...oldHeader, company_name: 'Stale cached company' }) + '\n'
    + '{"malformed":');
  const { getV1Run, listV1RunIdentityHeaders, listV1RunSummaries, persistV1Run } = await import('../v1_engine');
  // Reproduce initially cold cache + a pre-existing index from another process.
  persistV1Run(run);
  assert.deepEqual(listV1RunIdentityHeaders().map(item => item.id).sort(), [run.id, oldRun.id, missingRun.id].sort());
  assert.equal(listV1RunIdentityHeaders().find(item => item.id === oldRun.id)?.company_name, oldRun.company_name);
  assert.ok(listV1RunSummaries().some(item => item.id === run.id));
  assert.equal(getV1Run(run.id)?.company_name, run.company_name);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(tempRoot, oldRun.id + '.json'), 'utf8')), oldRun);
  assert.equal(fs.readFileSync(identityIndex, 'utf8').includes('run-orphan'), false);

  const finalPath = path.join(tempRoot, `${run.id}.json`);
  assert.equal(fs.existsSync(finalPath), true, 'final run file must exist after persistence succeeds');
  assert.ok(fs.statSync(finalPath).size > 0, 'final run file must never be zero bytes');
  assert.deepEqual(JSON.parse(fs.readFileSync(finalPath, 'utf8')), run, 'final run must round-trip exactly');

  const leftovers = fs.readdirSync(tempRoot).filter(name => name.endsWith('.tmp'));
  assert.deepEqual(leftovers, [], 'no temporary persistence files may survive a successful promotion');

  assert.equal(fs.existsSync(identityIndex), true, 'identity index should be updated after final run promotion');
  const indexLines = fs.readFileSync(identityIndex, 'utf8').trim().split(/\r?\n/).map(line => JSON.parse(line));
  assert.equal(indexLines.some(item => item.id === run.id), true, 'identity index must contain the persisted run');

  assert.throws(() => persistV1Run(run), /Immutable run already exists/);
  assert.deepEqual(JSON.parse(fs.readFileSync(finalPath, 'utf8')), run, 'duplicate identity cannot displace the original');
  const originalWrite = fs.writeFileSync;
  try {
    fs.writeFileSync = ((file: any, ...args: any[]) => {
      if (typeof file === 'number') {
        fs.writeSync(file, '{"interrupted":');
        const error = new Error('Controlled disk-full failure');
        (error as any).code = 'ENOSPC';
        throw error;
      }
      return (originalWrite as any)(file, ...args);
    }) as typeof fs.writeFileSync;
    assert.throws(() => persistV1Run({ ...run, id: 'run-interrupted-write' }), /disk-full/);
  } finally { fs.writeFileSync = originalWrite; }
  assert.equal(fs.existsSync(path.join(tempRoot, 'run-interrupted-write.json')), false);
  assert.equal(fs.readFileSync(identityIndex, 'utf8').includes('run-interrupted-write'), false);
  const originalRename = fs.renameSync;
  try {
    fs.renameSync = (() => { throw new Error('Controlled promotion failure'); }) as typeof fs.renameSync;
    assert.throws(() => persistV1Run({ ...run, id: 'run-interrupted-promotion' }), /promotion failure/);
  } finally { fs.renameSync = originalRename; }
  assert.equal(fs.existsSync(path.join(tempRoot, 'run-interrupted-promotion.json')), false);
  assert.equal(fs.readFileSync(identityIndex, 'utf8').includes('run-interrupted-promotion'), false);
  assert.deepEqual(fs.readdirSync(tempRoot).filter(name => name.endsWith('.tmp')), []);

  const interruptedDerivedRun = { ...run, id: 'run-derived-index-interrupted', started_at: '2026-10-17T08:00:00.000Z' };
  const originalAppend = fs.appendFileSync;
  try {
    fs.appendFileSync = ((file: fs.PathOrFileDescriptor, data: any, options?: any) => {
      if (String(file) === identityIndex) {
        originalAppend(file, '{"interrupted":', 'utf8');
        throw new Error('Controlled derived index interruption');
      }
      return originalAppend(file, data, options);
    }) as typeof fs.appendFileSync;
    // The immutable promotion already succeeded; a derived write cannot make
    // the caller believe its only copy of the run was lost.
    persistV1Run(interruptedDerivedRun);
  } finally { fs.appendFileSync = originalAppend; }
  assert.ok(getV1Run(interruptedDerivedRun.id));
  const interruptedIndexBytes = fs.readFileSync(identityIndex);
  try {
    fs.renameSync = ((source: fs.PathLike, destination: fs.PathLike) => {
      if (String(destination) === identityIndex) throw new Error('Controlled index rebuild promotion interruption');
      return originalRename(source, destination);
    }) as typeof fs.renameSync;
    assert.ok(listV1RunIdentityHeaders().some(item => item.id === interruptedDerivedRun.id));
    assert.deepEqual(fs.readFileSync(identityIndex), interruptedIndexBytes, 'failed atomic index rebuild preserves prior derived bytes');
  } finally { fs.renameSync = originalRename; }
  const repaired = listV1RunSummaries();
  assert.ok(repaired.some(item => item.id === interruptedDerivedRun.id));
  assert.equal(repaired.at(-1)?.id, interruptedDerivedRun.id, 'summaries stay sorted by run start time even when an older run is persisted later');
  const recoveredLines = fs.readFileSync(identityIndex, 'utf8').trim().split(/\r?\n/).map(line => JSON.parse(line));
  assert.equal(recoveredLines.filter(item => item.id === interruptedDerivedRun.id).length, 1);
  assert.equal(recoveredLines.length, 4);
  assert.deepEqual(fs.readdirSync(tempRoot).filter(name => name.endsWith('.tmp')), []);
  const returnedHeader = listV1RunIdentityHeaders()[0];
  returnedHeader.company_name = 'Mutated caller copy';
  assert.notEqual(listV1RunIdentityHeaders()[0].company_name, 'Mutated caller copy');
  console.log('PASS V1 atomic immutable run persistence and derived index recovery');
} finally {
  delete process.env.EDGEVIEW_V1_DATA_DIR;
  fs.rmSync(tempRoot, { recursive: true, force: true });
}
