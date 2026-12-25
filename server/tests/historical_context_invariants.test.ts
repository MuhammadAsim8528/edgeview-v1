import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const readText = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');
const context = readText('docs/HISTORICAL_CONTEXT.md');
const ledger = JSON.parse(readText('docs/ENGINEERING_LEDGER.json'));
const manifest = readText('docs/LEGACY_ARCHIVE_MANIFEST.md');
const auditsReadme = readText('docs/audits/README.md');
const agents = readText('AGENTS.md');
const layout = readText('docs/REPOSITORY_LAYOUT.md');

assert.match(ledger.baseline_commit, /^f2fa822[0-9a-f]*$/, 'ledger remediation baseline must remain f2fa822');
assert.ok(manifest.includes('fa7fcda'), 'archive manifest must retain pre-V1 baseline');
assert.ok(manifest.includes('16df37792decac386c420334440c64b4fc385de300b804e006c98bd94fec3fc6'), 'archive manifest must retain archive digest');
assert.match(auditsReadme, /not the current task authority/i);

for (const required of [
  'fa7fcda',
  'f2fa822',
  '.archive/edgeview-pre-v1-legacy-2026-10-19.zip',
  '16df37792decac386c420334440c64b4fc385de300b804e006c98bd94fec3fc6',
  'docs/ENGINEERING_LEDGER.json',
  'docs/MASTER_REQUIREMENTS.md',
  'docs/REQUIREMENTS_TRACEABILITY.json',
  'docs/audits/',
  'not independently confirmed',
  'never import, bulk-restore',
  'gitignored; not present in every checkout',
  'Recompute the digest only when the archive exists',
  'No confidential customer records, credentials or provider secrets',
  'git rev-parse HEAD',
  'git status --short --branch',
  'preserving history',
  'Preserve owner worktree edits, archives, runtime data and credentials',
]) {
  if (!context.includes(required)) {
    assert.ok(context.toLowerCase().includes(required.toLowerCase()), `historical context must cover: ${required}`);
  }
}

const ledgerText = JSON.stringify({ resource_notes: ledger.resource_notes, decisions: ledger.decisions, active_constraints: ledger.active_constraints }).toLowerCase();
assert.ok(ledgerText.includes('cancelled subagent audits'), 'ledger must preserve cancelled-audit caveat');
assert.ok(ledgerText.includes('not independently confirmed'), 'ledger must state cancelled-audit findings are unconfirmed');
assert.ok(agents.includes('docs/HISTORICAL_CONTEXT.md'), 'AGENTS.md must point to the historical recovery trail');
assert.ok(layout.includes('docs/HISTORICAL_CONTEXT.md'), 'repository layout must document the historical recovery trail');
assert.match(ledgerText, /never import|do not import/, 'ledger constraints must preserve legacy archive boundary');
for (const pattern of [
  /(?:api[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret|secret[_-]?key|password|passwd|pwd)\s*[:=]\s*['"]?[^\s'"]{4,}/i,
  /authorization\s*:\s*bearer\s+\S{8,}/i,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/,
]) {
  assert.equal(pattern.test(context), false, `recovery doc must not contain secrets or customer identifiers: ${pattern}`);
}

console.log('PASS historical context invariants: baselines, archive digest, authority, cancelled-audit caveat, privacy and recovery procedure are grounded in repository evidence');
