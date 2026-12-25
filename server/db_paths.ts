import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'node:url';

declare const __dirname: string | undefined;

function resolveProjectRoot(): string {
  const entry = process.argv[1] ? path.resolve(process.argv[1]) : '';
  const starts = [entry ? path.dirname(entry) : '', process.cwd()].filter(Boolean);
  for (const start of starts) {
    let current = path.resolve(start);
    while (true) {
      const packagePath = path.join(current, 'package.json');
      if (fs.existsSync(packagePath)) {
        try {
          const packageJson = JSON.parse(fs.readFileSync(packagePath, 'utf8'));
          if (packageJson?.name === 'edgeview') return current;
        } catch (_) {}
      }
      const parent = path.dirname(current);
      if (parent === current) break;
      current = parent;
    }
  }
  throw new Error('Unable to resolve the EdgeView application root from the executable path.');
}

const PROJECT_ROOT = resolveProjectRoot();
// In a synthetic test fixture cwd can itself contain an EdgeView package.json.
// Safety comparisons must still refer to this module's real production project,
// not to the fixture that happens to be the current working directory.
// This module lives in server/ in both source and bundled execution. The
// esbuild CJS warning for import.meta is safe: CJS uses __dirname and never
// evaluates the ESM fallback, while tsx uses the fallback to remain ESM-safe.
const MODULE_DIRECTORY = typeof __dirname === 'string'
  ? __dirname
  : path.dirname(fileURLToPath(import.meta.url));
const SAFETY_PROJECT_ROOT = path.resolve(MODULE_DIRECTORY, '..');

export function getProjectRoot(): string {
  return PROJECT_ROOT;
}

export function getSafetyProjectRoot(): string {
  return SAFETY_PROJECT_ROOT;
}

export function getBackendLockPath(): string {
  return `${getSqlitePath()}.lock`;
}

export function isTestProcess(): boolean {
  if (process.env.NODE_ENV === 'test') return true;
  const mode = process.env.EDGEVIEW_TEST_MODE;
  if (mode === '1' || mode === 'true') return true;
  const args = process.argv.slice(1).map((a) => a.replace(/\\/g, '/'));
  for (const a of args) {
    if (/\/server\/tests\//.test(a)) return true;
    if (/\.(test|spec)\.(ts|js|mjs|cjs)$/.test(a)) return true;
  }
  return false;
}

function ensureWritablePath(p: string): string {
  const dir = path.dirname(p);
  if (dir && !fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return p;
}

function normalizeForComparison(value: string): string {
  const resolved = path.resolve(value);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function canonicalPathForSafety(value: string): string {
  const resolved = path.resolve(value);
  const missing: string[] = [];
  let current = resolved;
  while (!fs.existsSync(current)) {
    const parent = path.dirname(current);
    if (parent === current) break;
    missing.unshift(path.basename(current));
    current = parent;
  }
  try {
    return normalizeForComparison(path.join(fs.realpathSync.native(current), ...missing));
  } catch {
    return normalizeForComparison(resolved);
  }
}

export function pathsEqualForSafety(first: string, second: string): boolean {
  return canonicalPathForSafety(first) === canonicalPathForSafety(second);
}

export function isSameOrWithinPath(candidate: string, parent: string): boolean {
  const relative = path.relative(canonicalPathForSafety(parent), canonicalPathForSafety(candidate));
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

export function getTestStorageRoot(): string {
  const defaultRoot = path.join(process.cwd(), '.test-cache');
  // Even the implicit .test-cache location is untrusted when it is itself a
  // link back to the production root or its parent. An ordinary cache beneath
  // the project is allowed, but a cache that aliases production is not.
  const unsafeImplicitCache = isSameOrWithinPath(defaultRoot, SAFETY_PROJECT_ROOT)
    && !isSameOrWithinPath(defaultRoot, path.join(SAFETY_PROJECT_ROOT, '.test-cache'));
  if (unsafeImplicitCache) {
    throw new Error('REFUSING UNSAFE TEST STORAGE ROOT');
  }
  const override = process.env.EDGEVIEW_TEST_DB_DIR;
  const resolved = override && override.trim() ? path.resolve(override.trim()) : path.resolve(defaultRoot);
  const insideProduction = isSameOrWithinPath(resolved, SAFETY_PROJECT_ROOT);
  const insideDefaultTestRoot = isSameOrWithinPath(resolved, defaultRoot);
  if (insideProduction && !insideDefaultTestRoot) {
    throw new Error('REFUSING UNSAFE TEST STORAGE ROOT');
  }
  return ensureWritablePath(resolved);
}

function testOverrideOrIsolated(envKey: string, prodPath: string, fileName: string, refuseMsg: string): string {
  const override = process.env[envKey];
  if (override && override.trim()) {
    const resolved = path.resolve(override);
    if (pathsEqualForSafety(prodPath, resolved)
      || (path.basename(resolved).toLowerCase() === path.basename(prodPath).toLowerCase()
        && pathsEqualForSafety(path.dirname(prodPath), path.dirname(resolved)))) {
      throw new Error(refuseMsg);
    }
    if (isSameOrWithinPath(resolved, SAFETY_PROJECT_ROOT) && !isSameOrWithinPath(resolved, getTestStorageRoot())) {
      throw new Error(refuseMsg);
    }
    return ensureWritablePath(resolved);
  }
  return ensureWritablePath(path.join(getTestStorageRoot(), fileName));
}

export function getSqlitePath(): string {
  if (isTestProcess()) {
    return testOverrideOrIsolated(
      'EDGEVIEW_SQLITE_DB',
      path.join(SAFETY_PROJECT_ROOT, 'edgeview.db'),
      `edgeview-test-${process.pid}.db`,
      'REFUSING TEST WRITE TO PRODUCTION DATABASE'
    );
  }
  return path.join(PROJECT_ROOT, 'edgeview.db');
}

export function getJsonPersistencePath(): string {
  if (isTestProcess()) {
    return testOverrideOrIsolated(
      'EDGEVIEW_JSON_DB',
      path.join(SAFETY_PROJECT_ROOT, 'edgeview_db.json'),
      `edgeview-test-${process.pid}.json`,
      'REFUSING TEST WRITE TO PRODUCTION JSON PERSISTENCE'
    );
  }
  return path.join(PROJECT_ROOT, 'edgeview_db.json');
}

export function getV1EvidencePath(): string {
  const productionDir = path.join(SAFETY_PROJECT_ROOT, 'data', 'v1-runs');
  const override = process.env.EDGEVIEW_V1_DATA_DIR;
  if (override && override.trim()) {
    const resolved = path.resolve(override.trim());
    // Refuse the evidence directory itself, its descendants and its ancestors:
    // all of them can redirect test artifacts into the production data tree.
    if (isTestProcess() && (isSameOrWithinPath(resolved, productionDir) || isSameOrWithinPath(productionDir, resolved))) {
      throw new Error('REFUSING TEST ACCESS TO PRODUCTION V1 EVIDENCE');
    }
    // Production overrides retain the old lazy path-resolution behavior. The
    // actual write helpers create directories only when evidence is persisted.
    return isTestProcess() ? ensureWritablePath(resolved) : resolved;
  }
  if (isTestProcess()) return ensureWritablePath(path.join(getTestStorageRoot(), 'v1-runs'));
  return path.join(PROJECT_ROOT, 'data', 'v1-runs');
}

export function getJsonLegacyPersistencePath(): string {
  if (isTestProcess()) return '';
  return path.join(PROJECT_ROOT, 'pharma_db.json');
}
