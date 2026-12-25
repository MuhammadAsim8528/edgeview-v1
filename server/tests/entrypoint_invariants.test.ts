import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const readText = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');

const manifest = JSON.parse(readText('package.json'));
const script = (name: string) => {
  assert.equal(typeof manifest.scripts?.[name], 'string', `package.json must define script: ${name}`);
  return manifest.scripts[name] as string;
};

assert.match(script('build'), /vite build\s*&&\s*esbuild server\.ts .*--outfile=dist\/server\.cjs.*&&\s*node scripts\/build-metadata\.mjs/);
assert.match(script('start'), /NODE_ENV=production/);
assert.match(script('start'), /node dist\/server\.cjs/);
assert.equal(script('dev'), 'node scripts/dev-server.mjs');
assert.match(script('check'), /npm run typecheck\s*&&\s*npm run lint\s*&&\s*npm run test:v1/);

const devServer = readText('scripts/dev-server.mjs');
assert.ok(devServer.includes("['server.ts']"), 'dev wrapper must launch server.ts');
assert.match(devServer, /NODE_ENV:\s*'development'/);
assert.match(devServer, /EDGEVIEW_DEV_SERVER:\s*'1'/);

const server = readText('server.ts');
const runtimeContext = readText('server/runtime_context.ts');
assert.ok(runtimeContext.includes("process.env.EDGEVIEW_DEV_SERVER === '1' && process.env.NODE_ENV !== 'production'"), 'Vite middleware must require an explicit non-production development opt-in');
assert.ok(server.includes('createViteServer({'), 'development entry must use Vite middleware');
assert.ok(server.includes("path.join(getProjectRoot(), 'dist')"), 'production entry must serve the built dist directory');
assert.ok(server.includes("res.sendFile(path.join(distPath, 'index.html'))"), 'production SPA fallback must serve dist/index.html');
assert.ok(server.includes("configuredHost !== '127.0.0.1'"), 'production entry must enforce loopback host binding');
assert.ok(server.includes('app.listen(PORT, HOST'), 'backend must listen on the validated loopback host');

const indexHtml = readText('index.html');
assert.equal((indexHtml.match(/<div id="root"><\/div>/g) || []).length, 1, 'index.html must have exactly one root mount');
assert.match(indexHtml, /<script type="module" src="\/src\/main\.tsx"><\/script>/);
const main = readText('src/main.tsx');
assert.ok(main.includes("import App from './App.tsx'"));
assert.match(main, /createRoot\(document\.getElementById\('root'\)!\)\.render/);
assert.match(readText('src/App.tsx'), /export default function App\(\)/);

const launcher = readText('EdgeView.bat');
for (const required of [
  'node scripts\\ensure-dependencies.mjs',
  'node scripts\\build-if-needed.mjs',
  'set PORT=3901',
  'set HOST=127.0.0.1',
  'set NODE_ENV=production',
  'node dist\\server.cjs',
  '/api/health',
  'project_root',
]) assert.ok(launcher.includes(required), `EdgeView.bat must retain launcher wiring: ${required}`);

const buildIfNeeded = readText('scripts/build-if-needed.mjs');
for (const required of ['readBuildIdentity', 'sourceDigest', 'artifactDigest']) {
  assert.ok(buildIfNeeded.includes(required), `build-if-needed must use build identity check: ${required}`);
}
assert.equal(buildIfNeeded.includes('mtime'), false, 'launch rebuild check must not depend on timestamps');

const buildMetadata = readText('scripts/build-metadata.mjs');
for (const artifact of ['dist/server.cjs', 'dist/index.html', 'build-info.json']) {
  assert.ok(buildMetadata.includes(artifact), `build identity must cover artifact: ${artifact}`);
}

