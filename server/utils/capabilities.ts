import { db } from '../db';
import { getAppSettings } from '../settings';
import { getV1ProviderMetrics, getV1EngineDiagnostics, listV1RunSummaries } from '../v1_engine';
import { getOperationalDatabaseStatus } from '../sqlite';
import { hasRecentProviderObservation, isRecentProviderOperation } from '../../shared/provider_telemetry';
import { Response } from 'express';

export const V1_PROVIDER_IDS = new Set(['serper', 'hunter', 'nvidia', 'groq']);
export const providerObservationSince = new Map([...V1_PROVIDER_IDS].map(provider => [provider, Date.now()]));

export type ProviderTestState = { success: boolean; message: string; testedAt: string; latencyMs: number; httpStatus: number | null };
export const v1ProviderTests = new Map<string, ProviderTestState>();

export type ProviderDiagnosticResult = { success: boolean; message: string; httpStatus?: number | null };

export async function observeProviderDiagnostic(provider: string, perform: () => Promise<ProviderDiagnosticResult>, canonical = true): Promise<ProviderDiagnosticResult> {
  const started = performance.now();
  const observationBoundary = providerObservationSince.get(provider);
  let result: ProviderDiagnosticResult;
  try { result = await perform(); }
  catch (error: any) { result = { success: false, message: error?.message || 'Connection test failed', httpStatus: null }; }
  if (canonical && providerObservationSince.get(provider) === observationBoundary) {
    const statusMatch = result.message.match(/(?:status|HTTP)\s+(\d{3})/i);
    v1ProviderTests.set(provider, { ...result, testedAt: new Date().toISOString(), latencyMs: Math.round(performance.now() - started), httpStatus: result.httpStatus ?? (statusMatch ? Number(statusMatch[1]) : null) });
  }
  return result;
}

export function boundedText(value: unknown, field: string, maxLength: number, required = false): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw new Error(`${field} must be text.`);
  const clean = value.trim();
  if (required && !clean) throw new Error(`${field} is required.`);
  if (clean.length > maxLength) throw new Error(`${field} must be ${maxLength} characters or fewer.`);
  const CONTROL_CHARACTERS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
  if (CONTROL_CHARACTERS.test(clean)) throw new Error(`${field} contains unsupported control characters.`);
  return clean;
}

