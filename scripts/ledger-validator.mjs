import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';

const VALID_STATUSES = new Set(['pending', 'investigating', 'confirmed', 'in_progress', 'verification_pending', 'verified', 'blocked']);
const VALID_CRITERION_STATUSES = new Set(['implemented', 'verified', 'failed', 'blocked', 'not_run']);
const VALID_CRITERION_RESULTS = new Set(['passed', 'failed', 'blocked', 'not_run']);
const COMMIT_REFERENCE = /^[a-f0-9]{40}(?: .+)?$/;
const commits = new Set();
function checkCommit(hash) {
  assert.match(hash, /^[a-f0-9]{40}$/);
  if (!commits.has(hash)) {
    execFileSync('git', ['cat-file', '-e', hash + '^{commit}'], { stdio: 'ignore' });
    commits.add(hash);
  }
}
function validateUniqueIds(items, label, pattern) {
  assert.ok(Array.isArray(items) && items.length, label);
  const ids = new Set();
  for (const item of items) {
    const id = item?.id;
    assert.match(id, pattern, label);
    assert.ok(!ids.has(id), 'Duplicate ' + label + ' ' + id);
    ids.add(id);
  }
}

// Check traceability. Only a test run or reviewer can establish the actual result.
function validate(tasks) {
  assert.ok(Array.isArray(tasks) && tasks.length);
  const ids = new Set();
  const requirementOwners = new Map();
  for (const task of tasks) {
    const { id, status, acceptance_criteria: criteria, criteria_status: states = {} } = task;
    assert.match(id, /^EV-[A-Z0-9]+-\d+$/);
    assert.ok(!ids.has(id), 'Duplicate task ' + id);
    ids.add(id);
    assert.ok(Array.isArray(task.requirement_ids), id + ' requirement_ids must be an array');
    assert.equal(new Set(task.requirement_ids).size, task.requirement_ids.length, id + ' duplicate requirement id');
    for (const requirementId of task.requirement_ids) {
      assert.match(requirementId, /^EV-R\d{3}$/, id + ' invalid requirement id');
      const number = Number(requirementId.slice(4));
      assert.ok(number >= 1 && number <= 397, id + ' requirement id out of range');
      assert.ok(!requirementOwners.has(requirementId), 'Duplicate requirement mapping ' + requirementId);
      requirementOwners.set(requirementId, id);
    }
    assert.ok(VALID_STATUSES.has(status), id);
    assert.ok(Array.isArray(criteria) && criteria.length && criteria.every(c => typeof c === 'string' && c.trim()), id);
    assert.equal(new Set(criteria).size, criteria.length, id);
    assert.ok(states && typeof states === 'object' && !Array.isArray(states), id);
    const criterionSet = new Set(criteria);
    for (const [criterion, value] of Object.entries(states)) {
      assert.ok(criterionSet.has(criterion), id + ' unknown criteria_status key');
      assert.ok(VALID_CRITERION_STATUSES.has(value), id);
    }
    assert.ok(Array.isArray(task.commits ?? []), id);
    const commitHashes = new Set();
    for (const entry of task.commits ?? []) {
      assert.match(entry, COMMIT_REFERENCE, id + ' non-canonical commit reference');
      const hash = entry.split(' ')[0];
      assert.ok(!commitHashes.has(hash), id + ' duplicate commit');
      commitHashes.add(hash);
      checkCommit(hash);
    }
    const evidence = task.verification_evidence ?? [];
    assert.ok(Array.isArray(evidence), id);
    const seenEvidence = new Set();
    for (const entry of evidence) {
      assert.ok(typeof entry === 'string' && entry.trim(), id + ' empty verification evidence');
      assert.ok(!seenEvidence.has(entry.trim()), id + ' duplicate verification evidence');
      seenEvidence.add(entry.trim());
    }
    const proofs = task.criterion_evidence ?? {};
    assert.ok(proofs && typeof proofs === 'object' && !Array.isArray(proofs), id);
    for (const [criterion, proof] of Object.entries(proofs)) {
      assert.ok(criterionSet.has(criterion), id + ' unknown criterion_evidence key');
      assert.ok(VALID_CRITERION_RESULTS.has(proof?.result), id + ' invalid criterion result');
      if (proof.result !== 'passed') continue;
      assert.match(proof.test, /^(scripts|server\/tests)\/[\w.-]+\.(mjs|tsx?)$/, id);
      assert.ok(readFileSync(proof.test, 'utf8').trim(), id);
      assert.ok(commitHashes.has(proof.commit), id);
    }
    if (status !== 'verified') continue;
    assert.ok(!task.blockers?.length, id);
    assert.equal(Object.keys(states).length, criteria.length, id);
    assert.ok(evidence.length, id);
    for (const criterion of criteria) {
      assert.equal(states[criterion], 'verified', id + ' ' + criterion);
      const proof = proofs[criterion];
      assert.equal(proof?.result, 'passed', id + ' ' + criterion);
      assert.ok(commitHashes.has(proof.commit), id);
    }
  }
}
function validateTopLevel(ledger) {
  assert.ok(Array.isArray(ledger.status_vocabulary) && ledger.status_vocabulary.length);
  assert.equal(new Set(ledger.status_vocabulary).size, ledger.status_vocabulary.length, 'Duplicate status vocabulary');
  validateUniqueIds(ledger.decisions, 'decision', /^DEC-\d{3}$/);
  validateUniqueIds(ledger.ambiguities, 'ambiguity', /^EV-AMB-\d{3}$/);
  assert.ok(Array.isArray(ledger.agent_roster) && ledger.agent_roster.length);
  const roles = new Set();
  for (const member of ledger.agent_roster) {
    assert.ok(typeof member.role === 'string' && member.role.trim(), 'agent role');
    assert.ok(!roles.has(member.role), 'Duplicate agent role ' + member.role);
    roles.add(member.role);
  }
  const vocabulary = new Set(ledger.status_vocabulary);
  for (const task of ledger.tasks) assert.ok(vocabulary.has(task.status), task.id + ' status outside vocabulary');
}

