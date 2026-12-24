import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = process.cwd();
const directLedgerTasks = {
  'EV-R001': ['EV-ZOMBIE-001'],
  'EV-R002': ['EV-DEAD-001'],
  'EV-R003': ['EV-DUP-001'],
  'EV-R004': ['EV-STALE-001'],
  'EV-R005': ['EV-DEPENDENCY-001'],
  'EV-R006': ['EV-ASSET-001'],
  'EV-R007': ['EV-MARKDOWN-001'],
  'EV-R008': ['EV-CONFIG-001'],
  'EV-R009': ['EV-SCRIPT-001'],
  'EV-R010': ['EV-LEDGER-001'],
  'EV-R011': ['EV-ENTRY-001'],
  'EV-R012': ['EV-DELETE-001'],
  'EV-R013': ['EV-REPO-001'],
  'EV-R014': ['EV-REQ-001'],
};

export function deriveRequirementStatus(tasks) {
  if (tasks.length === 0) return 'open';
  if (tasks.every(task => task.status === 'verified')) return 'verified';
  if (tasks.some(task => ['pending', 'investigating', 'confirmed', 'in_progress', 'verification_pending'].includes(task.status))) return 'verification_pending';
  return 'blocked';
}

export function buildTraceability(workspace = root) {
  const markdown = fs.readFileSync(path.join(workspace, 'docs/MASTER_REQUIREMENTS.md'), 'utf8');
  const ledger = JSON.parse(fs.readFileSync(path.join(workspace, 'docs/ENGINEERING_LEDGER.json'), 'utf8'));
  const ledgerById = new Map(ledger.tasks.map(task => [task.id, task]));
  const requirements = [];
  let phase = 0;
  let phaseTitle = '';
  for (const line of markdown.split(/\r?\n/)) {
    const phaseMatch = line.match(/^## Phase (\d+): (.+)$/);
    if (phaseMatch) {
      phase = Number(phaseMatch[1]);
      phaseTitle = phaseMatch[2].trim();
      continue;
    }
    const itemMatch = line.match(/^- \[([ x])\] (EV-R\d{3}) — (.+)$/);
    if (!itemMatch) continue;
    const [, checked, id, title] = itemMatch;
    const taskIds = directLedgerTasks[id] ?? [];
    const tasks = taskIds.map(taskId => {
      const task = ledgerById.get(taskId);
      if (!task) throw new Error(`Requirement ${id} maps to missing ledger task ${taskId}`);
      return task;
    });
    const status = deriveRequirementStatus(tasks);
    const isChecked = checked === 'x';
    if (status === 'verified' && !isChecked) throw new Error(`Verified requirement ${id} must be checked in docs/MASTER_REQUIREMENTS.md`);
    if (status !== 'verified' && isChecked) throw new Error(`Unverified requirement ${id} must remain unchecked in docs/MASTER_REQUIREMENTS.md`);
    requirements.push({ id, phase, phase_title: phaseTitle, title: title.trim(), ledger_tasks: taskIds, status });
  }
  const expectedIds = Array.from({ length: 397 }, (_, index) => `EV-R${String(index + 1).padStart(3, '0')}`);
  if (requirements.length !== 397 || requirements.some((item, index) => item.id !== expectedIds[index])) {
    throw new Error('MASTER_REQUIREMENTS.md must contain EV-R001..EV-R397 in order with no duplicates or gaps');
  }
  const mapped = new Set();
  for (const item of requirements) {
    for (const taskId of item.ledger_tasks) {
      if (mapped.has(taskId)) throw new Error(`Ledger task ${taskId} maps to more than one numbered requirement`);
      mapped.add(taskId);
    }
  }
  const summary = {
    total: requirements.length,
    verified: requirements.filter(item => item.status === 'verified').length,
    verification_pending: requirements.filter(item => item.status === 'verification_pending').length,
    open: requirements.filter(item => item.status === 'open').length,
    blocked: requirements.filter(item => item.status === 'blocked').length,
  };
  return {
    schema_version: 1,
    source: 'docs/MASTER_REQUIREMENTS.md',
    authority: 'docs/ENGINEERING_LEDGER.json',
    generator: 'scripts/generate-requirements-traceability.mjs',
    ledger_revision: ledger.revision,
    requirement_count: requirements.length,
    phase_count: new Set(requirements.map(item => item.phase)).size,
    summary,
    requirements,
  };
}

const isCli = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCli) {
  if (process.argv.includes('--self-test')) {
    const cases = [
      [[], 'open'],
      [[{ status: 'verified' }], 'verified'],
      [[{ status: 'pending' }], 'verification_pending'],
      [[{ status: 'investigating' }], 'verification_pending'],
      [[{ status: 'confirmed' }], 'verification_pending'],
      [[{ status: 'in_progress' }], 'verification_pending'],
      [[{ status: 'verification_pending' }], 'verification_pending'],
      [[{ status: 'blocked' }], 'blocked'],
      [[{ status: 'blocked' }, { status: 'verified' }], 'blocked'],
    ];
    for (const [tasks, expected] of cases) {
      const actual = deriveRequirementStatus(tasks);
      if (actual !== expected) throw new Error(`Status derivation failed: expected ${expected}, got ${actual}`);
    }
    console.log('PASS requirements status derivation fixtures');
  }
  const outputPath = path.join(root, 'docs/REQUIREMENTS_TRACEABILITY.json');
  const rendered = `${JSON.stringify(buildTraceability(root), null, 2)}\n`;
  if (process.argv.includes('--check')) {
    const current = fs.readFileSync(outputPath, 'utf8');
    if (current !== rendered) throw new Error('REQUIREMENTS_TRACEABILITY.json is stale; run npm run requirements:trace');
    console.log('PASS requirements traceability is current');
  } else if (!process.argv.includes('--self-test')) {
    fs.writeFileSync(outputPath, rendered);
    console.log('Wrote docs/REQUIREMENTS_TRACEABILITY.json');
  }
}
