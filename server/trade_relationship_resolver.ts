import { db } from './db';
import { canonicalCompanyIdentityKey, canonicalEntityIdentityKey } from './company_identity';
import { inferExporterCountryFromDataset } from './dataset_provenance';
import { fileAmountMapping, groupingOptionsForMapping } from './amount_mapping';
import { selectFileViewRows } from './file_view';
import { sumExactDecimals } from './stats_projection';
import { canonicalCountryNames, normalizeCountryExact } from '../src/utils/countryNormalizer';

export interface ResolvedTradeRelationship {
  partnerName: string;
  country: string;
  itemDescription?: string;
  totalVal?: number | null;
  totalValDecimal?: string | null;
  amountStatus?: 'known' | 'review';
  amountReason?: string;
  identityStatus?: 'country-scoped' | 'partner-country-unverified';
  sourceFileIds?: string[];
  shipmentCount: number; // source-group observations, not deduplicated global shipments
  overlapPossible?: boolean;
}
export type TradeRelationshipIndex = {
  importedFrom: Map<string, Map<string, ResolvedTradeRelationship>>;
  suppliedTo: Map<string, Map<string, ResolvedTradeRelationship>>;
};
type Row = Record<string, any>;

const meaningful = (value: unknown): string => {
  const text = String(value ?? '').trim();
  return /^(?:unknown(?: importer| exporter)?|n\/?a|null|undefined|not specified|nan|-)$/i.test(text) ? '' : text;
};
const exporterCountryKeys = new Set(['exportercountry', 'exportercountryname', 'sellercountry', 'suppliercountry', 'shippercountry']);
const reportCountries = new Map([...canonicalCountryNames(), 'Somaliland', 'Kosovo'].map(country => [country.toLowerCase(), country]));
/** Accept an exact recognized country/jurisdiction or alias from the source,
 * not a substring from a free-text or product-code field. */
export function reportCountry(raw: unknown): string {
  const normalized = normalizeCountryExact(meaningful(raw));
  return reportCountries.get(normalized.toLowerCase()) || '';
}


// Destination COUNTRY belongs to the importer, never the supplier. An explicit
// exporter-country field or the established Pakistan customs provenance is
// necessary to identify the exporter in country-qualified contact reports.
function exporterCountry(row: Row, inferred: string): string {
  const values = Object.entries(row).filter(([key]) => exporterCountryKeys.has(key.toLowerCase().replace(/[\s_-]+/g,'')))
    .map(([, value]) => reportCountry(value)).filter(Boolean);
  const rawCountryValues = Object.entries(row).filter(([key, value]) => exporterCountryKeys.has(key.toLowerCase().replace(/[\s_-]+/g,'')) && meaningful(value));
  if (rawCountryValues.some(([,value]) => !reportCountry(value))) return '';
  const distinct = new Set(values);
  if (distinct.size > 1) return '';
  if (distinct.size === 1) {
    const explicit = [...distinct][0];
    const inferredCountry = reportCountry(inferred);
    return inferredCountry && inferredCountry !== explicit ? '' : explicit;
  }
  return reportCountry(inferred);
}

type Accumulator = { relation: ResolvedTradeRelationship; products: Set<string>; amounts: string[]; reasons: Set<string>; files: Set<string> };
type AccIndex = Map<string, Map<string, Accumulator>>;

function append(index: AccIndex, entityKey: string, partnerKey: string, partnerName: string, partnerCountry: string,
  row: Row, fileId: string, overlap: boolean) {
  if (!entityKey || !partnerKey) return;
  if (!index.has(entityKey)) index.set(entityKey, new Map());
  const partners = index.get(entityKey)!;
  let entry = partners.get(partnerKey);
  if (!entry) {
    entry = {
      relation: {
        partnerName, country: partnerCountry || 'Unknown', shipmentCount: 0,
        identityStatus: partnerCountry ? 'country-scoped' : 'partner-country-unverified',
        overlapPossible: overlap,
      }, products: new Set(), amounts: [], reasons: new Set(), files: new Set(),
    };
    partners.set(partnerKey, entry);
  }
  entry.relation.shipmentCount++;
  entry.files.add(fileId);
  const product = meaningful(row.Item);
  if (product) entry.products.add(product);
  if (overlap) entry.reasons.add('cross-file-overlap-unchecked');
  if (!partnerCountry) entry.reasons.add('partner-country-unverified');
  if (row._edgeview_amount_status === 'known' && typeof row._edgeview_amount_decimal === 'string') {
    entry.amounts.push(row._edgeview_amount_decimal);
  } else {
    entry.reasons.add(meaningful(row._edgeview_amount_reason) || 'amount-review-required');
  }
}

function finalize(index: AccIndex) {
  const output = new Map<string, Map<string, ResolvedTradeRelationship>>();
  for (const [entity, partners] of index) {
    const resolved = new Map<string, ResolvedTradeRelationship>();
    for (const [key, entry] of partners) {
      const exact = entry.reasons.size === 0 ? sumExactDecimals(entry.amounts) : null;
      const numeric = exact === null ? null : Number(exact);
      resolved.set(key, {
        ...entry.relation, itemDescription: [...entry.products].join(', '),
        totalValDecimal: exact,
        totalVal: numeric !== null && Number.isFinite(numeric) ? numeric : null,
        amountStatus: exact === null ? 'review' : 'known',
        amountReason: [...entry.reasons].join('; ') || undefined,
        sourceFileIds: [...entry.files],
      });
    }
    output.set(entity, resolved);
  }
  return output;
}

/** Compact report annotation: count source observations only, and display an
 * exact reviewed USD amount or an explicit unknown status. */
