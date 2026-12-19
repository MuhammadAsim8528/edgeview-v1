import type { Express } from 'express';
import type { FileRecord } from '../db';
import { scopedTradeRows, scopedOverview, countryTotal, buckets, distinct, SCOPED_TRADE_COLUMNS } from '../scoped_trade_projection';
import { selectDatasetView } from '../file_view';
import { generateCsvData } from '../export_manager';
import { getSafeContentDisposition } from '../utils/header_encoder';

function safeDecode(str: unknown): string {
  if (!str) return '';
  const s = Array.isArray(str) ? String(str[0]) : String(str);
  try {
    return decodeURIComponent(s).trim();
  } catch {
    return s.trim();
  }
}

function parseQueryString(val: unknown): string {
  if (Array.isArray(val)) val = val[0];
  if (val === undefined || val === null) return '';
  return String(val).trim();
}

export function registerCountryRoutes(app: Express, getFiles: () => ReadonlyMap<string, FileRecord>) {
  // Country reports share the reviewed grouped projection; mixed file snapshots
  // remain as separate source-backed rows and do not claim an additive USD total.
  function countryScope(fileId?: string) {
    return scopedTradeRows(getFiles().values(), fileId);
  }

  app.get('/api/export/country/csv', (req, res) => {
    try {
      const scope = countryScope(parseQueryString(req.query.file_id));
      if (!scope.rows.length) return res.status(404).json({ error: 'No country data available to export' });
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', getSafeContentDisposition('edgeview_country_report.csv'));
      res.send(generateCsvData(SCOPED_TRADE_COLUMNS, scope.rows));
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed to export country report CSV' });
    }
  });

  app.get('/api/countries/overview', (req, res) => {
    try {
      const fileId = parseQueryString(req.query.file_id);
      const file = fileId ? getFiles().get(fileId) : undefined;
      if (fileId && !file) return res.status(404).json({ error: 'Selected file no longer exists.' });
      const scope = countryScope(fileId);
      const overview = scopedOverview(scope);
      const viewFilters = { group_shipments: 'true' };
      const view = file ? selectDatasetView(file, viewFilters) : null;
      res.json({ ...overview, view_revision: view?.revision ?? null, view_filters: viewFilters });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed to load country overview' });
    }
  });

  app.get('/api/countries', (req, res) => {
    const { rows } = countryScope(parseQueryString(req.query.file_id));
    res.json(buckets(rows, r => r.country).map(([country, records]) => ({
      country, importers_count: distinct(records, 'importer'),
    })).sort((a,b) => a.country.localeCompare(b.country, undefined, { sensitivity: 'base' })));
  });

  app.get('/api/countries/:country/summary', (req, res) => {
    try {
      const country = safeDecode(req.params.country);
      const scope = countryScope(parseQueryString(req.query.file_id));
      const matched = scope.rows.filter(r => r.country.toLowerCase() === country.toLowerCase());
      res.json({ country, importers_count: distinct(matched, 'importer'),
        exporters_count: distinct(matched, 'exporter'), ...countryTotal(matched, scope.overlap) });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed to fetch country summary' });
    }
  });

  app.get('/api/countries/:country/importers', (req, res) => {
    try {
      const country = safeDecode(req.params.country);
      const scope = countryScope(parseQueryString(req.query.file_id));
      const matched = scope.rows.filter(r => r.country.toLowerCase() === country.toLowerCase());
      res.json(buckets(matched, r => r.importer).map(([importer, records]) => ({
        importer, exporters_count: distinct(records, 'exporter'), ...countryTotal(records, scope.overlap),
      })).sort((a,b) => a.importer.localeCompare(b.importer, undefined, { sensitivity: 'base' })));
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed to fetch country importers' });
    }
  });

  app.get('/api/countries/:country/:importer/details', (req, res) => {
    try {
      const country = safeDecode(req.params.country).toLowerCase();
      const importer = safeDecode(req.params.importer).toLowerCase();
      const scope = countryScope(parseQueryString(req.query.file_id));
      // Do not aggregate away source identity, or add quantities across overlapping snapshots.
      const rows = scope.rows.filter(r => r.country.toLowerCase() === country && r.importer.toLowerCase() === importer);
      res.json(rows.sort((a,b) => a.exporter.localeCompare(b.exporter, undefined, { sensitivity: 'base' })));
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed to fetch country importer details' });
    }
  });
}
