import express from 'express';
import path from 'path';
import fs from 'fs';
import compression from 'compression';
import { createServer as createViteServer } from 'vite';
import { db } from './server/db';
import { countriesRouter } from './server/routes/countries';
import { statsRouter } from './server/stats_router';
import { uploadRouter } from './server/routes/upload';
import { systemRouter } from './server/routes/system';
import { enrichRouter } from './server/routes/enrich';
import { reportsRouter } from './server/routes/reports';
import { healthRouter } from './server/routes/health';
import { filesRouter } from './server/routes/files';
import { companiesRouter } from './server/routes/companies';
import { settingsRouter } from './server/routes/settings';
import { researchRouter } from './server/routes/research';
import { runtimeRouter } from './server/routes/runtime';
import { exportRouter } from './server/routes/exports';
import {
  isTestRecord,
  loadAllFilesFromDb,
  persistenceDatabaseExists,
} from './server/sqlite_persistence';
import { getConfigPath, protectStoredCredentialsAtStartup } from './server/settings';
import { stopJobsForShutdown } from './server/job_manager';
import { installRuntimeLogging } from './server/runtime_log';
import { installFatalErrorHandlers } from './server/fatal_errors';
import { getBackendLockPath, getProjectRoot, getSqlitePath, isTestProcess } from './server/db_paths';
import { createShutdownController } from './server/shutdown';
import { flushInitializedDatabase, getOperationalDatabaseStatus } from './server/sqlite';
import { requiresOperationalDatabase } from './server/storage_mutation_guard';
import { API_VERSION, PORT, useViteDevServer } from './server/runtime_context';

const app = express();
let closing = false;
if (!isTestProcess()) installRuntimeLogging(getProjectRoot());
if (!isTestProcess()) installFatalErrorHandlers();

// EdgeView is a local-first application. Refuse DNS-rebinding and cross-origin
// browser requests even if a future launcher accidentally changes networking.
app.disable('x-powered-by');
app.set('trust proxy', false);
app.use((req, res, next) => {
  const host = String(req.headers.host || '').toLowerCase();
  const origin = String(req.headers.origin || '').toLowerCase();
  const allowedHosts = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`, `[::1]:${PORT}`]);
  const allowedOrigins = new Set([`http://127.0.0.1:${PORT}`, `http://localhost:${PORT}`, `http://[::1]:${PORT}`]);
  if (host && !allowedHosts.has(host)) return res.status(403).json({ error: 'Local EdgeView host required.' });
  if (origin && !allowedOrigins.has(origin)) return res.status(403).json({ error: 'Cross-origin requests are not allowed.' });
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (closing) return res.status(503).json({ success: false, code: 'SHUTTING_DOWN', message: 'EdgeView is shutting down.' });
  res.setHeader('Content-Security-Policy', useViteDevServer
    ? "default-src 'self'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self' ws://127.0.0.1:* ws://localhost:*; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
    : "default-src 'self'; img-src 'self' data: https:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
  next();
});

const mutationWindows = new Map<string, { startedAt: number; count: number }>();
app.use((req, res, next) => {
  const modelDiscovery = req.path === '/api/ai/models';
  if (!modelDiscovery && !['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
  // Fixed bucket names avoid unbounded map growth from attacker-chosen paths.
  // Apply to upload aliases outside /api as well as API mutations.
  const key = modelDiscovery ? 'model-discovery' : 'local-mutations';
  const limit = modelDiscovery ? 12 : 120;
  const now = Date.now();
  const entry = mutationWindows.get(key);
  if (!entry || now - entry.startedAt >= 60_000) {
    mutationWindows.set(key, { startedAt: now, count: 1 });
    return next();
  }
  entry.count += 1;
  if (entry.count > limit) {
    res.setHeader('Retry-After', String(Math.max(1, Math.ceil((60_000 - (now - entry.startedAt)) / 1000))));
    return res.status(429).json({ success: false, code: 'LOCAL_RATE_LIMITED', message: 'Too many local requests. Try again in a moment.', recoverable: true });
  }
  next();
});

// Enable Gzip compression for fast API responses
app.use(compression());

// Configure JSON body parser and file uploads
app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ extended: true, limit: '5mb' }));

