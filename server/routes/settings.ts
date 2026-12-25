import { Router } from 'express';
import { getAppSettings, resolveApiKey, saveAppSettings } from '../settings';
import { resetV1ProviderFailureState } from '../v1_engine';
import type { PublicV1Settings } from '../../shared/api_contracts';
import {
  boundedText,
  observeProviderDiagnostic,
  providerObservationSince,
  V1_PROVIDER_IDS,
  v1ProviderTests,
} from '../utils/capabilities';

const V1_SETTING_FIELDS = new Set([
  'serper_api_key','hunter_api_key','nvidia_api_key','groq_api_key',
  'serper_enabled','hunter_enabled','nvidia_enabled','groq_enabled',
  'nvidia_model','nvidia_fallback_model','groq_model','groq_fallback_model',
  'nvidia_base_url','nvidia_reasoning_mode','primary_ai_provider',
  'nvidia_temperature','groq_temperature','nvidia_max_tokens','groq_max_tokens','api_timeout_seconds',
]);

export function publicV1Settings(settings: ReturnType<typeof getAppSettings>): PublicV1Settings {
  return {
    serper_api_key: '',
    hunter_api_key: '',
    nvidia_api_key: '',
    groq_api_key: '',
    serper_enabled: Boolean(settings.serper_enabled),
    hunter_enabled: Boolean(settings.hunter_enabled),
    nvidia_enabled: Boolean(settings.nvidia_enabled),
    groq_enabled: Boolean(settings.groq_enabled),
    nvidia_model: settings.nvidia_model,
    nvidia_fallback_model: settings.nvidia_fallback_model,
    nvidia_base_url: settings.nvidia_base_url,
    nvidia_reasoning_mode: settings.nvidia_reasoning_mode,
    nvidia_temperature: settings.nvidia_temperature,
    nvidia_max_tokens: settings.nvidia_max_tokens,
    groq_model: settings.groq_model,
    groq_fallback_model: settings.groq_fallback_model,
    groq_temperature: settings.groq_temperature,
    groq_max_tokens: settings.groq_max_tokens,
    primary_ai_provider: settings.primary_ai_provider,
    api_timeout_seconds: settings.api_timeout_seconds,
    has_serper_key: Boolean(settings.serper_api_key?.trim()),
    has_hunter_key: Boolean(settings.hunter_api_key?.trim()),
    has_nvidia_key: Boolean(settings.nvidia_api_key?.trim()),
    has_groq_key: Boolean(settings.groq_api_key?.trim()),
    has_ai_key: Boolean(settings.nvidia_api_key?.trim() || settings.groq_api_key?.trim()),
  };
}

export const settingsRouter = Router();

// Settings API Endpoints
settingsRouter.get('/api/settings', (req, res) => {
  try {
    res.json(publicV1Settings(getAppSettings()));
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to retrieve settings' });
  }
});

// Dynamic AI Model Discovery Endpoints
settingsRouter.get('/api/ai/models', async (req, res) => {
  try {
    const { fetchProviderModels } = await import('../ai_providers');
    const provider = String(req.query.provider || 'nvidia').toLowerCase();
    if (!['nvidia', 'groq'].includes(provider)) return res.status(400).json({ success: false, error: 'Only NVIDIA and Groq models are supported by EdgeView V1.' });
    const key = req.query.key ? String(req.query.key) : undefined;
    const baseUrl = req.query.baseUrl ? String(req.query.baseUrl) : undefined;
    const refresh = req.query.refresh === 'true';

    const result = await fetchProviderModels(provider, key, baseUrl, refresh);
    res.json({
      success: true,
      provider,
      models: result.models,
      count: result.models.length,
      cached: result.cached,
      last_updated: result.lastUpdated,
    });
  } catch (err: any) {
    res.status(400).json({
      success: false,
      error: err?.message || 'Failed to retrieve AI models',
    });
  }
});

settingsRouter.post('/api/ai/models', async (req, res) => {
  try {
    const { fetchProviderModels } = await import('../ai_providers');
    const { provider, key, baseUrl, refresh } = req.body;
    const providerName = String(provider || 'nvidia').toLowerCase();
    if (!['nvidia', 'groq'].includes(providerName)) return res.status(400).json({ success: false, error: 'Only NVIDIA and Groq models are supported by EdgeView V1.' });

    const result = await fetchProviderModels(providerName, key, baseUrl, Boolean(refresh));
    res.json({
      success: true,
      provider: providerName,
      models: result.models,
      count: result.models.length,
      cached: result.cached,
      last_updated: result.lastUpdated,
    });
  } catch (err: any) {
    res.status(400).json({
      success: false,
      error: err?.message || 'Failed to retrieve AI models',
    });
  }
});

