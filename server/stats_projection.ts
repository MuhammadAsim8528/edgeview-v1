import { sortByProjectedAmount } from './grouping';
import { selectDatasetView, fileViewRevision } from './file_view';
import { fileAmountMapping, type AmountMappingFile } from './amount_mapping';

type Row = Record<string, any>;
type FileData = AmountMappingFile;

export const STATS_COLUMNS = [
  { key: 'date', header: 'Date' }, { key: 'invoice_no', header: 'Invoice' },
  { key: 'importer', header: 'Importer' }, { key: 'country', header: 'Country' },
  { key: 'exporter', header: 'Exporter' }, { key: 'product', header: 'Product(s)' },
  { key: 'quantity', header: 'Quantity' }, { key: 'unit', header: 'Unit' },
  { key: 'total_value_decimal', header: 'Exact total value (USD)' },
  { key: 'amount_status', header: 'Amount status' }, { key: 'amount_reason', header: 'Amount review reason' },
  { key: 'grouping_status', header: 'Grouping status' },
  { key: 'source_row_indices', header: 'Source row indices (zero-based)' },
];

// Exact fixed-point arithmetic for the decimal strings emitted by grouping.
export function sumExactDecimals(values: string[]): string {
  const parts = values.map(value => {
    const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value);
    if (!match) throw new Error('Non-canonical amount in grouped projection.');
    const fraction = match[3] || '';
    return { units: BigInt((match[1] || '') + match[2] + fraction), scale: fraction.length };
  });
  let scale = 0;
  for (const p of parts) scale = Math.max(scale, p.scale);
  const total = parts.reduce((sum, p) => sum + p.units * (10n ** BigInt(scale - p.scale)), 0n);
  const sign = total < 0n ? '-' : '';
  const digits = (total < 0n ? -total : total).toString().padStart(scale + 1, '0');
  if (!scale) return sign + digits;
  const fraction = digits.slice(-scale).replace(/0+$/, '');
  return sign + digits.slice(0, -scale) + (fraction ? '.' + fraction : '');
}

const text = (value: unknown) => value === null || value === undefined ? '' : String(value).trim();
// Match original headings case-insensitively and preserve the source document
// identifier. Conflicting aliases never pick the first nonempty value.
function invoiceNumber(row: Row): string {
  const normalize = (key: string) => key.toLowerCase().replace(/[\s_-]+/g, '');
  for (const family of [
    ['invoice_no', 'invoice_num', 'invoice_number', 'inv_no', 'invoice'],
    ['BE_NO', 'BE_NUMBER'], ['BE_LINK', 'BE_LINK_1'],
    ['BILL_NO', 'BILL_NUMBER'], ['LC_NO', 'LC_NUMBER', 'LC_NUM'], ['shipment_id', 'shipment_no'],
  ]) {
    const aliases = new Set(family.map(normalize));
    const values = new Set(Object.entries(row).filter(([key]) => aliases.has(normalize(key)))
      .map(([, value]) => text(value)).filter(v => v && !/^(N\/A|unknown|null|undefined)$/i.test(v)));
    if (values.size > 1) return 'Needs review';
    if (values.size === 1) return [...values][0];
  }
  return 'N/A';
}


export function projectShipmentRows(rows: Row[], rawRows: Row[] = []) {
  return rows.map(row => {
    const indices: number[] = Array.isArray(row._edgeview_source_row_indices) ? row._edgeview_source_row_indices : [];
    const evidence = indices.map(i => rawRows[i]).filter(Boolean);
    const known = row._edgeview_amount_status === 'known' && typeof row._edgeview_amount_decimal === 'string';
    // For grouped rows, exact total is never derived from first-line aliases.
    return {
      date: text(row.Date), invoice_no: invoiceNumber(row),
      country: text(row.Country) || 'Unknown', importer: text(row.Importer) || 'Unknown Importer',
      exporter: text(row.Exporter) || 'Unknown Exporter', product: text(row.Item) || 'Unknown Product',
      quantity: row.Quantity ?? row.Qty ?? null, unit: text(row.UNIT ?? row.unit ?? row.UNT) || '',
      total_value: known ? Number(row._edgeview_amount_decimal) : null,
      total_value_decimal: known ? row._edgeview_amount_decimal as string : null,
      amount_status: known ? 'known' : 'review', amount_reason: known ? '' : text(row._edgeview_amount_reason),
      grouping_status: text(row._edgeview_grouping_status), source_row_indices: indices,
      raw_row: { source_rows: evidence, source_row_indices: indices },
    };
  });
}
type Shipment = ReturnType<typeof projectShipmentRows>[number];

