import type { RequestHandler } from 'express';

export interface RateWindow {
  startedAt: number;
  count: number;
}

export function consumeLocalRateWindow(windows: Map<string, RateWindow>, key: string, limit: number, now: number): { allowed: boolean; retryAfter?: number } {
  const entry = windows.get(key);
  if (!entry || now - entry.startedAt >= 60_000) {
    windows.set(key, { startedAt: now, count: 1 });
    return { allowed: true };
  }
  entry.count += 1;
  if (entry.count > limit) {
    return { allowed: false, retryAfter: Math.max(1, Math.ceil((60_000 - (now - entry.startedAt)) / 1000)) };
  }
  return { allowed: true };
}

export function localRateLimitMiddleware(): RequestHandler {
  const windows = new Map<string, RateWindow>();
  return (req, res, next) => {
    const requestPath = String(req.originalUrl || req.url).split('?')[0].toLowerCase().replace(/\/+$/, '') || '/';
    const modelDiscovery = requestPath === '/api/ai/models';
    if (req.path === '/api/health' && !modelDiscovery) return next();
    const key = modelDiscovery ? 'model-discovery' : ['GET', 'HEAD'].includes(req.method) ? 'local-reads' : 'local-mutations';
    const limit = modelDiscovery ? 12 : key === 'local-reads' ? 600 : 120;
    const budget = consumeLocalRateWindow(windows, key, limit, Date.now());
    if (!budget.allowed) {
      res.setHeader('Retry-After', String(budget.retryAfter));
      return res.status(429).json({ success: false, code: 'LOCAL_RATE_LIMITED', message: 'Too many local requests. Try again in a moment.', recoverable: true });
    }
    next();
  };
}
