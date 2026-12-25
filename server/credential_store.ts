import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { createHash } from 'node:crypto';

const FIELD = '_edgeview_credentials';
const LEGACY_CREDENTIAL_FIELDS = ['firecrawl', 'gemini', 'tavily', 'exa', 'linkup', 'apify'].map(p => `${p}_api_key`);
export const CREDENTIAL_FIELDS = ['serper', 'nvidia', 'groq', 'hunter'].map(p => `${p}_api_key`);
const ALL_CREDENTIAL_FIELDS = [...CREDENTIAL_FIELDS, ...LEGACY_CREDENTIAL_FIELDS];
const cache = new Map<string, Record<string, string>>();
export class CredentialStorageError extends Error {
  constructor(readonly code: 'DPAPI_TIMEOUT' | 'DPAPI_UNAVAILABLE' = 'DPAPI_UNAVAILABLE', readonly stage = 'unknown') { super(`Saved credentials could not be protected or opened for this Windows user (${code}, ${stage}). Configuration was not replaced.`); }
}

function crypt(input: string, operation: 'Protect' | 'Unprotect'): string {
  if (process.platform !== 'win32' || input.length > 262144) throw new CredentialStorageError();
  // Fixed code/absolute executable; secrets travel only through redirected pipes.
  // Load the fixed framework assembly directly: Add-Type invokes PowerShell
  // module discovery, which can hang under a minimal hosted-runner environment.
  const script = `$ErrorActionPreference='Stop'; [Console]::Error.WriteLine('EV:startup'); [void][Reflection.Assembly]::Load('System.Security, Version=4.0.0.0, Culture=neutral, PublicKeyToken=b03f5f7f11d50a3a'); [Console]::Error.WriteLine('EV:assembly'); try { $b=[Convert]::FromBase64String([Console]::In.ReadLine()); [Console]::Error.WriteLine('EV:input'); $e=[Text.Encoding]::UTF8.GetBytes('EdgeView.credentials.v1'); $r=[Security.Cryptography.ProtectedData]::${operation}($b,$e,[Security.Cryptography.DataProtectionScope]::CurrentUser); [Console]::Error.WriteLine('EV:crypto'); [Console]::Out.Write([Convert]::ToBase64String($r)) } catch { exit 1 }`;
  const env: NodeJS.ProcessEnv = {};
  for (const name of ['SystemRoot', 'WINDIR', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP']) {
    if (process.env[name]) env[name] = process.env[name];
  }
  const result = spawnSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script],
    { input: `${input}\n`, encoding: 'utf8', env, windowsHide: true, timeout: 30000, maxBuffer: 1024 * 1024 });
  const output = result.stdout?.trim();
  if (result.error || result.status !== 0 || !output || !/^[A-Za-z0-9+/]+={0,2}$/.test(output)) {
    // Only fixed protocol markers may leave the captured stderr buffer. Never
    // forward PowerShell errors, input, ciphertext or arbitrary diagnostic text.
    const stages = [...(result.stderr || '').matchAll(/^EV:(startup|assembly|input|crypto)\r?$/gm)];
    throw new CredentialStorageError((result.error as NodeJS.ErrnoException)?.code === 'ETIMEDOUT' ? 'DPAPI_TIMEOUT' : 'DPAPI_UNAVAILABLE', stages.at(-1)?.[1] || 'process-start');
  }
  return output;
}

function stripLegacyCredentialFields(value: Record<string, unknown>): Record<string, unknown> {
  const result = { ...value };
  for (const key of LEGACY_CREDENTIAL_FIELDS) delete result[key];
  return result;
}

export function decodeCredentials(value: Record<string, unknown>): Record<string, unknown> {
  if (!Object.hasOwn(value, FIELD)) return stripLegacyCredentialFields(value);
  try {
    if (ALL_CREDENTIAL_FIELDS.some(key => Object.hasOwn(value, key))) throw new CredentialStorageError();
    const envelope = value[FIELD] as Record<string, unknown>;
    if (!envelope || envelope.version !== 1 || envelope.kind !== 'windows-dpapi-current-user' || typeof envelope.ciphertext !== 'string') throw new CredentialStorageError();
    const ciphertext = envelope.ciphertext;
    const digest = createHash('sha256').update(ciphertext).digest('hex');
    let secrets = cache.get(digest);
    if (!secrets) {
      const parsed = JSON.parse(Buffer.from(crypt(ciphertext, 'Unprotect'), 'base64').toString('utf8'));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new CredentialStorageError();
      const keys = Object.keys(parsed);
      if (keys.length !== CREDENTIAL_FIELDS.length && keys.length !== ALL_CREDENTIAL_FIELDS.length) throw new CredentialStorageError();
      if (!keys.every(key => ALL_CREDENTIAL_FIELDS.includes(key)) || !keys.every(key => typeof parsed[key] === 'string')) throw new CredentialStorageError();
      if (!CREDENTIAL_FIELDS.every(key => typeof parsed[key] === 'string')) throw new CredentialStorageError();
      secrets = Object.fromEntries(CREDENTIAL_FIELDS.map(key => [key, parsed[key] as string]));
      if (cache.size >= 4) cache.delete(cache.keys().next().value!);
      cache.set(digest, secrets!);
    }
    const result = { ...stripLegacyCredentialFields(value), ...secrets };
    delete result[FIELD];
    return result;
  } catch { throw new CredentialStorageError(); }
}

export function encodeCredentials(value: object): Record<string, unknown> {
  const result: Record<string, unknown> = stripLegacyCredentialFields(value as Record<string, unknown>);
  const secrets: Record<string, string> = {};
  for (const key of CREDENTIAL_FIELDS) {
    if (typeof result[key] !== 'string') throw new CredentialStorageError();
    secrets[key] = result[key] as string;
  }
  if (!Object.values(secrets).some(Boolean)) return result;
  const ciphertext = crypt(Buffer.from(JSON.stringify(secrets), 'utf8').toString('base64'), 'Protect');
  // Verify recovery before the caller promotes any file.
  const envelope = { version: 1, kind: 'windows-dpapi-current-user', ciphertext };
  const recovered = decodeCredentials({ [FIELD]: envelope });
  if (CREDENTIAL_FIELDS.some(key => recovered[key] !== secrets[key])) throw new CredentialStorageError();
  for (const key of CREDENTIAL_FIELDS) delete result[key];
  result[FIELD] = envelope;
  return result;
}