settingsRouter.post('/api/ai/test', async (req, res) => {
  try {
    const { getProvider } = await import('../ai_providers');
    const { provider, service, key, model, baseUrl } = req.body;
    const targetProvider = String(provider || service || 'nvidia').toLowerCase();
    if (!['nvidia', 'groq'].includes(targetProvider)) return res.status(400).json({ success: false, message: 'Only NVIDIA and Groq are supported by EdgeView V1.' });
    const p = getProvider(targetProvider);
    const settings = getAppSettings();

    const storedKey = p.name === 'GROQ' ? settings.groq_api_key : settings.nvidia_api_key;
    const effectiveKey = resolveApiKey(key, storedKey);
    const effectiveBaseUrl = baseUrl || settings.nvidia_base_url;
    const effectiveModel = model || (p.name === 'GROQ' ? settings.groq_model : settings.nvidia_model);

    const result = await p.testConnection(effectiveKey, effectiveModel, effectiveBaseUrl);
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ success: false, message: err?.message || 'Connection test failed' });
  }
});

settingsRouter.post('/api/ai/nvidia/diagnostics', async (_req, res) => {
  res.status(410).json({ success: false, message: 'Legacy AI diagnostics removed. Use the V1 provider test and captured run timeline.' });
});

settingsRouter.post('/api/settings/reset', async (req, res) => {
  try {
    if (req.body?.confirm !== 'RESET_SETTINGS') {
      return res.status(400).json({ success: false, error: 'Explicit reset confirmation is required' });
    }
    const { resetAppSettings } = await import('../settings');
    const reset = resetAppSettings();
    res.json({
      success: true,
      message: 'Settings reset to default values',
      settings: publicV1Settings(reset),
    });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to reset settings' });
  }
});

settingsRouter.post('/api/settings', (req, res) => {
  try {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      return res.status(400).json({ success: false, code: 'INVALID_SETTINGS', message: 'Settings must be a JSON object.', recoverable: true });
    }
    const input = req.body;
    if (Object.keys(input).some(key => !V1_SETTING_FIELDS.has(key))) {
      return res.status(400).json({ success: false, code: 'UNSUPPORTED_V1_SETTING', message: 'One or more settings are not supported by EdgeView V1.', recoverable: true, remediation: 'Use the V1 provider configuration form.' });
    }
    const sanitized: Record<string, unknown> = {};
    for (const key of ['serper_api_key', 'hunter_api_key', 'nvidia_api_key', 'groq_api_key']) {
      if (Object.prototype.hasOwnProperty.call(input, key)) sanitized[key] = boundedText(input[key], key, 512) ?? '';
    }
    for (const key of ['serper_enabled', 'hunter_enabled', 'nvidia_enabled', 'groq_enabled']) {
      if (Object.prototype.hasOwnProperty.call(input, key)) {
        if (typeof input[key] !== 'boolean') return res.status(400).json({ error: `${key} must be true or false.` });
        sanitized[key] = input[key];
      }
    }
    for (const key of ['nvidia_model', 'nvidia_fallback_model', 'groq_model', 'groq_fallback_model']) {
      if (Object.prototype.hasOwnProperty.call(input, key)) sanitized[key] = boundedText(input[key], key, 200, true);
    }
    if (Object.prototype.hasOwnProperty.call(input, 'nvidia_base_url')) {
      const value = boundedText(input.nvidia_base_url, 'nvidia_base_url', 500) ?? '';
      if (value && !/^https:\/\//i.test(value)) return res.status(400).json({ error: 'nvidia_base_url must use HTTPS.' });
      sanitized.nvidia_base_url = value;
    }
    if (Object.prototype.hasOwnProperty.call(input, 'nvidia_reasoning_mode')) {
      if (!['INSTRUCT', 'THINKING'].includes(input.nvidia_reasoning_mode)) return res.status(400).json({ error: 'Invalid NVIDIA reasoning mode.' });
      sanitized.nvidia_reasoning_mode = input.nvidia_reasoning_mode;
    }
    if (Object.prototype.hasOwnProperty.call(input, 'primary_ai_provider')) {
      if (!['NVIDIA', 'GROQ'].includes(input.primary_ai_provider)) return res.status(400).json({ error: 'Primary AI provider must be NVIDIA or GROQ.' });
      sanitized.primary_ai_provider = input.primary_ai_provider;
    }
    for (const [key, min, max] of [['nvidia_temperature', 0, 2], ['groq_temperature', 0, 2], ['nvidia_max_tokens', 64, 32768], ['groq_max_tokens', 64, 32768], ['api_timeout_seconds', 1, 120]] as const) {
      if (Object.prototype.hasOwnProperty.call(input, key)) {
        const value = Number(input[key]);
        if (!Number.isFinite(value) || value < min || value > max) return res.status(400).json({ error: `${key} must be between ${min} and ${max}.` });
        sanitized[key] = value;
      }
    }
    // Credential decoding strips retired provider fields; V1 settings/API
    // support only Serper, Hunter, NVIDIA, and Groq.
    const before = getAppSettings();
    const updated = saveAppSettings({ ...sanitized });
    for (const provider of ['serper','hunter','nvidia','groq'] as const) {
      const connectionChanged = before[`${provider}_api_key`] !== updated[`${provider}_api_key`]
        || (provider === 'nvidia' && (before.nvidia_model !== updated.nvidia_model || before.nvidia_base_url !== updated.nvidia_base_url))
        || (provider === 'groq' && before.groq_model !== updated.groq_model);
      if (connectionChanged) {
        resetV1ProviderFailureState(provider);
        providerObservationSince.set(provider, Math.max(Date.now(), (providerObservationSince.get(provider) ?? 0) + 1));
      }
      if (connectionChanged || before[`${provider}_enabled`] !== updated[`${provider}_enabled`]) v1ProviderTests.delete(provider);
    }
    res.json({
      success: true,
      message: 'Settings saved successfully to config.json',
      settings: publicV1Settings(updated),
    });
  } catch (err: any) {
    const message = err?.message || 'Failed to save settings';
    const invalid = /must be|contains unsupported|invalid/i.test(message);
    res.status(invalid ? 400 : 500).json({ error: message });
  }
});

