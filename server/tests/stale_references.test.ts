import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { getStatsAndProjection } from '../job_manager';

const root = process.cwd();
const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');
const staleProvider = /gemini|firecrawl|tavily|apify|linkup|\bexa\b/i;

const envExample = read('.env.example');
assert.deepEqual(
  [...envExample.matchAll(/^([A-Z][A-Z0-9_]+)=/gm)].map(match => match[1]).sort(),
  ['GROQ_API_KEY', 'HUNTER_API_KEY', 'NVIDIA_API_KEY', 'SERPER_API_KEY'],
  '.env.example must expose only active V1 configuration and provider keys'
);
for (const stale of ['hermes_', 'whatsapp_', 'gemini', 'firecrawl', 'tavily', 'apify', 'linkup', 'exa']) {
  assert.equal(envExample.toLowerCase().includes(stale), false, `.env.example must not advertise ${stale}`);
}

const metadata = JSON.parse(read('metadata.json'));
assert.equal(metadata.name, 'EdgeView V1');
assert.doesNotMatch(metadata.description, staleProvider);
assert.deepEqual(metadata.majorCapabilities, []);

const engineSource = read('server/v1_engine.ts');
assert.equal(staleProvider.test(engineSource), false, 'v1_engine must not retain retired provider references');
assert.ok(engineSource.includes("primary: 'NVIDIA' | 'GROQ'"));

const jobManagerSource = read('server/job_manager.ts');
assert.equal(staleProvider.test(jobManagerSource), false, 'job_manager must not retain retired provider labels');
assert.equal(read('server.ts').includes('remain recoverable'), false, 'server.ts must describe current credential stripping');
assert.equal(staleProvider.test(read('server/tests/v1_quality_regression.test.ts')), false, 'quality regression fixtures must use active provider labels');

const zeroStats = getStatsAndProjection({ company_states: {} } as any, 10);
assert.deepEqual(Object.keys(zeroStats).sort(), [
  'averageDurationMs', 'averageGroq', 'averageNvidia', 'averageSerper',
  'projectedDurationMs', 'projectedGroq', 'projectedNvidia', 'projectedSerper',
]);
assert.ok(Object.values(zeroStats).every(value => value === 0));
const populatedStats = getStatsAndProjection({
  company_states: { first: { status: 'completed', resourceUsage: { serper: 2, nvidia: 4, groq: 0 }, durationMs: 100 } },
} as any, 5);
assert.deepEqual(Object.keys(populatedStats).sort(), Object.keys(zeroStats).sort(), 'zero and populated stats must expose the same keys');
console.log('PASS active stale-reference cleanup: env, metadata, provider types/labels, zero-count stats shape');
