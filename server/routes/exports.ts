import { Router } from 'express';
import fs from 'fs';
import crypto from 'node:crypto';
import JSZip from 'jszip';
import { db } from '../db';
import { getAllDatasetRows } from '../dataset_rows';
import { getHistoryFilesFromDb } from '../sqlite_persistence';
import {
  contactReportColumns,
  flattenContactReportRows,
  FULL_DATASET_COLUMNS,
  generateCsvData,
  generateXlsxWorkbook,
  processExportRequest,
  transformFullDatasetRecords,
} from '../export_manager';
import { buildContactReport } from '../contact_report_model';
import { ExportValidationError } from '../export_validation';
import { getSafeAsciiHeaderValue, getSafeContentDisposition } from '../utils/header_encoder';
import { resolveDbfSourcePath } from '../source_manifest';

export const exportRouter = Router();

// Helpers for security hardening and input parsing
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

function sanitizeCSVCell(val: any): string {
  if (val === null || val === undefined) return '""';
  let str = String(val);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

// Unified Global Export Manager Endpoint
exportRouter.post('/api/export', async (req, res) => {
  try {
    const payload = req.body;
    if (payload?.file_id) {
      if (payload.dataset !== 'files' || typeof payload.file_id !== 'string' || payload.file_id.length > 200) return res.status(400).json({ error: 'Invalid dataset file export reference.', code: 'INVALID_EXPORT_REQUEST' });
      const file = db.getFileById(payload.file_id);
      if (!file) return res.status(404).json({ error: 'Dataset file not found.', code: 'EXPORT_FILE_NOT_FOUND' });
      payload.records = file.rows || [];
    }
    if (!payload || !payload.dataset || !payload.format) {
      return res.status(400).json({ error: 'Invalid export payload. Required: dataset and format.' });
    }

    const { buffer, contentType, filename, failedFormats } = await processExportRequest(payload);

    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', getSafeContentDisposition(filename || 'export'));
    if (failedFormats && failedFormats.length > 0) {
      res.setHeader('X-Export-Failed-Formats', getSafeAsciiHeaderValue(failedFormats));
    }

    return res.send(buffer);
  } catch (err: any) {
    console.error('Unified Export Error:', err);
    if (err instanceof ExportValidationError) return res.status(400).json({ error: err.message, code: 'INVALID_EXPORT_REQUEST' });
    return res.status(500).json({ error: err?.message || 'Failed to process export request' });
  }
});

// Lossless source export/recovery: original bytes and compact provenance are
// returned separately from the six-column presentation exports.
exportRouter.get('/api/files/:id/source-export', (req, res) => {
  const file = db.getFileById(req.params.id);
  if (!file) return res.status(404).json({ success: false, code: 'EXPORT_FILE_NOT_FOUND', message: 'Dataset file not found.' });
  const manifest = file.source_manifest;
  const sourcePath = manifest ? resolveDbfSourcePath(manifest) : null;
  if (!sourcePath || !fs.existsSync(sourcePath)) {
    return res.status(409).json({ success: false, code: 'SOURCE_BYTES_UNAVAILABLE', message: 'Original source bytes are not available for this dataset.' });
  }
  const bytes = fs.readFileSync(sourcePath);
  if (crypto.createHash('sha256').update(bytes).digest('hex') !== manifest.file_sha256) {
    return res.status(409).json({ success: false, code: 'SOURCE_INTEGRITY_MISMATCH', message: 'Original source bytes failed integrity verification.' });
  }
  const filename = `${file.name.replace(/\.[^/.]+$/, '')}.source.zip`;
  const archive = new JSZip();
  archive.file('source.dbf', bytes);
  archive.file('manifest.json', JSON.stringify(manifest, null, 2));
  return archive.generateAsync({ type: 'nodebuffer' }).then(buffer => {
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', getSafeContentDisposition(filename));
    res.send(buffer);
  }).catch(err => {
    console.error('Source export failed:', err);
    res.status(500).json({ success: false, code: 'SOURCE_EXPORT_FAILED', message: 'Lossless source export failed.' });
  });
});

// 5. CSV Export Endpoint
exportRouter.get('/api/export/csv/:fileId', (req, res) => {
  try {
    const file = db.getFileById(req.params.fileId);
    if (!file || !file.rows || file.rows.length === 0) {
      return res.status(404).json({ error: 'No data to export for this file' });
    }

    const transformed = transformFullDatasetRecords(file.rows);
    const csvContent = generateCsvData(FULL_DATASET_COLUMNS, transformed);
    const baseName = (file.name || 'export').replace(/\.[^/.]+$/, '');
    const exportFilename = `${baseName}_export.csv`;

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', getSafeContentDisposition(exportFilename));
    res.send(csvContent);
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to export CSV' });
  }
});

exportRouter.post('/api/export/blocks', (req, res) => {
  try {
    const { company_ids } = req.body;
    let contacts = Array.from(db.contacts.values());
    if (company_ids && Array.isArray(company_ids)) {
      contacts = contacts.filter(c => company_ids.includes(c.id));
    }
    
    // Sort by name
    contacts.sort((a, b) => a.company_name.localeCompare(b.company_name));

    const htmlContent = `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>EdgeView Contact Block Export</title>
  <style>
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      background-color: #f3f4f6;
      color: #111827;
      margin: 0;
      padding: 32px;
    }
    h1 {
      text-align: center;
      margin-bottom: 32px;
    }
    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(350px, 1fr));
      gap: 24px;
    }
    .card {
      background: #ffffff;
      border: 1px solid #e5e7eb;
      border-radius: 12px;
      padding: 24px;
      box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.1);
    }
    .card-title {
      font-size: 1.25rem;
      font-weight: 700;
      margin-top: 0;
      margin-bottom: 8px;
    }
    .card-meta {
      font-size: 0.875rem;
      color: #6b7280;
      margin-bottom: 16px;
    }
    .field {
      margin-bottom: 12px;
      font-size: 0.95rem;
    }
    .label {
      font-weight: 600;
      color: #374151;
      display: inline-block;
      min-width: 80px;
    }
    .empty {
      color: #9ca3af;
      font-style: italic;
    }
  </style>
</head>
<body>
  <h1>EdgeView Exported Company Profiles</h1>
  <div class="grid">
    ${contacts.map(c => {
      const cAny = c as any;
      return `
      <div class="card">
        <h2 class="card-title">${c.company_name}</h2>
        <div class="card-meta">Added: ${new Date(cAny.first_seen || c.last_updated || Date.now()).toLocaleDateString()}</div>
        <div class="field"><span class="label">Industry:</span> ${cAny.industry || '<span class="empty">N/A</span>'}</div>
        <div class="field"><span class="label">Website:</span> ${cAny.website ? `<a href="${cAny.website}" target="_blank">${cAny.website}</a>` : '<span class="empty">N/A</span>'}</div>
        <div class="field"><span class="label">Email:</span> ${c.email || '<span class="empty">N/A</span>'}</div>
        <div class="field"><span class="label">Phone:</span> ${c.phone || '<span class="empty">N/A</span>'}</div>
        <div class="field"><span class="label">Address:</span> ${cAny.address || '<span class="empty">N/A</span>'}</div>
        <div class="field"><span class="label">LinkedIn:</span> ${c.linkedin ? `<a href="${c.linkedin}" target="_blank">View Profile</a>` : '<span class="empty">N/A</span>'}</div>
      </div>
    `;
    }).join('')}
  </div>
</body>
</html>
    `;

    res.setHeader('Content-Type', 'text/html');
    res.setHeader('Content-Disposition', getSafeContentDisposition('edgeview_blocks.html'));
    res.send(htmlContent.trim());
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to export blocks' });
  }
});

// Export Professional Report (DOCX / PDF / CSV / XLSX / ALL)
exportRouter.all(['/api/export/report', '/api/export/docx', '/api/export/pdf'], async (req, res) => {
  try {
    const { generateDocxReport } = await import('../docx_report');
    const { generatePdfReport } = await import('../pdf_report');
    const {
      generateInternationalImporterDirectoryDocx,
    } = await import('../docx_stream');
    const {
      generateInternationalImporterDirectoryPdf,
    } = await import('../pdf_report');
    const {
      getInternationalImporterDirectory,
      flattenInternationalImporterRows,
      INTERNATIONAL_IMPORTER_COLUMNS,
    } = await import('../international_importer_directory');
    const { getDb } = await import('../sqlite');
    const sqliteDb = await getDb();

    let companyIds: string[] = [];
    let format: 'docx' | 'pdf' | 'xlsx' | 'csv' | 'all' = 'docx';
    let report_type: 'importer' | 'exporter' | 'both' | 'international_importer' = 'importer';

    if (req.path.includes('pdf')) format = 'pdf';
    if (req.path.includes('docx')) format = 'docx';

    if (req.method === 'POST' && req.body) {
      if (Array.isArray(req.body.company_ids)) companyIds = req.body.company_ids;
      if (['pdf', 'docx', 'xlsx', 'csv', 'all'].includes(req.body.format)) {
        format = req.body.format;
      }
      if (['exporter', 'importer', 'both', 'international_importer'].includes(req.body.report_type)) {
        report_type = req.body.report_type;
      }
    } else if (req.query) {
      if (Array.isArray(req.query.company_ids)) {
        companyIds = req.query.company_ids as string[];
      } else if (typeof req.query.company_ids === 'string') {
        companyIds = (req.query.company_ids as string).split(',');
      }
      if (['pdf', 'docx', 'xlsx', 'csv', 'all'].includes(req.query.format as string)) {
        format = req.query.format as any;
      }
      if (['exporter', 'importer', 'both', 'international_importer'].includes(req.query.report_type as string)) {
        report_type = req.query.report_type as any;
      }
    }

    let contactsToExport = Array.from(db.contacts.values());
    if (companyIds.length > 0) {
      const idSet = new Set(companyIds);
      contactsToExport = contactsToExport.filter((c) => idSet.has(c.id));
    }

    if (contactsToExport.length === 0) {
      return res.status(400).json({ error: 'No contacts selected or available to export' });
    }

    // Export the current V1 contact projection only. The retired autonomous
    // engine's contact_cache is deliberately not consulted.
    const enrichedContacts = await Promise.all(
      contactsToExport.map(async (c) => {
        return {
          id: c.id,
          company_name: c.company_name,
          type: c.type,
          ceo: c.ceo,
          email: c.email,
          phone: c.phone,
          whatsapp: c.whatsapp,
          linkedin: c.linkedin,
          website: (c as any).website,
          address: (c as any).address,
          industry: (c as any).industry,
          country: (c as any).country,
          fax_numbers: (c as any).fax_numbers || [],
          emails_list: (c as any).emails_list || (c.email ? [c.email] : []),
          phones_list: (c as any).phones_list || (c.phone ? [c.phone] : []),
          linkedin_urls: (c as any).linkedin_urls || [],
          addresses: (c as any).addresses || ((c as any).address ? [{ address: (c as any).address }] : []),
          contact_persons: (c as any).contact_persons || [],
          decision_makers: (c as any).decision_makers || [],
          socials: (c as any).socials || [],
          sources: (c as any).sources || [],
        };
      })
    );

    const zip = new (await import('jszip')).default();
    const { TradeRelationshipResolver } = await import('../trade_relationship_resolver');

    // Build the trade index ONCE (single pass over the dataset) so that every
    // importer/exporter below resolves its history in O(1).
    const tradeIndex = await TradeRelationshipResolver.buildTradeIndex();

    // Build normalized reports (once each) from the pre-built trade index so that
    // CSV/XLSX/PDF/DOCX all share the exact same logical directory structure.
    const reportCache = new Map<'importer' | 'exporter', any>();
    const getReport = async (rt: 'importer' | 'exporter') => {
      if (!reportCache.has(rt)) {
        reportCache.set(rt, await buildContactReport(enrichedContacts as any, rt, tradeIndex));
      }
      return reportCache.get(rt)!;
    };

    // International Importer Directory — built once, consumed by every format.
    const getInternationalDirectory = async () => {
      return getInternationalImporterDirectory(enrichedContacts as any, tradeIndex);
    };

    const generateCSVBuffer = async () => {
      if (report_type === 'international_importer') {
        const columns = INTERNATIONAL_IMPORTER_COLUMNS;
        const rows = flattenInternationalImporterRows(await getInternationalDirectory(), columns as any);
        const headers = columns.map((col: any) => sanitizeCSVCell(col.header)).join(',');
        const rowLines = rows.map((rec: any) =>
          columns.map((col: any) => sanitizeCSVCell(rec[col.key] ?? '')).join(',')
        );
        return '\uFEFF' + [headers, ...rowLines].join('\r\n');
      }
      const rt: 'importer' | 'exporter' = report_type === 'exporter' ? 'exporter' : 'importer';
      const columns = contactReportColumns(rt);
      const rows = flattenContactReportRows(await getReport(rt), columns);
      const headers = columns.map((col) => sanitizeCSVCell(col.header)).join(',');
      const rowLines = rows.map((rec: any) =>
        columns.map((col) => sanitizeCSVCell(rec[col.key] ?? '')).join(',')
      );
      return '\uFEFF' + [headers, ...rowLines].join('\r\n');
    };

    const generateXLSXBuffer = async () => {
      if (report_type === 'international_importer') {
        const columns = INTERNATIONAL_IMPORTER_COLUMNS;
        const rows = flattenInternationalImporterRows(await getInternationalDirectory(), columns as any);
        return generateXlsxWorkbook('International Importers', columns as any, rows);
      }
      const rt: 'importer' | 'exporter' = report_type === 'exporter' ? 'exporter' : 'importer';
      const columns = contactReportColumns(rt);
      const rows = flattenContactReportRows(await getReport(rt), columns);
      return generateXlsxWorkbook('Contact Directory', columns, rows);
    };

    if (format === 'csv') {
      const csvContent = await generateCSVBuffer();
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        getSafeContentDisposition(
          report_type === 'international_importer' ? 'EdgeView_International_Importer_Directory.csv' : 'EdgeView_Contact_Directory.csv'
        )
      );
      return res.send(csvContent);
    }

    if (format === 'xlsx') {
      const xlsxBuf = await generateXLSXBuffer();
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader(
        'Content-Disposition',
        getSafeContentDisposition(
          report_type === 'international_importer' ? 'EdgeView_International_Importer_Directory.xlsx' : 'EdgeView_Contact_Directory.xlsx'
        )
      );
      return res.send(xlsxBuf);
    }

    if (format === 'pdf') {
      if (report_type === 'both') {
        const impPdf = await generatePdfReport(enrichedContacts, 'importer', tradeIndex);
        const expPdf = await generatePdfReport(enrichedContacts, 'exporter', tradeIndex);
        zip.file('EdgeView_Importer_Report.pdf', impPdf);
        zip.file('EdgeView_Exporter_Report.pdf', expPdf);
        const zipBuf = await zip.generateAsync({ type: 'nodebuffer' });

        res.setHeader('Content-Type', 'application/zip');
        res.setHeader('Content-Disposition', getSafeContentDisposition('EdgeView_Contact_Reports_PDF.zip'));
        return res.send(zipBuf);
      } else if (report_type === 'international_importer') {
        const pdfBuffer = await generateInternationalImporterDirectoryPdf(enrichedContacts, tradeIndex);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', getSafeContentDisposition('EdgeView_International_Importer_Directory.pdf'));
        return res.send(pdfBuffer);
      } else {
        const pdfBuffer = await generatePdfReport(enrichedContacts, report_type, tradeIndex);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', getSafeContentDisposition(`EdgeView_${report_type}_report.pdf`));
        return res.send(pdfBuffer);
      }
    }

    if (format === 'docx') {
      if (report_type === 'both') {
        const impDocx = await generateDocxReport(enrichedContacts, 'importer', tradeIndex);
        const expDocx = await generateDocxReport(enrichedContacts, 'exporter', tradeIndex);
        zip.file('EdgeView_Importer_Report.docx', impDocx);
        zip.file('EdgeView_Exporter_Report.docx', expDocx);
        const zipBuf = await zip.generateAsync({ type: 'nodebuffer' });

        res.setHeader('Content-Type', 'application/zip');
        res.setHeader('Content-Disposition', getSafeContentDisposition('EdgeView_Contact_Reports_DOCX.zip'));
        return res.send(zipBuf);
      } else if (report_type === 'international_importer') {
        const docxBuffer = await generateInternationalImporterDirectoryDocx(enrichedContacts, tradeIndex);
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
        res.setHeader('Content-Disposition', getSafeContentDisposition('EdgeView_International_Importer_Directory.docx'));
        return res.send(docxBuffer);
      } else {
        const docxBuffer = await generateDocxReport(enrichedContacts, report_type, tradeIndex);
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
        res.setHeader('Content-Disposition', getSafeContentDisposition(`EdgeView_${report_type}_report.docx`));
        return res.send(docxBuffer);
      }
    }

    if (format === 'all') {
      // Create ZIP of all requested assets
      const csvStr = await generateCSVBuffer();
      const xlsxBuf = await generateXLSXBuffer();
      const intlNaming = report_type === 'international_importer';
      zip.file(intlNaming ? 'EdgeView_International_Importer_Directory.csv' : 'EdgeView_Contact_Directory.csv', csvStr);
      zip.file(intlNaming ? 'EdgeView_International_Importer_Directory.xlsx' : 'EdgeView_Contact_Directory.xlsx', xlsxBuf);

      if (report_type === 'importer' || report_type === 'both') {
        const impPdf = await generatePdfReport(enrichedContacts, 'importer', tradeIndex);
        zip.file('EdgeView_Importer_Report.pdf', impPdf);
        const impDocx = await generateDocxReport(enrichedContacts, 'importer', tradeIndex);
        zip.file('EdgeView_Importer_Report.docx', impDocx);
      }

      if (report_type === 'exporter' || report_type === 'both') {
        const expPdf = await generatePdfReport(enrichedContacts, 'exporter', tradeIndex);
        zip.file('EdgeView_Exporter_Report.pdf', expPdf);
        const expDocx = await generateDocxReport(enrichedContacts, 'exporter', tradeIndex);
        zip.file('EdgeView_Exporter_Report.docx', expDocx);
      }

      if (report_type === 'international_importer') {
        const intlPdf = await generateInternationalImporterDirectoryPdf(enrichedContacts, tradeIndex);
        zip.file('EdgeView_International_Importer_Directory.pdf', intlPdf);
        const intlDocx = await generateInternationalImporterDirectoryDocx(enrichedContacts, tradeIndex);
        zip.file('EdgeView_International_Importer_Directory.docx', intlDocx);
      }

      const zipBuf = await zip.generateAsync({ type: 'nodebuffer' });
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', getSafeContentDisposition('EdgeView_Contact_Directory_All_Formats.zip'));
      return res.send(zipBuf);
    }

    throw new Error(`Unsupported export format: ${format}`);
  } catch (err: any) {
    console.error('Failed to generate report:', err);
    res.status(500).json({ error: err?.message || 'Failed to generate report' });
  }
});

