import { Router } from 'express';
import { db } from '../db';
import { normalizeRow, groupShipmentRows, matchesTradeFilter } from '../../shared/grouping';
import { hasSiblingFileWithName, purgeHistoryRowsForFile } from '../history_cleanup';
import { computeFileHash, deleteFileFromHistory, saveFileToDb } from '../sqlite_persistence';

export const filesRouter = Router();

// 1. Files Endpoints
filesRouter.get('/api/files', (req, res) => {
  try {
    const fileList = Array.from(db.files.values()).map((f) => ({
      id: f.id || '',
      name: f.name || 'Untitled File',
      file_type: f.file_type || 'Unknown',
      size: f.size || 0,
      upload_time: f.upload_time || new Date().toISOString(),
      columns: f.columns || [],
      total_rows: Array.isArray(f.rows) ? f.rows.length : 0,
      summary: f.summary || {},
    }));
    res.json(fileList);
  } catch (err: any) {
    console.error('Error in /api/files route:', err);
    res.status(500).json({ error: err?.message || 'Failed to load files', success: false });
  }
});

filesRouter.get('/api/files/:id', (req, res) => {
  try {
    const rawId = req.params.id;
    let decodedId = rawId;
    try {
      decodedId = decodeURIComponent(rawId);
    } catch (_) {}

    const file = db.getFileById(decodedId) || db.getFileById(rawId);
    if (!file) {
      return res.status(404).json({
        success: false,
        error: `File not found for ID: "${rawId}"`,
        code: 'FILE_NOT_FOUND',
      });
    }
    const includeRows = req.query.include_rows === 'true';
    res.json({
      ...file,
      rows: includeRows ? (file.rows || []).map(normalizeRow) : [],
    });
  } catch (err: any) {
    console.error('Error fetching file details:', err);
    res.status(500).json({
      success: false,
      error: err?.message || 'Failed to fetch file details',
    });
  }
});

// Explicit endpoint to save current file to History DB
filesRouter.post(['/api/files/:id/save-to-history', '/api/stats/save-to-history'], async (req, res) => {
  try {
    const fileId = req.params.id || req.body?.file_id;
    if (!fileId) {
      return res.status(400).json({ success: false, error: 'File ID is required' });
    }
    const file = db.getFileById(fileId);
    if (!file) {
      return res.status(404).json({ success: false, error: 'File not found in active session' });
    }

    const fileHash = computeFileHash(Buffer.from(JSON.stringify(file.rows || [])));
    const saved = await saveFileToDb(file, fileHash, 'real');

    return res.json({
      success: true,
      message: 'Data saved to History successfully',
      data: saved,
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || 'Failed to save file to history' });
  }
});