export function buildV1ProviderReport(): Record<string, any> {
  const settings = getAppSettings();
  const metrics = getV1ProviderMetrics() as Record<string, any>;
  const diagnostics = getV1EngineDiagnostics();
  const suppressed = new Map(diagnostics.suppressed_providers.map(item => [item.provider, item.reason]));
  const coolingDown = new Map(diagnostics.cooling_down_providers.map(item => [item.provider, item]));
  const config: Record<string, { configured: boolean; enabled: boolean }> = {
    serper: { configured: Boolean(settings.serper_api_key?.trim()), enabled: Boolean(settings.serper_enabled) },
    hunter: { configured: Boolean(settings.hunter_api_key?.trim()), enabled: Boolean(settings.hunter_enabled) },
    nvidia: { configured: Boolean(settings.nvidia_api_key?.trim()), enabled: Boolean(settings.nvidia_enabled) },
    groq: { configured: Boolean(settings.groq_api_key?.trim()), enabled: Boolean(settings.groq_enabled) },
  };
  return Object.fromEntries([...V1_PROVIDER_IDS].map(provider => {
    const metric = metrics[provider] || { requestCount: 0, successCount: 0, failureCount: 0, timeoutCount: 0, rateLimitCount: 0, averageLatencyMs: null, lastError: null, lastHttpStatus: null, lastCompletedAt: null };
    const testSample = v1ProviderTests.get(provider);
    const test = hasRecentProviderObservation(testSample?.testedAt) ? testSample : undefined;
    const recentOperation = isRecentProviderOperation(metric.lastRequestedAt, metric.lastCompletedAt, providerObservationSince.get(provider) ?? Infinity);
    const operationAfterTest = recentOperation && (!test || Date.parse(metric.lastCompletedAt) > Date.parse(test.testedAt));
    const suppressionReason = suppressed.get(provider) || '';
    const cooldown = coolingDown.get(provider);
    const errorText = suppressionReason || cooldown?.reason || (operationAfterTest ? metric.lastError : test?.message) || metric.lastError || '';
    const httpStatus = (suppressionReason.match(/HTTP (\d+)/)?.[1] ? Number(suppressionReason.match(/HTTP (\d+)/)?.[1]) : null)
      ?? (operationAfterTest ? metric.lastHttpStatus : test?.httpStatus) ?? metric.lastHttpStatus ?? null;
    let status = !config[provider].configured ? 'unconfigured' : !config[provider].enabled ? 'disabled' : 'unknown';
    let routingState = !config[provider].configured ? 'unconfigured' : !config[provider].enabled ? 'disabled' : 'available';
    if (!config[provider].configured || !config[provider].enabled) {
    } else if (suppressionReason) {
      routingState = 'suppressed';
      status = httpStatus === 401 || httpStatus === 403 ? 'auth_failed' : 'degraded';
    } else if (cooldown) {
      routingState = 'cooldown';
      status = /429|quota|rate.?limit/i.test(cooldown.reason) ? 'rate_limited' : /timeout|aborted/i.test(cooldown.reason) ? 'timeout' : 'degraded';
    } else if (test || recentOperation) {
      const success = operationAfterTest ? !metric.lastError : test!.success;
      status = success ? 'healthy' : httpStatus === 401 || httpStatus === 403 || /unauthor|invalid.*key/i.test(errorText) ? 'auth_failed' : httpStatus === 429 || /quota|rate.?limit|billing period/i.test(errorText) ? 'rate_limited' : httpStatus === 408 || /timeout|aborted|timed out/i.test(errorText) ? 'timeout' : 'degraded';
    }
    return [provider, {
      provider,
      configured: config[provider].configured,
      enabled: config[provider].enabled,
      status,
      routingState,
      retryAt: cooldown?.retry_at || null,
      requestCount: metric.requestCount,
      successCount: metric.successCount,
      failureCount: metric.failureCount,
      timeoutCount: metric.timeoutCount,
      rateLimitCount: metric.rateLimitCount,
      retryCount: null,
      cacheHits: null,
      cacheMisses: null,
      averageLatencyMs: metric.averageLatencyMs,
      lastDiagnosticLatencyMs: testSample?.latencyMs ?? null,
      lastError: status === 'healthy' ? null : errorText || null,
      lastHttpStatus: httpStatus,
      lastTested: testSample?.testedAt || null,
      lastCompletedAt: metric.lastCompletedAt,
      successRate: metric.requestCount ? metric.successCount / metric.requestCount : null,
    }];
  }));
}

type V1CapabilityStatus = 'READY' | 'DEGRADED' | 'UNAVAILABLE';
type V1Capability = {
  id: string;
  available: boolean;
  status: V1CapabilityStatus;
  reason: string;
  dependencies: string[];
  remediation?: string;
};

