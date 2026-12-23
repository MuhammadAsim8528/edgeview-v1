import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';

const VALID_STATUSES = new Set(['pending', 'investigating', 'confirmed', 'in_progress', 'verification_pending', 'verified', 'blocked']);
const VALID_CRITERION_STATUSES = new Set(['implemented', 'verified', 'failed', 'blocked', 'not_run']);
const commits = new Set();
function checkCommit(hash) {
  assert.match(hash, /^[a-f0-9]{7,40}$/);
  if (!commits.has(hash)) {
    execFileSync('git', ['cat-file', '-e', hash + '^{commit}'], { stdio: 'ignore' });
    commits.add(hash);
  }
}

// Check traceability. Only a test run or reviewer can establish the actual result.
function validate(tasks) {
  assert.ok(Array.isArray(tasks) && tasks.length);
  const ids = new Set();
  for (const task of tasks) {
    const { id, status, acceptance_criteria: criteria, criteria_status: states = {} } = task;
    assert.match(id, /^EV-[A-Z0-9]+-\d+$/);
    assert.ok(!ids.has(id), 'Duplicate task ' + id);
    ids.add(id);
    assert.ok(VALID_STATUSES.has(status), id);
    assert.ok(Array.isArray(criteria) && criteria.length && criteria.every(c => typeof c === 'string' && c.trim()), id);
    assert.equal(new Set(criteria).size, criteria.length, id);
    assert.ok(states && typeof states === 'object' && !Array.isArray(states), id);
    for (const value of Object.values(states)) assert.ok(VALID_CRITERION_STATUSES.has(value), id);
    assert.ok(Array.isArray(task.commits ?? []), id);
    for (const entry of task.commits ?? []) checkCommit(entry.split(' ')[0]);
    if (status !== 'verified') continue;
    assert.ok(!task.blockers?.length, id);
    assert.equal(Object.keys(states).length, criteria.length, id);
    assert.ok(Array.isArray(task.verification_evidence) && task.verification_evidence.length, id);
    for (const criterion of criteria) {
      assert.equal(states[criterion], 'verified', id + ' ' + criterion);
      const proof = task.criterion_evidence?.[criterion];
      assert.equal(proof?.result, 'passed', id + ' ' + criterion);
      assert.ok(task.commits?.some(entry => entry.split(' ')[0] === proof.commit), id);
      assert.match(proof.test, /^(scripts|server\/tests)\/[\w.-]+\.(mjs|tsx?)$/);
      assert.ok(readFileSync(proof.test, 'utf8').trim(), id);
    }
  }
}

const ledger = JSON.parse(readFileSync('docs/ENGINEERING_LEDGER.json', 'utf8'));
assert.equal(ledger.schema_version, 1);
assert.ok(Number.isInteger(ledger.revision) && ledger.revision > 0);
validate(ledger.tasks);
const sample = {
  id: 'EV-FIXTURE-001', status: 'verified', acceptance_criteria: ['one', 'two'],
  criteria_status: { one: 'verified', two: 'verified' }, commits: [ledger.baseline_commit],
  verification_evidence: ['Fixture only'],
  criterion_evidence: Object.fromEntries(['one', 'two'].map(key => [key,
    { result: 'passed', test: 'scripts/release-smoke.mjs', commit: ledger.baseline_commit }])),
};
validate([sample]);
validate([{ id: sample.id, status: 'pending', acceptance_criteria: ['one'], criteria_status: { one: 'not_run' } }]);
for (const change of [
  { criteria_status: undefined }, { criteria_status: { one: 'verified' } },
  { criteria_status: { one: 'verified', unrelated: 'verified' } },
  ...['implemented', 'not_run', 'blocked', 'failed'].map(two => ({ criteria_status: { one: 'verified', two } })),
  { criterion_evidence: undefined, verification_evidence: ['build looks good'] },
  { criterion_evidence: { one: sample.criterion_evidence.one } },
  { commits: [...sample.commits, 'bad-ref'] }, { blockers: ['unresolved'] },
]) assert.throws(() => validate([{ ...sample, ...change }]));
assert.throws(() => validate([sample, sample]), /Duplicate/);
console.log('PASS ledger revision', ledger.revision, ledger.tasks.length, 'tasks and shared validation fixtures');
