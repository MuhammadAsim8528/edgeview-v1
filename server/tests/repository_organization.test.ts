import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const readText = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');
const exists = (file: string) => fs.existsSync(path.join(root, file));

const auditSnapshots = [
  'EDGEVIEW_CONTROL_AUDIT.md',
  'EDGEVIEW_ENGINEERING_AUDIT.md',
  'EDGEVIEW_LICENSING_DESIGN.md',
  'EDGEVIEW_QA_REPORT.md',
  'EDGEVIEW_SECURITY_AUDIT.md',
  'EDGEVIEW_V1_VERIFICATION.md',
];
for (const name of auditSnapshots) {
  assert.equal(exists(name), false, `historical audit snapshot must not remain at repository root: ${name}`);
  assert.equal(exists(`docs/audits/${name}`), true, `historical audit snapshot must exist under docs/audits: ${name}`);
  assert.ok(readText(`docs/audits/${name}`).trim().length > 0, `historical snapshot must remain non-empty: ${name}`);
}
const auditsReadme = readText('docs/audits/README.md');
assert.match(auditsReadme, /not the current task authority/i, 'audit archive must state that snapshots are not authoritative');
assert.match(auditsReadme, /docs\/ENGINEERING_LEDGER\.json/, 'audit archive must point to the current ledger authority');

for (const durable of ['README.md', 'AGENTS.md', 'EDGEVIEW_ARCHITECTURE.md', 'EDGEVIEW_OPERATIONS.md', 'docs/REPOSITORY_LAYOUT.md']) {
  assert.equal(exists(durable), true, `durable documentation must exist: ${durable}`);
  assert.ok(readText(durable).trim().length > 0, `durable documentation must not be empty: ${durable}`);
}
const layout = readText('docs/REPOSITORY_LAYOUT.md');
for (const required of ['docs/audits/', 'docs/ENGINEERING_LEDGER.json', 'server/', 'src/', 'scripts/', 'Generated and excluded paths', 'docs/requirements-tracker.html']) {
  assert.ok(layout.includes(required), `repository layout must document: ${required}`);
}

const packageWindows = readText('scripts/package-windows.mjs');
const directoriesBlock = packageWindows.split('const includedDirectories = ')[1]?.split('];')[0] ?? '';
assert.ok(directoriesBlock.includes("'docs'"), 'Windows package must include the docs tree containing moved audit snapshots');
const filesBlock = packageWindows.split('const includedFiles = ')[1]?.split('];')[0] ?? '';
for (const name of auditSnapshots) {
  assert.equal(filesBlock.includes(name), false, `Windows package must not reference moved audit snapshot at root: ${name}`);
}
for (const required of ['EDGEVIEW_ARCHITECTURE.md', 'EDGEVIEW_OPERATIONS.md', 'EdgeView.bat', 'server.ts']) {
  assert.ok(filesBlock.includes(required), `Windows package must retain root runtime/durable file: ${required}`);
}

const outstanding = readText('docs/OUTSTANDING_WORK.md');
assert.ok(outstanding.includes('docs/audits/EDGEVIEW_CONTROL_AUDIT.md'), 'active docs reference to control audit must use new path');
assert.ok(outstanding.includes('docs/audits/EDGEVIEW_ENGINEERING_AUDIT.md'), 'active docs reference to engineering audit must use new path');
assert.equal(outstanding.includes('is in EDGEVIEW_CONTROL_AUDIT.md'), false, 'active docs must not retain old root audit path');
assert.equal(outstanding.includes('reconciliation in EDGEVIEW_ENGINEERING_AUDIT.md'), false, 'active docs must not retain old root audit path');

console.log('PASS repository organization: durable docs, historical audit archive, authority note, layout map and packaging paths are coherent');
