import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const root = process.cwd();
const readText = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');
const traceability = JSON.parse(readText('docs/REQUIREMENTS_TRACEABILITY.json'));
const ledger = JSON.parse(readText('docs/ENGINEERING_LEDGER.json'));
const master = readText('docs/MASTER_REQUIREMENTS.md');
const guide = readText('docs/ENGINEERING_MASTER_GUIDE.md');

assert.equal(traceability.schema_version, 1);
assert.equal(traceability.source, 'docs/MASTER_REQUIREMENTS.md');
assert.equal(traceability.authority, 'docs/ENGINEERING_LEDGER.json');
assert.equal(traceability.generator, 'scripts/generate-requirements-traceability.mjs');
assert.equal(traceability.ledger_revision, ledger.revision);
assert.equal(traceability.requirement_count, 397);
assert.equal(traceability.phase_count, 15);
assert.equal(traceability.requirements.length, 397);

const ledgerById = new Map(ledger.tasks.map((task: any) => [task.id, task]));
const ledgerRequirements = new Map<string, string[]>();
for (const task of ledger.tasks as any[]) {
  assert.ok(Array.isArray(task.requirement_ids), `ledger task ${task.id} must declare requirement_ids`);
  for (const requirementId of task.requirement_ids) {
    assert.equal(ledgerRequirements.has(requirementId), false, `ledger task duplicate requirement mapping: ${requirementId}`);
    ledgerRequirements.set(requirementId, [task.id]);
  }
}
assert.equal(traceability.requirements.some((item: any) => item.id === 'EV-R014'), true);
assert.equal(traceability.requirements.some((item: any) => item.id === 'EV-R015'), true);
const masterItems = new Map<string, { checked: boolean; title: string }>();
for (const line of master.split(/\r?\n/)) {
  const match = line.match(/^- \[([ x])\] (EV-R\d{3}) — (.+)$/);
  if (match) masterItems.set(match[2], { checked: match[1] === 'x', title: match[3].trim() });
}
assert.equal(masterItems.size, 397, 'master requirements must list exactly 397 items');
assert.equal((guide.match(/^- \[[ x]\] EV-R\d{3}/gm) || []).length, 0, 'master guide must not duplicate the numbered inventory');
assert.match(guide, /See \[MASTER_REQUIREMENTS\.md\]\(MASTER_REQUIREMENTS\.md\)/, 'master guide must point to the single numbered inventory');

const usedTasks = new Set<string>();
for (const [index, item] of traceability.requirements.entries()) {
  const expectedId = `EV-R${String(index + 1).padStart(3, '0')}`;
  assert.equal(item.id, expectedId, 'requirements must be contiguous and ordered');
  assert.ok(Number.isInteger(item.phase) && item.phase >= 1 && item.phase <= 15);
  assert.ok(item.phase_title && item.title);
  const source = masterItems.get(item.id);
  assert.ok(source, `master requirement missing: ${item.id}`);
  assert.equal(item.title, source.title, `traceability title must match master requirement: ${item.id}`);
  assert.equal(item.status === 'verified', source.checked, `master checkbox must match verified status: ${item.id}`);
  assert.deepEqual(item.ledger_tasks, ledgerRequirements.get(item.id) ?? [], `traceability mapping must come from ledger requirement_ids: ${item.id}`);
  for (const taskId of item.ledger_tasks) {
    const task = ledgerById.get(taskId) as any;
    assert.ok(task, `mapped ledger task missing: ${taskId}`);
    assert.equal(usedTasks.has(taskId), false, `ledger task mapped more than once: ${taskId}`);
    usedTasks.add(taskId);
  }
  if (item.status === 'verified') {
    assert.ok(item.ledger_tasks.length > 0, `verified requirement needs explicit ledger task: ${item.id}`);
    for (const taskId of item.ledger_tasks) assert.equal((ledgerById.get(taskId) as any).status, 'verified');
  }
  if (item.status === 'verification_pending') {
    assert.ok(item.ledger_tasks.some((taskId: string) => ['verification_pending', 'in_progress'].includes((ledgerById.get(taskId) as any).status)));
  }
}

for (let id = 1; id <= 14; id++) {
  const requirement = `EV-R${String(id).padStart(3, '0')}`;
  assert.equal(traceability.requirements[id - 1].status, 'verified', `${requirement} must remain verified`);
}
assert.ok(traceability.summary.verified >= 14);
assert.equal(traceability.summary.open + traceability.summary.verified + traceability.summary.verification_pending + traceability.summary.blocked, 397);
assert.equal(traceability.requirements[14].ledger_tasks.includes('EV-CANON-001'), true, 'EV-R015 must be owned by EV-CANON-001');

const check = spawnSync(process.execPath, ['scripts/generate-requirements-traceability.mjs', '--check'], { cwd: root, encoding: 'utf8' });
assert.equal(check.status, 0, check.stderr || check.stdout);
assert.match(check.stdout, /PASS requirements traceability is current/);
const selfTest = spawnSync(process.execPath, ['scripts/generate-requirements-traceability.mjs', '--self-test'], { cwd: root, encoding: 'utf8' });
assert.equal(selfTest.status, 0, selfTest.stderr || selfTest.stdout);
assert.match(selfTest.stdout, /PASS requirements status derivation fixtures/);

const eolWorkspace = fs.mkdtempSync(path.join(os.tmpdir(), 'edgeview-traceability-eol-'));
try {
  fs.mkdirSync(path.join(eolWorkspace, 'docs'));
  for (const file of ['MASTER_REQUIREMENTS.md', 'ENGINEERING_LEDGER.json']) {
    fs.copyFileSync(path.join(root, 'docs', file), path.join(eolWorkspace, 'docs', file));
  }
  const traceabilityFile = 'REQUIREMENTS_TRACEABILITY.json';
  const crlf = readText(`docs/${traceabilityFile}`).replace(/\r?\n/g, '\r\n');
  const outputPath = path.join(eolWorkspace, 'docs', traceabilityFile);
  fs.writeFileSync(outputPath, crlf);
  const generator = path.join(root, 'scripts/generate-requirements-traceability.mjs');
  const crlfCheck = spawnSync(process.execPath, [generator, '--check'], { cwd: eolWorkspace, encoding: 'utf8' });
  assert.equal(crlfCheck.status, 0, crlfCheck.stderr || crlfCheck.stdout);

  const drifted = JSON.parse(crlf);
  drifted.summary.verified += 1;
  fs.writeFileSync(outputPath, `${JSON.stringify(drifted, null, 2)}\r\n`.replace(/\r?\n/g, '\r\n'));
  const driftCheck = spawnSync(process.execPath, [generator, '--check'], { cwd: eolWorkspace, encoding: 'utf8' });
  assert.notEqual(driftCheck.status, 0, 'content drift must still fail after normalizing checkout line endings');
  assert.match(driftCheck.stderr, /REQUIREMENTS_TRACEABILITY\.json is stale/);
} finally {
  fs.rmSync(eolWorkspace, { recursive: true, force: true });
}

const engineering = readText('docs/REQUIREMENTS_ENGINEERING.md');
for (const required of ['EV-R001', 'EV-R397', 'docs/ENGINEERING_LEDGER.json', 'npm run requirements:trace', 'unmapped requirements remain `open`']) {
  assert.ok(engineering.includes(required), `requirements engineering doc must cover: ${required}`);
}

console.log('PASS requirements invariants: 397 contiguous IDs, explicit traceability, checkbox/ledger status consistency, single inventory and derived report freshness');
