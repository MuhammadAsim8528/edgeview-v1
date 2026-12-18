import ExcelJS from 'exceljs';
import mammoth from 'mammoth';
import { checkTextColumnCount, TextParseBudget, TextParseLimitError, TEXT_PARSE_LIMITS } from './text_parse_budget';

export interface ParsedResult {
  file_type: 'NVL' | 'DBF' | 'CSV' | 'Excel' | 'DOCX' | 'Unknown';
  columns: string[];
  source_columns?: string[];
  rows: Record<string, any>[];
  raw_text?: string;
  doc_tables?: Array<{ title?: string; rows: string[][] }>;
  error?: string;
}

/**
 * Custom NVL Parser
 * Format:
 * key1 = "value1"
 * key2 = "value2"
 * <blank line or '---' for new record>
 */
export function parseNVL(content: string): { columns: string[]; source_columns?: string[]; rows: Record<string, any>[] } {
  try {
    if (!content || typeof content !== 'string' || !content.trim()) {
      return { columns: ['Date', 'Item', 'Importer', 'Exporter', 'Total Value (USD)', 'Agent'], rows: [] };
    }

    const lines = content.split(/\r?\n/).map((l) => (l || '').trim()).filter((l) => l.length > 0);
    if (lines.length === 0) {
      return { columns: ['Date', 'Item', 'Importer', 'Exporter', 'Total Value (USD)', 'Agent'], rows: [] };
    }

    const DEFAULT_NVL_COLUMNS = [
      'BE_LINK', 'BE_DATE', 'HS_CODE', 'ITEM', 'IMPORTER', 'NTN',
      'EXPORTER', 'AGENT_NAME', 'ADD1', 'COUNTRY', 'QTY', 'GROSS',
      'NET', 'UNT', 'DV_FC', 'FC', 'DV_PAK', 'AV_FC', 'AV_PAK',
      'TOT_FC', 'LC_NO', 'LC_DATE', 'BE_TYPE', 'SIGN', 'PORT',
      'MRK', 'GROUP_LINK', 'DUTY', 'STAX', 'ITAX', 'AGENT_LINK',
      'INDEX_LINK', 'INDEX_DATE', 'IGM_LINK', 'IGM_DATE', 'COMP_LINK',
      'FRET', 'ORIGIN', 'SUPP', 'CITY', 'FOB'
    ];

    const SIX_NVL_COLUMNS = ['BE_DATE', 'ITEM', 'IMPORTER', 'EXPORTER', 'TOT_FC', 'AGENT_NAME'];

    const splitLineIntoCells = (line: string): string[] => {
      try {
        const lineStr = line ? String(line).trim() : '';
        if (!lineStr) return [];
        const delimiter = lineStr.includes('\t') ? '\t' : lineStr.includes(',') ? ',' : /\s{2,}/.test(lineStr) ? /\s{2,}/ : /\s+/;
        const cells = lineStr.split(delimiter, TEXT_PARSE_LIMITS.columns + 1);
        checkTextColumnCount(cells.length);
        return cells.map((c) => c.trim().replace(/^"|"$/g, ''));
      } catch (err) {
        if (err instanceof TextParseLimitError) throw err;
        return [line ? String(line) : ''];
      }
    };

    const columnMapping: Record<string, string> = {
      BE_DATE: 'Date',
      ITEM: 'Item',
      IMPORTER: 'Importer',
      EXPORTER: 'Exporter',
      AGENT_NAME: 'Agent',
      be_date: 'Date',
      item: 'Item',
      importer: 'Importer',
      exporter: 'Exporter',
      agent_name: 'Agent',
    };

    const reverseMapping: Record<string, string> = {
      Date: 'BE_DATE',
      Item: 'ITEM',
      Importer: 'IMPORTER',
      Exporter: 'EXPORTER',
      Agent: 'AGENT_NAME',
    };

    const requiredCols = ['Date', 'Item', 'Importer', 'Exporter', 'Total Value (USD)', 'Agent'];

    const firstLineCells = splitLineIntoCells(lines[0]);
    const hasHeader = firstLineCells.some((cell) =>
      /BE_DATE|BE_LINK|ITEM|IMPORTER|EXPORTER|TOT_FC|AGENT_NAME|HS_CODE|Date|Item|Importer|Exporter|Total FC|Agent/i.test(cell)
    );

    let headers: string[] = [];
    let dataLines: string[] = [];

    if (hasHeader) {
      headers = firstLineCells;
      dataLines = lines.slice(1);
    } else {
      dataLines = lines;
      headers = firstLineCells.length <= 10 ? SIX_NVL_COLUMNS : DEFAULT_NVL_COLUMNS;
    }

    const sourceHeadings = new Set(headers);
    const originalHeadings = hasHeader ? [...headers] : [];
    const rows: Record<string, any>[] = [];
    const budget = new TextParseBudget();
    const allColsSet = new Set<string>();

    headers.forEach((h) => {
      allColsSet.add(h);
      if (columnMapping[h]) allColsSet.add(columnMapping[h]);
    });
    requiredCols.forEach((rc) => allColsSet.add(rc));

    for (const line of dataLines) {
      if (line.startsWith('#') || line.startsWith('//')) continue;
      const cells = splitLineIntoCells(line);
      if (cells.length === 0) continue;
      budget.addRow(Math.max(headers.length, cells.length));

      const row: Record<string, any> = {};
      requiredCols.forEach((rc) => {
        row[rc] = '';
      });

      for (let colIdx = 0; colIdx < Math.max(headers.length, cells.length); colIdx++) {
        const colName = headers[colIdx] || `Column_${colIdx + 1}`;
        const val = cells[colIdx] ?? '';
        row[colName] = val;
        allColsSet.add(colName);

        if (columnMapping[colName] && !sourceHeadings.has(columnMapping[colName])) {
          const mappedKey = columnMapping[colName];
          row[mappedKey] = val;
          allColsSet.add(mappedKey);
        }
      }

      // Fill reverse keys if present
      for (const [newK, oldK] of Object.entries(reverseMapping)) {
        if (row[newK] && !sourceHeadings.has(oldK) && (!row[oldK] || row[oldK] === '')) {
          row[oldK] = row[newK];
          allColsSet.add(oldK);
        }
      }

      rows.push(row);
    }

    // Key-value fallback if rows empty or single cell key=value lines
    if (rows.length === 0) {
      let currentRecord: Record<string, any> = {};
      for (const rawLine of lines) {
        if (!rawLine || rawLine.startsWith('#') || rawLine.startsWith('//') || rawLine === '---') {
          if (Object.keys(currentRecord).length > 0) {
            rows.push({ ...currentRecord });
            currentRecord = {};
          }
          continue;
        }

        const eqIdx = rawLine.indexOf('=');
        if (eqIdx !== -1) {
          const key = rawLine.substring(0, eqIdx).trim();
          let val = rawLine.substring(eqIdx + 1).trim();
          if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
            val = val.substring(1, val.length - 1);
          }
          if (key in currentRecord && currentRecord[key] !== '') {
            rows.push({ ...currentRecord });
            currentRecord = { [key]: val };
          } else {
            currentRecord[key] = val;
          }
          allColsSet.add(key);
          if (!originalHeadings.includes(key)) originalHeadings.push(key);
          if (columnMapping[key]) allColsSet.add(columnMapping[key]);
        }
      }
      if (Object.keys(currentRecord).length > 0) {
        rows.push({ ...currentRecord });
      }
    }

    // Ensure all rows contain both mapped and raw keys
    const finalRows = rows.map((r) => {
      const newRow = { ...r };
      requiredCols.forEach((rc) => {
        if (newRow[rc] === undefined) newRow[rc] = '';
      });
      for (const [oldK, newK] of Object.entries(columnMapping)) {
        if (newRow[oldK] !== undefined && !sourceHeadings.has(newK) && (newRow[newK] === undefined || newRow[newK] === '')) {
          newRow[newK] = newRow[oldK];
        }
      }
      return newRow;
    });

    return {
      columns: Array.from(allColsSet),
      source_columns: originalHeadings,
      rows: finalRows,
    };
  } catch (err) {
    if (err instanceof TextParseLimitError) throw err;
    console.warn('parseNVL failed gracefully:', err);
    return { columns: [], rows: [] };
  }
}

