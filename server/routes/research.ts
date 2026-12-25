import { Router } from 'express';
import { db } from '../db';
import { getV1Run, listV1RunSummaries, runV1Enrichment } from '../v1_engine';
import { projectV1ProviderUsage } from '../../shared/provider_telemetry';
import { buildV1Capabilities, unavailableCapabilityResponse } from '../utils/capabilities';

export const researchRouter = Router();

// EdgeView V1: exact company + country -> AI query generation -> deterministic
// provider retrieval, immutable raw capture, normalization and display.

researchRouter.get('/api/v1/runs', (_req, res) => {
  res.json({ success: true, runs: listV1RunSummaries(Number(_req.query.limit) || 200) });
});

researchRouter.get('/api/v1/runs/:id', (req, res) => {
  const run = getV1Run(req.params.id);
  if (!run) return res.status(404).json({ success: false, error: 'V1 run not found' });
  res.json({ success: true, run });
});

researchRouter.post('/api/enrich/batch', async (req, res) => {
  try {
    const { company_ids, forceFetch } = req.body;
    if (!Array.isArray(company_ids) || company_ids.length === 0) {
      return res.status(400).json({ success: false, error: 'Please select at least one company.' });
    }

    const capability = buildV1Capabilities().batch_enrichment;
    if (!capability.available) return unavailableCapabilityResponse(res, capability);

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    const sendEvent = (type: string, data: any) => {
      res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    let processedCount = 0;
    const totalCount = company_ids.length;

    let summaryStats = {
      completed: 0,
      partial: 0,
      not_found: 0,
      failed: 0,
    };

    const executeWithLimit = async (limit: number, items: string[]) => {
      let index = 0;
      const executeNext = async (): Promise<void> => {
        if (index >= items.length) return;
        const currentId = items[index++];
        const contact = db.getContactById(currentId);

        if (!contact) {
          processedCount++;
          summaryStats.failed++;
          sendEvent('progress', {
            processed: processedCount,
            total: totalCount,
            status: `❌ ID ${currentId} not found`,
            id: currentId,
            company_name: `ID ${currentId}`,
            quality: 'FAILED',
            success: false,
          });
          return executeNext();
        }

        sendEvent('progress', {
          processed: processedCount,
          total: totalCount,
          status: `⏳ Searching for ${contact.company_name}...`,
          id: currentId,
          company_name: contact.company_name,
          stage: 'Searching',
        });

        try {
          const country = String(contact.country || '').trim();
          if (!country) throw new Error('Exact country is required for V1 enrichment');
          const run = await runV1Enrichment(String(contact.company_name || '').trim(), country);
          contact.last_updated = new Date().toISOString();

          processedCount++;

          const qStatus = run.status === 'COMPLETED' ? 'COMPLETE' : run.status === 'PARTIAL' ? 'PARTIAL' : 'FAILED';
          if (qStatus === 'COMPLETE') summaryStats.completed++;
          else if (qStatus === 'PARTIAL') summaryStats.partial++;
          else summaryStats.failed++;

          const statusBadge = qStatus === 'COMPLETE' ? '✅ Complete' : qStatus === 'PARTIAL' ? '⚡ Partial' : '⚠️ Not Found';
          const statusText = `${statusBadge}: ${contact.company_name}`;

          sendEvent('progress', {
            processed: processedCount,
            total: totalCount,
            status: statusText,
            id: currentId,
            company_name: contact.company_name,
            quality: qStatus,
            success: true,
            details: { edgeview_v1_run_id: run.id, queries: run.queries.length, results: run.results.length, raw_records: run.raw_records.length },
            summary: summaryStats,
          });
        } catch (err: any) {
          processedCount++;
          summaryStats.failed++;
          sendEvent('progress', {
            processed: processedCount,
            total: totalCount,
            status: `❌ ${contact.company_name} → Error: ${err.message}`,
            id: currentId,
            company_name: contact.company_name,
            quality: 'FAILED',
            success: false,
            error: err.message,
            summary: summaryStats,
          });
        }

        await new Promise((resolve) => setTimeout(resolve, 300));
        return executeNext();
      };

      const workers = Array.from({ length: Math.min(limit, items.length) }, () => executeNext());
      await Promise.all(workers);
    };

    await executeWithLimit(3, company_ids);
    sendEvent('done', { message: 'Batch enrichment complete', summary: summaryStats });
    res.end();
  } catch (err: any) {
    console.error('Error in /api/enrich/batch:', err);
    if (!res.headersSent) {
      res.status(500).json({ error: err?.message || 'Failed to start batch enrichment' });
    } else {
      res.write(`event: error\ndata: ${JSON.stringify({ error: err?.message })}\n\n`);
      res.end();
    }
  }
});

// --- NEW RESEARCH JOB & RESOURCE GOVERNOR ENDPOINTS ---

researchRouter.post('/api/enrich/jobs', async (req, res) => {
  try {
    const { company_ids, mode } = req.body;
    if (!Array.isArray(company_ids) || company_ids.length === 0) {
      return res.status(400).json({ success: false, error: 'Please select at least one company.' });
    }
    const capability = buildV1Capabilities().batch_enrichment;
    if (!capability.available) return unavailableCapabilityResponse(res, capability);
    
    const { getDb } = await import('../sqlite');
    const db = await getDb();
    
    // Check for existing active compatible bulk enrichment job
    const existingJob = await db.get(
      `SELECT id, status, importer_exporter_mode, total_companies, completed_companies 
       FROM research_jobs 
       WHERE importer_exporter_mode = ? 
       AND status IN ('PENDING', 'DISCOVERING', 'CRAWLING', 'EXTRACTING', 'VERIFYING', 'STOPPED')
       ORDER BY created_at DESC LIMIT 1`,
      [mode || 'importer']
    );
    
    if (existingJob) {
      // Return existing job instead of creating duplicate
      return res.status(409).json({ 
        success: false, 
        error: 'ACTIVE_JOB_EXISTS',
        message: 'A compatible bulk enrichment job is already active or resumable.',
        existing_job_id: existingJob.id,
        existing_job_status: existingJob.status,
        existing_job_progress: {
          total_companies: existingJob.total_companies,
          completed_companies: existingJob.completed_companies
        }
      });
    }
    
    const { createJob } = await import('../job_manager');
    const jobId = await createJob(company_ids, mode || 'importer');
    res.json({ success: true, jobId });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

researchRouter.get('/api/enrich/jobs', async (req, res) => {
  try {
    const { getDb } = await import('../sqlite');
    const db = await getDb();
    const rows = await db.all('SELECT id, status, importer_exporter_mode, total_companies, completed_companies, current_company, current_stage, resource_usage, created_at FROM research_jobs ORDER BY created_at DESC LIMIT 50');
    const jobs = rows.map(r => ({
      id: r.id,
      status: r.status,
      importer_exporter_mode: r.importer_exporter_mode,
      total_companies: r.total_companies,
      completed_companies: r.completed_companies,
      current_company: r.current_company,
      current_stage: r.current_stage,
      resource_usage: projectV1ProviderUsage(JSON.parse(r.resource_usage || '{}')),
      created_at: r.created_at
    }));
    res.json({ success: true, jobs });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Get active/resumable bulk enrichment job for refresh reattachment
researchRouter.get('/api/enrich/job/active', async (req, res) => {
  try {
    const { getDb } = await import('../sqlite');
    const db = await getDb();
    // Include STOPPED as resumable, plus all actively running states
    const row = await db.get(
      `SELECT id, status, importer_exporter_mode, total_companies, completed_companies, current_company, current_stage, resource_usage, created_at 
       FROM research_jobs 
       WHERE status IN ('PENDING', 'DISCOVERING', 'CRAWLING', 'EXTRACTING', 'VERIFYING', 'STOPPED') 
       ORDER BY 
         CASE status 
           WHEN 'DISCOVERING' THEN 1 
           WHEN 'CRAWLING' THEN 2 
           WHEN 'EXTRACTING' THEN 3 
           WHEN 'VERIFYING' THEN 4 
           WHEN 'PENDING' THEN 5 
           WHEN 'STOPPED' THEN 6 
           ELSE 7 
         END,
         created_at DESC 
       LIMIT 1`
    );
    if (!row) {
      return res.json({ success: true, job: null });
    }
    res.json({ success: true, job: {
      id: row.id,
      status: row.status,
      importer_exporter_mode: row.importer_exporter_mode,
      total_companies: row.total_companies,
      completed_companies: row.completed_companies,
      current_company: row.current_company,
      current_stage: row.current_stage,
      resource_usage: projectV1ProviderUsage(JSON.parse(row.resource_usage || '{}')),
      created_at: row.created_at
    }});
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

researchRouter.get('/api/enrich/job/:id', async (req, res) => {
  try {
    const jobId = req.params.id;
    const { getJob, getStatsAndProjection } = await import('../job_manager');
    const job = await getJob(jobId);
    if (!job) {
      return res.status(404).json({ success: false, error: 'Job not found' });
    }
    
    // Calculate stats & projections
    const remainingCount = Math.max(0, job.total_companies - job.completed_companies);
    const statsAndProjections = getStatsAndProjection(job, remainingCount);

    res.json({ success: true, job, projections: statsAndProjections });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Lightweight progress endpoint - bounded payload for frequent polling
researchRouter.get('/api/enrich/job/:id/progress', async (req, res) => {
  try {
    const jobId = req.params.id;
    const { getJob, getStatsAndProjection } = await import('../job_manager');
    const job = await getJob(jobId);
    if (!job) {
      return res.status(404).json({ success: false, error: 'Job not found' });
    }
    
    // Build lightweight progress summary without full company_states
    const companyStates = job.company_states || {};
    const completed = Object.values(companyStates).filter(s => s.status === 'completed');
    const failed = Object.values(companyStates).filter(s => s.status === 'failed');
    const processing = Object.values(companyStates).filter(s => s.status === 'processing');
    const pending = Object.values(companyStates).filter(s => s.status === 'pending');
    
    // Recent results summary (last 5 completed/failed)
    const recent = Object.values(companyStates)
      .filter(s => s.status === 'completed' || s.status === 'failed')
      .sort((a, b) => (b.durationMs || 0) - (a.durationMs || 0))
      .slice(0, 5)
      .map(s => ({
        name: s.name,
        status: s.status,
        stage: s.stage,
        outcome: s.outcome,
        durationMs: s.durationMs,
        error: s.error,
        metrics: s.metrics || {},
        resourceUsage: projectV1ProviderUsage(s.resourceUsage),
      }));
    
    const remainingCount = Math.max(0, job.total_companies - job.completed_companies);
    const statsAndProjections = getStatsAndProjection(job, remainingCount);
    
    const progress = {
      id: job.id,
      status: job.status,
      importer_exporter_mode: job.importer_exporter_mode,
      total_companies: job.total_companies,
      completed_companies: job.completed_companies,
      completed_success: completed.length,
      failed: failed.length,
      pending: pending.length,
      processing: processing.length,
      current_company: job.current_company,
      current_stage: job.current_stage,
      resource_usage: projectV1ProviderUsage(job.resource_usage),
      recent_results: recent,
      projections: statsAndProjections,
      updated_at: job.updated_at,
    };
    
    res.json({ success: true, progress });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

researchRouter.post('/api/enrich/job/:id/start', async (req, res) => {
  try {
    const jobId = req.params.id;
    const { forceFetch } = req.body;
    const { getJob, runJobLoop } = await import('../job_manager');
    const job = await getJob(jobId);
    if (!job) {
      return res.status(404).json({ success: false, error: 'Job not found' });
    }
    const capability = buildV1Capabilities().batch_enrichment;
    if (!capability.available) return unavailableCapabilityResponse(res, capability);
    
    // Background execution
    const started = await runJobLoop(jobId, Boolean(forceFetch));
    if (!started) return res.status(409).json({ success: false, error: 'Job is already running' });
    res.json({ success: true, message: 'Job started successfully' });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

researchRouter.post('/api/enrich/job/:id/stop', async (req, res) => {
  try {
    const jobId = req.params.id;
    const { stopJob } = await import('../job_manager');
    await stopJob(jobId);
    res.json({ success: true, message: 'Job stop request received' });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});
