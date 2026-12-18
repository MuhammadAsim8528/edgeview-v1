import Papa from 'papaparse';
import { canonicalCountryNames, countryAliasEntries, countryAliasKey } from '../../src/utils/countryNormalizer';
import { groupShipmentRows, sumGroupedDecimalTexts, type ShipmentGroupingOptions } from '../../server/grouping';

import { LIMITS, supportedLocalFileName } from './limits';
export { LIMITS } from './limits';
type Row = Record<string, string>;
export type Mapping = { column: string; currency: 'USD' | 'non-USD' | 'unknown'; semantics: 'line' | 'repeated-header' | 'unknown'; reviewed: true };
export type Filters = { country: string; importer: string; product: string };
export type DisplayRow = { date: string; country: string; importer: string; exporter: string; item: string; amount: string | null; amountStatus: string; amountReason: string; grouping: string; sourceIndices: number[]; sourceSheet?: string; sourceFormulaCache?: string; dbfFormatEncoding?: string; dbfRecordProvenance?: string };

export type XlsxSourceInfo = { sheet: string; sheetCount: number; formulas: number; uncachedFormulas: number };
export type DbfSourceInfo = { format: 'dBASE III-compatible 0x03'; encoding: 'Windows-1252 (LDID 0x03)'; physicalRecords: number; deletedRecords: number };
export interface LocalDataset {
  columns: string[]; rows: Row[];
  sourceIndices?: number[]; // zero-based physical positions for XLSX/DBF
  sourceInfo?: XlsxSourceInfo;
  dbfInfo?: DbfSourceInfo;
}

export function parseLocalText(text: string, delimiter: ',' | '\t'): LocalDataset {
  // The worker also checks the original byte size before decoding.
  if (!text || text.length > LIMITS.bytes || text.includes('\0')) throw new Error('File is empty, binary, or exceeds the 10 MiB local limit.');
  let columns: string[] = [];
  const rows: Row[] = [];
  let problem = '';
  Papa.parse<string[]>(text, {
    delimiter, header: false, dynamicTyping: false, skipEmptyLines: true,
    step(result, parser) {
      if (result.errors.length) { problem = 'Malformed CSV/TSV quoting or record.'; parser.abort(); return; }
      const cells = result.data;
      if (!Array.isArray(cells) || cells.some(cell => typeof cell !== 'string' || cell.length > LIMITS.cellLength)) {
        problem = 'A cell exceeds the 16,384 character local limit.'; parser.abort(); return;
      }
      if (!columns.length) {
        if (cells.length < 2 || cells.length > LIMITS.columns || new Set(cells).size !== cells.length
          || cells.some(cell => !cell.trim() || cell.length > 300 || /^(?:_edgeview_|__proto__$|prototype$|constructor$)/i.test(cell))) {
          problem = 'Use 2–160 unique, non-empty original source headings. Reserved headings are not supported.'; parser.abort(); return;
        }
        columns = [...cells]; return;
      }
      if (cells.length !== columns.length) { problem = 'Row width differs from the original headings.'; parser.abort(); return; }
      if (rows.length >= LIMITS.rows || (rows.length + 1) * columns.length > LIMITS.cells) {
        problem = 'Dataset exceeds the local row/cell limit (20,000 rows; 500,000 cells).'; parser.abort(); return;
      }
      rows.push(Object.fromEntries(columns.map((column, index) => [column, cells[index]])));
    },
  });
  if (problem) throw new Error(problem);
  if (!columns.length || !rows.length) throw new Error('File has no data rows.');
  return { columns, rows };
}

export async function parseLocalFile(file: File): Promise<LocalDataset> {
  if (!supportedLocalFileName(file.name)) throw new Error('Only UTF-8 CSV, TSV, standard XLSX or bounded dBASE III DBF is supported. NVL format is not inferred; use source software to export UTF-8 CSV/TSV.');
  if (!file.size || file.size > LIMITS.bytes) throw new Error('File is empty or exceeds the 10 MiB local limit.');
  if (/\.dbf$/i.test(file.name)) {
    const { parseLocalDbf } = await import('./dbf_local');
    return parseLocalDbf(file);
  }
  if (/\.xlsx$/i.test(file.name)) {
    const { parseLocalXlsx } = await import('./xlsx_local');
    return parseLocalXlsx(file);
  }
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()); }
  catch { throw new Error('File is not valid UTF-8 text. Export UTF-8 CSV/TSV and retry.'); }
  return parseLocalText(text, /\.tsv$/i.test(file.name) ? '\t' : ',');
}

function checkedMapping(dataset: LocalDataset, mapping: Mapping | null): ShipmentGroupingOptions {
  if (!mapping) return { amountCurrency: 'unknown', amountSemantics: 'unknown' };
  if (mapping.reviewed !== true || !dataset.columns.includes(mapping.column)
    || !['USD', 'non-USD', 'unknown'].includes(mapping.currency) || !['line', 'repeated-header', 'unknown'].includes(mapping.semantics)) {
    throw new Error('Review one original source amount column, its currency, and its meaning.');
  }
  return { amountColumn: mapping.column, amountCurrency: mapping.currency, amountSemantics: mapping.semantics };
}