// Explicit standard .dbf admission. The legacy NVL heuristic is a separate
// compatibility path: no new NVL interpretation or encoding is inferred.
function validateStandardDbf(buffer: Buffer) {
  const invalid = (reason: string): never => { throw new Error('Invalid or unsupported standard DBF: ' + reason + '. Export UTF-8 CSV from the original source software.'); };
  if (!buffer || buffer.length < 65 || buffer[0] !== 0x03) invalid('expected a complete dBASE III-compatible 0x03 header');
  if (buffer[29] !== 0 && buffer[29] !== 0x03) invalid('encoding is unsupported; only explicitly marked Windows-1252 or unmarked ASCII is accepted');
  for (let offset=12;offset<32;offset++) if (offset!==29 && buffer[offset]!==0) invalid('extended or unsupported table header');
  const records=buffer.readUInt32LE(4), header=buffer.readUInt16LE(8), width=buffer.readUInt16LE(10);
  if (header<65 || header>buffer.length || (header-33)%32!==0 || buffer[header-1]!==0x0d || !width) invalid('field descriptor length or terminator');
  const fieldCount=(header-33)/32;
  // A tiny fixed-width record can multiply into many row objects and aliases.
  // Apply the existing desktop materialization budget to physical rows,
  // including deleted rows, before scanning any record or allocating rows.
  if (fieldCount>TEXT_PARSE_LIMITS.columns || records>TEXT_PARSE_LIMITS.rows
    || records*(fieldCount+24)>TEXT_PARSE_LIMITS.cells) invalid('table exceeds safe parsing limits (512 columns, 100000 physical rows or 2000000 materialized cells)');
  const expected=header+records*width;
  if (buffer.length!==expected && !(buffer.length===expected+1 && buffer[expected]===0x1a)) invalid('declared record count and physical bytes disagree');
  const names=new Set<string>();
  let total=1;
  for (let offset=32;offset<header-1;offset+=32) {
    const raw=buffer.subarray(offset,offset+11), end=raw.indexOf(0);
    if (end<1 || end>10 || raw.subarray(end).some(value=>value!==0) || raw.subarray(0,end).some(value=>value>0x7f)) invalid('invalid original field name');
    const name=raw.subarray(0,end).toString('ascii'), key=name.toUpperCase();
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,9}$/.test(name) || /^(?:_edgeview_|__proto__$|prototype$|constructor$)/i.test(name) || names.has(key)) invalid('duplicate, reserved or invalid original field name');
    names.add(key);
    const type=String.fromCharCode(buffer[offset+11]), length=buffer[offset+16];
    if (buffer.subarray(offset+18,offset+32).some(value=>value!==0)) invalid('extended field flags');
    // The historical unmarked fixture omits decimal metadata despite storing
    // a decimal lexeme. Preserve the actual value, never infer/round to scale.
    if (!(type==='C' ? length>=1 && length<=254 : type==='N' ? length>=1 && length<=20 : type==='D' ? length===8 : type==='L' ? length===1 : false)) invalid('unsupported field type or width');
    total+=length;
  }
  if (total!==width) invalid('field widths disagree with physical record width');
  for (let i=0;i<records;i++) {
    const flag=buffer[header+i*width];
    if (flag!==0x20 && flag!==0x2a) invalid('invalid physical record deletion marker');
  }
}

