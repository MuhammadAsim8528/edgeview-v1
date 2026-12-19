export const EXPRESS_COLUMN_MAP: Record<string, string> = {
  BE_DATE: 'Date', be_date: 'Date', shipment_date: 'Date', SHIP_DATE: 'Date', BE_DATE_1: 'Date',
  ITEM: 'Item', item: 'Item', product_name: 'Item', Drug_Class: 'Item', CAT_NUMBER: 'Item',
  IMPORTER: 'Importer', importer: 'Importer', importer_name: 'Importer', BUYER_NAME: 'Importer', Customer_Name: 'Importer',
  EXPORTER: 'Exporter', exporter: 'Exporter', exporter_name: 'Exporter', SUPPLIER_NAME: 'Exporter', Supplier_Name: 'Exporter',
  TOT_FC: 'Total Value (USD)', tot_fc: 'Total Value (USD)', total_cost_usd: 'Total Value (USD)', VAL_USD: 'Total Value (USD)', Invoice_Value: 'Total Value (USD)',
  AGENT_NAME: 'Agent', agent_name: 'Agent', AGENT: 'Agent', PORT: 'Agent',
  COUNTRY: 'Country', country: 'Country', country_name: 'Country', COUNTRY_NAME: 'Country',
  DESTINATION_COUNTRY: 'Country', destination_country: 'Country',
  cntry: 'Country', CNTRY: 'Country',
};

type Row = Record<string, any>;

function clean(value: unknown): string {
  if (value === null || value === undefined || (typeof value !== 'string' && typeof value !== 'number')) return '';
  const result = String(value).trim();
  return /^(?:undefined|null|n\/a|unknown|—)$/i.test(result) ? '' : result;
}

function canonicalKey(key: string): string {
  return key.trim().toLowerCase().replace(/[\s_-]+/g, '');
}

// Scope pure heading normalization and alias-family sets to one synchronous
// projection. Dense rows repeat the same headings across several lookups;
// memoize only heading strings, never source values or a dataset's rows.
interface HeadingLookup {
  key(value: string): string;
  wanted(keys: readonly string[]): ReadonlySet<string>;
  aliases: ReadonlyMap<string, string[]>;
  usdDisplayAliases: readonly string[];
}
function createHeadingLookup(): HeadingLookup {
  const headings = new Map<string, string>();
  const families = new WeakMap<readonly string[], ReadonlySet<string>>();
  const key = (value: string): string => {
    const existing = headings.get(value);
    if (existing !== undefined) return existing;
    const normalized = canonicalKey(value);
    // Fixed safety ceiling for heterogeneous desktop inputs. Beyond it, use
    // the exact same pure normalization without retaining more headings.
    if (headings.size < 4096) headings.set(value, normalized);
    return normalized;
  };
  const wanted = (keys: readonly string[]): ReadonlySet<string> => {
    const existing = families.get(keys);
    if (existing) return existing;
    const normalized = new Set(keys.map(key));
    families.set(keys, normalized);
    return normalized;
  };
  // Build once per invocation, preserving the current exported alias table
  // and source-entry ordering. No cache survives between calls.
  const aliases = new Map<string, string[]>();
  for (const [alias, target] of Object.entries(EXPRESS_COLUMN_MAP)) {
    aliases.set(target, [...(aliases.get(target) ?? []), alias]);
  }
  const usd = wanted(USD_KEYS);
  const usdDisplayAliases = (aliases.get('Total Value (USD)') ?? []).filter(alias => usd.has(key(alias)));
  return { key, wanted, aliases, usdDisplayAliases };
}

function valuesFor(row: Row, keys: readonly string[], lookup: HeadingLookup): string[] {
  const wanted = lookup.wanted(keys);
  return Object.entries(row).filter(([key]) => wanted.has(lookup.key(key)))
    .map(([, value]) => clean(value)).filter(Boolean);
}

function consistent(values: string[], fold = false): { value: string; conflict: boolean } {
  const distinct = new Set(values.map(value => fold ? value.replace(/\s+/g, ' ').toLowerCase() : value));
  return { value: values[0] ?? '', conflict: distinct.size > 1 };
}

// Never overwrite source headings or let input column order choose a conflicting alias.
export function normalizeRow(row: Row): Row {
  if (!row || typeof row !== 'object') return {};
  return normalizeWithLookup(row, createHeadingLookup());
}

// A file view normalizes many rows of one source schema. Share only the
// bounded heading lookup for this call; returned rows and values are not cached.
export function normalizeFileRows(rows: readonly Row[]): Row[] {
  const lookup = createHeadingLookup();
  return rows.map(row => normalizeWithLookup(row, lookup));
}

