import express from 'express';
import multer from 'multer';
import { db } from '../db';
import { parseFile, ParsedResult } from '../parsers';
import { computeSummary } from '../summary';
import { clearPartialUploadHistory } from '../history_cleanup';
import {
  saveFileToDb,
  computeFileHash,
  findFileByHash,
  deleteFileFromHistory,
} from '../sqlite_persistence';

export const uploadRouter = express.Router();

const ALLOWED_EXTENSIONS = ['nvl', 'dbf', 'csv', 'tsv', 'xlsx', 'docx', 'txt'];

// Configure multer storage
const storage = multer.memoryStorage();
const upload = multer({
  storage,
  limits: { fileSize: 50 * 1024 * 1024 }, // 50MB limit
});

// Middleware to catch Multer errors (e.g. file size limit) gracefully as JSON
function uploadFileHandler(req: express.Request, res: express.Response, next: express.NextFunction) {
  res.setHeader('Content-Type', 'application/json');
  
  upload.single('file')(req, res, (err: any) => {
    if (err) {
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          return res.status(400).json({
            success: false,
            error: 'File size exceeds the 50MB maximum limit.',
            code: 'FILE_TOO_LARGE',
            details: 'Maximum allowed file size is 50MB.',
          });
        }
        return res.status(400).json({
          success: false,
          error: `Upload error: ${err.message}`,
          code: 'MULTER_ERROR',
          details: err.message,
        });
      }
      return res.status(400).json({
        success: false,
        error: err?.message || 'File upload failed',
        code: 'UPLOAD_FAILED',
      });
    }
    next();
  });
}

