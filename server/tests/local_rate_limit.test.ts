import assert from 'node:assert/strict';
import fs from 'node:fs';
import express from 'express';
import { consumeLocalRateWindow, localRateLimitMiddleware } from '../local_rate_limit';
import { settingsRouter } from '../routes/settings';
import { unusedTestPort } from '../../scripts/test-server-port.mjs';

const windows = new Map();
assert.equal(consumeLocalRateWindow(windows, 'local-reads', 600, 1000).allowed, true);
for (let request = 1; request < 600; request++) assert.equal(consumeLocalRateWindow(windows, 'local-reads', 600, 1001).allowed, true);
assert.equal(windows.get('local-reads').count, 600);
assert.deepEqual(consumeLocalRateWindow(windows, 'local-reads', 600, 1002), { allowed: false, retryAfter: 60 });
assert.equal(consumeLocalRateWindow(windows, 'local-reads', 600, 61002).allowed, true, 'window resets after a minute');
assert.equal(windows.get('local-reads').count, 1);
assert.equal(windows.size, 1, 'request paths cannot create unbounded buckets');
const source = fs.readFileSync('server.ts', 'utf8');
assert.ok(source.includes("['GET', 'HEAD'].includes(req.method) ? 'local-reads'") || source.includes('localRateLimitMiddleware'), 'file-backed GET/HEAD routes must use the shared read limiter');
assert.ok(source.includes('app.use(localRateLimitMiddleware())'), 'compiled server must mount the tested shared middleware');
for (const alias of ['/api/ai/models', '/API/AI/MODELS', '/api/ai/models/']) {
  const app = express();
  app.use(localRateLimitMiddleware());
  app.use(settingsRouter);
  const port = await unusedTestPort();
  const server = app.listen(port, '127.0.0.1');
  try {
    for (let attempt = 0; attempt < 12; attempt++) assert.equal((await fetch(`http://127.0.0.1:${port}${alias}?provider=unsupported`)).status, 400);
    const response = await fetch(`http://127.0.0.1:${port}${alias}?provider=unsupported`);
    assert.equal(response.status, 429, `model-discovery route alias must share its small budget: ${alias}`);
  } finally { await new Promise(resolve => server.close(resolve)); }
}
console.log('PASS canonical, uppercase and trailing-slash model-discovery routes share the 12/minute budget');
