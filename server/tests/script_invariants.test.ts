import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const toPosix = (value: string) => value.replace(/\\/g, '/');
const exists = (relative: string) => fs.existsSync(path.join(root, relative));
const read = (relative: string) => fs.readFileSync(path.join(root, relative), 'utf8');

const removedScripts = [
  'assess_standalone.mjs',
  'scripts/archive-retired-provider-source.mjs',
  'scripts/audit-v1-coverage.mjs',
  'scripts/audit-v1-runs.ts',
  'scripts/live-v1-regression.ts',
  'scripts/redact-audit-report.mjs',
];
for (const file of removedScripts) assert.equal(exists(file), false, `retired one-off script must stay removed: ${file}`);

const textExtensions = /\.(?:ts|tsx|mjs|cjs|js|json|py|md|ya?ml|bat|html)$/i;
const walk = (relative: string, output: string[] = []) => {
  const absolute = path.join(root, relative);
  if (!fs.existsSync(absolute)) return output;
  const stat = fs.statSync(absolute);
  if (stat.isFile()) {
    if (textExtensions.test(relative)) output.push(toPosix(relative));
    return output;
  }
  for (const entry of fs.readdirSync(absolute, { withFileTypes: true })) {
    walk(path.join(relative, entry.name), output);
  }
  return output;
};

const activeDocs = [
  'package.json',
  '.github/workflows/ci.yml',
  'README.md',
  'EDGEVIEW_ARCHITECTURE.md',
  'EDGEVIEW_OPERATIONS.md',
  'docs/STORAGE_FOUNDATION.md',
];
for (const file of activeDocs) assert.equal(exists(file), true, `active reference source must exist: ${file}`);
const invariantTest = 'server/tests/script_invariants.test.ts';
const externalFiles = [
  ...activeDocs,
  'server.ts',
  'EdgeView.bat',
  ...walk('server'),
  ...walk('shared'),
  ...walk('src'),
].filter(file => file !== invariantTest);
const scriptFiles = walk('scripts').filter(file => !file.endsWith('/test-fixtures') && /\.[cm]?[jt]s$|\.py$/i.test(file));
assert.ok(scriptFiles.length > 0, 'scripts directory must contain active scripts');
const contents = new Map([...externalFiles, ...scriptFiles].map(file => [file, read(file)]));

const activeScripts = new Set<string>();
let changed = true;
while (changed) {
  changed = false;
  for (const [file, source] of contents) {
    if (file.startsWith('scripts/') && !activeScripts.has(file)) continue;
    for (const script of scriptFiles) {
      if (activeScripts.has(script)) continue;
      const basename = path.posix.basename(script);
      if (source.includes(basename)) {
        activeScripts.add(script);
        changed = true;
      }
    }
  }
}
const inactiveScripts = scriptFiles.filter(file => !activeScripts.has(file));
assert.deepEqual(inactiveScripts, [], `every retained script must be reachable from active package, CI, tests, code or documented manual workflows: ${inactiveScripts.join(', ')}`);

for (const required of [
  'scripts/build-if-needed.mjs', 'scripts/build-metadata.mjs', 'scripts/dev-server.mjs',
  'scripts/package-windows.mjs', 'scripts/verify-package.mjs', 'scripts/backup-runtime.mjs',
  'scripts/verify-runtime-backup.mjs', 'scripts/audit-git-secrets.mjs', 'scripts/verify-release-graph.mjs',
  'scripts/benchmark-trade-warehouse.ts', 'scripts/maintain-v1-evidence.ts',
  'scripts/protected-reconciliation.mjs', 'scripts/protected_reference.py', 'scripts/dbf_source_oracle.py',
]) {
  assert.equal(activeScripts.has(required), true, `required active or documented manual script must be reachable: ${required}`);
}
assert.match(read('docs/STORAGE_FOUNDATION.md'), /scripts\/benchmark-trade-warehouse\.ts/, 'benchmark utility must stay documented');
assert.match(read('EDGEVIEW_OPERATIONS.md'), /scripts\/maintain-v1-evidence\.ts/, 'evidence maintenance utility must stay documented');
assert.match(read('EDGEVIEW_OPERATIONS.md'), /scripts\/protected-reconciliation\.mjs/, 'protected reconciliation utility must stay documented');

const scriptReference = /(?:^|[\s"'`(])(?:\.\/)?((?:scripts|server\/tests|shared)\/[\w./-]+\.(?:[cm]?[jt]sx?|py))/g;
const referencedTargets = (source: string) => [...source.matchAll(scriptReference)].map(match => match[1]);
const packageJson = JSON.parse(read('package.json')) as { scripts: Record<string, string> };
for (const [name, command] of Object.entries(packageJson.scripts)) {
  for (const target of referencedTargets(command)) {
    assert.equal(exists(target), true, `npm script ${name} points to missing file: ${target}`);
  }
}
const workflowFiles = walk('.github/workflows').filter(file => /\.ya?ml$/i.test(file));
assert.ok(workflowFiles.length > 0, 'CI workflow must exist');
for (const workflow of workflowFiles) {
  for (const target of referencedTargets(read(workflow))) {
    assert.equal(exists(target), true, `${workflow} points to missing file: ${target}`);
  }
}

const retiredMarkers = ['research_ledger_runs', 'research_ledger_actions', 'scraped_url_cache'];
for (const script of scriptFiles) {
  const source = contents.get(script)!;
  for (const marker of retiredMarkers) assert.equal(source.includes(marker), false, `${script} must not retain retired one-off marker: ${marker}`);
}
const activeReferenceText = [...externalFiles, ...scriptFiles]
  .filter(file => file !== 'server/tests/script_invariants.test.ts')
  .map(file => contents.get(file)!).join('\n');
for (const removed of removedScripts) {
  const name = path.posix.basename(removed);
  assert.equal(activeReferenceText.includes(name), false, `active references must not point to removed script: ${name}`);
}

console.log('PASS script invariants: retired one-offs are absent, retained scripts are reachable, manual utilities are documented, and package/CI targets exist');