// File Upload Handler Route
async function handleUpload(req: express.Request, res: express.Response) {
  res.setHeader('Content-Type', 'application/json');

  try {
    // 1. Validate File Existence
    if (!req.file) {
      return res.status(400).json({
        success: false,
        error: 'No file provided. Please attach a file to upload.',
        code: 'NO_FILE_PROVIDED',
      });
    }

    // 2. Validate File Content & Size
    if (req.file.size === 0 || !req.file.buffer || req.file.buffer.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'Uploaded file is empty (0 bytes). Please upload a valid file.',
        code: 'EMPTY_FILE',
      });
    }

    const originalName = req.file.originalname || 'uploaded_file';
    const ext = originalName.split('.').pop()?.toLowerCase() || '';

    // 3. Validate File Extension
    if (ext && !ALLOWED_EXTENSIONS.includes(ext)) {
      return res.status(400).json({
        success: false,
        error: `Unsupported file type ".${ext}". Allowed formats: NVL, DBF, CSV, Excel (XLSX/XLS), DOCX, TXT.`,
        code: 'UNSUPPORTED_FILE_TYPE',
        details: `Allowed extensions: ${ALLOWED_EXTENSIONS.join(', ')}`,
      });
    }

    const buffer = req.file.buffer;
    const fileHash = computeFileHash(buffer);

    // 4. Check for Duplicate Files
    try {
      const existingFile = await findFileByHash(fileHash);
      if (existingFile) {
        db.files.set(existingFile.id, existingFile);
        db.syncCompaniesFromFiles();
        return res.status(200).json({
          success: true,
          data: existingFile,
          duplicate: true,
          message: 'File already exists in database',
          ...existingFile,
        });
      }
    } catch (hashErr) {
      console.warn('Duplicate check warning:', hashErr);
    }

    // 5. Graceful Parser Execution
    let parsed: ParsedResult;
    let warningMessage: string | undefined;

    try {
      parsed = await parseFile(originalName, buffer);
      if (parsed.error) throw new Error(parsed.error);
      if (!parsed.rows || parsed.rows.length === 0) {
        warningMessage = 'Parsing completed, but no data records were found in the file. Some columns or data might be missing or unformatted.';
      }
    } catch (parseErr: any) {
      console.warn('File parsing rejected:', parseErr);
      return res.status(422).json({
        success: false,
        error: 'The uploaded file could not be parsed safely. Verify the file format and try again.',
        code: 'FILE_PARSE_FAILED',
      });
    }

    // 6. Compute Summary safely
    let summary: any;
    try {
      summary = computeSummary(parsed.columns, parsed.rows);
    } catch (sumErr) {
      console.warn('Compute summary warning:', sumErr);
      summary = {
        total_rows: parsed.rows?.length || 0,
        exporters_count: 0,
        importers_count: 0,
        total_cost_usd: 0,
        exporters_list: [],
        importers_list: [],
      };
    }

    const fileRecord = {
      id: `file-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      name: originalName,
      file_type: parsed.file_type,
      size: req.file.size,
      upload_time: new Date().toISOString(),
      columns: parsed.columns || [],
      rows: parsed.rows || [],
      summary,
      raw_text: parsed.raw_text,
      doc_tables: parsed.doc_tables,
      source_manifest: parsed.source_manifest,
      source_byte_length: parsed.source_byte_length,
      source_row_ids: parsed.source_manifest?.rows.filter(row => !row.deleted).map(row => row.source_row_id),
    };

    // 7. Durable persistence must succeed before the in-memory dataset is
    // published or a 201 response is returned. Otherwise a disk-full/permission
    // failure could look successful until the next restart.
    let jsonPersisted = false;
    let sqlDb: any = null;
    try {
      await saveFileToDb(fileRecord, fileHash, 'real');
      jsonPersisted = true;

      // Insert rows scoped to this persisted file id. Clear only this id so a
      // same-named file or interrupted retry cannot delete another file's rows.
      const { getDb } = await import('../sqlite');
      sqlDb = await getDb();
      await clearPartialUploadHistory(sqlDb, fileRecord.id);
      if (parsed.rows && parsed.rows.length > 0) {
        const stmt = await sqlDb.prepare(`
          INSERT INTO history_data (
            be_link, be_date, hs_code, item, importer, exporter, country, tot_fc, qty, unit, agent_name, file_name, file_id
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const r of parsed.rows) {
          await stmt.run(
            r.be_link || r.BE_LINK || r['BE Link'] || '',
            r.be_date || r.BE_DATE || r['BE Date'] || r.Date || '',
            r.hs_code || r.HS_CODE || r['HS Code'] || '',
            r.item || r.Item || r.ITEM || '',
            r.importer || r.Importer || r.IMPORTER || r.BUYER || '',
            r.exporter || r.Exporter || r.EXPORTER || r.SUPPLIER || '',
            r.country || r.Country || r.COUNTRY || r.ORIGIN || '',
            typeof r['Total Value (USD)'] === 'number' ? r['Total Value (USD)'] : (typeof r['Total FC (USD)'] === 'number' ? r['Total FC (USD)'] : (typeof r.TOT_FC === 'number' ? r.TOT_FC : 0)),
            typeof r.Qty === 'number' ? r.Qty : (typeof r.QTY === 'number' ? r.QTY : 0),
            r.unit || r.UNT || r.Unit || r.UNIT || '',
            r.agent_name || r.AGENT_NAME || r['Agent Name'] || '',
            originalName,
            fileRecord.id
          );
        }
        await stmt.finalize();
      }

    } catch (dbErr: any) {
      console.error('Durable save error during upload:', dbErr);
      // Prevent a half-saved JSON record from turning the next retry into a
      // false duplicate success when history_data was not durably completed.
      if (jsonPersisted) {
        try { await deleteFileFromHistory(fileRecord.id); }
        catch (rollbackErr) { console.error('Failed to roll back primary upload record:', rollbackErr); }
      }
      if (sqlDb) {
        try {
          await clearPartialUploadHistory(sqlDb, fileRecord.id);
          await sqlDb.flush();
        } catch (cleanupErr) {
          console.error('Failed to clean partial history_data upload state:', cleanupErr);
        }
      }
      const code = dbErr?.code === 'PERSISTENCE_READ_FAILED' ? 'PERSISTENCE_READ_FAILED' : dbErr?.code === 'DISK_FULL' ? 'DISK_FULL' : 'PERSISTENCE_WRITE_FAILED';
      return res.status(507).json({
        success: false,
        code,
        error: code === 'PERSISTENCE_READ_FAILED'
          ? 'EdgeView could not safely read the existing dataset database. Your original data was preserved; restore a verified backup before uploading.'
          : code === 'DISK_FULL'
            ? 'EdgeView could not save the uploaded dataset because storage is full.'
            : 'EdgeView could not durably save the uploaded dataset.',
        recoverable: true,
        remediation: code === 'DISK_FULL' ? 'Free disk space and retry the upload.' : 'Check file permissions/storage health and retry.',
      });
    }

    db.files.set(fileRecord.id, fileRecord);

    // 8. Sync Contacts
    try {
      db.syncCompaniesFromFiles();
    } catch (syncErr) {
      console.error('Sync companies warning during upload:', syncErr);
    }

    // 8.5. Memory Optimization: Purge heavy raw_text string only.
    // Full dataset rows stay in memory so paginated /api/files/:id/data, CSV export and
    // full-dataset processing keep working for large files. HTTP responses omit the raw rows.
    fileRecord.raw_text = undefined;

    // 9. Return Lightweight Metadata JSON Response for Fast Client-Side Transfer
    const fileRecordResponse = {
      ...fileRecord,
      rows: [], // Omit raw rows array from HTTP payload; client queries /api/files/:id/data for paginated view
    };

    return res.status(201).json({
      success: true,
      message: 'File uploaded and parsed successfully',
      data: fileRecordResponse,
      warning: warningMessage,
      ...fileRecordResponse,
    });
  } catch (err: any) {
    console.error('File upload route error:', err);
    return res.status(500).json({
      success: false,
      error: err?.message || 'An unexpected error occurred while processing the file upload.',
      code: err?.code || 'INTERNAL_SERVER_ERROR',
      details: process.env.NODE_ENV === 'development' ? err?.message : undefined,
    });
  }
}