const dbfCp1252 = new TextDecoder('windows-1252', {fatal:true});
const dbfUndefined1252=new Set([0x81,0x8d,0x8f,0x90,0x9d]);
function decodeStandardDbfField(bytes: Buffer, type: string, languageDriver: number): string {
  if (bytes.some(value=>value<0x20 || value===0x7f || (languageDriver===0 ? value>0x7f : dbfUndefined1252.has(value)))) {
    throw new Error('Invalid or unsupported standard DBF: control or unsupported encoding byte in active field.');
  }
  const text=(languageDriver===0x03 ? dbfCp1252.decode(bytes) : bytes.toString('ascii')).replace(/^ +| +$/g,'');
  if (type==='N' && text && !/^[+-]?\d+(?:\.\d+)?$/.test(text)) throw new Error('Invalid or unsupported standard DBF: malformed fixed numeric value.');
  return text;
}

/**
 * DBF Direct Binary Parser
 */
export function parseDBFBuffer(buffer: Buffer, legacyNvl = false): { columns: string[]; rows: Record<string, any>[] } {
  try {
    if (!legacyNvl) validateStandardDbf(buffer);
    if (!buffer || buffer.length === 0) return { columns: [], rows: [] };

    // Parse the DBF binary directly. This avoids routing untrusted DBF input
    // through a spreadsheet parser and keeps bounds checks explicit.
    if (buffer.length < 32) return { columns: [], rows: [] };

    const rawNumRecords = buffer.readUInt32LE(4);
    const headerLen = buffer.readUInt16LE(8);
    const recordLen = buffer.readUInt16LE(10);

    if (headerLen <= 0 || recordLen <= 0 || headerLen > buffer.length || (legacyNvl && headerLen >= buffer.length)) {
      return { columns: [], rows: [] };
    }

    const fields: Array<{ name: string; type: string; len: number }> = [];
    let offset = 32;

    while (offset < headerLen - 1 && buffer[offset] !== 0x0d) {
      if (offset + 32 > buffer.length) break;
      const name = buffer
        .subarray(offset, offset + 11)
        .toString('ascii')
        .replace(/\0/g, '')
        .trim();
      const type = String.fromCharCode(buffer[offset + 11]);
      const len = buffer[offset + 16];
      if (name) {
        fields.push({ name, type, len });
      }
      offset += 32;
    }

    if (fields.length === 0) return { columns: [], rows: [] };

    const columns = fields.map((f) => f.name);
    const rows: Record<string, any>[] = [];
    let recOffset = headerLen;

    const calculatedMax = Math.floor((buffer.length - headerLen) / recordLen);
    const numRecords = legacyNvl ? (rawNumRecords > 0 && rawNumRecords < 1000000 ? Math.min(rawNumRecords, calculatedMax) : calculatedMax) : rawNumRecords;

    for (let i = 0; i < numRecords; i++) {
      if (recOffset + recordLen > buffer.length) break;
      const recordBytes = buffer.subarray(recOffset, recOffset + recordLen);
      recOffset += recordLen;

      // Check deletion flag (0x2A is '*')
      if (recordBytes[0] === 0x2a) continue;

      const row: Record<string, any> = {};
      let colOffset = 1;

      for (const f of fields) {
        if (colOffset + f.len > recordBytes.length) break;
        const fieldBytes=recordBytes.subarray(colOffset,colOffset+f.len);
        const valStr=legacyNvl ? fieldBytes.toString('latin1').replace(/[\0\r\n]/g,'').trim()
          : decodeStandardDbfField(fieldBytes,f.type,buffer[29]);
        colOffset += f.len;

        if (f.type === 'N') {
          const num = Number(valStr);
          // Keep decimals and noncanonical lexemes as text so grouping can
          // add exact values and cannot mistake a rounded ID for another.
          row[f.name] = Number.isSafeInteger(num) && String(num) === valStr ? num : valStr;
        } else {
          row[f.name] = valStr;
        }
      }

      rows.push(row);
    }

    return { columns, rows };
  } catch (err) {
    if (!legacyNvl) throw err;
    console.warn('parseDBFBuffer failed gracefully:', err);
    return { columns: [], rows: [] };
  }
}

