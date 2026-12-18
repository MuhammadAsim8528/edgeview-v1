import { Router, Request, Response } from 'express';
import { deleteHistoryDatasetIndex } from './history_index';
import { db } from './db';
import { fileStatsAnalysis } from './stats_projection';
import { scopedTradeRows, scopedOverview, countryTotal, reviewedTotal, buckets, distinct, reviewHistoryAmount, SCOPED_TRADE_COLUMNS } from './scoped_trade_projection';
import { generateCsvData } from './export_manager';
import { getHistoryFilesFromDb, deleteFileFromHistory } from './sqlite_persistence';
import { getSafeContentDisposition } from './utils/header_encoder';

export const statsRouter = Router();

function safeDecode(str: any): string {
  if (!str) return '';
  const s = Array.isArray(str) ? String(str[0]) : String(str);
  try {
    return decodeURIComponent(s).trim();
  } catch {
    return s.trim();
  }
}

function parseQueryString(val: any): string {
  if (Array.isArray(val)) val = val[0];
  if (val === undefined || val === null) return '';
  return String(val).trim();
}

function scope(req: Request) {
  return scopedTradeRows(db.files.values(), parseQueryString(req.query.file_id));
}
function importerScope(req: Request) {
  const result = scope(req);
  const importer = safeDecode(req.params.importer).toLowerCase();
  const country = parseQueryString(req.query.country).toLowerCase();
  const start = parseQueryString(req.query.start);
  const end = parseQueryString(req.query.end);
  // Country must explicitly qualify the company identity.
  const rows = !country || country === 'all' ? [] : result.rows.filter(r =>
    r.importer.toLowerCase() === importer && r.country.toLowerCase() === country &&
    ((!start && !end) || (/^\d{4}-\d{2}-\d{2}/.test(r.date) && (!start || r.date.slice(0,10) >= start) && (!end || r.date.slice(0,10) <= end))));
  return { ...result, rows };
}
function share(value: number | null, total: number | null) {
  return value === null || total === null ? null : total > 0 ? Math.round(value / total * 1000) / 10 : 0;
}

// One atomic grouped dataset snapshot for the selected-file dashboard.
statsRouter.get('/files/:fileId/analysis', (req: Request, res: Response) => {
  try {
    const file = db.files.get(String(req.params.fileId));
    if (!file) return res.status(404).json({ error: 'Selected file no longer exists.' });
    const filters = {
      country: parseQueryString(req.query.country), importer: parseQueryString(req.query.importer),
      start_date: parseQueryString(req.query.start_date), end_date: parseQueryString(req.query.end_date),
    };
    if (Object.values(filters).some(value => value.length > 2000)) return res.status(400).json({ error: 'Invalid analysis filter.' });
    return res.json(fileStatsAnalysis(file, filters));
  } catch (error: any) {
    return res.status(500).json({ error: error?.message || 'Failed to calculate grouped analysis' });
  }
});

statsRouter.get('/summary', (req, res) => {
  res.json(scopedOverview(scope(req)));
});
statsRouter.get('/countries', (req, res) => {
  const result = scope(req);
  res.json(buckets(result.rows, r => r.country).map(([country, rows]) => ({
    country, importers_count: distinct(rows, 'importer'), records_count: rows.length,
    ...reviewedTotal(rows, result.overlap),
  })).sort((a,b) => a.country.localeCompare(b.country)));
});
statsRouter.get('/countries/:country/importers', (req, res) => {
  const result = scope(req);
  const country = safeDecode(req.params.country).toLowerCase();
  const matches = !country || country === 'all' ? [] : result.rows.filter(r => r.country.toLowerCase() === country);
  res.json(buckets(matches.filter(r => r.importer !== 'Unknown Importer'), r => r.importer).map(([importer, rows]) => ({
    importer, exporters_count: distinct(rows, 'exporter'), shipments_count: rows.length,
    ...reviewedTotal(rows, result.overlap),
  })).sort((a,b) => a.importer.localeCompare(b.importer)));
});
statsRouter.get('/importers/:importer/summary', (req, res) => {
  const result = importerScope(req);
  res.json({ country: parseQueryString(req.query.country), importer: safeDecode(req.params.importer),
    total_exporters: distinct(result.rows, 'exporter'), total_shipments: result.rows.length,
    ...countryTotal(result.rows, result.overlap) });
});
statsRouter.get('/importers/:importer/products', (req, res) => {
  const result = importerScope(req);
  const total = reviewedTotal(result.rows, result.overlap);
  res.json(buckets(result.rows, r => r.product).map(([product, rows]) => {
    const money = reviewedTotal(rows, result.overlap);
    // Individual source quantities remain in shipment records; aggregate quantity
    // across possibly overlapping files is deliberately left unknown.
    return { product, quantity: !result.overlap && rows.length === 1 ? rows[0].quantity : null,
      unit: rows.length === 1 ? rows[0].unit : '', shipments: rows.length, ...money,
      percentage: share(money.total_value, total.total_value) };
  }));
});
statsRouter.get('/importers/:importer/exporters', (req, res) => {
  const result = importerScope(req);
  const total = reviewedTotal(result.rows, result.overlap);
  res.json(buckets(result.rows, r => r.exporter).map(([exporter, rows]) => {
    const money = reviewedTotal(rows, result.overlap);
    return { exporter, products_count: new Set(rows.map(r => r.product)).size, shipments: rows.length,
      ...money, percentage: share(money.total_value, total.total_value) };
  }));
});
statsRouter.get('/importers/:importer/shipments', (req, res) => {
  const result = importerScope(req);
  const exporter = parseQueryString(req.query.exporter).toLowerCase();
  const product = parseQueryString(req.query.product).toLowerCase();
  res.json(result.rows.filter(r => (!exporter || r.exporter.toLowerCase().includes(exporter)) &&
    (!product || r.product.toLowerCase().includes(product))).sort((a,b) => b.date.localeCompare(a.date)));
});
statsRouter.get('/importers/:importer/export', (req, res) => {
  const result = importerScope(req);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', getSafeContentDisposition('edgeview_importer_report.csv'));
  res.send(generateCsvData(SCOPED_TRADE_COLUMNS, result.rows));
});

