import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getJsonPersistencePath, getProjectRoot, getSqlitePath, getTestStorageRoot, getV1EvidencePath } from '../db_paths';
import { getConfigPath } from '../settings';

const originalCwd = process.cwd();
const original = { ...process.env };
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'edgeview-development-isolation-'));
const projectRoot = getProjectRoot();
const cases = [
  {
    key: 'EDGEVIEW_SQLITE_DB',
    production: path.join(projectRoot, 'edgeview.db'),
    refusal: 'REFUSING TEST WRITE TO PRODUCTION DATABASE',
    resolve: () => getSqlitePath(),
  },
  {
    key: 'EDGEVIEW_JSON_DB',
    production: path.join(projectRoot, 'edgeview_db.json'),
    refusal: 'REFUSING TEST WRITE TO PRODUCTION JSON PERSISTENCE',
    resolve: () => getJsonPersistencePath(),
  },
  {
    key: 'EDGEVIEW_CONFIG',
    production: path.join(projectRoot, 'config.json'),
    refusal: 'REFUSING TEST ACCESS TO PRODUCTION CREDENTIAL CONFIG',
    resolve: () => getConfigPath(),
  },
  {
    key: 'EDGEVIEW_V1_DATA_DIR',
    production: path.join(projectRoot, 'data', 'v1-runs'),
    refusal: 'REFUSING TEST ACCESS TO PRODUCTION V1 EVIDENCE',
    resolve: () => getV1EvidencePath(),
  },
] as const;

try {
  process.env.EDGEVIEW_TEST_MODE = '1';
  process.env.EDGEVIEW_TEST_DB_DIR = root;
  for (const provider of ['SERPER_API_KEY', 'HUNTER_API_KEY', 'NVIDIA_API_KEY', 'GROQ_API_KEY']) delete process.env[provider];

  // getProjectRoot() follows a fixture package.json, but credential safety must
  // always use the actual module's production root, not that fixture's root.
  for (const filename of ['config.json', 'config.prev.json']) {
    process.env.EDGEVIEW_CONFIG = path.join(projectRoot, filename);
    assert.throws(() => getConfigPath(), /REFUSING TEST ACCESS TO PRODUCTION CREDENTIAL CONFIG/, `production credential file must be refused: ${filename}`);
  }
  delete process.env.EDGEVIEW_CONFIG;

  // The implicit .test-cache itself must not be a link back into production.
  const implicitFixture = path.join(root, 'implicit-cache-fixture');
  fs.mkdirSync(implicitFixture, { recursive: true });
  const linkedCache = path.join(implicitFixture, '.test-cache');
  // Docker/source-only fixtures may not contain production data/. Create the
  // target so the implicit alias is real rather than a dangling symlink.
  fs.mkdirSync(path.join(projectRoot, 'data'), { recursive: true });
  let implicitLinkCreated = false;
  try {
    fs.symlinkSync(path.join(projectRoot, 'data'), linkedCache, process.platform === 'win32' ? 'junction' : 'dir');
    implicitLinkCreated = true;
  } catch (error: any) {
    assert.ok(['EPERM', 'EEXIST', 'ENOTSUP', 'EINVAL'].includes(error?.code), `unexpected implicit junction setup failure: ${error?.code}`);
  }
  if (implicitLinkCreated) {
    process.chdir(implicitFixture);
    delete process.env.EDGEVIEW_TEST_DB_DIR;
    assert.throws(() => getTestStorageRoot(), /REFUSING UNSAFE TEST STORAGE ROOT/, 'implicit .test-cache junction into a production descendant must be refused');
    assert.throws(() => getV1EvidencePath(), /REFUSING UNSAFE TEST STORAGE ROOT/, 'implicit evidence path must not resolve through a production descendant junction');
    process.chdir(originalCwd);
    process.env.EDGEVIEW_TEST_DB_DIR = root;
  }

  for (const item of cases) {
    const aliases = process.platform === 'win32' ? [item.production, item.production.toUpperCase()] : [item.production];
    for (const alias of aliases) {
      process.env[item.key] = alias;
      assert.throws(item.resolve, (error: any) => error?.message === item.refusal, `${item.key} must refuse production alias ${alias}`);
    }
    delete process.env[item.key];
  }

  const junctionRoot = path.join(root, 'junctions');
  fs.mkdirSync(junctionRoot, { recursive: true });
  for (const item of cases) {
    const parent = path.dirname(item.production);
    const aliasParent = path.join(junctionRoot, item.key);
    let linked = false;
    try {
      fs.symlinkSync(parent, aliasParent, process.platform === 'win32' ? 'junction' : 'dir');
      linked = true;
    } catch (error: any) {
      assert.ok(['EPERM', 'EEXIST', 'ENOTSUP', 'EINVAL'].includes(error?.code), `unexpected junction setup failure: ${error?.code}`);
    }
    if (linked) {
      process.env[item.key] = path.join(aliasParent, path.basename(item.production));
      assert.throws(item.resolve, (error: any) => error?.message === item.refusal, `${item.key} must refuse a junction alias into production`);
    }
    delete process.env[item.key];
  }

  process.env.EDGEVIEW_TEST_DB_DIR = projectRoot;
  assert.throws(() => getTestStorageRoot(), /REFUSING UNSAFE TEST STORAGE ROOT/, 'test root must not be the production project root');
  assert.throws(() => getConfigPath(), /REFUSING UNSAFE TEST STORAGE ROOT/, 'default config must not inherit the unsafe test root');
  process.env.EDGEVIEW_TEST_DB_DIR = root;

  for (const alias of [
    path.join(projectRoot, 'data', 'v1-runs', 'child'),
    path.join(projectRoot, 'data', 'v1-runs', '..synthetic-child'),
    path.join(projectRoot, 'data'),
    projectRoot,
  ]) {
    process.env.EDGEVIEW_V1_DATA_DIR = alias;
    assert.throws(() => getV1EvidencePath(), /REFUSING TEST ACCESS TO PRODUCTION V1 EVIDENCE/, `evidence ancestor/descendant must be refused: ${alias}`);
  }
  delete process.env.EDGEVIEW_V1_DATA_DIR;

  const sqlite = getSqlitePath();
  const json = getJsonPersistencePath();
  const config = getConfigPath();
  const evidence = getV1EvidencePath();
  for (const isolated of [sqlite, json, config, evidence]) {
    assert.ok(isolated.startsWith(root + path.sep), `default test path must be isolated: ${isolated}`);
  }
  assert.notEqual(path.resolve(sqlite), path.join(projectRoot, 'edgeview.db'));
  assert.notEqual(path.resolve(json), path.join(projectRoot, 'edgeview_db.json'));
  assert.notEqual(path.resolve(config), path.join(projectRoot, 'config.json'));
  assert.notEqual(path.resolve(evidence), path.join(projectRoot, 'data', 'v1-runs'));
  console.log('PASS development/test storage, credentials and V1 evidence refuse exact, case and junction aliases into production');
} finally {
  for (const key of Object.keys(process.env)) {
    if (!(key in original)) delete process.env[key];
  }
  Object.assign(process.env, original);
  process.chdir(originalCwd);
  fs.rmSync(root, { recursive: true, force: true });
}

const manifest = JSON.parse(fs.readFileSync('package.json', 'utf8'));
assert.ok(manifest.scripts['test:v1'].includes('server/tests/development_isolation.test.ts'), 'development isolation regression must be in test:v1');
