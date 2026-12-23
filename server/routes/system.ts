import { Router, Request, Response } from 'express';
import { readRuntimeLogs } from '../runtime_log';
import { listV1RunSummaries, getV1Run } from '../v1_engine';

export const systemRouter = Router();

// GET /api/logs/system — bounded redacted runtime log tail.
systemRouter.get('/system', (_req: Request, res: Response) => {
  const requested = Number(_req.query.tail ?? 500);
  const tail = Number.isFinite(requested) ? Math.max(1, Math.min(1000, Math.trunc(requested))) : 500;
  res.json(readRuntimeLogs(tail));
});

// V1 runs/evidence are immutable: log clears are rejected.
function immutableClear(res: Response): void {
  res.status(409).json({ success: false, error: 'V1 records are immutable and cannot be cleared.' });
}

systemRouter.post('/system/clear', (_req: Request, res: Response) => immutableClear(res));

// GET /api/logs/enrichment — enrichment timeline events across recent runs.
systemRouter.get('/enrichment', (_req: Request, res: Response) => {
  const runs = listV1RunSummaries(20)
    .map((summary) => getV1Run(summary.id))
    .filter(Boolean) as NonNullable<ReturnType<typeof getV1Run>>[];
  res.json(runs.flatMap((run) => run.timeline.map((event) => ({ ...event, run_id: run.id, company_name: run.company_name }))));
});

systemRouter.post('/enrichment/clear', (_req: Request, res: Response) => immutableClear(res));

// GET /api/logs/sync — no sync logs are retained; empty bounded response.
systemRouter.get('/sync', (_req: Request, res: Response) => res.json([]));

systemRouter.post('/sync/clear', (_req: Request, res: Response) => immutableClear(res));