// 9. GET /api/stats/history-files -> List all real uploaded files saved in History DB
statsRouter.get('/history-files', async (req: Request, res: Response) => {
  try {
    const historyFiles = await getHistoryFilesFromDb();
    const formatted = historyFiles.map((f) => ({
      id: f.id,
      file_name: f.file_name,
      uploaded_at: f.uploaded_at,
      row_count: f.row_count,
      ...reviewHistoryAmount(db.files.get(f.id)),
      unique_countries: f.unique_countries,
      unique_importers: f.unique_importers,
      source: f.source,
      file_type: f.file_type,
      size: f.size,
    }));

    res.json({
      success: true,
      data: formatted,
    });
  } catch (err: any) {
    console.error('Failed to fetch history files:', err);
    res.status(500).json({
      success: false,
      error: err?.message || 'Failed to fetch history files',
    });
  }
});

// 10. DELETE /api/stats/history-files/:id -> Delete a file and its records permanently from History DB
statsRouter.delete('/history-files/:id', async (req: Request, res: Response) => {
  try {
    const fileId = req.params.id;
    if (!fileId) {
      return res.status(400).json({
        success: false,
        error: 'File ID is required',
      });
    }

    // Delete from SQLite disk storage
    const deletedFromDisk = await deleteFileFromHistory(fileId);

    const fileInMem = db.files.get(fileId);
    const fileName = fileInMem ? fileInMem.name : 'Uploaded file';
    let historyCleanupError: string | null = null;
    let legacyUnassignedRetained = 0;

    // Exact ID only, even if the file is no longer in memory. The primary
    // JSON deletion above is already durable.
    try {
      legacyUnassignedRetained = await deleteHistoryDatasetIndex(fileId, fileInMem?.name);
    } catch (sqlErr: any) {
      historyCleanupError = String(sqlErr?.message || sqlErr);
      console.warn('Failed to durably purge history_data rows during delete:', sqlErr);
    }

    db.files.delete(fileId);

    // Re-sync company contacts and prune contacts that no longer have a
    // source file so stale companies do not persist until restart.
    db.syncCompaniesFromFiles();
    db.pruneOrphanedContacts();

    if (historyCleanupError) {
      return res.status(207).json({
        success: true,
        partial: true,
        message: `File "${fileName}" was deleted durably, but derived history cleanup needs retry.`,
        deleted_id: fileId,
        persisted: deletedFromDisk,
        warning: historyCleanupError,
      });
    }
    if (legacyUnassignedRetained > 0) {
      return res.status(207).json({
        success: true, partial: true, deleted_id: fileId, persisted: deletedFromDisk,
        code: 'LEGACY_HISTORY_UNASSIGNED', legacy_unassigned_retained: legacyUnassignedRetained,
        message: 'File and its identified history were deleted. Legacy filename-only records were retained because their ownership cannot be established.',
      });
    }
    return res.json({
      success: true,
      message: `File "${fileName}" and its ID-scoped history records were permanently deleted.`,
      deleted_id: fileId,
      persisted: deletedFromDisk,
    });
  } catch (err: any) {
    console.error('Failed to delete history file:', err);
    res.status(500).json({
      success: false,
      error: err?.message || 'Failed to delete file from history',
    });
  }
});

