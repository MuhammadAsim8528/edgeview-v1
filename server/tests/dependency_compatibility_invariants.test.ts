import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import {
  MINIMUM_NODE_VERSION,
  NODE_VERSION_REQUIREMENT,
  isSupportedNodeVersion,
  unsupportedNodeMessage,
} from '../../scripts/node-version.mjs';

const semver = createRequire(import.meta.url)('semver') as {
  satisfies(version: string, range: string): boolean;
};
const root = process.cwd();
const readText = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');
const manifest = JSON.parse(readText('package.json'));
const lock = JSON.parse(readText('package-lock.json'));
const readme = readText('README.md');
const operations = readText('EDGEVIEW_OPERATIONS.md');
const launcher = readText('EdgeView.bat');
const doctor = readText('scripts/doctor.mjs');
const workflow = readText('.github/workflows/ci.yml');
const dockerfile = readText('Dockerfile');
const compatibilityDoc = readText('docs/DEPENDENCY_COMPATIBILITY.md');
const packager = readText('scripts/package-windows.mjs');

const testedNodeVersion = '24.19.0';
assert.equal(MINIMUM_NODE_VERSION, '22.13.0');
assert.equal(NODE_VERSION_REQUIREMENT, '>=22.13.0');
assert.equal(manifest.engines?.node, NODE_VERSION_REQUIREMENT, 'package.json must declare the canonical Node baseline');
assert.deepEqual(lock.packages[''].engines, manifest.engines, 'lockfile root engines must match package.json');
assert.equal(lock.packages['node_modules/semver']?.version, '6.3.2', 'pinned transitive semver used by the matrix check must remain available');
assert.equal(lock.packages['node_modules/@babel/core']?.dependencies?.semver, '^6.3.1', 'production Babel must remain the reason semver is locked');

for (const version of [MINIMUM_NODE_VERSION, testedNodeVersion, '99.0.0']) {
  assert.equal(isSupportedNodeVersion(version), true, `supported Node version rejected: ${version}`);
  assert.equal(semver.satisfies(version, manifest.engines.node), true, `${version} must satisfy package engines`);
}
for (const version of ['22.12.99', '22.13.0-rc.1', '20.19.0', '18.20.0', 'invalid']) {
  assert.equal(isSupportedNodeVersion(version), false, `unsupported Node version accepted: ${version}`);
}
assert.equal(semver.satisfies('22.13.0-rc.1', manifest.engines.node), false, 'semver baseline must exclude prereleases');
assert.equal(isSupportedNodeVersion('22.12.99', MINIMUM_NODE_VERSION), false);
assert.match(unsupportedNodeMessage('20.19.0'), /EDGEVIEW_UNSUPPORTED_NODE: Node\.js 22\.13\.0 or newer is required; found 20\.19\.0\./);

let engineEntries = 0;
for (const [key, value] of Object.entries(lock.packages) as Array<[string, { version?: string; engines?: { node?: string } }]>) {
  if (!key || !value.engines?.node) continue;
  engineEntries++;
  assert.equal(semver.satisfies(MINIMUM_NODE_VERSION, value.engines.node), true,
    `${key}@${value.version} does not support the declared Node baseline ${MINIMUM_NODE_VERSION}: ${value.engines.node}`);
  assert.equal(semver.satisfies(testedNodeVersion, value.engines.node), true,
    `${key}@${value.version} does not support the tested Node runtime ${testedNodeVersion}: ${value.engines.node}`);
}
assert.equal(engineEntries, 302, 'documented dependency engine declaration count must match');

assert.ok(readme.includes('Requirements: Windows and Node.js 22.13 or newer'), 'README must state the supported runtime baseline');
assert.equal(readme.includes('Node.js 20'), false, 'README must not retain the retired Node.js 20 claim');
assert.ok(operations.includes('requires Node.js 22.13 or newer'), 'operations guide must state the supported runtime baseline');
assert.match(launcher, /node scripts\\check-node-version\.mjs\r?\nif errorlevel 1 goto :error\r?\nnode scripts\\ensure-dependencies\.mjs/, 'launcher must reject unsupported Node before dependency installation');
assert.ok(doctor.includes('isSupportedNodeVersion'), 'doctor must use the shared runtime compatibility helper');
assert.equal(doctor.includes('Number(process.versions.node'), false, 'doctor must not retain a separate hardcoded runtime check');
for (const helper of ['check-node-version.mjs', 'node-version.mjs']) {
  assert.ok(packager.includes(`'${helper}'`), `Windows package script whitelist must include runtime helper: ${helper}`);
}

const ciVersions = [...workflow.matchAll(/^\s*node-version:\s*(\d+)\s*$/gm)].map(match => match[1]);
assert.ok(ciVersions.length >= 2, 'CI must pin Node versions for verify and docker-qa jobs');
for (const major of ciVersions) {
  assert.equal(semver.satisfies(`${major}.0.0`, manifest.engines.node), true, `CI Node ${major} must satisfy package engines`);
}
const dockerNode = /^FROM node:(\d+)-/m.exec(dockerfile);
assert.ok(dockerNode, 'Dockerfile must pin a Node base image');
assert.equal(semver.satisfies(`${dockerNode[1]}.0.0`, manifest.engines.node), true, `Docker Node ${dockerNode[1]} must satisfy package engines`);

for (const expected of [
  'node >=22.13.0',
  '22.13.0',
  '24.19.0',
  '302',
  'EDGEVIEW_UNSUPPORTED_NODE',
  'not executed as a second',
]) {
  assert.ok(compatibilityDoc.includes(expected), `dependency compatibility documentation must retain: ${expected}`);
}
console.log('PASS dependency compatibility invariants: Node baseline, lock engine matrix, launcher/doctor, CI/Docker and docs agree');
