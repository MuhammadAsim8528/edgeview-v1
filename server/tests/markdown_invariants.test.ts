import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const readText = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');
const architecture = readText('EDGEVIEW_ARCHITECTURE.md');
const readme = readText('README.md');
const settings = readText('server/settings.ts');
const pkg = JSON.parse(readText('package.json'));

assert.match(settings, /primary_ai_provider: 'NVIDIA'/, 'runtime default primary AI provider must remain NVIDIA');
assert.match(architecture, /saved primary provider first \(NVIDIA NIM by default; Groq configurable\)/, 'architecture must describe configurable AI ordering truthfully');
assert.match(architecture, /\| Query generation \/ evidence extraction \| Configurable: NVIDIA NIM \(default\) or Groq \| The other configured AI provider \| Enabled \|/, 'provider table must match current AI routing');
for (const stale of [
  'Groq generates a compact identity-anchored query set; NVIDIA NIM is the fallback.',
  '## Deliberately dormant code',
  'still contains older experimental campaign',
  'server/data_provenance.ts',
]) {
  assert.equal(architecture.includes(stale), false, `architecture must not retain stale claim: ${stale}`);
}
assert.equal(fs.existsSync(path.join(root, 'docs/LEGACY_ARCHIVE_MANIFEST.md')), true);
assert.match(architecture, /docs\/LEGACY_ARCHIVE_MANIFEST\.md/, 'retired code boundary must point to the archive manifest');

const ownership = architecture.split('## Main code ownership map')[1] ?? '';
const ownedPaths = [...ownership.matchAll(/`([^`\n]+)`/g)].map(match => match[1]).filter(file => file !== 'config.json');
assert.ok(ownedPaths.length >= 15, 'ownership map must retain its code path entries');
for (const file of ownedPaths) {
  assert.equal(fs.existsSync(path.join(root, file)), true, `architecture ownership path must exist: ${file}`);
}

const documentedCommands = [...readme.matchAll(/^npm run ([\w:-]+)/gm)].map(match => match[1]);
for (const command of documentedCommands) {
  assert.equal(Object.hasOwn(pkg.scripts, command), true, `README verification command must exist in package.json: ${command}`);
}
for (const required of ['typecheck', 'lint', 'test:v1', 'build', 'test:release']) {
  assert.equal(documentedCommands.includes(required), true, `README must retain verification command: ${required}`);
}

console.log('PASS markdown invariants: active docs match runtime AI ordering, existing ownership paths and valid verification commands');
