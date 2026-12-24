import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { CREDENTIAL_FIELDS, CredentialStorageError, decodeCredentials, encodeCredentials } from '../credential_store';

const REMOVED_PROVIDER_FIELDS = ['firecrawl', 'gemini', 'tavily', 'exa', 'linkup', 'apify'].map(p => `${p}_api_key`);
const fixture = Object.fromEntries(CREDENTIAL_FIELDS.map((key, index) => [key, `synthetic-only-${index}-never-a-real-key`]));
const removedFixture = Object.fromEntries(REMOVED_PROVIDER_FIELDS.map((key, index) => [key, `synthetic-removed-${index}-never-a-real-key`]));
const legacy = { ...fixture, serper_enabled: false, nvidia_model: 'example/model' };
assert.deepEqual(decodeCredentials(legacy), legacy, 'legacy reads remain non-mutating');
const plaintextMigration = decodeCredentials({ ...fixture, ...removedFixture, serper_enabled: false, nvidia_model: 'example/model' });
assert.deepEqual(plaintextMigration, legacy, 'old plaintext config removes retired provider secrets without losing active ones');
if (process.platform === 'win32') {
  const protectPayload = (payload: object): string => {
    const script = `$ErrorActionPreference='Stop'; [Console]::Error.WriteLine('EV:startup'); [void][Reflection.Assembly]::Load('System.Security, Version=4.0.0.0, Culture=neutral, PublicKeyToken=b03f5f7f11d50a3a'); [Console]::Error.WriteLine('EV:assembly'); try { $b=[Convert]::FromBase64String([Console]::In.ReadLine()); [Console]::Error.WriteLine('EV:input'); $e=[Text.Encoding]::UTF8.GetBytes('EdgeView.credentials.v1'); $r=[Security.Cryptography.ProtectedData]::Protect($b,$e,[Security.Cryptography.DataProtectionScope]::CurrentUser); [Console]::Error.WriteLine('EV:crypto'); [Console]::Out.Write([Convert]::ToBase64String($r)) } catch { exit 1 }`;
    const result = spawnSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script],
      { input: `${Buffer.from(JSON.stringify(payload), 'utf8').toString('base64')}\n`, encoding: 'utf8', windowsHide: true, timeout: 30000, maxBuffer: 1024 * 1024 });
    assert.equal(result.error, undefined);
    assert.equal(result.status, 0);
    const output = result.stdout.trim();
    assert.match(output, /^[A-Za-z0-9+/]+={0,2}$/);
    return output;
  };
  const encoded = encodeCredentials({ ...legacy, ...removedFixture });
  const disk = JSON.stringify(encoded);
  for (const secret of [...Object.values(fixture), ...Object.values(removedFixture)]) assert.equal(disk.includes(secret), false);
  for (const field of [...CREDENTIAL_FIELDS, ...REMOVED_PROVIDER_FIELDS]) assert.equal(Object.hasOwn(encoded, field), false);
  assert.deepEqual(decodeCredentials(encoded), legacy);
  assert.deepEqual(decodeCredentials(encoded), legacy, 'cached reads preserve all values');
  assert.throws(() => decodeCredentials({ ...encoded, serper_api_key: 'mixed-plaintext' }), CredentialStorageError);
  assert.throws(() => decodeCredentials({ ...encoded, gemini_api_key: 'mixed-legacy-plaintext' }), CredentialStorageError);
  const corrupt = structuredClone(encoded);
  (corrupt._edgeview_credentials as Record<string, unknown>).ciphertext = 'AAAA';
  assert.throws(() => decodeCredentials(corrupt), CredentialStorageError);
  const oldEnvelope = { version: 1, kind: 'windows-dpapi-current-user', ciphertext: protectPayload({ ...fixture, ...removedFixture }) };
  const decodedOld = decodeCredentials({ _edgeview_credentials: oldEnvelope, serper_enabled: false, nvidia_model: 'example/model' });
  assert.deepEqual(decodedOld, legacy, 'old DPAPI envelope preserves active provider keys and redacts retired ones');
  const migratedEnvelope = encodeCredentials(decodedOld);
  assert.equal(JSON.stringify(migratedEnvelope).includes(removedFixture.gemini_api_key), false);
  assert.deepEqual(decodeCredentials(migratedEnvelope), legacy, 'old envelope migrates forward to current credential fields');
  assert.throws(() => decodeCredentials({ _edgeview_credentials: { ...oldEnvelope, ciphertext: protectPayload({ ...fixture, ...removedFixture, unknown_api_key: 'bad' }) } }), CredentialStorageError);
  assert.throws(() => decodeCredentials({ _edgeview_credentials: { ...oldEnvelope, ciphertext: protectPayload({ ...fixture, gemini_api_key: 'partial-legacy-envelope' }) } }), CredentialStorageError);
  assert.throws(() => decodeCredentials({ _edgeview_credentials: { ...oldEnvelope, ciphertext: protectPayload({ serper_api_key: 'missing-active-fields' }) } }), CredentialStorageError);
}
for (const envelope of [null, {}, { version: 2 }, { version: 1, kind: 'plaintext', ciphertext: 'AAAA' }]) {
  assert.throws(() => decodeCredentials({ _edgeview_credentials: envelope, ...fixture }), CredentialStorageError);
}
const empty = Object.fromEntries(CREDENTIAL_FIELDS.map(key => [key, '']));
assert.deepEqual(encodeCredentials(empty), empty, 'explicit empty values stay empty');
const retiredOnly = { ...Object.fromEntries(CREDENTIAL_FIELDS.map(key => [key, ''])), ...removedFixture, serper_enabled: false };
assert.deepEqual(encodeCredentials(retiredOnly), { ...empty, serper_enabled: false }, 'retired-only plaintext secrets are discarded, not persisted');
console.log('Credential storage: synthetic DPAPI round-trip, legacy envelope migration, plaintext exclusion, malformed envelope and compatibility checks passed.');
