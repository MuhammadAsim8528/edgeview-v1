import { createHash, randomUUID } from 'node:crypto';
import type { ShipmentGroupingOptions } from './grouping';

export type MappingCurrency = 'USD' | 'non-USD' | 'unknown';
export type MappingSemantics = 'line' | 'repeated-header' | 'unknown';

export interface ReviewedAmountMapping {
  version: 1;
  source_revision: string;
  revision: string;
  column: string;
  currency: MappingCurrency;
  semantics: MappingSemantics;
  reviewed_at: string;
}

export interface AmountMappingFile {
  id: string;
  rows: Record<string, any>[];
  columns: string[];
  file_type?: string;
  source_columns?: string[];
  amount_mapping?: ReviewedAmountMapping | null;
}

const CURRENCIES = new Set<MappingCurrency>(['USD', 'non-USD', 'unknown']);
const SEMANTICS = new Set<MappingSemantics>(['line', 'repeated-header', 'unknown']);
const REVISION = /^[a-f0-9]{64}$/;

export class AmountMappingError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

/** Only original, uniquely named source headings may be selected. Older binary/NVL
 * records whose display columns were augmented have no provable source header list. */
export function sourceAmountColumns(file: AmountMappingFile): string[] {
  const headings = file.source_columns ?? (
    ['CSV', 'Excel', 'DOCX'].includes(file.file_type ?? '') ? file.columns : []
  );
  if (!Array.isArray(headings)) return [];
  const counts = new Map<string, number>();
  for (const heading of headings) if (typeof heading === 'string') counts.set(heading, (counts.get(heading) ?? 0) + 1);
  return [...counts].filter(([column, count]) => count === 1 && column.trim() &&
    column.length <= 500 && !/^_edgeview_/i.test(column) &&
    !['__proto__', 'constructor', 'prototype'].includes(column) &&
    file.rows.some(row => Object.hasOwn(row, column)))
    .map(([column]) => column);
}

/** Source digest excludes mapping and presentation metadata. The reviewed
 * interpretation remains attached to precisely the source revision it described. */
export function amountSourceRevision(file: AmountMappingFile): string {
  const hash = createHash('sha256');
  hash.update(JSON.stringify([file.id, file.file_type, file.columns, file.source_columns ?? null]));
  for (const row of file.rows) hash.update(JSON.stringify(row) + '\n');
  return hash.digest('hex');
}

function validMapping(value: unknown, sourceRevision: string, columns: string[]): value is ReviewedAmountMapping {
  if (!value || typeof value !== 'object') return false;
  const v = value as ReviewedAmountMapping;
  return v.version === 1 && v.source_revision === sourceRevision && typeof v.revision === 'string' && REVISION.test(v.revision)
    && typeof v.reviewed_at === 'string' && typeof v.column === 'string' && columns.includes(v.column)
    && CURRENCIES.has(v.currency) && SEMANTICS.has(v.semantics);
}

export function fileAmountMapping(file: AmountMappingFile) {
  const source_revision = amountSourceRevision(file);
  const source_columns = sourceAmountColumns(file);
  const mapping = validMapping(file.amount_mapping, source_revision, source_columns) ? file.amount_mapping : null;
  return {
    source_revision, source_columns,
    mapping, mapping_revision: mapping?.revision ?? null,
    mapping_status: mapping ? 'reviewed' as const : file.amount_mapping ? 'stale' as const : 'unreviewed' as const,
    can_review: source_columns.length > 0,
  };
}

export type FileAmountMappingState = ReturnType<typeof fileAmountMapping>;

export function groupingOptionsForMapping(state: FileAmountMappingState): ShipmentGroupingOptions {
  const mapping = state.mapping;
  return mapping ? { amountColumn: mapping.column, amountCurrency: mapping.currency, amountSemantics: mapping.semantics }
    : { amountCurrency: 'unknown', amountSemantics: 'unknown' };
}

export function reviewAmountMapping(file: AmountMappingFile, body: unknown): ReviewedAmountMapping | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new AmountMappingError('Invalid amount mapping request.');
  const b = body as Record<string, unknown>;
  const state = fileAmountMapping(file);
  if (typeof b.expected_source_revision !== 'string' || !REVISION.test(b.expected_source_revision)
    || !(b.expected_mapping_revision === null || (typeof b.expected_mapping_revision === 'string' && REVISION.test(b.expected_mapping_revision)))) {
    throw new AmountMappingError('Refresh this dataset before reviewing its amount mapping.');
  }
  if (b.expected_source_revision !== state.source_revision || b.expected_mapping_revision !== state.mapping_revision) {
    throw new AmountMappingError('Dataset or amount mapping changed. Refresh and review it again.', 409);
  }
  if (b.mapping === null) return null;
  if (!b.mapping || typeof b.mapping !== 'object' || Array.isArray(b.mapping)) throw new AmountMappingError('Choose and review an amount mapping.');
  const mapping = b.mapping as Record<string, unknown>;
  if (mapping.reviewed !== true || typeof mapping.column !== 'string' || !state.source_columns.includes(mapping.column)
    || !CURRENCIES.has(mapping.currency as MappingCurrency) || !SEMANTICS.has(mapping.semantics as MappingSemantics)) {
    throw new AmountMappingError('Select an original source column, specify its currency and amount meaning, and confirm your review.');
  }
  const reviewed_at = new Date().toISOString();
  const revision = createHash('sha256').update(JSON.stringify([state.source_revision, mapping.column, mapping.currency, mapping.semantics, reviewed_at, randomUUID()])).digest('hex');
  return {
    version: 1, source_revision: state.source_revision, revision,
    column: mapping.column, currency: mapping.currency as MappingCurrency,
    semantics: mapping.semantics as MappingSemantics, reviewed_at,
  };
}

/** A duplicate reupload can establish original headings for legacy datasets,
 * but must not silently repair/replace data from an older parser. Verify every
 * original cell and its order against the rows already stored. */
export function verifyLegacySourceColumns(file: AmountMappingFile, fresh: Pick<AmountMappingFile, 'source_columns' | 'rows'>): string[] {
  const headings = fresh.source_columns;
  if (file.source_columns !== undefined || !Array.isArray(headings) || !headings.length
    || new Set(headings).size !== headings.length
    || headings.some(heading => typeof heading !== 'string' || !heading.trim() || !file.columns.includes(heading))
    || fresh.rows.length !== file.rows.length) {
    throw new AmountMappingError('Original source headings cannot be matched to this stored dataset. Existing data was retained.', 409);
  }
  for (let index = 0; index < file.rows.length; index++) {
    const storedRow = file.rows[index];
    const parsedRow = fresh.rows[index];
    for (const heading of headings) {
      const storedPresent = Object.hasOwn(storedRow, heading);
      const parsedPresent = Object.hasOwn(parsedRow, heading);
      if (storedPresent !== parsedPresent) throw new AmountMappingError('Original rows differ from this stored dataset. Existing data was retained.', 409);
      if (!storedPresent) continue;
      const a = storedRow[heading];
      const b = parsedRow[heading];
      // Older binary parsers stored some numeric scalars as numbers instead of
      // text. Only accept identical text; never equate blank with zero or round.
      const scalar = (value: unknown) => typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value));
      if (!Object.is(a, b) && !(scalar(a) && scalar(b) && String(a) === String(b))) {
        throw new AmountMappingError('Original rows differ from this stored dataset. Existing data was retained.', 409);
      }
    }
  }
  return [...headings];
}