/**
 * Fallback Customs NVL Record Pattern Extractor
 */
function parseCustomsNVLRawText(text: string): { columns: string[]; rows: Record<string, any>[] } {
  try {
    if (!text || typeof text !== 'string') return { columns: [], rows: [] };

    const defaultCols = [
      'BE_LINK', 'BE_DATE', 'HS_CODE', 'ITEM', 'IMPORTER', 'NTN',
      'EXPORTER', 'AGENT_NAME', 'ADD1', 'COUNTRY', 'QTY', 'GROSS',
      'NET', 'UNT', 'DV_FC', 'FC', 'DV_PAK', 'AV_FC', 'AV_PAK',
      'TOT_FC', 'LC_NO', 'LC_DATE', 'BE_TYPE', 'SIGN', 'PORT',
      'MRK', 'GROUP_LINK', 'DUTY', 'STAX', 'ITAX', 'AGENT_LINK',
      'INDEX_LINK', 'INDEX_DATE', 'IGM_LINK', 'IGM_DATE', 'COMP_LINK',
      'FRET', 'ORIGIN', 'SUPP', 'CITY', 'FOB'
    ];

    // Regex pattern matching records like "IPAE-1112      202307133004.9099 ..."
    const matches = Array.from(text.matchAll(/([A-Z]{3,4}-\d+)\s+(\d{8})(\d{4}\.\d{4})?\s+(.*?)(?=\b[A-Z]{3,4}-\d+|\b[A-Z0-9]{6,8}\b|$)/gs));
    const rows: Record<string, any>[] = [];

    for (const m of matches) {
      const beLink = m[1] || '';
      const dateStr = m[2] || '';
      const hsCode = m[3] || '';
      const rest = m[4] || '';

      // Extract numbers from rest for QTY, AV_FC, AV_PAK, TOT_FC
      const numMatches = rest.match(/\d+\.\d{2,6}/g) || [];
      const textParts = rest.replace(/\d+\.\d{2,6}/g, ' ').split(/\s{2,}/).map(s => s.trim()).filter(Boolean);

      rows.push({
        BE_LINK: beLink,
        BE_DATE: dateStr,
        HS_CODE: hsCode,
        ITEM: textParts[0] || rest.substring(0, 80).trim(),
        IMPORTER: textParts[1] || '',
        EXPORTER: textParts[2] || textParts[3] || '',
        COUNTRY: textParts.find(p => /Sri Lanka|Somalia|Kenya|Uganda|Ghana|Nigeria|Thailand|Mauritius|United Kingdom|Barbados/i.test(p)) || '',
        TOT_FC: numMatches[numMatches.length - 1] || numMatches[0] || '',
        AGENT_NAME: textParts.find(p => /KHALID|AGENT|MUG/i.test(p)) || '',
      });
    }

    return { columns: defaultCols, rows };
  } catch (err) {
    console.warn('parseCustomsNVLRawText failed gracefully:', err);
    return { columns: [], rows: [] };
  }
}