export function buildV1Capabilities(providerReport: Record<string, any> = buildV1ProviderReport()): Record<string, V1Capability> {
  const serper = providerReport.serper || {};
  const nvidia = providerReport.nvidia || {};
  const groq = providerReport.groq || {};
  const hunter = providerReport.hunter || {};

  const searchBlocked = !serper.configured
    || !serper.enabled
    || serper.routingState === 'suppressed'
    || serper.routingState === 'cooldown'
    || serper.status === 'auth_failed'
    || serper.status === 'rate_limited';
  const searchDegraded = !searchBlocked && ['unknown', 'timeout', 'degraded'].includes(String(serper.status || ''));
  const searchReason = !serper.configured
    ? 'Serper search is not configured.'
    : !serper.enabled
      ? 'Serper search is disabled in Settings.'
      : serper.status === 'auth_failed'
        ? 'Serper authentication failed.'
        : serper.status === 'rate_limited'
          ? 'Serper is rate limited or out of quota.'
          : serper.routingState === 'cooldown'
            ? `Serper is temporarily cooling down${serper.retryAt ? ` until ${serper.retryAt}` : ''}.`
            : serper.routingState === 'suppressed'
              ? `Serper is temporarily suppressed${serper.lastError ? `: ${serper.lastError}` : '.'}`
              : searchDegraded
                ? `Serper is degraded${serper.lastError ? `: ${serper.lastError}` : '.'}`
                : serper.status === 'healthy'
                  ? 'Serper search is verified and ready.'
                  : 'Serper is configured; connectivity has not been verified yet.';
  const searchRemediation = !serper.configured
    ? 'Add a Serper API key in Settings.'
    : !serper.enabled
      ? 'Enable Serper in Settings.'
      : searchBlocked
        ? 'Open Settings > System Health, test Serper, or wait for provider recovery.'
        : undefined;

  const aiUsable = [nvidia, groq].some((provider: any) => provider.configured && provider.enabled && provider.routingState !== 'suppressed');
  const aiVerified = [nvidia, groq].some((provider: any) => provider.status === 'healthy');
  const hunterUsable = hunter.configured && hunter.enabled && !['suppressed', 'cooldown'].includes(String(hunter.routingState || '')) && !['auth_failed', 'rate_limited'].includes(String(hunter.status || ''));
  const runCount = listV1RunSummaries(1).length;

  const companyEnrichment: V1Capability = {
    id: 'company_enrichment',
    available: !searchBlocked,
    status: searchBlocked ? 'UNAVAILABLE' : searchDegraded ? 'DEGRADED' : 'READY',
    reason: searchReason,
    dependencies: ['serper'],
    ...(searchRemediation ? { remediation: searchRemediation } : {}),
  };
  if (getOperationalDatabaseStatus().status !== 'ok') {
    companyEnrichment.available = false;
    companyEnrichment.status = 'UNAVAILABLE';
    companyEnrichment.reason = 'Operational storage is unavailable; research cannot durably save progress.';
    companyEnrichment.dependencies.push('operational-database');
    companyEnrichment.remediation = 'Review System Health, restore a verified stopped-state backup if needed, then restart.';
  }

  return {
    company_enrichment: companyEnrichment,
    batch_enrichment: { ...companyEnrichment, id: 'batch_enrichment' },
    ai_query_generation: {
      id: 'ai_query_generation',
      available: true,
      status: aiVerified ? 'READY' : aiUsable ? 'DEGRADED' : 'DEGRADED',
      reason: aiVerified
        ? 'AI query generation is verified.'
        : aiUsable
          ? 'An AI provider is configured but not verified; deterministic query fallback remains available.'
          : 'No active AI provider is available; deterministic query fallback remains available.',
      dependencies: ['nvidia|groq'],
      remediation: aiVerified ? undefined : 'Optional: configure/test NVIDIA or Groq for AI-assisted query design.',
    },
    hunter_contact_enrichment: {
      id: 'hunter_contact_enrichment',
      available: Boolean(hunterUsable),
      status: hunterUsable ? (hunter.status === 'healthy' ? 'READY' : 'DEGRADED') : 'UNAVAILABLE',
      reason: hunterUsable
        ? (hunter.status === 'healthy' ? 'Hunter contact enrichment is verified.' : 'Hunter is configured but not verified.')
        : !hunter.configured ? 'Hunter is not configured; core company research can still run.' : 'Hunter is currently unavailable; core company research can still run.',
      dependencies: ['hunter'],
      remediation: hunterUsable ? undefined : 'Optional: configure or recover Hunter in Settings.',
    },
    contact_export: {
      id: 'contact_export',
      available: db.contacts.size > 0,
      status: db.contacts.size > 0 ? 'READY' : 'UNAVAILABLE',
      reason: db.contacts.size > 0 ? `${db.contacts.size} company records are available to export.` : 'No company records are loaded.',
      dependencies: ['contacts'],
      remediation: db.contacts.size > 0 ? undefined : 'Import a trade/company dataset first.',
    },
    trade_export: {
      id: 'trade_export',
      available: db.files.size > 0,
      status: db.files.size > 0 ? 'READY' : 'UNAVAILABLE',
      reason: db.files.size > 0 ? `${db.files.size} dataset(s) are loaded.` : 'No source dataset is loaded.',
      dependencies: ['dataset'],
      remediation: db.files.size > 0 ? undefined : 'Import a dataset first.',
    },
    evidence_history: {
      id: 'evidence_history',
      available: runCount > 0,
      status: runCount > 0 ? 'READY' : 'UNAVAILABLE',
      reason: runCount > 0 ? 'Immutable V1 evidence history is available.' : 'No V1 research runs exist yet.',
      dependencies: ['v1-runs'],
    },
  };
}

export function unavailableCapabilityResponse(res: Response, capability: V1Capability) {
  return res.status(503).json({
    success: false,
    code: 'CAPABILITY_UNAVAILABLE',
    error: capability.reason,
    message: capability.reason,
    recoverable: true,
    remediation: capability.remediation,
    capability,
  });
}

export type { V1Capability };