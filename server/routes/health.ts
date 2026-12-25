import { Router } from 'express';
import { db } from '../db';
import {
  checkPersistenceHealth,
  getPersistenceReadError,
  persistenceDatabaseExists,
} from '../sqlite_persistence';
import { getAppSettings } from '../settings';
import { getV1EngineDiagnostics } from '../v1_engine';
import { getOperationalDatabaseStatus } from '../sqlite';
import { getProjectRoot } from '../db_paths';
import { API_VERSION, PORT, runningBuild, sampleResources, useViteDevServer } from '../runtime_context';

export const healthRouter = Router();

// Health Check — reports application/database/provider status without any
// secret material and WITHOUT network calls, so it stays healthy (HTTP 200)
// even when every provider is down or a provider circuit has tripped.
healthRouter.get('/api/health', async (req, res) => {
  if (persistenceDatabaseExists()) await checkPersistenceHealth();
  const database: any = { status: 'ok', files: 0, persistence: false };
  try {
    database.files = db.files.size;
    database.persistence = persistenceDatabaseExists();
  } catch (err: any) {
    database.status = 'degraded';
    database.message = err?.message || 'Database status check failed';
  }
  database.operational = getOperationalDatabaseStatus();
  const persistenceReadError = getPersistenceReadError();
  if (persistenceReadError) {
    database.status = 'degraded';
    database.persistence_error = { code: persistenceReadError.code, message: 'Existing dataset persistence could not be read safely. Uploads are blocked; preserve it and restore a verified backup.' };
  }
  if (database.operational.status !== 'ok') database.status = 'degraded';

  let settings: ReturnType<typeof getAppSettings>;
  try {
    settings = getAppSettings();
  } catch (err: any) {
    console.error('Failed to read app settings for /api/health:', err);
    settings = { nvidia_api_key: '', groq_api_key: '', serper_api_key: '', hunter_api_key: '', nvidia_model: '', nvidia_temperature: 0.7, nvidia_max_tokens: 1024, nvidia_fallback_model: '', nvidia_base_url: '', nvidia_reasoning_mode: 'INSTRUCT', groq_model: '', groq_temperature: 0.7, groq_max_tokens: 1024, groq_fallback_model: '', primary_ai_provider: 'NVIDIA', api_timeout_seconds: 30, serper_enabled: true, nvidia_enabled: true, groq_enabled: true, hunter_enabled: true } as ReturnType<typeof getAppSettings>;
  }

  const providerStatus = (configured: boolean, enabled = true) => ({
    configured,
    enabled,
    // This endpoint deliberately makes no network calls. A configured key is
    // not proof of authentication, quota, or reachability.
    reachable: null,
    status: !enabled ? 'disabled' : !configured ? 'not_configured' : 'configured_unverified',
  });

  res.json({
    status: 'ok',
    api_version: API_VERSION,
    timestamp: new Date().toISOString(),
    uptime_seconds: Math.round(process.uptime()),
    resources: sampleResources(),
    memory: (() => {
      const usage = process.memoryUsage();
      const mb = (bytes: number) => Math.round(bytes / 1024 / 1024 * 10) / 10;
      return { rss_mb: mb(usage.rss), heap_used_mb: mb(usage.heapUsed), heap_total_mb: mb(usage.heapTotal), external_mb: mb(usage.external), array_buffers_mb: mb(usage.arrayBuffers) };
    })(),
    v1_engine: getV1EngineDiagnostics(),
    app: {
      status: 'ok',
      name: 'edgeview',
      build: runningBuild,
      pid: process.pid,
      project_root: getProjectRoot(),
      node: process.version,
      port: PORT,
      env: process.env.NODE_ENV || 'development',
      runtime_mode: useViteDevServer ? 'development' : 'production',
    },
    database,
    providers: {
      nvidia: providerStatus(Boolean(settings.nvidia_api_key?.trim()), settings.nvidia_enabled),
      groq: providerStatus(Boolean(settings.groq_api_key?.trim()), settings.groq_enabled),
      serper: providerStatus(Boolean(settings.serper_api_key?.trim()), settings.serper_enabled),
      hunter: providerStatus(Boolean(settings.hunter_api_key?.trim()), settings.hunter_enabled),
    },
  });
});
