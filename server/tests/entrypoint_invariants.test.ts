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
assert.ok(server.includes("process.env.EDGEVIEW_DEV_SERVER === '1'"), 'Vite middleware must require the explicit dev flag');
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