function normalizeWithLookup(row: Row, lookup: HeadingLookup): Row {
  if (!row || typeof row !== 'object') return {};
  const mapped = { ...row };
  for (const [target, keys] of lookup.aliases) {
    if (clean(mapped[target])) continue;
    const usableKeys = target === 'Total Value (USD)' && rowCurrency(row, lookup) !== 'USD'
      ? lookup.usdDisplayAliases : keys;
    const raw = valuesFor(row, usableKeys, lookup);
    const result = consistent(raw);
    if (!result.conflict && result.value) {
      // Preserve the original scalar type where possible, and select in
      // original Object.entries order exactly as before.
      const wanted = lookup.wanted(usableKeys);
      const original = Object.entries(row).find(([key, value]) =>
        wanted.has(lookup.key(key)) && clean(value) === result.value);
      mapped[target] = original?.[1] ?? result.value;
    }
  }
  return mapped;
}

const QTY_KEYS = ['Qty', 'Quantity'];
const UNIT_KEYS = ['UNT', 'UNIT', 'UOM'];
const AMOUNT_KEYS = [
  'Total Value (USD)', 'Total FC (USD)', 'TOT_FC', 'total_cost_usd',
  'VAL_USD', 'Invoice_Value', 'total_fc_usd', 'Total Cost (USD)', 'TOT_FC_USD',
];
const USD_KEYS = AMOUNT_KEYS.filter(key => /usd/i.test(key));
const CURRENCY_KEYS = ['FC', 'Currency', 'Currency_Code', 'CurrencyCode', 'CURR', 'CCY'];

function isUsdHeading(key: string, lookup: HeadingLookup): boolean {
  return lookup.wanted(USD_KEYS).has(lookup.key(key));
}

function rowCurrency(row: Row, lookup: HeadingLookup): string {
  const result = consistent(valuesFor(row, CURRENCY_KEYS, lookup).map(value => value.toUpperCase()));
  return result.conflict ? '' : result.value;
}

const DATE_KEYS = ['Date', 'BE_DATE', 'BE_DATE_1', 'BE_DT', 'shipment_date', 'SHIP_DATE'];
const COUNTRY_KEYS = ['Country', 'country_name', 'DESTINATION_COUNTRY', 'cntry'];
const IMPORTER_KEYS = ['Importer', 'importer_name', 'BUYER_NAME', 'Customer_Name', 'BUYER', 'CONSIGNEE'];
const EXPORTER_KEYS = ['Exporter', 'exporter_name', 'SUPPLIER_NAME', 'Supplier_Name', 'SELLER', 'SUPPLIER'];
const ID_FAMILIES = [
  ['shipment_id', 'shipment_no'],
  ['BE_LINK', 'BE_LINK_1'],
  ['BE_NO', 'BE_NUMBER'],
  ['INVOICE_NO', 'INVOICE_NUM', 'INVOICE_NUMBER', 'INV_NO'],
  ['BILL_NO', 'BILL_NUMBER'],
  ['LC_NO', 'LC_NUMBER', 'LC_NUM'],
  ['IGM_NO', 'IGM_LINK'],
  ['GROUP_LINK'],
] as const;

function safeDay(value: string): string {
  const compact = /^(\d{4})(\d{2})(\d{2})$/.exec(value);
  const iso = compact ? compact.slice(1).join('-') : value;
  const match = /^\d{4}-\d{2}-\d{2}$/.exec(iso);
  if (!match) return '';
  const parsed = new Date(iso + 'T00:00:00Z');
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== iso) return '';
  return iso;
}

function dateIdentity(row: Row, lookup: HeadingLookup): { value: string; conflict: boolean } {
  const raw = valuesFor(row, DATE_KEYS, lookup);
  const normalized = raw.map(value => safeDay(value) || value);
  const timestamps = normalized.filter(value => /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(value));
  // A parser may add a date-only alias. Preserve more specific shipment times.
  if (timestamps.length) {
    const result = consistent(timestamps);
    return { value: result.value, conflict: result.conflict || normalized.some(value =>
      !timestamps.includes(value) && value !== result.value.slice(0, 10)) };
  }
  return consistent(normalized);
}

type Decimal = { unscaled: bigint; scale: number };

function parseDecimal(input: string): Decimal | null {
  return parseDecimalWithLimit(input, 96);
}