/** The desktop's pure grouping module is the sole monetary aggregation implementation. */
export function projectLocalDataset(dataset: LocalDataset, mapping: Mapping | null): DisplayRow[] {
  if (dataset.dbfInfo && (dataset.sourceInfo || !dataset.sourceIndices || dataset.sourceIndices.length !== dataset.rows.length
    || dataset.dbfInfo.physicalRecords-dataset.dbfInfo.deletedRecords !== dataset.rows.length
    || dataset.sourceIndices.some((index,position)=>!Number.isSafeInteger(index) || index<0 || index>=dataset.dbfInfo!.physicalRecords
      || (position>0 && dataset.sourceIndices![position-1]>=index)))) throw new Error('Invalid original DBF record positions.');
  if (dataset.sourceInfo && (!dataset.sourceIndices || dataset.sourceIndices.length !== dataset.rows.length
    || new Set(dataset.sourceIndices).size !== dataset.rows.length
    || dataset.sourceIndices.some(index=>!Number.isSafeInteger(index) || index < 1))) {
    throw new Error('Invalid original worksheet row positions.');
  }
  return groupShipmentRows(dataset.rows, checkedMapping(dataset, mapping)).map(row => ({
    date: String(row.Date ?? ''), country: String(row.Country ?? ''), importer: String(row.Importer ?? ''),
    exporter: String(row.Exporter ?? ''), item: String(row.Item ?? ''),
    amount: row._edgeview_amount_status === 'known' ? String(row._edgeview_amount_decimal) : null,
    amountStatus: String(row._edgeview_amount_status), amountReason: String(row._edgeview_amount_reason ?? ''),
    grouping: String(row._edgeview_grouping_status), sourceIndices: (row._edgeview_source_row_indices as number[]).map(index=>dataset.sourceIndices?.[index] ?? index),
    ...(dataset.sourceInfo ? {
      sourceSheet:dataset.sourceInfo.sheet,
      sourceFormulaCache:formulaCacheNote(dataset.sourceInfo),
    } : {}),
    ...(dataset.dbfInfo ? {
      dbfFormatEncoding:dataset.dbfInfo.format+'; '+dataset.dbfInfo.encoding,
      dbfRecordProvenance:dbfRecordNote(dataset.dbfInfo),
    } : {}),
  }));
}

export type ViewSummary = { groups: number; sourceRows: number | null; knownGroups: number; unresolvedGroups: number;
  knownUsdSubtotal: string | null; coverage: 'empty' | 'unreviewed' | 'partial' | 'resolved' | 'inconsistent' };

export function summarizeLocalView(rows: DisplayRow[]): ViewSummary {
  const indices = new Set<number>(), amounts: string[] = [];
  let consistent = true;
  for (const row of rows) {
    if (!row.sourceIndices.length) consistent = false;
    for (const index of row.sourceIndices) {
      if (!Number.isSafeInteger(index) || index < 0 || indices.has(index)) consistent = false;
      indices.add(index);
    }
    if (row.amount !== null) {
      if (row.amountStatus !== 'known') consistent = false;
      amounts.push(row.amount);
    } else if (row.amountStatus === 'known') consistent = false;
  }
  const subtotal = amounts.length && consistent ? sumGroupedDecimalTexts(amounts) : null;
  if (amounts.length && subtotal === null) consistent = false;
  return { groups: rows.length, sourceRows: consistent ? indices.size : null, knownGroups: amounts.length,
    unresolvedGroups: rows.length - amounts.length, knownUsdSubtotal: consistent ? subtotal : null,
    coverage: !consistent ? 'inconsistent' : !rows.length ? 'empty' : !amounts.length ? 'unreviewed' :
      amounts.length !== rows.length ? 'partial' : 'resolved' };
}

export type CountrySummary = ViewSummary & { country: string | null };

// Use the existing exact alias/ISO normalization only; never extract a
// country fragment from arbitrary source text. Unknown values are not exposed.
const canonicalCountries = new Map([...canonicalCountryNames(),'Somaliland','Kosovo'].map(country=>[country.toLowerCase(),country]));
const countryAliases = new Map<string,string|null>();
for (const [alias,name] of [...countryAliasEntries(),['Somaliland','Somaliland']]) {
  const key = countryAliasKey(alias);
  const canonical = canonicalCountries.get(name.toLowerCase()) ?? null;
  if (!key) continue;
  // Ambiguous aliases and collisions with missing-value labels are not
  // resolved by insertion order, even when a valid ISO code also exists.
  if (countryAliases.has(key) && countryAliases.get(key) !== canonical) countryAliases.set(key,null);
  else if (!countryAliases.has(key)) countryAliases.set(key,canonical);
}
const ambiguousCountryKeys = new Set(['na','congo','korea','unknown','notspecified','unspecified','null','undefined','nan']);
function aggregateCountry(row: DisplayRow): string | null {
  // A review group may contain contradictory destination evidence. Avoid
  // attributing any of it to a named market even when one alias is present.
  const key = countryAliasKey(row.country);
  if (row.grouping === 'review' || !key || ambiguousCountryKeys.has(key)) return null;
  return countryAliases.get(key) ?? null;
}

