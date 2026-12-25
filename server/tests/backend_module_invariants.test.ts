import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const readText = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');
const server = readText('server.ts');

const modules = ['health', 'files', 'companies', 'settings', 'research', 'runtime', 'exports'] as const;
const expectedRoutes = new Map<string, string[]>([
  ['health', ['GET /api/health']],
  ['files', [
    'GET /api/files', 'GET /api/files/:id', 'POST /api/files/:id/save-to-history',
    'POST /api/stats/save-to-history', 'GET /api/files/:id/data',
    'DELETE /api/files/:id', 'POST /api/sample-data/seed',
  ].sort()],
  ['companies', [
    'GET /api/companies', 'GET /api/international-importer-directory',
    'GET /api/companies/:id', 'GET /api/companies/:id/intelligence',
    'POST /api/companies/:id/enrich',
  ].sort()],
  ['settings', [
    'GET /api/settings', 'GET /api/ai/models', 'POST /api/ai/models',
    'POST /api/ai/test', 'POST /api/ai/nvidia/diagnostics',
    'POST /api/settings/reset', 'POST /api/settings', 'POST /api/settings/test',
  ].sort()],
  ['research', [
    'GET /api/v1/runs', 'GET /api/v1/runs/:id', 'POST /api/enrich/batch',
    'POST /api/enrich/jobs', 'GET /api/enrich/jobs', 'GET /api/enrich/job/active',
    'GET /api/enrich/job/:id', 'GET /api/enrich/job/:id/progress',
    'POST /api/enrich/job/:id/start', 'POST /api/enrich/job/:id/stop',
  ].sort()],
  ['runtime', [
    'GET /api/governor/stats', 'GET /api/capabilities',
    'GET /api/governor/provider-metrics', 'POST /api/governor/limits',
    'GET /api/system/health', 'POST /api/system/health/test',
    'GET /api/system/usage', 'GET /api/runtime/state',
    'GET /api/diagnostics/bundle', 'GET /api/enrich/activity-log',
    'GET /api/summary',
  ].sort()],
  ['exports', [
    'POST /api/export', 'GET /api/files/:id/source-export',
    'GET /api/export/csv/:fileId', 'POST /api/export/blocks',
    'ALL /api/export/report', 'ALL /api/export/docx', 'ALL /api/export/pdf',
    'POST /api/export/csv', 'GET /api/export/history/csv', 'GET /api/export/country/csv',
  ].sort()],
]);

function routeInventory(source: string, routerName: string): string[] {
  const escaped = routerName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`\\b${escaped}\\.(get|post|put|patch|delete|all)\\(\\s*(\\[[^;]*?\\]|'[^']*'|"[^"]*")`, 'g');
  const routes: string[] = [];
  for (const match of source.matchAll(pattern)) {
    const paths = [...match[2].matchAll(/['"]([^'"]+)['"]/g)].map(item => item[1]);
    for (const route of paths) routes.push(`${match[1].toUpperCase()} ${route}`);
  }
  return routes.sort();
}

for (const name of modules) {
  const routerName = name === 'exports' ? 'exportRouter' : `${name}Router`;
  const source = readText(`server/routes/${name}.ts`);
  assert.match(source, new RegExp(`export const ${routerName} = Router\\(\\);`), `${name} must export an Express Router`);
  assert.ok(server.includes(`app.use(${routerName});`), `server.ts must mount ${routerName} at the original root-path position`);
  assert.equal(source.includes("from './server"), false, `${name} must not retain root-level static import paths`);
  assert.equal(source.includes("import('./server"), false, `${name} must not retain root-level dynamic import paths`);
  assert.deepEqual(routeInventory(source, routerName), expectedRoutes.get(name), `${name} must preserve its exact method/path inventory`);
}
assert.equal([...expectedRoutes.values()].flat().length, 52, 'the expected direct domain route inventory must remain explicit');

const remainingRegistrations = [...server.matchAll(/\bapp\.(get|post|put|patch|delete|all)\(/g)];
assert.equal(remainingRegistrations.length, 3, 'server.ts must retain only two API catch-alls and the SPA fallback');
assert.match(server, /app\.all\(\['\/api\/\*', '\/api', '\/upload\*', '\/files\*'\]/);
assert.match(server, /app\.all\('\/api\/\*'/);
assert.match(server, /app\.get\('\*'/);
assert.ok(server.split(/\r?\n/).length <= 450, 'server.ts must remain an entrypoint rather than regrowing into a route monolith');

const mountOrder = [
  'app.use(healthRouter);',
  "app.use('/api/stats', statsRouter);",
  "app.use('/api/logs', systemRouter);",
  "app.use('/api/reports', reportsRouter);",
  "app.use('/api/countries', countriesRouter);",
  "app.use('/api/enrich', enrichRouter);",
  "app.use(['/api/upload', '/api/files/upload', '/upload', '/files/upload'], uploadRouter);",
  'app.use(filesRouter);',
  'app.use(companiesRouter);',
  'app.use(settingsRouter);',
  'app.use(researchRouter);',
  'app.use(runtimeRouter);',
  'app.use(exportRouter);',
];
let previous = -1;
for (const mount of mountOrder) {
  const index = server.indexOf(mount);
  assert.ok(index > previous, `router mount order must preserve the original API behavior: ${mount}`);
  previous = index;
}

const runtimeContext = readText('server/runtime_context.ts');
for (const required of ['API_VERSION', 'PORT', 'useViteDevServer', 'runningBuild', 'sampleResources']) {
  assert.ok(runtimeContext.includes(`export const ${required}`), `shared runtime context must export ${required}`);
}
const hydration = readText('server/contact_hydration.ts');
assert.match(hydration, /export async function hydrateContactsFromCache\(\): Promise<void>/, 'stable no-op contact hydration must have one shared definition');

console.log('PASS backend module invariants: domain routers, route counts, mount order, entrypoint boundary and shared runtime context are coherent');
