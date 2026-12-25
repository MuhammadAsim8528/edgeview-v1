import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const readText = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');
const lines = (file: string) => readText(file).split(/\r?\n/);
const escapeRegExp = (value: string) => value.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');

const dockerIgnore = lines('.dockerignore');
assert.equal(dockerIgnore[0], '**', '.dockerignore must start from a closed allowlist');
assert.deepEqual(
  dockerIgnore.filter(line => line.startsWith('!')),
  [
    '!package.json', '!package-lock.json', '!metadata.json', '!AGENTS.md', '!README.md', '!EDGEVIEW_ARCHITECTURE.md', '!EDGEVIEW_OPERATIONS.md',
    '!tsconfig.json', '!vite.config.ts', '!eslint.config.js', '!index.html', '!server.ts', '!EdgeView.bat',
    '!.github/', '!.github/workflows/', '!.github/workflows/**',
    '!docs/', '!docs/**', '!server/', '!server/**', '!shared/', '!shared/**', '!src/', '!src/**', '!public/', '!public/**', '!assets/', '!assets/**', '!scripts/', '!scripts/**',
    '!Dockerfile', '!.dockerignore', '!.gitignore', '!.env.example',
  ],
  '.dockerignore may only re-include the approved QA build inputs',
);
for (const required of [
  '!Dockerfile', '!.dockerignore', '!.gitignore',
  '!package.json', '!package-lock.json', '!metadata.json', '!AGENTS.md', '!README.md', '!EDGEVIEW_ARCHITECTURE.md', '!EDGEVIEW_OPERATIONS.md',
  '!tsconfig.json', '!vite.config.ts', '!eslint.config.js', '!index.html', '!server.ts', '!EdgeView.bat',
  '!.github/', '!.github/workflows/', '!.github/workflows/**',
  '!docs/', '!docs/**', '!server/', '!shared/', '!src/', '!public/', '!assets/', '!scripts/',
]) {
  assert.equal(dockerIgnore.includes(required), true, `.dockerignore must include QA build input: ${required}`);
}
const envIgnore = dockerIgnore.indexOf('**/.env*');
const envExampleInclude = dockerIgnore.indexOf('!.env.example');
assert.ok(envIgnore >= 0 && envExampleInclude > envIgnore, '.env.example must be re-included after secret env exclusion');
assert.deepEqual(dockerIgnore.filter(line => line.startsWith('!.env')), ['!.env.example'], 'only the blank example env file may bypass secret env exclusion');
for (const prohibited of ['**/.env*', '**/config.json', '**/config.prev.json', '**/*.db', '**/*.log', '**/*.tmp', '**/.test-cache/**', '**/node_modules/**']) {
  assert.equal(dockerIgnore.includes(prohibited), true, `.dockerignore must retain exclusion: ${prohibited}`);
}

const dockerfile = readText('Dockerfile');
assert.match(dockerfile, /^FROM node:24-bookworm-slim@sha256:[0-9a-f]{64} AS qa$/m, 'Docker QA must use the digest-pinned Node 24 base');
for (const file of ['Dockerfile', '.dockerignore', '.gitignore', '.env.example', 'metadata.json', 'AGENTS.md', 'README.md', 'EDGEVIEW_ARCHITECTURE.md', 'EDGEVIEW_OPERATIONS.md']) {
  assert.match(dockerfile, new RegExp(`COPY[^\\n]*${escapeRegExp(file)}`), `Dockerfile must copy test input: ${file}`);
}
assert.match(dockerfile, /^COPY --chown=node:node package\.json package-lock\.json \.\/$/m, 'Dockerfile must copy the locked package manifests');
assert.match(dockerfile, /^RUN npm ci --ignore-scripts --no-audit --no-fund$/m, 'Docker QA must install deterministically without lifecycle scripts');
assert.match(dockerfile, /^COPY --chown=node:node \.github\/workflows \.\/\.github\/workflows$/m, 'Dockerfile must copy CI workflow inputs used by script regression tests');
for (const directory of ['docs', 'server', 'shared', 'src', 'public', 'assets', 'scripts']) {
  assert.match(dockerfile, new RegExp(`^COPY --chown=node:node ${directory} \\.\\/${directory}$`, 'm'), `Dockerfile must copy QA input directory: ${directory}`);
}
assert.match(dockerfile, /^USER node$/m, 'Docker QA must run as the non-root node user');
assert.match(dockerfile, /^RUN npm run check && npm run build && npm run test:release:runtime$/m, 'Docker QA must retain full check/build/runtime gates');

const envExample = readText('.env.example');
assert.match(envExample, /protected for the current Windows user \(DPAPI\)/, '.env.example must describe protected credential storage truthfully');
assert.deepEqual(
  [...envExample.matchAll(/^([A-Z0-9_]+)=(.*)$/gm)].map(match => [match[1], match[2]]),
  [
    ['SERPER_API_KEY', ''],
    ['NVIDIA_API_KEY', ''],
    ['GROQ_API_KEY', ''],
    ['HUNTER_API_KEY', ''],
  ],
  '.env.example must expose only blank active V1 provider credentials',
);
const gitignore = lines('.gitignore');
for (const required of ['.env*', '!.env.example', 'config.json', 'config.prev.json', '*.db', 'edgeview_db.json', '.test-cache/']) {
  assert.equal(gitignore.includes(required), true, `.gitignore must retain exclusion: ${required}`);
}

const tsconfig = JSON.parse(readText('tsconfig.json'));
for (const removed of ['experimentalDecorators', 'allowJs', 'paths']) {
  assert.equal(Object.hasOwn(tsconfig.compilerOptions, removed), false, `tsconfig must not retain unused compiler option: ${removed}`);
}
const viteConfig = readText('vite.config.ts');
assert.equal(viteConfig.includes("from 'path'"), false, 'vite config must not retain path import used only for the removed alias');
assert.equal(viteConfig.includes('alias:'), false, 'vite config must not retain unused @ alias');
assert.equal(viteConfig.includes("'@'"), false, 'vite config must not expose the unused @ alias');

const noAliasImport = (directory: string) => {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (['node_modules', 'dist', '.test-cache'].includes(entry.name)) continue;
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      noAliasImport(absolute);
      continue;
    }
    if (!/\.(?:ts|tsx|mjs|cjs)$/.test(entry.name)) continue;
    const source = fs.readFileSync(absolute, 'utf8');
    assert.doesNotMatch(source, /(?:from\s+|import\s*\(\s*)['"]@\//, `source must not depend on removed @ alias: ${path.relative(root, absolute)}`);
  }
};
for (const directory of ['src', 'server', 'shared']) noAliasImport(path.join(root, directory));
assert.doesNotMatch(readText('server.ts'), /(?:from\s+|import\s*\(\s*)['"]@\//, 'server.ts must not depend on removed @ alias');

console.log('PASS configuration invariants: Docker QA inputs, protected env docs, ignore boundaries and trimmed TS/Vite config are coherent');