export function summarizeCountries(rows: DisplayRow[], overall = summarizeLocalView(rows)): CountrySummary[] {
  const buckets = new Map<string|null,DisplayRow[]>();
  for (const row of rows) {
    const key = aggregateCountry(row), bucket = buckets.get(key);
    if (bucket) bucket.push(row); else buckets.set(key,[row]);
  }
  // All buckets must agree on the same source-row partition. Withhold every
  // subtotal/count when the complete view fails consistency (including
  // cross-bucket overlap), rather than display a misleading partition.
  return [...buckets].map(([country,values])=>{
    const result = summarizeLocalView(values);
    return {country,...result,...(overall.coverage === 'inconsistent' ? {
      sourceRows:null,knownUsdSubtotal:null,coverage:'inconsistent' as const,
    } : {})};
  }).sort((a,b)=>a.country === null ? (b.country === null ? 0 : 1) : b.country === null ? -1 : a.country.localeCompare(b.country,'en'));
}

const folded = (value: string) => value.trim().toLowerCase();
export function filterLocalRows(rows: DisplayRow[], filters: Filters): DisplayRow[] {
  if (Object.values(filters).some(value => typeof value !== 'string' || value.length > 500)) throw new Error('Filters must be short text.');
  const country = folded(filters.country), importer = folded(filters.importer), product = folded(filters.product);
  return rows.filter(row => (!country || folded(row.country) === country) &&
    (!importer || folded(row.importer) === importer) && (!product || folded(row.item).includes(product)));
}

function formulaCacheNote(info: XlsxSourceInfo): string {
  return info.formulas
    ? 'Worksheet contains '+info.formulas+' formula cell(s), '+info.uncachedFormulas+' without saved value; saved values only, not recalculated and may be stale.'
    : 'No formula cells detected in the imported worksheet.';
}

export function dbfRecordNote(info: DbfSourceInfo): string {
  return 'Zero-based physical DBF record indices (not active-row ordinal); '+info.deletedRecords+' deleted record(s) excluded of '+info.physicalRecords+' physical records. Numeric lexemes retained as text.';
}
export function reviewedExportHasDbf(rows: DisplayRow[], dbfInfo?: DbfSourceInfo): boolean {
  return !!dbfInfo || rows.some(row=>row.dbfFormatEncoding !== undefined);
}
export function reviewedExportHasWorksheet(rows: DisplayRow[], sourceInfo?: XlsxSourceInfo): boolean {
  return !!sourceInfo || rows.some(row=>row.sourceSheet !== undefined);
}
export function reviewedExportHeader(worksheet: boolean, dbf = false): string[] {
  return ['Date', 'Country', 'Importer', 'Exporter', 'Products', 'Exact amount (USD)', 'Amount status', 'Review reason', 'Grouping status', 'Source row indices (zero-based)', ...(worksheet ? ['Source worksheet', 'Worksheet formula cache provenance'] : []), ...(dbf ? ['DBF source format and encoding', 'DBF physical record provenance'] : [])];
}
export function reviewedExportCells(row: DisplayRow, worksheet: boolean, sourceInfo?: XlsxSourceInfo, dbf = false, dbfInfo?: DbfSourceInfo): string[] {
  return [row.date,row.country,row.importer,row.exporter,row.item,row.amount ?? 'Needs review',row.amountStatus,row.amountReason,row.grouping,row.sourceIndices.join(';'),...(worksheet ? [row.sourceSheet ?? '', row.sourceFormulaCache ?? (sourceInfo ? formulaCacheNote(sourceInfo) : '')] : []),
    ...(dbf ? [row.dbfFormatEncoding ?? (dbfInfo ? dbfInfo.format+'; '+dbfInfo.encoding : ''), row.dbfRecordProvenance ?? (dbfInfo ? dbfRecordNote(dbfInfo) : '')] : [])];
}
export function exportReviewedCsv(rows: DisplayRow[], sourceInfo?: XlsxSourceInfo, dbfInfo?: DbfSourceInfo): string {
  // Derived spreadsheet download is formula-injection guarded. Original bytes are separate.
  const worksheet = reviewedExportHasWorksheet(rows, sourceInfo), dbf = reviewedExportHasDbf(rows, dbfInfo);
  return Papa.unparse({ fields: reviewedExportHeader(worksheet,dbf), data: rows.map(row => reviewedExportCells(row,worksheet,sourceInfo,dbf,dbfInfo)) }, { escapeFormulae: true, quotes: true, newline: '\r\n' });
}