const dockerfile = readText('Dockerfile');
assert.match(dockerfile, /^# Reproducible QA environment, NOT the Windows desktop runtime\./m);
assert.match(dockerfile, /^CMD \["npm", "run", "test:release:runtime"\]$/m, 'Docker QA entry command must be explicit');

const workflow = readText('.github/workflows/ci.yml');
const jobSection = (source: string, name: string) => {
  const match = new RegExp(`^  ${name}:\\r?\\n[\\s\\S]*?(?=^  [A-Za-z0-9_-]+:|(?![\\s\\S]))`, 'm').exec(source);
  assert.ok(match, `CI workflow must define job: ${name}`);
  return match[0];
};
const verifyJob = jobSection(workflow, 'verify');
const dockerQaJob = jobSection(workflow, 'docker-qa');
const publishJob = jobSection(workflow, 'publish');
const siblingWorkflow = workflow.replace(/^  docker-qa:/m, '  sentinel-job:\n    runs-on: ubuntu-latest\n  docker-qa:');
assert.equal(jobSection(siblingWorkflow, 'verify').includes('sentinel-job'), false, 'CI job extraction must stop at any sibling job');
for (const required of ['push:', 'pull_request:', 'workflow_dispatch:']) {
  assert.ok(workflow.includes(required), `CI workflow must retain trigger: ${required}`);
}
assert.match(workflow, /^permissions:\r?\n  contents: read$/m, 'CI default permissions must be read-only');
for (const [job, required] of [
  [verifyJob, [
    'runs-on: windows-latest', 'uses: actions/checkout@v4', 'fetch-depth: 0',
    'uses: actions/setup-node@v4', 'node-version: 24', 'npm ci --ignore-scripts',
    'node scripts/audit-git-secrets.mjs', 'npm audit --omit=dev --audit-level=high',
    'npm run typecheck', 'npm run lint', 'npm run test:v1', 'npm run build',
    'npm run test:release', 'npm run package:windows', 'npm run verify:package',
    'uses: actions/upload-artifact@v4', 'retention-days: 14',
  ]],
  [dockerQaJob, [
    'runs-on: ubuntu-latest', 'uses: actions/checkout@v4', 'fetch-depth: 0',
    'uses: actions/setup-node@v4', 'node-version: 24', 'node scripts/ledger-validator.mjs',
    'docker build --target qa --tag edgeview-qa .',
    'docker run --rm --network none --memory 2g --cpus 2 edgeview-qa',
  ]],
  [publishJob, [
    "if: startsWith(github.ref, 'refs/tags/v')", 'needs: [verify, docker-qa]',
    'contents: write', 'uses: actions/download-artifact@v4', 'gh release create', '--verify-tag',
  ]],
] as Array<[string, string[]]>) {
  for (const text of required) assert.ok(job.includes(text), `CI job must retain scoped gate: ${text}`);
}
assert.equal(workflow.includes('continue-on-error: true'), false, 'CI must not bypass failed gates');
assert.equal(/\|\|\s*true/.test(workflow), false, 'CI must not mask command failures');
for (const credential of ['NVIDIA_API_KEY', 'GROQ_API_KEY', 'SERPER_API_KEY', 'HUNTER_API_KEY']) {
  assert.equal(workflow.includes(credential), false, `CI must not receive provider credential: ${credential}`);
}

const packageWindows = readText('scripts/package-windows.mjs');
for (const required of ["'dist'", "'server.ts'", "'EdgeView.bat'", 'verifyPackage']) {
  assert.ok(packageWindows.includes(required), `Windows package entry must include: ${required}`);
}

const architecture = readText('EDGEVIEW_ARCHITECTURE.md');
for (const required of ['## Runtime entry points', 'server.ts', 'dist/server.cjs', 'src/main.tsx', 'EdgeView.bat', 'Dockerfile', 'source/artifact digest']) {
  assert.ok(architecture.includes(required), `architecture docs must document entry point: ${required}`);
}
assert.equal(architecture.includes('source files are newer than `dist`'), false, 'architecture docs must not retain stale timestamp rebuild claim');

console.log('PASS entrypoint invariants: backend, frontend, launcher, packaging, QA container and documentation wiring are coherent');
