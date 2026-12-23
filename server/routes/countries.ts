import { Router, Request, Response } from 'express';
import { getAllDatasetRows } from '../dataset_rows';

export const countriesRouter = Router();

function safeDecode(str: any): string {
  if (!str) return '';
  const s = Array.isArray(str) ? String(str[0]) : String(str);
  try {
    return decodeURIComponent(s).trim();
  } catch {
    return s.trim();
  }
}

function getRowsForFile(req: Request) {
  const scope = req.query.file_id;
  if (scope === undefined) return getAllDatasetRows();
  if (typeof scope !== 'string' || !scope.trim()) return [];
  return getAllDatasetRows(scope);
}

// GET /api/countries — list all countries with importer counts
countriesRouter.get('/', (req: Request, res: Response) => {
  const rows = getRowsForFile(req);
  const countryImporters = new Map<string, Set<string>>();

  for (const r of rows) {
    if (!countryImporters.has(r.country)) {
      countryImporters.set(r.country, new Set());
    }
    if (r.importer && r.importer !== 'Unknown Importer') {
      countryImporters.get(r.country)!.add(r.importer);
    }
  }

  const sortedCountries = Array.from(countryImporters.keys()).sort((a, b) =>
    a.localeCompare(b, undefined, { sensitivity: 'base' })
  );

  const result = sortedCountries.map((c) => ({
    country: c,
    importers_count: countryImporters.get(c)!.size,
  }));

  res.json(result);
});

// GET /api/countries/:country/summary — summary stats for a country
countriesRouter.get('/:country/summary', (req: Request, res: Response) => {
  try {
    const countryParam = safeDecode(req.params.country).toLowerCase();
    const rows = getRowsForFile(req);

    const matched = rows.filter((r) => r.country.toLowerCase() === countryParam);

    const importers = new Set<string>();
    const exporters = new Set<string>();
    let totalExportValue = 0;

    for (const r of matched) {
      if (r.importer && r.importer !== 'Unknown Importer') importers.add(r.importer);
      if (r.exporter && r.exporter !== 'Unknown Exporter') exporters.add(r.exporter);
      totalExportValue += r.total_value;
    }

    const displayCountry = matched.length > 0 ? matched[0].country : safeDecode(req.params.country);

    res.json({
      country: displayCountry,
      importers_count: importers.size,
      total_export_value: Math.round(totalExportValue * 100) / 100,
      exporters_count: exporters.size,
    });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to fetch country summary' });
  }
});

// GET /api/countries/:country/importers — importers for a country
countriesRouter.get('/:country/importers', (req: Request, res: Response) => {
  try {
    const countryParam = safeDecode(req.params.country).toLowerCase();
    const rows = getRowsForFile(req);

    const matched = rows.filter((r) => r.country.toLowerCase() === countryParam);

    const importerMap = new Map<string, { importer: string; total_export_value: number; exporters: Set<string> }>();

    for (const r of matched) {
      if (!importerMap.has(r.importer)) {
        importerMap.set(r.importer, {
          importer: r.importer,
          total_export_value: 0,
          exporters: new Set(),
        });
      }
      const item = importerMap.get(r.importer)!;
      item.total_export_value += r.total_value;
      if (r.exporter && r.exporter !== 'Unknown Exporter') {
        item.exporters.add(r.exporter);
      }
    }

    const result = Array.from(importerMap.values())
      .map((item) => ({
        importer: item.importer,
        total_export_value: Math.round(item.total_export_value * 100) / 100,
        exporters_count: item.exporters.size,
      }))
      .sort((a, b) => a.importer.localeCompare(b.importer, undefined, { sensitivity: 'base' }));

    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to fetch country importers' });
  }
});

// GET /api/countries/:country/:importer/details — details for country+importer
countriesRouter.get('/:country/:importer/details', (req: Request, res: Response) => {
  try {
    const countryParam = safeDecode(req.params.country).toLowerCase();
    const importerParam = safeDecode(req.params.importer).toLowerCase();
    const rows = getRowsForFile(req);

    const matched = rows.filter(
      (r) =>
        r.country.toLowerCase() === countryParam && r.importer.toLowerCase() === importerParam
    );

    const aggregated = new Map<string, { exporter: string; product: string; quantity: number; unit: string; total_value: number }>();

    for (const r of matched) {
      const key = `${r.exporter}_${r.product}_${r.unit}`;
      if (!aggregated.has(key)) {
        aggregated.set(key, {
          exporter: r.exporter,
          product: r.product,
          quantity: 0,
          unit: r.unit,
          total_value: 0,
        });
      }
      const item = aggregated.get(key)!;
      item.quantity += r.quantity;
      item.total_value += r.total_value;
    }

    const result = Array.from(aggregated.values())
      .map((item) => ({
        exporter: item.exporter,
        product: item.product,
        quantity: Math.round(item.quantity * 100) / 100,
        unit: item.unit,
        total_value: Math.round(item.total_value * 100) / 100,
      }))
      .sort((a, b) => a.exporter.localeCompare(b.exporter, undefined, { sensitivity: 'base' }));

    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to fetch country importer details' });
  }
});