settingsRouter.post('/api/settings/test', async (req, res) => {
  try {
    const { service } = req.body || {};
    let key: string | undefined, model: string | undefined, baseUrl: string | undefined;
    try {
      key = boundedText(req.body?.key, 'API key', 4096);
      model = boundedText(req.body?.model, 'Model', 300);
      baseUrl = boundedText(req.body?.baseUrl, 'Provider URL', 2048);
    } catch { return res.status(400).json({ success: false, code: 'INVALID_INPUT', message: 'Invalid provider test input.' }); }
    if (typeof service !== 'string' || !V1_PROVIDER_IDS.has(service)) {
      return res.status(400).json({ success: false, message: 'Only EdgeView V1 providers can be tested.' });
    }
    const settings = getAppSettings();
    
    // Add dynamic imports for test functions to avoid top-level issues if any
    const { 
      testSerperKey, 
      testNvidiaKey, 
      testGroqKey,
      testHunterKey,
    } = await import('../settings');

    if (service === 'serper') {
      const testKey = resolveApiKey(key, settings.serper_api_key);
      const result = await observeProviderDiagnostic(service, () => testSerperKey(testKey), testKey === settings.serper_api_key);
      return res.json(result);
    } else if (service === 'nvidia') {
      const testKey = resolveApiKey(key, settings.nvidia_api_key);
      const testModel = model || settings.nvidia_model;
      const testUrl = baseUrl || settings.nvidia_base_url;
      const result = await observeProviderDiagnostic(service, () => testNvidiaKey(testKey, testModel, testUrl), testKey === settings.nvidia_api_key && testModel === settings.nvidia_model && testUrl === settings.nvidia_base_url);
      return res.json(result);
    } else if (service === 'groq') {
      const testKey = resolveApiKey(key, settings.groq_api_key);
      const testModel = model || settings.groq_model;
      const result = await observeProviderDiagnostic(service, () => testGroqKey(testKey, testModel), testKey === settings.groq_api_key && testModel === settings.groq_model);
      return res.json(result);
    } else if (service === 'hunter') {
      const testKey = resolveApiKey(key, settings.hunter_api_key);
      const result = await observeProviderDiagnostic(service, () => testHunterKey(testKey), testKey === settings.hunter_api_key);
      return res.json(result);
    } else {
      return res.status(400).json({ success: false, message: 'Invalid service.' });
    }
  } catch (err: any) {
    res.status(500).json({ success: false, message: err?.message || 'Key validation test failed' });
  }
});