// Detect text encoding without mutating the uploaded bytes. Returns the best
// guess plus a confidence level so callers can request manual override.
export function detectEncoding(buffer: Buffer): { encoding: string; confidence: 'high' | 'medium' | 'low'; replaced: boolean } {
  if (buffer.length >= 3 && buffer[0] === 0xEF && buffer[1] === 0xBB && buffer[2] === 0xBF) {
    return { encoding: 'UTF-8', confidence: 'high', replaced: false };
  }
  if (buffer.length >= 2 && buffer[0] === 0xFF && buffer[1] === 0xFE) {
    return { encoding: 'UTF-16 LE', confidence: 'high', replaced: false };
  }
  if (buffer.length >= 2 && buffer[0] === 0xFE && buffer[1] === 0xFF) {
    return { encoding: 'UTF-16 BE', confidence: 'high', replaced: false };
  }
  // Strict UTF-8 validity check.
  let validUtf8 = true;
  let i = 0;
  while (i < buffer.length) {
    const b = buffer[i];
    if (b < 0x80) { i += 1; continue; }
    if (b >= 0xC2 && b <= 0xDF && i + 1 < buffer.length && buffer[i + 1] >= 0x80 && buffer[i + 1] <= 0xBF) { i += 2; continue; }
    if (b >= 0xE0 && b <= 0xEF && i + 2 < buffer.length && buffer[i + 1] >= 0x80 && buffer[i + 1] <= 0xBF && buffer[i + 2] >= 0x80 && buffer[i + 2] <= 0xBF) { i += 3; continue; }
    if (b >= 0xF0 && b <= 0xF4 && i + 3 < buffer.length && buffer[i + 1] >= 0x80 && buffer[i + 1] <= 0xBF && buffer[i + 2] >= 0x80 && buffer[i + 2] <= 0xBF && buffer[i + 3] >= 0x80 && buffer[i + 3] <= 0xBF) { i += 4; continue; }
    validUtf8 = false;
    break;
  }
  if (validUtf8) {
    // Node's utf8 decoder is lenient; compare round-trip to detect substitution.
    const decoded = buffer.toString('utf8');
    const reencoded = Buffer.from(decoded, 'utf8');
    const replaced = Buffer.byteLength(decoded, 'utf8') !== buffer.length || !reencoded.equals(buffer);
    return { encoding: 'UTF-8', confidence: replaced ? 'medium' : 'high', replaced };
  }
  return { encoding: 'latin1', confidence: 'low', replaced: true };
}

