import type { Request, RequestHandler, Response } from 'express';
import { rateLimit } from 'express-rate-limit';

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
  const limiter = (name: string, max: number) => rateLimit({
    windowMs: 60_000,
    max,
    standardHeaders: false,
    legacyHeaders: true,
    keyGenerator: () => name,
    skip: (request: Request) => request.path === '/api/health',
    handler: (_request: Request, response: Response) => response.status(429).json({
      success: false, code: 'LOCAL_RATE_LIMITED',
      message: 'Too many local requests. Try again in a moment.', recoverable: true,
    }),
  });
  const modelDiscovery = limiter('model-discovery', 12);
  const reads = limiter('local-reads', 600);
  const mutations = limiter('local-mutations', 120);
  return (req, res, next) => {
    const requestPath = String(req.originalUrl || req.url).split('?')[0].toLowerCase().replace(/\/+$/, '') || '/';
    if (requestPath === '/api/ai/models') return modelDiscovery(req, res, next);
    return ['GET', 'HEAD'].includes(req.method) ? reads(req, res, next) : mutations(req, res, next);
  };
}
