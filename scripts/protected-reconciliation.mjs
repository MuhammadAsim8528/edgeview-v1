// Run only on a protected scratch copy. No HTTP, application DB, or raw reports.
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';

const emit = console.log;
console.log = console.warn = console.error = console.info = () => {};
net.Socket.prototype.connect = globalThis.fetch = () => { throw Error('offline'); };
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
try {
  const root = fs.realpathSync(process.env.EDGEVIEW_PROTECTED_SCRATCH);
  const relative = path.relative(process.cwd(), root);
  if (!path.isAbsolute(relative) && !relative.startsWith('..' + path.sep)) throw Error();
  const source = path.join(root, 'input.nvl');
  const scratch = fs.mkdtempSync(path.join(root, 'check-'));
  Object.assign(process.env, {
    EDGEVIEW_TEST_MODE: '1', NODE_ENV: 'test', EDGEVIEW_TEST_DB_DIR: scratch,
    EDGEVIEW_CONFIG: path.join(scratch, 'config.json'), EDGEVIEW_V1_DATA_DIR: scratch,
    EDGEVIEW_JSON_DB: path.join(scratch, 'rows.json'), EDGEVIEW_SQLITE_DB: path.join(scratch, 'db'),
  });
  const { parseFile } = await import('../server/parsers.ts');
  const { groupShipmentRows } = await import('../shared/grouping.ts');
  const { transformFullDatasetRecords, generateCsvData } = await import('../server/export_manager.ts');
  const bytes = fs.readFileSync(source);
  const before = hash(bytes);
  const start = performance.now();
  const { rows, source_manifest: manifest } = await parseFile('input.nvl', bytes);
  const parsed = performance.now();
  const groups = groupShipmentRows(rows);
  const grouped = performance.now();
  const exports = [rows, groups].map(list => {
    const projection = transformFullDatasetRecords(list);
    const columns = Object.keys(projection[0]).map(key => ({ key, header: key }));
    return { projection, csv: generateCsvData(columns, projection) };
  });
  const exported = performance.now();
  const result = spawnSync('python', ['-B', '-X', 'utf8', 'scripts/protected_reference.py', source], {
    input: JSON.stringify({ rows, groups, exports, manifest }), encoding: 'utf8', timeout: 180000,
  });
  if (result.status !== 0) throw Error();
  const counts = JSON.parse(result.stdout);
  if (!Object.values(counts).every(Number.isSafeInteger)) throw Error();
  const preserved = fs.readFileSync(path.join(scratch, 'source-datasets', before + '.dbf'));
  const intact = hash(preserved) === before && hash(fs.readFileSync(source)) === before;
  emit(JSON.stringify({ ...counts, intact, sha256: before, parse_ms: Math.round(parsed-start),
    group_ms: Math.round(grouped-parsed), export_ms: Math.round(exported-grouped),
    node_rss_mib: Math.round(process.memoryUsage().rss / 1048576) }));
  if (!intact || Object.entries(counts).some(([k,v]) => k.endsWith('_diff') && v)) process.exitCode = 1;
} catch {
  emit('FAIL protected reconciliation (details suppressed)');
  process.exitCode = 2;
}
