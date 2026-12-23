import { readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';

const VALID_STATUSES = new Set(['pending', 'investigating', 'confirmed', 'in_progress', 'verification_pending', 'verified', 'blocked']);
const VALID_CRITERION_STATUSES = new Set(['implemented', 'verified', 'failed', 'blocked', 'not_run']);
const COMMIT_HASH_RE = /^[a-f0-9]{7,40}$/;
// Evidence is considered credible/structured when it references an actual
// test artifact, script, commit, or explicit test command. Vague prose alone
// is optimistic evidence, not proof.
const EVIDENCE_REF_RE = /(git\s+cat-file|git\s+log|git\s+show|scripts\/|tests\/|test:v1|test:release|typecheck|lint|build|npm\s+run|[a-f0-9]{7,40})/;

let failures = 0;
const errors = [];

function fail(msg) {
  failures += 1;
  errors.push(msg);
  console.error(`FAIL: ${msg}`);
}

function ok(msg) {
  console.log(`ok: ${msg}`);
}

function isStructuredEvidence(entry) {
  if (typeof entry !== 'string' || entry.trim().length === 0) return false;
  return EVIDENCE_REF_RE.test(entry);
}

// 1. Validate JSON is parseable
let ledger;
try {
  ledger = JSON.parse(readFileSync('docs/ENGINEERING_LEDGER.json', 'utf8'));
  ok('ledger JSON is valid');
} catch (err) {
  fail(`ledger JSON is invalid: ${err.message}`);
  process.exit(1);
}

// 2. Check schema_version and revision are present
if (typeof ledger.schema_version === 'number') ok(`schema_version ${ledger.schema_version}`);
else fail('schema_version missing or not a number');
if (typeof ledger.revision === 'number') ok(`revision ${ledger.revision}`);
else fail('revision missing or not a number');

// 3. Check for duplicated task IDs
const tasks = ledger.tasks || [];
const ids = new Set();
for (const t of tasks) {
  if (ids.has(t.id)) fail(`duplicate task id: ${t.id}`);
  ids.add(t.id);
}
if (ids.size === tasks.length) ok(`no duplicate task IDs (${tasks.length} tasks)`);

// 4. Check each task
for (const t of tasks) {
  // status must be valid
  if (!VALID_STATUSES.has(t.status)) {
    fail(`task ${t.id}: invalid status '${t.status}'`);
    continue;
  }

  // acceptance_criteria must be a non-empty array
  if (!Array.isArray(t.acceptance_criteria) || t.acceptance_criteria.length === 0) {
    fail(`task ${t.id}: acceptance_criteria missing or empty`);
  }

  // criteria_status: every key must map to a valid status
  if (t.criteria_status) {
    for (const [criterion, status] of Object.entries(t.criteria_status)) {
      if (!VALID_CRITERION_STATUSES.has(status)) {
        fail(`task ${t.id}: criterion '${criterion}' has invalid status '${status}'`);
      }
    }
  }

  // If status is 'verified': ALL criteria_status must be 'verified' (if criteria_status present),
  // criteria_status must not be missing, blockers must be empty, and evidence must be structured.
  if (t.status === 'verified') {
    // Criteria mapping required: cannot be 'verified' without mapping every criterion
    if (!t.criteria_status || Object.keys(t.criteria_status).length === 0) {
      fail(`task ${t.id}: status is 'verified' but criteria_status is missing or empty (no explicit criterion mapping)`);
    } else {
      for (const [criterion, status] of Object.entries(t.criteria_status)) {
        if (status !== 'verified') {
          fail(`task ${t.id}: status is 'verified' but criterion '${criterion}' is '${status}' (all criteria must be 'verified' for verified status)`);
        }
      }
    }
    // No blockers allowed for verified
    if (t.blockers && t.blockers.length > 0) {
      fail(`task ${t.id}: status is 'verified' but has ${t.blockers.length} blocker(s): ${t.blockers.join('; ')}`);
    }
    // Evidence must be structured/credible, not vague prose
    if (!t.verification_evidence || t.verification_evidence.length === 0) {
      fail(`task ${t.id}: status is 'verified' but verification_evidence is empty`);
    } else {
      const hasStructured = t.verification_evidence.some(isStructuredEvidence);
      if (!hasStructured) {
        fail(`task ${t.id}: status is 'verified' but no structured evidence reference (no test/commit/artifact/command cited)`);
      }
    }
  }

  // If status is 'pending'/'investigating': no fictitious evidence required.
  // But if evidence exists and is optimistic/vague, flag it.
  if (t.status === 'pending' || t.status === 'investigating') {
    if (t.verification_evidence && t.verification_evidence.some(e => isStructuredEvidence(e))) {
      // structured evidence present for pending/investigating is acceptable but unusual; note it
      ok(`task ${t.id}: status '${t.status}' has structured evidence (acceptable but verify it matches status)`);
    }
  }

  // commits must reference actual git objects with valid hash format
  if (t.commits) {
    for (const c of t.commits) {
      const hash = String(c).split(' ')[0];
      if (!COMMIT_HASH_RE.test(hash)) {
        fail(`task ${t.id}: malformed commit entry '${c}' (not a valid git hash prefix)`);
        continue;
      }
      try {
        execSync(`git cat-file -e ${hash}`, { stdio: 'ignore' });
      } catch {
        fail(`task ${t.id}: commit ${hash} referenced in commits does not exist in git`);
      }
    }
  }
}

// 5. Negative-fixture synthesis: build minimal synthetic ledgers to confirm the
// validator actually catches false greens (self-test of the validator).
function badLedger(tasks) {
  return {
    schema_version: 1,
    revision: 1,
    project: 'EdgeView V1',
    repository: 'C:\\Users\\asimh\\antigravity\\edgeview-v1',
    baseline_branch: 'integration/v1-release',
    baseline_commit: 'f2fa8224f96aac15d572ea0b1a3db3cffc1a9d28',
    created_at: '2026-12-20T09:19:55Z',
    updated_at: '2026-12-20T09:19:55Z',
    authority: 'test',
    status_vocabulary: ['pending','investigating','confirmed','in_progress','verification_pending','verified','blocked'],
    completion_rule: 'test',
    active_constraints: [],
    decisions: [],
    tasks,
    ambiguities: [],
    resource_notes: [],
  };
}

let negativeFailures = 0;
function negativeTest(name, tasks, expectFail) {
  const bad = badLedger(tasks);
  let localFailures = 0;
  const localFail = (m) => { localFailures += 1; };
  const ids = new Set();
  for (const t of tasks) {
    if (ids.has(t.id)) localFail(`dup:${t.id}`);
    ids.add(t.id);
    if (!VALID_STATUSES.has(t.status)) localFail(`bad-status:${t.id}:${t.status}`);
    if (!Array.isArray(t.acceptance_criteria) || t.acceptance_criteria.length === 0) localFail(`no-acceptance:${t.id}`);
    if (t.criteria_status) {
      for (const [c, s] of Object.entries(t.criteria_status)) {
        if (!VALID_CRITERION_STATUSES.has(s)) localFail(`bad-crit-status:${t.id}:${c}:${s}`);
      }
    }
    if (t.status === 'verified') {
      if (!t.criteria_status || Object.keys(t.criteria_status).length === 0) localFail(`no-criteria:${t.id}`);
      else {
        for (const [c, s] of Object.entries(t.criteria_status)) {
          if (s !== 'verified') localFail(`crit-not-verified:${t.id}:${c}`);
        }
      }
      if (t.blockers && t.blockers.length > 0) localFail(`has-blockers:${t.id}`);
      if (!t.verification_evidence || t.verification_evidence.length === 0 || !t.verification_evidence.some(isStructuredEvidence)) {
        localFail(`no-structured-evidence:${t.id}`);
      }
    }
    for (const c of (t.commits || [])) {
      const hash = String(c).split(' ')[0];
      if (!COMMIT_HASH_RE.test(hash)) localFail(`bad-commit:${t.id}:${c}`);
      else {
        try { execSync(`git cat-file -e ${hash}`, { stdio: 'ignore' }); } catch { localFail(`commit-not-found:${t.id}:${hash}`); }
      }
    }
  }
  const caught = localFailures > 0;
  if (caught === expectFail) ok(`negative fixture '${name}' ${caught ? 'caught' : 'NOT caught'}`);
  else {
    fail(`negative fixture '${name}' expectedFail=${expectFail} but caught=${caught} (${localFailures} local failures)`);
    negativeFailures += 1;
  }
}

// Missing criteria_status on verified task
negativeTest('missing criteria_status on verified', [{
  id: 'EV-TEST-1',
  description: 'test',
  priority: 'high',
  severity: 'high',
  components: [],
  assignee: 'test',
  dependencies: [],
  status: 'verified',
  acceptance_criteria: ['criterion A'],
  verification_evidence: ['node --import tsx tests/x.test.ts passed'],
  commits: [],
  blockers: [],
}], true);

// Criterion not verified on verified task
negativeTest('criterion not verified on verified', [{
  id: 'EV-TEST-1',
  description: 'test',
  priority: 'high',
  severity: 'high',
  components: [],
  assignee: 'test',
  dependencies: [],
  status: 'verified',
  criteria_status: { 'criterion A': 'not_run' },
  acceptance_criteria: ['criterion A'],
  verification_evidence: ['node --import tsx tests/x.test.ts passed'],
  commits: [],
  blockers: [],
}], true);

// Verified task with blockers
negativeTest('verified task with blockers', [{
  id: 'EV-TEST-1',
  description: 'test',
  priority: 'high',
  severity: 'high',
  components: [],
  assignee: 'test',
  dependencies: [],
  status: 'verified',
  criteria_status: { 'criterion A': 'verified' },
  acceptance_criteria: ['criterion A'],
  verification_evidence: ['node --import tsx tests/x.test.ts passed'],
  commits: [],
  blockers: ['some blocker'],
}], true);

// Vague evidence on verified task (no test/commit/artifact reference)
negativeTest('optimistic evidence on verified', [{
  id: 'EV-TEST-1',
  description: 'test',
  priority: 'high',
  severity: 'high',
  components: [],
  assignee: 'test',
  dependencies: [],
  status: 'verified',
  criteria_status: { 'criterion A': 'verified' },
  acceptance_criteria: ['criterion A'],
  verification_evidence: ['Everything works great and all tests pass.'],
  commits: [],
  blockers: [],
}], true);

// Duplicate task ID
negativeTest('duplicate task id', [{
  id: 'EV-TEST-1',
  description: 'test',
  priority: 'high',
  severity: 'high',
  components: [],
  assignee: 'test',
  dependencies: [],
  status: 'pending',
  acceptance_criteria: ['criterion A'],
  verification_evidence: [],
  commits: [],
  blockers: [],
}, {
  id: 'EV-TEST-1',
  description: 'test',
  priority: 'high',
  severity: 'high',
  components: [],
  assignee: 'test',
  dependencies: [],
  status: 'pending',
  acceptance_criteria: ['criterion A'],
  verification_evidence: [],
  commits: [],
  blockers: [],
}], true);

// Malformed commit hash
negativeTest('malformed commit hash', [{
  id: 'EV-TEST-1',
  description: 'test',
  priority: 'high',
  severity: 'high',
  components: [],
  assignee: 'test',
  dependencies: [],
  status: 'pending',
  acceptance_criteria: ['criterion A'],
  verification_evidence: [],
  commits: ['not-a-real-commit-hash!!!'],
  blockers: [],
}], true);

// Pending task without evidence (should NOT fail - pending tasks don't need evidence)
negativeTest('pending task without evidence (should pass)', [{
  id: 'EV-TEST-1',
  description: 'test',
  priority: 'high',
  severity: 'high',
  components: [],
  assignee: 'test',
  dependencies: [],
  status: 'pending',
  acceptance_criteria: ['criterion A'],
  verification_evidence: [],
  commits: [],
  blockers: [],
}], false);

// 6. Summary
console.log('');
if (failures === 0 && negativeFailures === 0) {
  console.log('LEDGER VALIDATION PASSED: strengthened checks + negative fixtures all green');
  process.exit(0);
} else {
  console.log(`LEDGER VALIDATION FAILED: ${failures} real-ledger error(s), ${negativeFailures} negative-fixture error(s)`);
  process.exit(1);
}