function parseDecimalWithLimit(input: string, maxLength: number): Decimal | null {
  let value = input.trim();
  // Accept only conventional grouping commas, not arbitrary text or ambiguous decimal separators.
  if (/^[+-]?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(value)) value = value.replace(/,/g, '');
  const match = /^([+-]?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(value);
  if (!match || value.length > maxLength) return null;
  const exp = Number(match[4] ?? 0);
  if (!Number.isInteger(exp) || Math.abs(exp) > 50) return null;
  let scale = (match[3]?.length ?? 0) - exp;
  let unscaled = BigInt(match[2] + (match[3] ?? '')) * (match[1] === '-' ? -1n : 1n);
  if (scale < 0) {
    unscaled *= 10n ** BigInt(-scale);
    scale = 0;
  }
  while (scale > 0 && unscaled % 10n === 0n) {
    unscaled /= 10n;
    scale--;
  }
  return { unscaled, scale };
}

function decimalText(number: Decimal): string {
  const negative = number.unscaled < 0n;
  const digits = String(negative ? -number.unscaled : number.unscaled).padStart(number.scale + 1, '0');
  const result = number.scale ? digits.slice(0, -number.scale) + '.' + digits.slice(-number.scale) : digits;
  // Sum may end in zero even though each addend was normalized.
  return (negative ? '-' : '') + (number.scale ? result.replace(/0+$/, '').replace(/\.$/, '') : result);
}

function exactScalar(decimal: Decimal): number | string {
  const result = decimalText(decimal);
  const num = Number(result);
  const roundtrip = Number.isFinite(num) ? parseDecimal(String(num)) : null;
  return roundtrip && decimalText(roundtrip) === result ? num : result;
}

function sumDecimal(values: Decimal[]): Decimal {
  const scale = values.reduce((max, value) => Math.max(max, value.scale), 0);
  return { scale, unscaled: values.reduce((sum, value) => sum + value.unscaled * (10n ** BigInt(scale - value.scale)), 0n) };
}

/** Exact addition of canonical grouped decimal strings, not source inputs.
 * Source parser's 96-character/50 exponent bounds plus 20k browser rows
 * bound each group to at most 151 integer digits and 146 fractional
 * digits plus sign and decimal point (300 chars conservatively). */
export function sumGroupedDecimalTexts(values: readonly string[]): string | null {
  if (!values.length || values.length > 20000) return null;
  const parsed: Decimal[] = [];
  for (const value of values) {
    if (!/^-?\d+(?:\.\d+)?$/.test(value)) return null;
    const decimal = parseDecimalWithLimit(value, 300);
    if (!decimal || decimalText(decimal) !== value) return null;
    parsed.push(decimal);
  }
  return decimalText(sumDecimal(parsed));
}

// Parse the exact grouped representation once per sortable row.
function groupedDecimalSortKey(value: unknown): Decimal | null {
  if (typeof value !== 'string' || value.length > 300 || !/^-?\d+(?:\.\d+)?$/.test(value)) return null;
  return parseDecimalWithLimit(value, 300);
}

function compareDecimalSortKeys(a: Decimal, b: Decimal): number {
  const scale = Math.max(a.scale, b.scale);
  const left = a.unscaled * (10n ** BigInt(scale - a.scale));
  const right = b.unscaled * (10n ** BigInt(scale - b.scale));
  return left < right ? -1 : left > right ? 1 : 0;
}

// Use exact projected text when available. A finite legacy Number carries
// only its existing precision; explicit null must never fall back to zero.
export function sortByProjectedAmount<T>(
  rows: readonly T[], amountOf: (row: T) => string | number | null | undefined, direction: 1 | -1,
): T[] {
  return rows.map(row => {
    const value = amountOf(row);
    const amount = typeof value === 'number' && Number.isFinite(value)
      ? parseDecimal(String(value)) : groupedDecimalSortKey(value);
    return { row, amount };
  }).sort((a, b) => {
    if (!a.amount || !b.amount) return a.amount ? -1 : b.amount ? 1 : 0;
    return direction * compareDecimalSortKeys(a.amount, b.amount);
  }).map(entry => entry.row);
}

function readDecimal(row: Row, keys: readonly string[], lookup: HeadingLookup): Decimal | null {
  const values = valuesFor(row, keys, lookup);
  const parsed = values.map(parseDecimal);
  if (!parsed.length || parsed.some(value => value === null)) return null;
  const numbers = parsed as Decimal[];
  return numbers.every(value => decimalText(value) === decimalText(numbers[0])) ? numbers[0] : null;
}

export interface ShipmentGroupingOptions {
  /** Must come from an explicit, reviewed dataset mapping, never inferred from equal amounts. */
  amountSemantics?: 'line' | 'repeated-header' | 'unknown';
  /** An explicitly selected source field can resolve conflicting alias columns. */
  amountColumn?: string;
  /** Explicitly reviewed dataset mapping that says the selected field is USD. */
  amountCurrency?: 'USD' | 'non-USD' | 'unknown';
  /** Internal projection switch: preserve one derived row per source line. */
  groupRows?: boolean;
}

function readAmount(row: Row, options: ShipmentGroupingOptions, lookup: HeadingLookup): { value: Decimal | null; reason: string } {
  if (options.amountCurrency === 'unknown') return { value: null, reason: 'unknown-currency' };
  if (options.amountCurrency === 'non-USD') return { value: null, reason: 'non-usd-currency' };
  if (options.amountColumn) {
    const raw = Object.hasOwn(row, options.amountColumn) ? clean(row[options.amountColumn]) : '';
    if (!raw) return { value: null, reason: 'missing-or-conflicting-value' };
    const explicitRowCurrencies = valuesFor(row, CURRENCY_KEYS, lookup).map(value => value.toUpperCase());
    if (!isUsdHeading(options.amountColumn, lookup) && explicitRowCurrencies.some(value => value !== 'USD')) {
      return { value: null, reason: 'conflicting-currency-evidence' };
    }
    const currencyKnown = isUsdHeading(options.amountColumn, lookup)
      || options.amountCurrency === 'USD' || rowCurrency(row, lookup) === 'USD';
    if (!currencyKnown) return { value: null, reason: 'unknown-currency' };
    const value = parseDecimal(raw);
    return { value, reason: value === null ? 'missing-or-conflicting-value' : '' };
  }
  const rawUsd = valuesFor(row, USD_KEYS, lookup);
  const rawAmounts = valuesFor(row, AMOUNT_KEYS, lookup);
  if (!rawAmounts.length) return { value: null, reason: 'missing-or-conflicting-value' };
  if (!rawUsd.length && rowCurrency(row, lookup) !== 'USD' && options.amountCurrency !== 'USD') {
    return { value: null, reason: 'unknown-currency' };
  }
  const value = readDecimal(row, AMOUNT_KEYS, lookup);
  return { value, reason: value === null ? 'missing-or-conflicting-value' : '' };
}

interface PreparedRow {
  sourceIndex: number;
  raw: Row;
  display: Row;
  date: string;
  country: string;
  importer: string;
  exporter: string;
  context: string;
  identity: string[];
  hasStrongIdentity: boolean;
  conflict: boolean;
}

function prepare(row: Row, sourceIndex: number, lookup: HeadingLookup): PreparedRow {
  const date = dateIdentity(row, lookup);
  const country = consistent(valuesFor(row, COUNTRY_KEYS, lookup), true);
  const importer = consistent(valuesFor(row, IMPORTER_KEYS, lookup), true);
  const exporter = consistent(valuesFor(row, EXPORTER_KEYS, lookup), true);
  const ids = ID_FAMILIES.map(keys => consistent(valuesFor(row, keys, lookup)));
  const scope = (value: string) => value.replace(/\s+/g, ' ').toLowerCase();
  return {
    sourceIndex, raw: row, display: normalizeWithLookup(row, lookup),
    date: date.value, country: country.value, importer: importer.value, exporter: exporter.value,
    context: JSON.stringify([date.value, scope(country.value), scope(importer.value), scope(exporter.value)]),
    identity: ids.map(id => id.value),
    hasStrongIdentity: ids.slice(0, 5).some(id => id.value),
    conflict: date.conflict || country.conflict || importer.conflict || exporter.conflict || ids.some(id => id.conflict),
  };
}

export function groupShipmentRows(rows: Row[], options: ShipmentGroupingOptions = {}): Row[] {
  const lookup = createHeadingLookup();
  const prepared = rows.map((row, index) => prepare(row, index, lookup));
  // Missing-ID rows never attach to a known document or bridge two such documents.
  const contextsWithIds = new Set(prepared.filter(row => row.identity.some(Boolean)).map(row => row.context));
  const groups = new Map<string, { status: string; rows: PreparedRow[] }>();
  for (const row of prepared) {
    const hasParties = Boolean(row.importer && row.exporter);
    const completeDay = Boolean(safeDay(row.date) && row.country && hasParties);
    let status = 'single-row';
    let key = JSON.stringify(['row', row.sourceIndex]);
    if (row.conflict) {
      status = 'review';
    } else if (options.groupRows !== false && row.hasStrongIdentity && hasParties) {
      status = 'identified';
      key = JSON.stringify(['identified', row.context, row.identity]);
    } else if (options.groupRows !== false && completeDay && !row.identity.some(Boolean) && !contextsWithIds.has(row.context)) {
      status = 'inferred';
      key = JSON.stringify(['inferred', row.context]);
    }
    const group = groups.get(key);
    if (group) group.rows.push(row);
    else groups.set(key, { status, rows: [row] });
  }

  // If distinct scoped groups share an authoritative document reference, a
  // repeated header may cover more than one group. Never count it twice.
  const ambiguousHeaderGroups = new Set<{status: string; rows: PreparedRow[]}>();
  if (options.amountSemantics === 'repeated-header' && options.groupRows !== false) {
    const firstGroupForIdentity = new Map<string, {status: string; rows: PreparedRow[]}>();
    for (const group of groups.values()) {
      const first = group.rows[0];
      for (let i = 0; i < 5; i++) {
        if (!first.identity[i]) continue;
        const key = JSON.stringify([first.context, i, first.identity[i]]);
        const previous = firstGroupForIdentity.get(key);
        if (previous && previous !== group) {
          ambiguousHeaderGroups.add(previous);
          ambiguousHeaderGroups.add(group);
        } else firstGroupForIdentity.set(key, group);
      }
    }
  }
  const amountHeadings = lookup.wanted(AMOUNT_KEYS), quantityHeadings = lookup.wanted(QTY_KEYS);
  return Array.from(groups.values(), group => {
    const first = group.rows[0];
    const items = Array.from(new Set(group.rows.map(row => clean(row.display.Item)).filter(Boolean)));
    const amounts = group.rows.map(row => readAmount(row.raw, options, lookup));
    let amount: Decimal | null = null;
    let amountReason = amounts.find(result => !result.value)?.reason ?? '';
    const fullyKnown = amounts.every(result => result.value !== null);
    if (fullyKnown) {
      const values = amounts.map(result => result.value as Decimal);
      if (options.amountSemantics === 'unknown') {
        amountReason = 'unknown-semantics';
      } else if (options.amountSemantics === 'repeated-header' && options.groupRows !== false) {
        if (group.status !== 'identified') amountReason = 'inferred-header-identity';
        else if (ambiguousHeaderGroups.has(group)) amountReason = 'ambiguous-header-identity';
        else if (!values.every(value => decimalText(value) === decimalText(values[0]))) amountReason = 'conflicting-header-totals';
        else amount = values[0];
      } else if (values.length === 1 || options.amountSemantics === 'line') {
        amount = sumDecimal(values);
      } else {
        amountReason = 'unknown-semantics';
      }
    }
    const total = amount === null ? null : exactScalar(amount);
    const quantities = group.rows.map(row => readDecimal(row.raw, QTY_KEYS, lookup));
    const units = new Set(group.rows.flatMap(row => valuesFor(row.raw, UNIT_KEYS, lookup)).map(unit => unit.toLowerCase()));
    const qty = units.size <= 1 && quantities.every(value => value !== null)
      ? exactScalar(sumDecimal(quantities as Decimal[])) : null;

    // This is a derived display row, not a replacement for any stored source row.
    // Suppress stale first-row amount/quantity aliases when the grouped amount is unresolved.
    const display = { ...first.display };
    for (const key of Object.keys(display)) {
      const heading = lookup.key(key);
      if (amountHeadings.has(heading)) display[key] = total;
      if (quantityHeadings.has(heading)) display[key] = qty;
    }
    return {
      ...display,
      Date: first.date, Country: first.country, Importer: first.importer, Exporter: first.exporter,
      'Total Value (USD)': total, 'Total FC (USD)': total,
      Qty: qty, Quantity: qty, Item: items.join(', '),
      date: first.date, country: first.country, importer: first.importer, exporter: first.exporter,
      total_fc_usd: total, item: items.join(', '),
      _groupCount: group.rows.length,
      _isGroupedRow: options.groupRows !== false,
      _edgeview_grouping_status: group.status,
      _edgeview_amount_status: amount === null ? 'review' : 'known',
      _edgeview_amount_reason: amount === null ? amountReason : null,
      _edgeview_amount_decimal: amount === null ? null : decimalText(amount),
      _edgeview_source_row_indices: group.rows.map(row => row.sourceIndex),
    };
  });
}
