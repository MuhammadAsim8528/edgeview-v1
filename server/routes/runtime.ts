import { Router } from 'express';
import { db } from '../db';
import {
  getAppSettings,
  testGroqKey,
  testHunterKey,
  testNvidiaKey,
  testSerperKey,
} from '../settings';
import { getV1ProviderMetrics, getV1Run, listV1RunSummaries } from '../v1_engine';
import { projectV1ProviderUsage } from '../../shared/provider_telemetry';
import { readRuntimeLogs } from '../runtime_log';
import { getSafeContentDisposition } from '../utils/header_encoder';
import { buildV1Capabilities, buildV1ProviderReport, observeProviderDiagnostic } from '../utils/capabilities';
import { hydrateContactsFromCache } from '../contact_hydration';
import { PORT, runningBuild, sampleResources } from '../runtime_context';

export const runtimeRouter = Router();

runtimeRouter.get('/api/governor/stats', async (req, res) => {
  try {
    const { getLatestActiveJob } = await import('../job_manager');
    const active = await getLatestActiveJob();
    res.json({
      success: true,
      stats: active ? projectV1ProviderUsage(active.resource_usage) : null,
      usageScope: 'latest_active_job',
      jobId: active?.id || null,
      limits: { serperMax: null, hunterMax: null, nvidiaMax: null, groqMax: null }
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

runtimeRouter.get('/api/capabilities', (_req, res) => {
  try {
    const providers = buildV1ProviderReport();
    res.json({ success: true, capabilities: buildV1Capabilities(providers), checked_at: new Date().toISOString() });
  } catch (err: any) {
    res.status(500).json({ success: false, code: 'CAPABILITY_CHECK_FAILED', error: err?.message || 'Failed to determine runtime capabilities.' });
  }
});

runtimeRouter.get('/api/governor/provider-metrics', async (_req, res) => {
  const report = buildV1ProviderReport();
  res.json({ success: true, metrics: report, report, engine: 'edgeview-v1' });
});

runtimeRouter.post('/api/governor/limits', async (req, res) => {
  res.status(410).json({ success: false, error: 'Legacy governor removed. V1 limits are fixed and bounded by profile.' });
});

// System health never equates a stored key with a successful network test.
runtimeRouter.get('/api/system/health', async (_req, res) => {
  try { res.json({ providers: buildV1ProviderReport(), checked_at: new Date().toISOString() }); }
  catch (err: any) { res.status(500).json({ error: err?.message || 'Failed to check system health' }); }
});

runtimeRouter.post('/api/system/health/test', async (req, res) => {
  try {
    const settings = getAppSettings();
    const tests: Array<[string, () => Promise<{ success: boolean; message: string; httpStatus?: number | null }>]> = [];
    if (settings.serper_enabled && settings.serper_api_key?.trim()) tests.push(['serper', () => testSerperKey(settings.serper_api_key)]);
    if (settings.hunter_enabled && settings.hunter_api_key?.trim()) tests.push(['hunter', () => testHunterKey(settings.hunter_api_key)]);
    if (settings.nvidia_enabled && settings.nvidia_api_key?.trim()) tests.push(['nvidia', () => testNvidiaKey(settings.nvidia_api_key, settings.nvidia_model, settings.nvidia_base_url)]);
    if (settings.groq_enabled && settings.groq_api_key?.trim()) tests.push(['groq', () => testGroqKey(settings.groq_api_key, settings.groq_model)]);
    await Promise.all(tests.map(([provider, perform]) => observeProviderDiagnostic(provider, perform)));
    res.json({ success: true, providers: buildV1ProviderReport(), tested_at: new Date().toISOString() });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to test system health' });
  }
});

runtimeRouter.get('/api/system/usage', async (req, res) => {
  try {
    const { getLatestActiveJob } = await import('../job_manager');
    const job = await getLatestActiveJob();
    const counts: Record<string, number> = job?.resource_usage || {};
    res.json({ search_requests: counts.serper || 0, hunter_requests: counts.hunter || 0, direct_pages: counts['direct-http'] || 0, nvidia_calls: counts.nvidia || 0, groq_calls: counts.groq || 0, runs_visible: listV1RunSummaries(1000).length });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

let runtimeStateCache: { at: number; payload: any } | null = null;
runtimeRouter.get('/api/runtime/state', async (req, res) => {
  try {
    if (runtimeStateCache && Date.now() - runtimeStateCache.at < 5000) {
      return res.json(runtimeStateCache.payload);
    }
    const { getJobsCountByStatus, getLatestActiveJob } = await import('../job_manager');
    const { getAppSettings } = await import('../settings');
    const { db: pharmaDb } = await import('../db');

    // 1. Resources
    // Monitoring must not hydrate immutable provider payloads on every poll.
    const metrics = getV1ProviderMetrics();
    const resources = {
      serper: metrics.serper?.requestCount ?? 0,
      hunter: metrics.hunter?.requestCount ?? 0,
      nvidia: metrics.nvidia?.requestCount ?? 0,
      groq: metrics.groq?.requestCount ?? 0,
      directHttp: null,
      pagesAnalyzed: null,
      cacheHits: null,
      cacheMisses: null,
    };

    // 2. Jobs
    const jobCounts = await getJobsCountByStatus();
    const jobs = {
      active: jobCounts.active,
      completed: jobCounts.completed,
      failed: jobCounts.failed,
      partial: jobCounts.partial,
    };

    // 3. Enrichment status & current company
    let currentCompany = null;
    let status = 'IDLE';
    let completedCompanies = 0;
    let totalCompanies = 0;

    const activeJob = await getLatestActiveJob();
    if (activeJob) {
      currentCompany = activeJob.current_company || null;
      status = activeJob.status;
      completedCompanies = activeJob.completed_companies || 0;
      totalCompanies = activeJob.total_companies || 0;
    }

    // Quality stats across database (hydrated from persisted contact_cache so
    // these counts match the Contacts tab / /api/summary).
    await hydrateContactsFromCache();
    const contactsList = Array.from(pharmaDb.contacts.values());
    const quality = { complete: 0, partial: 0, notFound: 0, failed: 0, pending: 0 };
    for (const c of contactsList) {
      const q = (c as any).quality_status || (c.email || c.phone ? 'COMPLETE' : (c as any).address || (c as any).website ? 'PARTIAL' : 'PENDING');
      if (q === 'COMPLETE') quality.complete++;
      else if (q === 'PARTIAL') quality.partial++;
      else if (q === 'NOT_FOUND') quality.notFound++;
      else if (q === 'FAILED') quality.failed++;
      else quality.pending++;
    }

    const enrichment = {
      currentCompany,
      status,
      completedCompanies,
      totalCompanies,
      quality,
    };

    // 4. Providers — use the same factual V1 report as the Settings panel.
    // A stored key is never reported as reachable until a live test succeeds.
    const providerReport = buildV1ProviderReport();
    const capabilities = buildV1Capabilities(providerReport);
    const providers = Object.fromEntries(Object.entries(providerReport).map(([provider, value]: [string, any]) => [provider, {
      configured: value.configured,
      enabled: value.enabled,
      reachable: value.status === 'healthy',
      status: value.status,
      message: value.lastError || (value.status === 'healthy' ? `${provider} connection verified` : value.status === 'disabled' ? `${provider} is disabled` : value.status === 'unknown' ? `${provider} key configured; run connectivity test to verify` : `${provider} is not configured`),
    }]));

    // 5. Recent Logs
    const logs = readRuntimeLogs(50);

    const payload = {
      success: true,
      resources,
      usageScope: 'persisted_completed_provider_calls',
      logsSource: 'bounded_runtime_log_tail',
      jobs,
      enrichment,
      providers,
      capabilities,
      logs,
    };
    runtimeStateCache = { at: Date.now(), payload };
    res.json(payload);
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

runtimeRouter.get('/api/diagnostics/bundle', async (_req, res) => {
  try {
    const healthResponse = await fetch(`http://127.0.0.1:${PORT}/api/health`, { signal: AbortSignal.timeout(5000) });
    if (!healthResponse.ok) throw new Error('Health unavailable');
    const { status, api_version, timestamp, uptime_seconds, app, database, providers } = await healthResponse.json();
    const health = {
      status, api_version, timestamp, uptime_seconds,
      app: { name: app.name, runtime_mode: app.runtime_mode },
      database: {
        status: database.status, files: database.files, persistence: database.persistence,
        operational: { status: database.operational.status, code: database.operational.code },
      },
      providers: Object.fromEntries(['nvidia', 'groq', 'hunter', 'serper'].map(id => {
        const { configured, enabled, reachable, status } = providers[id];
        return [id, { configured, enabled, reachable, status }];
      })),
    };
    const bundle = {
      format: 1,
      generated_at: new Date().toISOString(),
      privacy: { raw_trade_rows: false, evidence_contents: false, provider_responses: false, credentials: false, config_values: false },
      health,
      capabilities: Object.fromEntries(Object.entries(buildV1Capabilities(buildV1ProviderReport()))
        .map(([key, capability]) => [key, { available: capability.available, status: capability.status }])),
      runtime: { resources: sampleResources(), build: runningBuild, jobs: listV1RunSummaries(20).map(summary => ({ status: summary.status, started_at: summary.started_at })) },
      logs: readRuntimeLogs(50).map(({ timestamp, level, subsystem }) => ({ timestamp, level, subsystem })),
    };
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', getSafeContentDisposition(`edgeview-diagnostics-${new Date().toISOString().slice(0, 10)}.json`));
    res.send(JSON.stringify(bundle, null, 2));
  } catch (err: any) {
    res.status(500).json({ success: false, code: 'DIAGNOSTICS_BUNDLE_FAILED', message: 'Diagnostics bundle could not be created safely.', recoverable: true });
  }
});

runtimeRouter.get('/api/enrich/activity-log', async (req, res) => {
  const runs = listV1RunSummaries(20).map(summary => getV1Run(summary.id)).filter(Boolean) as NonNullable<ReturnType<typeof getV1Run>>[];
  res.json(runs.flatMap(run => run.timeline.map(event => ({ ...event, run_id: run.id, company_name: run.company_name }))));
});

// 2. Summary Endpoint
runtimeRouter.get('/api/summary', async (req, res) => {
  // Hydrate from the persisted contact_cache first so summary counts match the
  // Contacts tab (which hydrates the same way). Without this, /api/summary
  // under-reported persisted enrichment and disagreed with the Contacts UI.
  await hydrateContactsFromCache();

  const contacts = Array.from(db.contacts.values());
  const total = contacts.length;
  let contactsFound = 0;
  let researchedCompanies = 0;
  let unresolvedAfterResearch = 0;
  let notResearched = 0;
  let excludedExporters = 0;

  for (const c of contacts) {
    const researched = Boolean((c as any).edgeview_v1_run_id);
    const hasInfo = Boolean(
      c.email || c.phone || (c as any).address || (c as any).website ||
      ((c as any).emails_list?.length || 0) > 0 ||
      ((c as any).phones_list?.length || 0) > 0 ||
      ((c as any).addresses?.length || 0) > 0 ||
      ((c as any).contact_persons?.length || 0) > 0
    );
    if (researched) {
      researchedCompanies++;
      if (hasInfo) contactsFound++;
      else unresolvedAfterResearch++;
    } else {
      const isExcludedPakistanExporter = String(c.type || '').toLowerCase() === 'exporter'
        && String(c.country || '').trim().toLowerCase() === 'pakistan';
      if (isExcludedPakistanExporter) excludedExporters++;
      else notResearched++;
    }
  }

  const sourceRecords = Array.from(db.files.values()).reduce((sum, file) => sum + (file.rows?.length || 0), 0);
  const researchScope = total - excludedExporters;

  res.json({
    total_companies: total,
    researched_companies: researchedCompanies,
    contacts_found: contactsFound,
    unresolved_after_research: unresolvedAfterResearch,
    not_researched: notResearched,
    excluded_exporters: excludedExporters,
    research_scope: researchScope,
    source_records: sourceRecords,
  });
});