function totalFor(rows: Shipment[]) {
  const known = rows.filter(row => row.total_value_decimal !== null);
  const subtotal = sumExactDecimals(known.map(row => row.total_value_decimal!));
  const unresolved = rows.length - known.length;
  return {
    total_value: unresolved ? null : Number(subtotal),
    total_value_decimal: unresolved ? null : subtotal,
    known_subtotal_decimal: subtotal,
    unresolved_count: unresolved,
  };
}

function buckets(rows: Shipment[], key: (row: Shipment) => string) {
  const groups = new Map<string, Shipment[]>();
  for (const row of rows) {
    const name = key(row);
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name)!.push(row);
  }
  return [...groups.entries()];
}

function percent(value: number | null, total: number | null) {
  if (value === null || total === null || !Number.isFinite(value) || !Number.isFinite(total)) return null;
  return total > 0 ? Math.round(value / total * 1000) / 10 : 0;
}

export function fileStatsAnalysis(file: FileData, filters: { country?: string; importer?: string; start_date?: string; end_date?: string }) {
  const mappingState = fileAmountMapping(file);
  const overviewFilters = { group_shipments: 'true' };
  const overviewView = selectDatasetView(file, overviewFilters, mappingState);
  const allRows = projectShipmentRows(overviewView.rows);
  const overview = {
    ...totalFor(allRows), total_records: allRows.length,
    total_countries: new Set(allRows.map(row => row.country).filter(c => c !== 'Unknown')).size,
    total_companies: new Set(allRows.filter(row => row.importer !== 'Unknown Importer').map(row => JSON.stringify([row.country.toLowerCase(), row.importer.toLowerCase()]))).size,
  };
  const countries = buckets(allRows, row => row.country).map(([country, rows]) => ({
    country, ...totalFor(rows), records_count: rows.length,
    importers_count: new Set(rows.map(row => row.importer.toLowerCase()).filter(n => n !== 'unknown importer')).size,
  })).sort((a, b) => a.country.localeCompare(b.country));
  const country = text(filters.country);
  // No name-only joins across countries: choose an explicit country first.
  const countryRows = country && country.toLowerCase() !== 'all'
    ? allRows.filter(row => row.country.toLowerCase() === country.toLowerCase()) : [];
  const importers = buckets(countryRows.filter(row => row.importer !== 'Unknown Importer'), row => row.importer)
    .map(([importer, rows]) => ({
      importer, ...totalFor(rows), shipments_count: rows.length,
      exporters_count: new Set(rows.map(row => row.exporter.toLowerCase()).filter(n => n !== 'unknown exporter')).size,
    })).sort((a, b) => a.importer.localeCompare(b.importer));
  const importer = text(filters.importer);
  const viewFilters = { group_shipments: 'true', country, importer, start_date: text(filters.start_date), end_date: text(filters.end_date) };
  const selectedView = countryRows.length && importer
    ? selectDatasetView(file, viewFilters, mappingState) : null;
  const selectedRows = selectedView?.rows ?? [];
  const shipments = projectShipmentRows(selectedRows, file.rows);
  const total = totalFor(shipments);
  const summary = {
    ...total, total_export_value: total.total_value, total_export_value_decimal: total.total_value_decimal,
    importer, country, total_shipments: shipments.length,
    total_exporters: new Set(shipments.map(row => row.exporter).filter(name => name !== 'Unknown Exporter')).size,
  };
  // A multi-product grouped amount is never attributed to each product separately.
  const products = buckets(shipments, row => row.product).map(([product, rows]) => {
    const value = totalFor(rows);
    const units = new Set(rows.map(row => row.unit));
    const qty = units.size <= 1 && rows.every(row => row.quantity !== null && /^-?\d+(?:\.\d+)?$/.test(String(row.quantity)))
      ? sumExactDecimals(rows.map(row => String(row.quantity))) : null;
    return { product, quantity: qty, unit: units.size === 1 ? rows[0].unit : '', ...value,
      shipments: rows.length, percentage: percent(value.total_value, total.total_value) };
  });
  const exporters = buckets(shipments, row => row.exporter).map(([exporter, rows]) => {
    const value = totalFor(rows);
    return { exporter, products_count: new Set(rows.map(row => row.product)).size,
      shipments: rows.length, ...value, percentage: percent(value.total_value, total.total_value) };
  });
  return { overview, countries, importers, summary,
    products: sortByProjectedAmount(products, row => row.total_value_decimal, -1),
    exporters: sortByProjectedAmount(exporters, row => row.total_value_decimal, -1),
    shipments,
    view_filters: viewFilters, view_revision: selectedView?.revision ?? fileViewRevision(selectedRows, file.columns, mappingState),
    amount_mapping: mappingState.mapping, mapping_revision: mappingState.mapping_revision,
    overview_view_revision: overviewView.revision, overview_view_filters: overviewFilters };
}