const ledger = JSON.parse(readFileSync('docs/ENGINEERING_LEDGER.json', 'utf8'));
assert.equal(ledger.schema_version, 2);
assert.ok(Number.isInteger(ledger.revision) && ledger.revision > 0);
validateTopLevel(ledger);
validate(ledger.tasks);
const sample = {
  id: 'EV-FIXTURE-001', status: 'verified', acceptance_criteria: ['one', 'two'],
  criteria_status: { one: 'verified', two: 'verified' }, commits: [ledger.baseline_commit],
  requirement_ids: ['EV-R001'],
  verification_evidence: ['Fixture only'],
  criterion_evidence: Object.fromEntries(['one', 'two'].map(key => [key,
    { result: 'passed', test: 'scripts/release-smoke.mjs', commit: ledger.baseline_commit }])),
};
validate([sample]);
validate([{ id: sample.id, status: 'pending', acceptance_criteria: ['one'], criteria_status: { one: 'not_run' }, requirement_ids: ['EV-R002'] }]);
for (const change of [
  { requirement_ids: undefined }, { requirement_ids: ['bad'] }, { requirement_ids: ['EV-R999'] }, { requirement_ids: ['EV-R001', 'EV-R001'] },
  { criteria_status: undefined }, { criteria_status: { one: 'verified' } },
  { criteria_status: { one: 'verified', unrelated: 'verified' } },
  ...['implemented', 'not_run', 'blocked', 'failed'].map(two => ({ criteria_status: { one: 'verified', two } })),
  { criterion_evidence: undefined, verification_evidence: ['build looks good'] },
  { criterion_evidence: { one: sample.criterion_evidence.one } },
  { verification_evidence: [...sample.verification_evidence, ...sample.verification_evidence] },
  { commits: [...sample.commits, ...sample.commits] }, { commits: ['f2fa822'] },
  { commits: [...sample.commits, 'bad-ref'] }, { blockers: ['unresolved'] },
  { criterion_evidence: { ...sample.criterion_evidence, extra: sample.criterion_evidence.one } },
  { criterion_evidence: { ...sample.criterion_evidence, one: { ...sample.criterion_evidence.one, result: 'unknown' } } },
]) assert.throws(() => validate([{ ...sample, ...change }]));
assert.throws(() => validate([{ id: sample.id, status: 'pending', acceptance_criteria: ['one'], criteria_status: { unrelated: 'verified' }, requirement_ids: [] }]), /unknown criteria_status key/);
assert.throws(() => validate([sample, sample]), /Duplicate/);
assert.throws(() => validate([sample, { ...sample, id: 'EV-FIXTURE-002' }]), /Duplicate requirement mapping/);
assert.throws(() => validateUniqueIds([{ id: 'DEC-001' }, { id: 'DEC-001' }], 'decision', /^DEC-\d{3}$/), /Duplicate/);
assert.throws(() => validateUniqueIds([{ id: 'EV-AMB-001' }, { id: 'EV-AMB-001' }], 'ambiguity', /^EV-AMB-\d{3}$/), /Duplicate/);
assert.throws(() => validateTopLevel({ ...ledger, status_vocabulary: [...ledger.status_vocabulary, ledger.status_vocabulary[0]] }), /Duplicate status vocabulary/);
assert.throws(() => validateTopLevel({ ...ledger, decisions: [...ledger.decisions, { ...ledger.decisions[0] }] }), /Duplicate decision/);
assert.throws(() => validateTopLevel({ ...ledger, ambiguities: [...ledger.ambiguities, { ...ledger.ambiguities[0] }] }), /Duplicate ambiguity/);
assert.throws(() => validateTopLevel({ ...ledger, agent_roster: [...ledger.agent_roster, { ...ledger.agent_roster[0] }] }), /Duplicate agent role/);
assert.throws(() => validateTopLevel({ ...ledger, tasks: [...ledger.tasks, { id: 'EV-DUP-STATUS-001', status: 'unknown' }] }), /outside vocabulary/);
console.log('PASS ledger revision', ledger.revision, ledger.tasks.length, 'tasks and shared validation fixtures');
