import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { isSensitivePackagePath, trackedPackageSources, assertRegularPackageSource } from './verify-package.mjs';

const root = process.cwd();
const outputDir = join(root, '.agent', 'packages');
const sources = [...trackedPackageSources(root)].filter(name => !isSensitivePackagePath(name) && !name.startsWith('dist/'));
for (const name of sources) assertRegularPackageSource(root, name);
mkdirSync(outputDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const output = join(outputDir, `edgeview-safe-source-${stamp}.zip`);
const created = spawnSync('tar', ['-a', '-c', '-f', output, '-T', '-'], {
  cwd: root, encoding: 'utf8', input: sources.join('\n') + '\n',
});
if (created.status !== 0) {
  rmSync(output, { force: true });
  throw new Error('Safe package creation failed.');
}
const listed = spawnSync('tar', ['-tf', output], { cwd: root, encoding: 'utf8' });
const members = listed.stdout.split(/\r?\n/).filter(Boolean).map(name => name.replace(/^\.\//, ''));
const expected = new Set(sources);
if (listed.status !== 0 || members.length !== expected.size || members.some(name => isSensitivePackagePath(name) || !expected.has(name))) {
  rmSync(output, { force: true });
  throw new Error('Safe package verification rejected unexpected or prohibited paths.');
}
console.log(output);
