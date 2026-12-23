import { readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';

const VALID_STATUSES = new Set(['pending', 'investigating', 'confirmed', 'in_progress', 'verification_pending', 'verified', 'blocked']);
const VALID_CRITERION_STATUSES = new Set(['implemented', 'verified', 'failed', 'blocked', 'not_run']);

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
  }

  // A task with status 'verified' must not have non-empty blockers
  if (t.status === 'verified' && t.blockers && t.blockers.length > 0) {
    fail(`task ${t.id}: status is 'verified' but has ${t.blockers.length} blocker(s): ${t.blockers.join('; ')}`);
  }

  // criteria_status values must be valid
  if (t.criteria_status) {
    for (const [criterion, status] of Object.entries(t.criteria_status)) {
      if (!VALID_CRITERION_STATUSES.has(status)) {
        fail(`task ${t.id}: criterion '${criterion}' has invalid status '${status}'`);
      }
      // If any criterion is 'blocked' or 'failed', overall status must not be 'verified'
      if ((status === 'blocked' || status === 'failed') && t.status === 'verified') {
        fail(`task ${t.id}: criterion '${criterion}' is '${status}' but overall status is 'verified'`);
      }
    }
  }

  // verification_evidence must not be empty
  if (!t.verification_evidence || t.verification_evidence.length === 0) {
    fail(`task ${t.id}: verification_evidence is empty`);
  }

  // commits must reference actual git objects
  if (t.commits) {
    for (const c of t.commits) {
      // Extract commit hash (first token before space/description)
      const hashMatch = c.match(/^[a-f0-9]{7,40}/);
      if (hashMatch) {
        try {
          execSync(`git cat-file -e ${hashMatch[0]}`, { stdio: 'ignore' });
        } catch {
          fail(`task ${t.id}: commit ${hashMatch[0]} referenced in verification_evidence does not exist in git`);
        }
      }
    }
  }
}

// 5. Summary
console.log('');
if (failures === 0) {
  console.log('LEDGER VALIDATION PASSED: no false greens, no duplicate IDs, no invalid statuses, all commit references valid');
  process.exit(0);
} else {
  console.log(`LEDGER VALIDATION FAILED: ${failures} error(s)`);
  process.exit(1);
}
