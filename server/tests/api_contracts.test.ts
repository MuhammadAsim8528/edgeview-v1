import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import { publicV1Settings } from '../routes/settings';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'edgeview-settings-contract-'));
const configPath = path.join(root, 'config.json');
const fullSettings = {
  serper_api_key: 'synthetic-serper-secret',
  hunter_api_key: 'synthetic-hunter-secret',
  nvidia_api_key: 'synthetic-nvidia-secret',
  groq_api_key: 'synthetic-groq-secret',
  serper_enabled: true,
  hunter_enabled: false,
  nvidia_enabled: true,
  groq_enabled: false,
  nvidia_model: 'synthetic-nvidia-model',
  nvidia_fallback_model: 'synthetic-nvidia-fallback',
  nvidia_base_url: 'https://synthetic-provider.invalid/v1',
  nvidia_reasoning_mode: 'THINKING',
  nvidia_temperature: 0.25,
  nvidia_max_tokens: 2048,
  groq_model: 'synthetic-groq-model',
  groq_fallback_model: 'synthetic-groq-fallback',
  groq_temperature: 0.5,
  groq_max_tokens: 4096,
  primary_ai_provider: 'NVIDIA',
  api_timeout_seconds: 45,
};
const expectedFields = [
  'serper_api_key', 'hunter_api_key', 'nvidia_api_key', 'groq_api_key',
  'serper_enabled', 'hunter_enabled', 'nvidia_enabled', 'groq_enabled',
  'nvidia_model', 'nvidia_fallback_model', 'nvidia_base_url', 'nvidia_reasoning_mode',
  'nvidia_temperature', 'nvidia_max_tokens', 'groq_model', 'groq_fallback_model',
  'groq_temperature', 'groq_max_tokens', 'primary_ai_provider', 'api_timeout_seconds',
  'has_serper_key', 'has_hunter_key', 'has_nvidia_key', 'has_groq_key', 'has_ai_key',
].sort();

function assertPublicShape(projected: any) {
  assert.deepEqual(Object.keys(projected).sort(), expectedFields, 'public settings DTO must have the complete stable response shape');
  for (const provider of ['serper', 'hunter', 'nvidia', 'groq']) {
    assert.equal(projected[`${provider}_api_key`], '', `${provider} key must always be blank`);
    assert.equal(typeof projected[`has_${provider}_key`], 'boolean');
  }
}

try {
  process.env.EDGEVIEW_CONFIG = configPath;
  process.env.EDGEVIEW_TEST_MODE = '1';
  process.env.EDGEVIEW_TEST_DB_DIR = root;

  fs.writeFileSync(configPath, JSON.stringify(fullSettings), 'utf8');
  const { getAppSettings } = await import('../settings');
  const projected = publicV1Settings(getAppSettings());
  assertPublicShape(projected);
  const serialized = JSON.stringify(projected);
  for (const secret of ['synthetic-serper-secret', 'synthetic-hunter-secret', 'synthetic-nvidia-secret', 'synthetic-groq-secret']) {
    assert.equal(serialized.includes(secret), false, 'public settings must never expose credentials');
  }
  for (const provider of ['serper', 'hunter', 'nvidia', 'groq']) assert.equal(projected[`has_${provider}_key`], true);
  assert.equal(projected.has_ai_key, true);
  assert.equal(projected.hunter_enabled, false);
  assert.equal(projected.groq_enabled, false);
  for (const field of [
    'nvidia_model', 'nvidia_fallback_model', 'nvidia_base_url', 'nvidia_reasoning_mode',
    'nvidia_temperature', 'nvidia_max_tokens', 'groq_model', 'groq_fallback_model',
    'groq_temperature', 'groq_max_tokens', 'primary_ai_provider', 'api_timeout_seconds',
  ]) assert.deepEqual(projected[field], fullSettings[field], `public metadata must match ${field}`);

  fs.writeFileSync(configPath, JSON.stringify({
    serper_api_key: '   ', hunter_api_key: '', nvidia_api_key: '\t', groq_api_key: 'synthetic-groq-only',
    serper_enabled: true, hunter_enabled: true, nvidia_enabled: true, groq_enabled: true,
    primary_ai_provider: 'GROQ',
  }), 'utf8');

  const groqOnly = publicV1Settings(getAppSettings());
  assertPublicShape(groqOnly);
  assert.equal(groqOnly.has_serper_key, false, 'whitespace Serper key is not configured');
  assert.equal(groqOnly.has_hunter_key, false, 'empty Hunter key is not configured');
  assert.equal(groqOnly.has_nvidia_key, false, 'whitespace NVIDIA key is not configured');
  assert.equal(groqOnly.has_groq_key, true);
  assert.equal(groqOnly.has_ai_key, true, 'Groq alone satisfies AI configuration');
  assert.equal(groqOnly.primary_ai_provider, 'GROQ');
  assert.equal(JSON.stringify(groqOnly).includes('synthetic-groq-only'), false);

  fs.writeFileSync(configPath, JSON.stringify({
    serper_api_key: '', hunter_api_key: '', nvidia_api_key: '', groq_api_key: '',
    primary_ai_provider: 'NVIDIA',
  }), 'utf8');

  const empty = publicV1Settings(getAppSettings());
  assertPublicShape(empty);
  for (const provider of ['serper', 'hunter', 'nvidia', 'groq']) assert.equal(empty[`has_${provider}_key`], false);
  assert.equal(empty.has_ai_key, false);

  fs.writeFileSync(configPath, JSON.stringify(fullSettings), 'utf8');

  const { settingsRouter } = await import('../routes/settings');
  const app = express();
  app.use(settingsRouter);
  const server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const response = await fetch(`http://127.0.0.1:${address.port}/api/settings`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type') || '', /application\/json/);
    const body = await response.json();
    assertPublicShape(body);
    assert.equal(body.nvidia_fallback_model, 'synthetic-nvidia-fallback');
    assert.equal(body.groq_fallback_model, 'synthetic-groq-fallback');
    assert.equal(body.api_timeout_seconds, 45);
    for (const secret of ['synthetic-serper-secret', 'synthetic-hunter-secret', 'synthetic-nvidia-secret', 'synthetic-groq-secret']) {
      assert.equal(JSON.stringify(body).includes(secret), false, 'HTTP JSON must not serialize credentials');
    }
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }

  const settingsSource = fs.readFileSync('src/components/SettingsTabV1.tsx', 'utf8');
  assert.match(settingsSource, /safeFetchJson<PublicV1Settings>\('\/api\/settings'\)/, 'frontend GET consumption must use the shared DTO');
  console.log('PASS settings API contract: HTTP JSON shape, complete metadata, frontend typing and credential boundaries');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

const packageManifest = JSON.parse(fs.readFileSync('package.json', 'utf8'));
assert.ok(packageManifest.scripts['test:v1'].includes('server/tests/api_contracts.test.ts'), 'API contract test must be part of the standard V1 gate');
console.log('PASS API contract source and standard-gate wiring');