export function standardizeDate(input: any): string {
  try {
    if (input === null || input === undefined) return '';
    const s = String(input).trim();
    if (!s) return '';

    // 1. YYYYMMDD
    if (/^\d{8}$/.test(s) && (s.startsWith('19') || s.startsWith('20'))) {
      return `${s.substring(0, 4)}-${s.substring(4, 6)}-${s.substring(6, 8)}`;
    }

    // 2. Excel serial number
    if (!isNaN(Number(s))) {
      const num = Number(s);
      if (num >= 1000 && num <= 90000) {
        const excelBase = new Date(Date.UTC(1899, 11, 30));
        const targetDate = new Date(excelBase.getTime() + Math.floor(num) * 86400000);
        if (!isNaN(targetDate.getTime())) {
          return targetDate.toISOString().split('T')[0];
        }
      }
    }

    // 3. Delimited Date: DD/MM/YYYY, MM/DD/YYYY, YYYY/MM/DD, DD-MM-YYYY
    const parts = s.split(/[\/\-\.]/);
    if (parts.length === 3) {
      const p1 = parseInt(parts[0], 10);
      const p2 = parseInt(parts[1], 10);
      const p3 = parseInt(parts[2], 10);

      // YYYY/MM/DD
      if (parts[0].length === 4 && !isNaN(p1) && !isNaN(p2) && !isNaN(p3)) {
        const year = p1;
        const month = String(Math.min(12, Math.max(1, p2))).padStart(2, '0');
        const day = String(Math.min(31, Math.max(1, p3))).padStart(2, '0');
        return `${year}-${month}-${day}`;
      }

      // DD/MM/YYYY or MM/DD/YYYY
      if (parts[2].length === 4 && !isNaN(p1) && !isNaN(p2) && !isNaN(p3)) {
        const year = p3;
        let day = p1;
        let month = p2;

        if (p1 > 12) {
          day = p1;
          month = p2;
        } else if (p2 > 12) {
          day = p2;
          month = p1;
        }

        const monthStr = String(Math.min(12, Math.max(1, month))).padStart(2, '0');
        const dayStr = String(Math.min(31, Math.max(1, day))).padStart(2, '0');
        return `${year}-${monthStr}-${dayStr}`;
      }
    }

    // 4. Native JS Date attempt
    const d = new Date(s);
    if (!isNaN(d.getTime())) {
      return d.toISOString().split('T')[0];
    }

    return s;
  } catch {
    return String(input || '');
  }
}

/**
 * Universal Parser based on File Extension / Content
 */