export function tradeRelationshipLabel(r: ResolvedTradeRelationship): string {
  const amount = r.amountStatus === 'known' && typeof r.totalValDecimal === 'string'
    ? 'USD ' + r.totalValDecimal
    : 'amount needs review';
  const reasons = [
    r.identityStatus === 'partner-country-unverified' ? 'partner country unverified' : '',
    r.overlapPossible ? 'source overlap unchecked' : '',
    r.amountReason?.includes('non-usd-currency') ? 'non-USD source' : '',
    r.amountReason?.includes('unknown-currency') ? 'currency unreviewed' : '',
    r.amountReason?.includes('unknown-semantics') ? 'amount meaning unreviewed' : '',
    r.amountReason?.includes('cross-country-header-scope-unreviewed') ? 'cross-country invoice scope unreviewed' : '',
    r.amountReason?.includes('conflicting-header-totals') || r.amountReason?.includes('conflicting-currency-evidence') ? 'conflicting source evidence' : '',
  ].filter(Boolean);
  return '[' + r.shipmentCount + ' source groups; ' + amount + (reasons.length ? '; ' + reasons.join('; ') : '') + ']';
}

export class TradeRelationshipResolver {
  /** Formatting-only normalization; legal and lexical terms are retained. */
  public static cleanCompanyName(name: string): string {
    return canonicalCompanyIdentityKey(name);
  }
  public static cleanNtn(ntn: any): string {
    const value = meaningful(ntn).toLowerCase();
    return value.replace(/\.0$/, '').replace(/[^a-z0-9]/g, '');
  }
  public static async resolveRelationships(companyName: string, role: 'importer' | 'exporter' | 'both' = 'both', country?: string) {
    return this.resolveFromIndex(companyName, await this.buildTradeIndex(), role, country);
  }

  /** Source files are authoritative. The derived legacy SQLite projection
   * lacks source revision, currency, and unambiguous dataset identity, and
   * must not be promoted to verified company relationships or USD amounts. */
  public static async buildTradeIndex(): Promise<TradeRelationshipIndex> {
    const imports: AccIndex = new Map();
    const exports: AccIndex = new Map();
    const files = [...db.files.values()];
    const overlap = files.length > 1;
    for (const file of files) {
      const inferred = inferExporterCountryFromDataset(file);
      const options = groupingOptionsForMapping(fileAmountMapping(file));
      // Keep different exporter countries separate before grouping. A reviewed
      // mapping is resolved against the original file revision, not a subset.
      const partitions = new Map<string, { rows: Row[]; sourceIndices: number[] }>();
      const sourceCountries: string[] = [];
      for (const [index, row] of file.rows.entries()) {
        const country = exporterCountry(row, inferred);
        sourceCountries[index] = country;
        if (!partitions.has(country)) partitions.set(country, { rows: [], sourceIndices: [] });
        const partition = partitions.get(country)!;
        partition.rows.push(row);
        partition.sourceIndices.push(index);
      }
      // Splitting an original invoice across supplier countries may split a
      // repeated header into apparent singleton totals. Only reviewed line
      // amounts can be attributed to those partitions without duplicating the
      // original amount. Preserve the relationships but abstain on their value.
      const splitHeaderIndices = new Set<number>();
      if (partitions.size > 1 && options.amountSemantics !== 'line') {
        for (const group of selectFileViewRows(file.rows, { group_shipments: 'true' }, options)) {
          const indices: number[] = group._edgeview_source_row_indices || [];
          if (new Set(indices.map(index => sourceCountries[index])).size > 1) {
            indices.forEach(index => splitHeaderIndices.add(index));
          }
        }
      }
      for (const [expCountry, partition] of partitions) {
        for (const projected of selectFileViewRows(partition.rows, { group_shipments: 'true' }, options)) {
          const indices: number[] = projected._edgeview_source_row_indices || [];
          const splitHeader = indices.some(index => splitHeaderIndices.has(partition.sourceIndices[index]));
          const row = splitHeader ? { ...projected, _edgeview_amount_status: 'review',
            _edgeview_amount_decimal: null, _edgeview_amount_reason: 'cross-country-header-scope-unreviewed' } : projected;
          if (row._edgeview_grouping_status === 'review') continue; // ambiguous source identity
          const importer = meaningful(row.Importer);
          const exporter = meaningful(row.Exporter);
          const impCountry = reportCountry(row.Country);
          if (!importer || !exporter || !impCountry) continue;
          const impKey = canonicalEntityIdentityKey(importer, impCountry);
          // Unknown supplier country is an observed name within a source file,
          // not a resolved company identity and never an authoritative amount.
          const supplierObservation = JSON.stringify(['unverified-country', file.id, canonicalCompanyIdentityKey(exporter)]);
          const expKey = expCountry ? canonicalEntityIdentityKey(exporter, expCountry) : '';
          append(imports, impKey, expKey || supplierObservation, exporter, expCountry, row, file.id, overlap);
          if (expKey) append(exports, expKey, impKey, importer, impCountry, row, file.id, overlap);
        }
      }
    }
    return { importedFrom: finalize(imports), suppliedTo: finalize(exports) };
  }

  public static resolveFromIndex(companyName: string, tradeIndex: TradeRelationshipIndex,
    role: 'importer' | 'exporter' | 'both' = 'both', country?: string) {
    const qualifiedCountry = reportCountry(country);
    const entity = qualifiedCountry ? canonicalEntityIdentityKey(companyName, qualifiedCountry) : '';
    if (!entity) return { importedFrom: [], suppliedTo: [] };
    const importer = role !== 'exporter' ? tradeIndex.importedFrom.get(entity) : undefined;
    const exporter = role !== 'importer' ? tradeIndex.suppliedTo.get(entity) : undefined;
    return {
      importedFrom: importer ? [...importer.values()] : [],
      suppliedTo: exporter ? [...exporter.values()] : [],
    };
  }
}
