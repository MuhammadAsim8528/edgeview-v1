import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateSbom } from '../../scripts/generate-sbom.mjs';

const root = process.cwd();
const readText = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');
const manifest = JSON.parse(readText('package.json'));
const lock = JSON.parse(readText('package-lock.json'));
const workflow = readText('.github/workflows/ci.yml');
const securityDoc = readText('docs/DEPENDENCY_SECURITY.md');
const ossInventory = readText('docs/OSS_INVENTORY.md');

assert.equal(lock.lockfileVersion, 3, 'package-lock must remain lockfile v3');
const entries = Object.entries(lock.packages).filter(([key]) => key) as Array<[string, { version?: unknown; resolved?: unknown; integrity?: unknown }]>;
assert.equal(entries.length, 516, 'documented package-lock entry count must match');
for (const [key, value] of entries) {
  assert.equal(typeof value.version, 'string', `${key} version`);
  assert.match(String(value.resolved), /^https:\/\/registry\.npmjs\.org\//, `${key} must pin a registry tarball`);
  assert.match(String(value.integrity), /^sha512-[A-Za-z0-9+/]+=*$/, `${key} must pin sha512 integrity`);
}
assert.deepEqual(lock.packages[''].dependencies, manifest.dependencies, 'lock and manifest dependencies must match');
assert.deepEqual(lock.packages[''].devDependencies, manifest.devDependencies, 'lock and manifest devDependencies must match');
assert.equal(manifest.overrides?.exceljs?.unzipper, '0.12.5', 'reviewed ExcelJS unzipper override must remain');

for (const gate of [
  'npm ci --ignore-scripts',
  'node scripts/audit-git-secrets.mjs',
  'npm audit --omit=dev --audit-level=high',
  'node scripts/generate-sbom.mjs',
]) {
  assert.ok(workflow.includes(gate), `CI must keep dependency security gate: ${gate}`);
}
for (const required of [
  'GHSA-w5hq-g745-h8pq',
  'two moderate findings',
  'zero high, critical',
  'v3/v5/v6',
  'only `{v4: uuidv4}`',
  'not a patch',
  'exceljs@3.4.0',
  'not applied',
  '180 of 512',
  '512 non-root entries',
  '516 non-root entries',
  '324 production',
  'MPL-2.0',
  'not legal clearance',
]) {
  assert.ok(securityDoc.includes(required), `dependency security documentation must retain: ${required}`);
}

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'edgeview-dependency-security-'));
try {
  const result = generateSbom(path.join(temp, 'sbom.json'));
  assert.equal(result.components, 324, 'documented production SBOM component count must match');
  const bom = JSON.parse(fs.readFileSync(path.join(temp, 'sbom.json'), 'utf8'));
  const actual = new Map();
  const missing = [];
  for (const component of bom.components) {
    const licenses = component.licenses ?? [];
    const label = licenses.length
      ? licenses.map((entry: any) => entry.license?.id ?? entry.license?.name ?? entry.expression).join(' OR ')
      : 'Missing';
    actual.set(label, (actual.get(label) ?? 0) + 1);
    if (!licenses.length) missing.push(`${component.name}@${component.version}`);
  }
  const documented = new Map();
  for (const line of ossInventory.split(/\r?\n/)) {
    const match = line.match(/^\| ([^|]+?) \| (\d+) \|$/);
    if (match) documented.set(match[1].trim(), Number(match[2]));
  }
  assert.equal(documented.size, actual.size, 'OSS inventory license table must cover every current license label');
  for (const [label, count] of actual) {
    assert.equal(documented.get(label), count, `OSS inventory count for ${label}`);
  }
  missing.sort();
  assert.equal(missing.length, 4, 'current SBOM missing-metadata component count');
  for (const component of missing) assert.ok(ossInventory.includes(component), `OSS inventory must list missing-metadata component: ${component}`);
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}

console.log('PASS dependency security invariants: lock integrity, audit gates, advisory triage and current SBOM/license inventory');