export async function parseFile(
  filename: string,
  buffer: Buffer
): Promise<ParsedResult> {
  try {
    if (!buffer || buffer.length === 0) {
      return { file_type: 'Unknown', columns: [], rows: [], raw_text: 'Empty file buffer received.', error: 'Empty file buffer received.' };
    }

    const ext = filename.split('.').pop()?.toLowerCase() || '';

    // Helper to ensure rows have normalized aliases and safe defaults without destructive overwrites
    const normalizeRowsList = (rowsList: Record<string, any>[]): Record<string, any>[] => {
      if (!Array.isArray(rowsList)) return [];
      const mapped = rowsList.map((r) => {
        if (!r || typeof r !== 'object') return {};
        const norm: Record<string, any> = { ...r };
        const addAlias = (key: string, value: any) => {
          if (!Object.hasOwn(r, key)) norm[key] = value;
        };

        const getVal = (...keys: string[]) => {
          for (const k of keys) {
            if (r[k] !== undefined && r[k] !== null) {
              const strVal = String(r[k]).trim();
              if (strVal !== '' && strVal !== 'undefined' && strVal !== 'null') {
                return r[k];
              }
            }
          }
          return '';
        };

        const beDate = getVal('BE_DATE', 'be_date', 'BE_DATE_1', 'BE_DT', 'shipment_date', 'SHIP_DATE', 'Date', 'date');
        const importer = getVal('IMPORTER', 'importer', 'importer_name', 'BUYER_NAME', 'Customer_Name', 'BUYER', 'CONSIGNEE', 'Importer');
        const country = getVal('COUNTRY', 'country', 'ORIGIN', 'origin', 'country_name', 'Country');
        const exporter = getVal('EXPORTER', 'exporter', 'exporter_name', 'SUPPLIER_NAME', 'Supplier_Name', 'SELLER', 'SUPPLIER', 'Exporter');
        const item = getVal('ITEM', 'item', 'product_name', 'Drug_Class', 'CAT_NUMBER', 'goods_description', 'Item');
        const explicitUsd = getVal('Total Value (USD)', 'Total FC (USD)', 'total_cost_usd', 'VAL_USD');
        const ntn = getVal('NTN', 'ntn', 'Ntn', 'NTN_NO');
        const hsCode = getVal('HS_CODE', 'hs_code', 'Hs_Code', 'HS Code');

        if (beDate) {
          addAlias('BE_DATE', beDate);
          addAlias('Date', standardizeDate(beDate));
        }
        if (importer) {
          addAlias('IMPORTER', importer);
          addAlias('Importer', importer);
        }
        if (country) {
          addAlias('COUNTRY', country);
          addAlias('Country', country);
        }
        if (exporter) {
          addAlias('EXPORTER', exporter);
          addAlias('Exporter', exporter);
        }
        if (item) {
          addAlias('ITEM', item);
          addAlias('Item', item);
        }
        if (explicitUsd !== '') {
          // Only explicitly USD source headings may generate another USD alias.
          addAlias('Total Value (USD)', explicitUsd);
          addAlias('Total FC (USD)', explicitUsd);
        }
        if (ntn) {
          addAlias('NTN', ntn);
        }
        if (hsCode) {
          addAlias('HS_CODE', hsCode);
          addAlias('HS Code', hsCode);
        }

        return norm;
      });

      return mapped;
    };

  // 1. NVL Files
  if (ext === 'nvl') {
    // A) Try DBF Binary parsing first because customs .nvl files are DBF binary tables
    let dbfRes = { columns: [] as string[], rows: [] as Record<string, any>[] };
    try {
      dbfRes = parseDBFBuffer(buffer,true);
    } catch (e) {
      console.warn('DBF buffer parse error for NVL file:', e);
    }

    if (dbfRes.rows && dbfRes.rows.length > 0) {
      const normRows = normalizeRowsList(dbfRes.rows);
      const colsSet = new Set<string>([...dbfRes.columns, 'Date', 'Country', 'Importer', 'Exporter', 'Total Value (USD)', 'Total FC (USD)', 'Item']);
      return {
        file_type: 'NVL',
        columns: Array.from(colsSet),
        source_columns: dbfRes.columns,
        rows: normRows,
      };
    }

    // B) Text NVL parsing fallback
    let latin1Text = '';
    try {
      latin1Text = buffer ? buffer.toString('latin1') : '';
    } catch (e) {
      latin1Text = '';
    }

    let nvlCols: string[] = [];
    let nvlRows: Record<string, any>[] = [];
    let nvlSourceCols: string[] = [];
    try {
      const res = parseNVL(latin1Text);
      nvlCols = res.columns || [];
      nvlSourceCols = res.source_columns || [];
      nvlRows = res.rows || [];
    } catch (e) {
      if (e instanceof TextParseLimitError) throw e;
      console.warn('Text NVL parse error:', e);
    }

    if (nvlRows && nvlRows.length > 0) {
      const normRows = normalizeRowsList(nvlRows);
      const colsSet = new Set<string>([...nvlCols, 'Date', 'Country', 'Importer', 'Exporter', 'Total Value (USD)', 'Total FC (USD)', 'Item']);
      return {
        file_type: 'NVL',
        columns: Array.from(colsSet),
        source_columns: nvlSourceCols,
        rows: normRows,
        raw_text: latin1Text,
      };
    }

    // C) Customs NVL raw text regex extractor fallback
    let rawCustomsRes = { columns: [] as string[], rows: [] as Record<string, any>[] };
    try {
      rawCustomsRes = parseCustomsNVLRawText(latin1Text);
    } catch (e) {
      console.warn('Customs NVL raw text parse error:', e);
    }

    const normRows = normalizeRowsList(rawCustomsRes.rows || []);
    const colsSet = new Set<string>([
      ...(rawCustomsRes.columns || []),
      'Date', 'Country', 'Importer', 'Exporter', 'Total Value (USD)', 'Total FC (USD)', 'Item'
    ]);

    return {
      file_type: 'NVL',
      columns: Array.from(colsSet),
      source_columns: [], // regex fallback names are inferred, not original headings
      rows: normRows,
      raw_text: latin1Text,
    };
  }

  // 2. DBF Files
  if (ext === 'dbf') {
    let decoded: ReturnType<typeof parseDBFBuffer>;
    try { decoded=parseDBFBuffer(buffer); }
    catch (error) { return { file_type:'DBF', columns:[], rows:[], error:error instanceof Error ? error.message : 'Invalid standard DBF.' }; }
    const { columns, rows } = decoded;
    const normRows = normalizeRowsList(rows);
    const colsSet = new Set<string>([...columns, 'Date', 'Country', 'Importer', 'Exporter', 'Total Value (USD)', 'Total FC (USD)', 'Item']);
    return {
      file_type: 'DBF',
      columns: Array.from(colsSet),
      source_columns: columns,
      rows: normRows,
    };
  }

  // 3. Excel Files (.xlsx, .xls)
  if (ext === 'xlsx' || ext === 'xls') {
    try {
      if (ext === 'xls') {
        return { file_type: 'Excel', columns: [], rows: [], error: 'Legacy .xls files are not accepted. Save the workbook as .xlsx and upload it again.' };
      }
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(buffer as any);
      const sheet = workbook.worksheets[0];
      if (!sheet) return { file_type: 'Excel', columns: [], rows: [], error: 'Workbook contains no worksheets.' };
      const headerRow = sheet.getRow(1);
      const columns: string[] = [];
      const width = Math.max(headerRow.cellCount, sheet.columnCount);
      for (let index = 1; index <= width; index += 1) {
        columns.push(headerRow.getCell(index).text.trim() || `Column_${index}`);
      }
      const rows: Record<string, any>[] = [];
      // actualRowCount counts populated rows, not their last physical index.
      // Iterate existing valued rows in worksheet order without creating rows in gaps.
      sheet.eachRow({ includeEmpty: false }, (source, rowIndex) => {
        if (rowIndex === 1) return;
        const record: Record<string, any> = {};
        let populated = false;
        columns.forEach((column, offset) => {
          const cell = source.getCell(offset + 1);
          const raw: any = cell.value;
          const value = raw && typeof raw === 'object' && 'result' in raw ? raw.result : raw instanceof Date ? raw.toISOString() : raw ?? '';
          record[column] = value;
          if (value !== '') populated = true;
        });
        if (populated) rows.push(record);
      });
      return {
        file_type: 'Excel',
        columns,
        source_columns: [...columns],
        rows: normalizeRowsList(rows),
      };
    } catch (err: any) {
      console.error('Excel parsing error:', err);
      return { file_type: 'Excel', columns: [], rows: [], error: err?.message || 'Invalid Excel workbook.' };
    }
  }

  // 4. Delimited text files: detect separators in the first logical header only.
  if (ext === 'csv' || ext === 'tsv' || ext === 'txt') {
    const text = buffer.toString('utf-8');
    const input = text.replace(/^\uFEFF/, '');
    const preferred = ext === 'tsv' ? '\t' : ',';
    const separators = [preferred, ...[',', '\t', ';'].filter(ch => ch !== preferred)];
    const counts = new Map(separators.map(ch => [ch, 0]));
    let headerQuoted = false;
    let headerTouched = false;
    for (let i = 0; i < input.length; i++) {
      const ch = input[i];
      if (ch === '"') {
        headerTouched = true;
        if (headerQuoted && input[i + 1] === '"') i++;
        else headerQuoted = !headerQuoted;
      } else if (!headerQuoted && counts.has(ch)) {
        counts.set(ch, counts.get(ch)! + 1);
        headerTouched = true;
      } else if (!headerQuoted && (ch === '\r' || ch === '\n')) {
        if (headerTouched) break;
      } else if (ch.trim()) headerTouched = true;
    }
    const delimiter = separators.reduce((best, ch) => counts.get(ch)! > counts.get(best)! ? ch : best, preferred);
    const rows: Record<string, any>[] = [];
    const budget = new TextParseBudget();
    let headers: string[] | undefined;
    let fields: string[] = [];
    let cell = '';
    let state: 'start' | 'unquoted' | 'quoted' | 'afterQuote' = 'start';
    let rowTouched = false;
    let recordNo = 0;
    const fail = (message: string): never => {
      throw new Error('Invalid delimited file at record ' + (recordNo + 1) + ': ' + message);
    };
    const finishField = () => {
      checkTextColumnCount(fields.length + 1);
      fields.push(state === 'afterQuote' ? cell : cell.trim());
      cell = '';
      state = 'start';
    };
    const finishRecord = () => {
      if (rowTouched) {
        finishField();
        if (!headers) {
          const names = fields.map(value => value.trim());
          const reserved = names.some(name => ['__proto__', 'constructor', 'prototype'].includes(name) || /^_edgeview_/i.test(name));
          if (reserved || names.some(name => !name) || new Set(names).size !== names.length) fail('header names must be non-empty, unique, and not reserved.');
          headers = names;
        } else {
          if (fields.length !== headers.length) fail('expected ' + headers.length + ' columns, got ' + fields.length + '.');
          budget.addRow(headers.length);
          rows.push(Object.fromEntries(headers.map((name, index) => [name, fields[index]])));
        }
        recordNo++;
      }
      fields = [];
      cell = '';
      state = 'start';
      rowTouched = false;
    };
    for (let i = 0; i < input.length; i++) {
      const ch = input[i];
      if (state === 'quoted') {
        if (ch === '"') {
          if (input[i + 1] === '"') { cell += '"'; i++; }
          else state = 'afterQuote';
        } else cell += ch;
        continue;
      }
      if (ch === delimiter) {
        rowTouched = true;
        finishField();
      } else if (ch === '\r' || ch === '\n') {
        finishRecord();
        if (ch === '\r' && input[i + 1] === '\n') i++;
      } else if (state === 'afterQuote') {
        if (ch.trim()) fail('unexpected characters after a closing quote.');
      } else if (ch === '"') {
        if (cell.trim()) fail('quote in an unquoted field.');
        cell = '';
        rowTouched = true;
        state = 'quoted';
      } else {
        cell += ch;
        if (ch.trim()) rowTouched = true;
        state = 'unquoted';
      }
    }
    if ((state as string) === 'quoted') fail('unterminated quoted field.');
    finishRecord();

    return {
      file_type: 'CSV',
      columns: headers ?? [],
      source_columns: headers ?? [],
      rows: normalizeRowsList(rows),
      raw_text: text,
    };
  }

  // 5. DOCX Files
  if (ext === 'docx') {
    try {
      const result = await mammoth.extractRawText({ buffer });
      const htmlResult = await mammoth.convertToHtml({ buffer });

      const rawText = result.value || '';
      
      const docTables: Array<{ title?: string; rows: string[][] }> = [];
      const tableRegex = /<table[^>]*>([\s\S]*?)<\/table>/gi;
      let match;
      let tblIdx = 1;

      while ((match = tableRegex.exec(htmlResult.value)) !== null) {
        const tableHtml = match[1];
        const trRegex = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
        let trMatch;
        const tableRows: string[][] = [];

        while ((trMatch = trRegex.exec(tableHtml)) !== null) {
          const rowHtml = trMatch[1];
          const tdRegex = /<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi;
          let tdMatch;
          const rowCells: string[] = [];

          while ((tdMatch = tdRegex.exec(rowHtml)) !== null) {
            const cellText = tdMatch[1].replace(/<[^>]+>/g, '').trim();
            rowCells.push(cellText);
          }
          if (rowCells.length > 0) {
            tableRows.push(rowCells);
          }
        }

        if (tableRows.length > 0) {
          docTables.push({
            title: `Extracted Table ${tblIdx++}`,
            rows: tableRows,
          });
        }
      }

      let columns: string[] = [];
      let rows: Record<string, any>[] = [];

      if (docTables.length > 0 && docTables[0].rows.length > 1) {
        const headerRow = docTables[0].rows[0];
        columns = headerRow;
        for (let r = 1; r < docTables[0].rows.length; r++) {
          const rowData = docTables[0].rows[r];
          const rowObj: Record<string, any> = {};
          headerRow.forEach((col, idx) => {
            rowObj[col || `Col_${idx + 1}`] = rowData[idx] ?? '';
          });
          rows.push(rowObj);
        }
      }

      return {
        file_type: 'DOCX',
        columns,
        source_columns: [...columns],
        rows: normalizeRowsList(rows),
        raw_text: rawText,
        doc_tables: docTables,
      };
    } catch (err) {
      console.error('DOCX parse error:', err);
      return {
        file_type: 'DOCX',
        columns: [],
        rows: [],
        raw_text: 'Error parsing DOCX file format.',
        error: err instanceof Error ? err.message : 'Invalid DOCX document.',
      };
    }
  }

  // Fallback / Unknown format
  const text = buffer.toString('utf-8');
  return {
    file_type: 'Unknown',
    columns: [],
    rows: [],
    raw_text: text,
  };
  } catch (globalErr: any) {
    console.error('Fatal file parsing error caught:', globalErr);
    return {
      file_type: 'Unknown',
      columns: [],
      rows: [],
      raw_text: `File contents could not be parsed: ${globalErr?.message || 'Unknown error'}`,
      error: globalErr?.message || 'Unknown parsing error',
    };
  }
}