// Optimized Paginated Data Endpoint with filter, sort, limit, offset & grouping support
filesRouter.get('/api/files/:id/data', (req, res) => {
  try {
    const file = db.getFileById(req.params.id);
    if (!file) {
      return res.status(404).json({ error: 'File not found' });
    }

    const limit = req.query.limit === undefined ? 50 : Number(req.query.limit);
    const offset = req.query.offset === undefined ? 0 : Number(req.query.offset);
    if ((req.query.limit !== undefined && (typeof req.query.limit !== 'string' || !/^\d+$/.test(req.query.limit))) || !Number.isInteger(limit) || limit < 1 || limit > 1000
      || (req.query.offset !== undefined && (typeof req.query.offset !== 'string' || !/^\d+$/.test(req.query.offset))) || !Number.isSafeInteger(offset) || offset < 0) return res.status(400).json({ error: 'Pagination requires limit 1–1000 and a non-negative integer offset.' });
    const search = (req.query.search as string || '').toLowerCase().trim();
    const sortBy = req.query.sort_by as string;
    const sortKey = ({ importer: 'Importer', exporter: 'Exporter', country: 'Country', date: 'Date', item: 'Item', product: 'Item', total_fc_usd: 'Total Value (USD)', 'Total Value (USD)': 'Total Value (USD)', 'Total FC (USD)': 'Total FC (USD)', TOT_FC: 'TOT_FC' } as Record<string, string>)[sortBy] || sortBy;
    const sortDir = (req.query.sort_dir as string || 'asc').toLowerCase();

    const isGrouped = req.query.group_shipments === 'true' || req.query.group === 'true';
    const productFilter = (req.query.product as string || '').toLowerCase().trim();
    const countryFilter = (req.query.country as string || '').toLowerCase().trim();
    const importerFilter = (req.query.importer as string || '').toLowerCase().trim();
    const startDate = (req.query.start_date as string || '').trim();
    const endDate = (req.query.end_date as string || '').trim();

    let rows = (file.rows || []).map(normalizeRow);

    if (isGrouped) {
      rows = groupShipmentRows(rows);
    }

    if (productFilter) {
      rows = rows.filter((r) => String(r.Item || r.item || '').toLowerCase().includes(productFilter));
    }

    if (countryFilter) {
      rows = rows.filter((r) => matchesTradeFilter(String(r.Country || r.country || ''), countryFilter, 'country', isGrouped));
    }

    if (importerFilter) {
      rows = rows.filter((r) => matchesTradeFilter(String(r.Importer || r.importer || ''), importerFilter, 'importer', isGrouped));
    }

    if (startDate || endDate) {
      rows = rows.filter((r) => {
        const d = String(r.Date || r.date || '').trim();
        if (!d) return true;
        if (startDate && d < startDate) return false;
        if (endDate && d > endDate) return false;
        return true;
      });
    }

    if (search) {
      rows = rows.filter((r) =>
        Object.values(r).some((v) => String(v).toLowerCase().includes(search))
      );
    }

    if (sortBy) {
      rows = [...rows].sort((a, b) => {
        const valueForSort = (row: Record<string, any>) => {
          const aliases: Record<string, string[]> = {
            Importer: ['Importer', 'importer', 'IMPORTER', 'importer_name', 'Importer_Name', 'BUYER', 'Buyer', 'BUYER_NAME', 'buyer_name', 'CONSIGNEE', 'Consignee', 'Customer_Name', 'customer_name'],
            Exporter: ['Exporter', 'exporter', 'EXPORTER', 'exporter_name', 'Exporter_Name', 'SELLER', 'Seller', 'SUPPLIER', 'Supplier', 'SUPPLIER_NAME', 'Supplier_Name', 'SHIPPER', 'shipper'],
            Country: ['Country', 'country', 'COUNTRY', 'cntry', 'CNTRY', 'origin', 'ORIGIN', 'country_name', 'Country_Name', 'COUNTRY_NAME'],
            Item: ['Item', 'item', 'ITEM', 'PRODUCT', 'Product', 'product_name', 'Product_Name', 'description', 'DESCRIPTION', 'Drug_Class', 'drug_class', 'CAT_NUMBER', 'cat_number', 'commodity'],
            Date: ['Date', 'date', 'BE_DATE', 'be_date', 'BE_DATE_1', 'DATE', 'be_dt', 'shipment_date', 'SHIP_DATE', 'Shipment_Date', 'Ship_Date'],
            'Total Value (USD)': ['Total Value (USD)', 'Total FC (USD)', 'total_fc_usd', 'TOT_FC', 'tot_fc', 'total_cost_usd', 'VAL_USD', 'Invoice_Value', 'AV_FC', 'DV_FC'],
            'Total FC (USD)': ['Total FC (USD)', 'Total Value (USD)', 'total_fc_usd', 'TOT_FC', 'tot_fc', 'total_cost_usd', 'VAL_USD', 'Invoice_Value', 'AV_FC', 'DV_FC'],
            TOT_FC: ['TOT_FC', 'Total Value (USD)', 'Total FC (USD)', 'total_fc_usd', 'tot_fc'],
          };
          for (const key of [sortKey, ...(aliases[sortKey] || [])]) {
            if (row[key] !== undefined && row[key] !== null && row[key] !== '') return row[key];
          }
          return '';
        };
        const valA = valueForSort(a);
        const valB = valueForSort(b);
        if (typeof valA === 'number' && typeof valB === 'number') {
          return sortDir === 'asc' ? valA - valB : valB - valA;
        }
        const strA = String(valA ?? '').toLowerCase();
        const strB = String(valB ?? '').toLowerCase();
        if (strA < strB) return sortDir === 'asc' ? -1 : 1;
        if (strA > strB) return sortDir === 'asc' ? 1 : -1;
        return 0;
      });
    }

    const paginatedRows = rows.slice(offset, offset + limit);

    res.json({
      id: file.id,
      file_id: file.id,
      name: file.name,
      total_count: rows.length,
      total_rows: rows.length,
      limit,
      offset,
      columns: file.columns,
      rows: paginatedRows,
      data: paginatedRows,
      filter_options: {
        countries: file.summary?.countries_list || [],
        importers: file.summary?.importers_list || [],
      },
    });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to fetch file data' });
  }
});

// File upload routes handled by uploadRouter (/api/files/upload and /api/upload)

// Delete File
filesRouter.delete('/api/files/:id', async (req, res) => {
  try {
    const id = req.params.id;
    if (!db.files.has(id)) {
      return res.status(404).json({ error: 'File not found' });
    }

    const file = db.files.get(id)!;

    // 1. Persist the primary file deletion first so it cannot reappear after
    // restart. JSON persistence throws on an undurable write.
    const diskDeleted = await deleteFileFromHistory(id);

    // 2. Purge the derived shipment index and cross an explicit durability
    // barrier before claiming all associated history was removed.
    let historyCleanupError: string | null = null;
    try {
      const { getDb } = await import('../sqlite');
      const sqliteDb = await getDb();
      await purgeHistoryRowsForFile(sqliteDb, id, file.name, hasSiblingFileWithName(db.files.values(), id, file.name));
      await sqliteDb.flush();
    } catch (sqlErr: any) {
      historyCleanupError = String(sqlErr?.message || sqlErr);
      console.warn('Delete history_data durability warning:', sqlErr);
    }

    // 3. Memory follows the durable primary store even if derived-index cleanup
    // needs repair, preventing runtime state from disagreeing with restart state.
    db.files.delete(id);

    // 4. Re-sync company contacts and prune contacts that no longer have a
    //    source file so stale companies do not persist until restart.
    try {
      db.syncCompaniesFromFiles();
      db.pruneOrphanedContacts();
    } catch (syncErr) {
      console.warn('Sync companies warning during delete:', syncErr);
    }

    if (historyCleanupError) {
      return res.status(207).json({
        success: true,
        partial: true,
        message: 'File deletion was durably saved, but derived history cleanup needs retry.',
        deleted_id: id,
        persisted: diskDeleted,
        warning: historyCleanupError,
      });
    }
    return res.json({
      success: true,
      message: 'File and associated history records deleted durably',
      deleted_id: id,
      persisted: diskDeleted,
    });
  } catch (err: any) {
    console.error('File delete route error:', err);
    return res.status(500).json({ error: err?.message || 'Failed to delete file' });
  }
});

// Reset / Re-seed sample data
filesRouter.post('/api/sample-data/seed', (req, res) => {
  if (process.env.EDGEVIEW_ENABLE_SAMPLE_DATA !== '1') return res.status(404).json({ error: 'Sample data is disabled.' });
  db.seedInitialData();
  res.json({ success: true, message: 'Sample files reseeded successfully' });
});