app.use('/api', (req, res, next) => {
  const requestId = `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const startedAt = Date.now();
  res.setHeader('X-Request-Id', requestId);
  res.on('finish', () => {
    console.log(JSON.stringify({
      event: 'api_request',
      request_id: requestId,
      method: req.method,
      route: req.path,
      status: res.statusCode,
      duration_ms: Date.now() - startedAt,
    }));
  });
  next();
});

// Temp storage for uploads
app.use((req, res, next) => {
  if (requiresOperationalDatabase(req.method, req.path) && getOperationalDatabaseStatus().status !== 'ok') {
    return res.status(503).json({
      success: false, code: 'OPERATIONAL_DATABASE_UNAVAILABLE',
      message: 'Operational storage is unavailable; data-changing research actions are paused.',
      recoverable: true,
      remediation: 'Review System Health, stop EdgeView, restore a verified backup if needed, then restart. Existing files and evidence are retained.',
    });
  }
  next();
});

const uploadDir = path.join(process.cwd(), 'uploads');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

// ==========================================
// REST API ROUTES (EDGEVIEW V1)
// ==========================================

// Force JSON Content-Type on all API and Upload endpoints
app.use(['/api', '/upload', '/files'], (req, res, next) => {
  res.setHeader('Content-Type', 'application/json');
  next();
});

// Health Router
app.use(healthRouter);

// Stats Router
app.use('/api/stats', statsRouter);

// System Router (logs, immutability guards)
app.use('/api/logs', systemRouter);

// Reports Router
app.use('/api/reports', reportsRouter);

// Countries Router
app.use('/api/countries', countriesRouter);

// Enrichment Router
app.use('/api/enrich', enrichRouter);

// Upload Router (Handles /api/files/upload, /api/upload, /upload, /files/upload)
app.use(['/api/upload', '/api/files/upload', '/upload', '/files/upload'], uploadRouter);

// Files and sample-data Router
app.use(filesRouter);

// Companies Router
app.use(companiesRouter);

// Settings and AI provider Router
app.use(settingsRouter);

// V1 runs and research jobs Router
app.use(researchRouter);

// Runtime, system and diagnostics Router
app.use(runtimeRouter);

// Export Router
app.use(exportRouter);

// 6. Country Dashboard API Routes
// Countries routes extracted to server/routes/countries.ts
// Catch-all for API endpoints to prevent falling through to Vite HTML fallback
// Catch-all for API endpoints to prevent falling through to Vite HTML fallback
app.all(['/api/*', '/api', '/upload*', '/files*'], (req, res) => {
  res.setHeader('Content-Type', 'application/json');
  return res.status(404).json({
    success: false,
    error: `API route not found: ${req.method} ${req.originalUrl}`,
    code: 'ROUTE_NOT_FOUND',
  });
});

// Express Error Handler for API routes (always returns JSON, never HTML)
const globalErrorHandler: express.ErrorRequestHandler = (err, req, res, next) => {
  console.error('Express server error handler caught exception:', err);
  res.setHeader('Content-Type', 'application/json');
  const status = err.status || err.statusCode || (res.statusCode >= 400 ? res.statusCode : 500);
  const disclose = status < 500 || process.env.NODE_ENV === 'development';
  return res.status(status).json({
    success: false,
    error: disclose ? (err?.message || 'Request failed') : 'Internal Server Error',
    code: disclose ? (err?.code || 'REQUEST_ERROR') : 'INTERNAL_ERROR',
    details: disclose ? err?.details : undefined,
  });
};

app.use(globalErrorHandler);

// ==========================================
// VITE MIDDLEWARE & SERVER STARTUP
// ==========================================
async function startServer() {
  let lockHandle: number | null = null;
  let httpServer: ReturnType<typeof app.listen> | undefined;
  let closeFrontend: (() => Promise<void>) | undefined;
  const shutdown = createShutdownController({
    stopIntake: () => { closing = true; },
    drain: async () => {
      const httpDrain = httpServer ? new Promise<void>(resolve => httpServer!.close(() => resolve())) : Promise.resolve();
      await Promise.all([httpDrain, stopJobsForShutdown()]);
    },
    flush: async () => { await flushInitializedDatabase(); await closeFrontend?.(); },
    report: message => console.warn(message),
    finish: code => process.exit(code),
  });
  process.once('SIGINT', () => { void shutdown(); });
  process.once('SIGTERM', () => { void shutdown(); });
  if (!isTestProcess()) {
    const lockPath = getBackendLockPath();
    if (fs.existsSync(lockPath)) {
      let ownerPid = 0;
      try { ownerPid = Number(fs.readFileSync(lockPath, 'utf8').trim()); } catch (_) {}
      let ownerAlive = false;
      if (ownerPid > 0) {
        try { process.kill(ownerPid, 0); ownerAlive = true; } catch (_) {}
      }
      if (!ownerAlive) {
        try { fs.unlinkSync(lockPath); } catch (_) {}
      }
    }
    try {
      lockHandle = fs.openSync(lockPath, 'wx');
      fs.writeFileSync(lockHandle, String(process.pid));
      const releaseLock = () => {
        if (lockHandle !== null) {
          try { fs.closeSync(lockHandle); } catch (_) {}
          lockHandle = null;
          try { fs.unlinkSync(lockPath); } catch (_) {}
        }
      };
      process.once('exit', releaseLock);
    } catch (error: any) {
      let owner = 'unknown';
      try { owner = fs.readFileSync(lockPath, 'utf8').trim() || owner; } catch (_) {}
      throw new Error(`Another EdgeView backend owns the authoritative database (PID ${owner}). Lock: ${lockPath}`, { cause: error });
    }
  }

  // Credential failure must abort startup, not skip hydration and serve an
  // apparently empty installation through the persistence recovery catch.
  protectStoredCredentialsAtStartup();
  try {
    let loadedFiles: Awaited<ReturnType<typeof loadAllFilesFromDb>> = [];
    try {
      loadedFiles = await loadAllFilesFromDb();
    } catch (dbErr) {
      // Preserve the read failure for health and uploads, but do not skip
      // unrelated operational contact/job recovery on the same installation.
      console.error('Failed to initialize dataset persistence on startup:', dbErr);
    }
    const persistedIds = new Set(loadedFiles.map((f) => f.id));
    const firstBoot = !persistenceDatabaseExists();

    for (const file of loadedFiles) {
      db.files.set(file.id, file);
    }

    if (loadedFiles && loadedFiles.length > 0) {
      console.log(`Loaded ${loadedFiles.length} persisted files from SQLite database.`);
    } else if (firstBoot) {
      // Genuine first-ever boot. Seeded sample files stay in-memory ONLY for
      // the demo; they are never persisted into production persistence, so no
      // automatic fake/sample data can enter the production database.
      console.log('First boot detected. Keeping seeded sample files in-memory only (not persisted to production).');
    } else {
      // The persistence DB exists but has no files: the user deleted them all.
      // Do NOT re-create deleted sample files (neither on disk nor in memory).
      console.log('No persisted files found and persistence DB exists. Skipping sample re-seed to avoid resurrecting deleted files.');
    }

    // Reconcile in-memory seed samples against what is actually persisted.
    // Sample files the user deleted must NOT reappear in memory on restart.
    // Only run when a persistence DB already exists (not the first boot above).
    if (!firstBoot) {
      for (const [id, file] of Array.from(db.files.entries())) {
        if (isTestRecord(id, file.name) && !persistedIds.has(id)) {
          db.files.delete(id);
        }
      }
    }

    db.syncCompaniesFromFiles();
    db.pruneOrphanedContacts();

    // Reset any interrupted jobs to PAUSED on server restart
    try {
      const { initializeJobsState, hydrateV1ContactEnrichment } = await import('./server/job_manager');
      const hydrated = await hydrateV1ContactEnrichment();
      if (hydrated > 0) console.log(`Hydrated ${hydrated} V1 contact enrichment overlays.`);
      await initializeJobsState();
    } catch (jobInitErr: any) {
      console.error('Failed to initialize jobs/counters state on startup:', jobInitErr.message);
    }
  } catch (dbErr) {
    console.error('Failed to initialize SQLite persistence on startup:', dbErr);
    // loadAllFilesFromDb records PERSISTENCE_READ_FAILED for health reporting;
    // operational SQL failures already have their own degraded status.
  }

  // Handle unmapped API routes with JSON 404 so they don't fall through to SPA HTML
  app.all('/api/*', (req, res) => {
    res.status(404).json({ success: false, error: `API endpoint not found: ${req.method} ${req.path}` });
  });

  // Frontend middleware must NEVER take the whole server offline: if Vite (dev)
  // or the static build cannot be initialized, the API surface (including
  // /api/health) still starts and keeps running.
  try {
    if (useViteDevServer) {
      const vite = await createViteServer({
        root: getProjectRoot(),
        configFile: path.join(getProjectRoot(), 'vite.config.ts'),
        server: { middlewareMode: true },
        appType: 'spa',
      });
      app.use(vite.middlewares);
      closeFrontend = () => vite.close();
    } else {
      const distPath = path.join(getProjectRoot(), 'dist');
      app.use(express.static(distPath));
      app.get('*', (req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  } catch (frontendErr) {
    console.error('Failed to initialize frontend middleware; continuing in API-only mode.', frontendErr);
  }

  // Re-attach error handler after Vite/Static middleware to catch any late exceptions
  app.use(globalErrorHandler);

  const configuredHost = String(process.env.HOST || '127.0.0.1').trim();
  if (configuredHost !== '127.0.0.1' && configuredHost !== 'localhost' && configuredHost !== '::1') {
    throw new Error(`EdgeView production must bind to loopback, not HOST=${configuredHost || '(empty)'}. Set HOST=127.0.0.1.`);
  }
  const HOST = configuredHost;
  const server = app.listen(PORT, HOST, () => {
    console.log(`Pharma AI EdgeView backend listening on http://${HOST}:${PORT}`);
    console.log(JSON.stringify({
      event: 'startup_contract', pid: process.pid, projectRoot: getProjectRoot(),
      configPath: getConfigPath(), databasePath: getSqlitePath(),
      apiUrl: `http://${HOST}:${PORT}`, apiVersion: API_VERSION,
    }));
  });
  httpServer = server;
  server.on('error', (err: any) => {
    if (err?.code === 'EADDRINUSE') {
      console.error(`EdgeView failed to bind port ${PORT}: port already in use. Stop the existing instance first.`);
    } else {
      console.error('EdgeView server listen error:', err);
    }
    process.exitCode = 1;
  });
}

startServer();