export function suggestFieldMappings(columns: string[]): Array<{ field: string; suggestedColumn: string | null; confidence: 'high' | 'medium' | 'low'; candidates: string[] }> {
  const standardFields: Array<{ field: string; aliases: string[] }> = [
    { field: 'Date', aliases: ['date', 'be_date', 'be_date_1', 'be_dt', 'ship_date', 'shipment_date'] },
    { field: 'Importer', aliases: ['importer', 'importer_name', 'buyer_name', 'buyer', 'consignee'] },
    { field: 'Country', aliases: ['country', 'country_name', 'origin', 'origin_country', 'destination_country'] },
    { field: 'Exporter', aliases: ['exporter', 'exporter_name', 'supplier_name', 'supplier', 'seller'] },
    { field: 'Item', aliases: ['item', 'item_name', 'product_name', 'goods_description'] },
    { field: 'Total FC (USD)', aliases: ['tot_fc', 'total_fc_usd', 'total_value_usd', 'invoice_value'] },
  ];
  // Whitespace-normalized lowercase column names for discovery without changing raw labels.
  const colLower = columns.map(c => c.trim().toLowerCase());
  return standardFields.map(({ field, aliases }) => {
    const candidates: string[] = [];
    let suggestedColumn: string | null = null;
    let confidence: 'high' | 'medium' | 'low' = 'low';
    const fieldLower = field.toLowerCase();
    for (let i = 0; i < colLower.length; i++) {
      const col = colLower[i];
      const isExactMatch = col === fieldLower;
      const isAliasMatch = aliases.some(a => a.toLowerCase() === col);
      if (isExactMatch || isAliasMatch) {
        candidates.push(columns[i]);
        if (suggestedColumn === null) {
          suggestedColumn = columns[i];
          // Exact name match = high confidence; alias match = medium.
          // Multiple candidates for the same field => ambiguity => downgrade.
          confidence = isExactMatch ? 'high' : 'medium';
        }
      }
    }
    // Ambiguity: more than one candidate for the same target field means the
    // suggestion cannot be relied upon without manual confirmation.
    if (candidates.length > 1) {
      confidence = 'low';
    }
    return { field, suggestedColumn, confidence, candidates };
  });
}

// Dry-run import preview: parses the uploaded file WITHOUT persisting anything.
// Returns detected format, encoding, columns, row sample and suggested field
// mappings so a caller can review and override before confirming import.
async function previewUpload(req: express.Request, res: express.Response) {
  res.setHeader('Content-Type', 'application/json');
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, error: 'No file provided.', code: 'NO_FILE_PROVIDED' });
    }
    if (req.file.size === 0 || !req.file.buffer || req.file.buffer.length === 0) {
      return res.status(400).json({ success: false, error: 'Uploaded file is empty.', code: 'EMPTY_FILE' });
    }
    const originalName = req.file.originalname || 'uploaded_file';
    const buffer = req.file.buffer;
    const encoding = detectEncoding(buffer);

    const parsed = await parseFile(originalName, buffer);
    if (parsed.error) {
      return res.status(422).json({ success: false, error: 'The uploaded file could not be parsed safely. Verify the file format and try again.', code: 'FILE_PARSE_FAILED', encoding });
    }

    const columns = parsed.columns || [];
    const sampleRows = (parsed.rows || []).slice(0, 5);

    return res.status(200).json({
      success: true,
      fileName: originalName,
      fileType: parsed.file_type,
      encoding,
      byteLength: parsed.source_byte_length ?? buffer.length,
      columnCount: columns.length,
      columns,
      rowCount: parsed.rows ? parsed.rows.length : 0,
      sampleRows,
      fieldSuggestions: suggestFieldMappings(columns),
      sourceManifest: parsed.source_manifest ? { ...parsed.source_manifest, source_file_path: undefined } : undefined,
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || 'Import preview failed.', code: 'IMPORT_PREVIEW_FAILED' });
  }
}

// Support all upload route variations regardless of mount point (/api, /files/upload, /upload, etc.)
const UPLOAD_PATHS = ['/', '/upload', '/files/upload', '/api/upload', '/api/files/upload'];

uploadRouter.post(UPLOAD_PATHS, uploadFileHandler, handleUpload);
uploadRouter.post('/preview', uploadFileHandler, previewUpload);

// Handle non-POST methods on upload endpoints gracefully with JSON
uploadRouter.all(UPLOAD_PATHS, (req, res, next) => {
  if (req.method === 'POST') return next();
  res.setHeader('Content-Type', 'application/json');
  return res.status(405).json({
    success: false,
    error: `Method ${req.method} not allowed for upload endpoint. Please use POST.`,
    code: 'METHOD_NOT_ALLOWED',
  });
});
uploadRouter.all('/preview', (req, res) => {
  res.setHeader('Content-Type', 'application/json');
  return res.status(405).json({
    success: false,
    error: `Method ${req.method} not allowed for import preview. Please use POST.`,
    code: 'METHOD_NOT_ALLOWED',
  });
});

