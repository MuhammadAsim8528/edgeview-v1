import { Router, Request, Response } from 'express';
import { db } from '../db';

export const reportsRouter = Router();

// GET /api/reports — list all saved reports.
reportsRouter.get('/', (_req: Request, res: Response) => {
  const reportsList = Array.from(db.reports.values());
  res.json(reportsList);
});

// POST /api/reports/upload — create and persist a new report.
reportsRouter.post('/upload', (req: Request, res: Response) => {
  const { title, created_by, report_type, content_text, columns, rows, source_file } = req.body;

  const newReport = {
    id: `rep-${Date.now()}`,
    title: title || 'EdgeView Report',
    created_by: created_by || 'EdgeView',
    created_at: new Date().toISOString(),
    report_type: report_type || 'text',
    content_text,
    columns,
    rows,
    source_file,
  };

  db.reports.set(newReport.id, newReport);
  res.status(201).json({ success: true, report: newReport });
});