// Generic CSV export via POST body
exportRouter.post('/api/export/csv', (req, res) => {
  try {
    const { filename, columns, rows } = req.body;

    if (!rows || !Array.isArray(rows) || rows.length === 0) {
      return res.status(400).json({ error: 'No rows provided to export' });
    }

    const cols: string[] = columns && Array.isArray(columns) && columns.length > 0 ? columns : Object.keys(rows[0]);
    const headerRow = cols.map((c) => sanitizeCSVCell(c)).join(',');

    const dataRows = rows.map((row) =>
      cols
        .map((col) => sanitizeCSVCell(row[col]))
        .join(',')
    );

    const csvContent = [headerRow, ...dataRows].join('\n');
    const outName = filename ? String(filename) : 'pharma_viewer_export.csv';

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', getSafeContentDisposition(outName));
    res.send(csvContent);
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to export CSV' });
  }
});

// Export Full History CSV
exportRouter.get('/api/export/history/csv', async (req, res) => {
  try {
    const historyRecords = await getHistoryFilesFromDb();
    if (!historyRecords || historyRecords.length === 0) {
      return res.status(404).json({ error: 'No history records available to export' });
    }

    const headers = ['File ID', 'File Name', 'Uploaded At', 'Row Count', 'Total Value (USD)', 'Unique Countries', 'Unique Importers', 'Source'];
    const headerRow = headers.map((h) => sanitizeCSVCell(h)).join(',');

    const dataRows = historyRecords.map((r) =>
      [
        sanitizeCSVCell(r.id),
        sanitizeCSVCell(r.file_name),
        sanitizeCSVCell(r.uploaded_at),
        sanitizeCSVCell(r.row_count),
        sanitizeCSVCell(r.total_value),
        sanitizeCSVCell(r.unique_countries),
        sanitizeCSVCell(r.unique_importers),
        sanitizeCSVCell(r.source),
      ].join(',')
    );

    const csvContent = [headerRow, ...dataRows].join('\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', getSafeContentDisposition('edgeview_history_export.csv'));
    res.send(csvContent);
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to export history CSV' });
  }
});

// Export Country Report CSV
exportRouter.get('/api/export/country/csv', (req, res) => {
  try {
    const fileId = req.query.file_id as string;
    const rows = getAllDatasetRows(fileId);

    if (!rows || rows.length === 0) {
      return res.status(404).json({ error: 'No country data available to export' });
    }

    const headers = ['Country', 'Importer', 'Exporter', 'Product', 'Quantity', 'Unit', 'Total Value (USD)'];
    const headerRow = headers.map((h) => sanitizeCSVCell(h)).join(',');

    const dataRows = rows.map((r) =>
      [
        sanitizeCSVCell(r.country),
        sanitizeCSVCell(r.importer),
        sanitizeCSVCell(r.exporter),
        sanitizeCSVCell(r.product),
        sanitizeCSVCell(r.quantity),
        sanitizeCSVCell(r.unit),
        sanitizeCSVCell(r.total_value),
      ].join(',')
    );

    const csvContent = [headerRow, ...dataRows].join('\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', getSafeContentDisposition('edgeview_country_report.csv'));
    res.send(csvContent);
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to export country report CSV' });
  }
});
