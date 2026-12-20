import { canonicalCompanyIdentityKey, canonicalCountryIdentityKey } from '../server/company_identity';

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

export function normalizeRow(row: Record<string, any>): Record<string, any> {
  if (!row || typeof row !== 'object') return {};
  const mapped: Record<string, any> = { ...row };
  for (const [k, v] of Object.entries(row)) {
    const target = EXPRESS_COLUMN_MAP[k] || EXPRESS_COLUMN_MAP[k.toUpperCase()];
    // Parsed rows already carry standardized dates and numeric totals alongside raw aliases.
    if (typeof target === 'string' && (mapped[target] == null || mapped[target] === '')) {
      mapped[target] = v;
    }
  }
  return mapped;
}

const REFERENCE_FIELDS = [
  ['BE_LINK', 'be_link', 'BE Link', 'Be_Link', 'BE_LINK_1'],
  ['LC_NO', 'lc_no', 'LC No'], ['BE_NO', 'be_no', 'BE No'],
  ['INVOICE_NO', 'invoice_no', 'Invoice No', 'Invoice Number', 'INV_NO', 'inv_no', 'invoice_num', 'INVOICE_NUM'],
  ['BILL_NO', 'bill_no', 'Bill No'], ['IGM_NO', 'igm_no', 'IGM No'],
  ['SHIPMENT_ID', 'shipment_id', 'Shipment ID', 'Shipment No', 'shipment_no', 'SHIPMENT_NO'],
  ['GROUP_LINK', 'group_link'],
];

const QTY_KEYS = ['Qty', 'qty', 'QTY', 'Quantity', 'quantity', 'QUANTITY'];

function readQty(normR: Record<string, any>, row: Record<string, any>): number {
  for (const k of QTY_KEYS) {
    const val = normR[k] ?? row[k];
    if (val !== undefined && val !== null && val !== '') {
      const num = Number(val);
      if (!isNaN(num) && num > 0) return num;
    }
  }
  return NaN;
}

export function matchesTradeFilter(value: string, filter: string, field: 'country' | 'importer', grouped: boolean): boolean {
  if (value.trim().toLowerCase() === filter.trim().toLowerCase()) return true;
  if (!grouped) return false;
  const key = field === 'country' ? canonicalCountryIdentityKey : canonicalCompanyIdentityKey;
  const expected = key(filter);
  return Boolean(expected) && key(value) === expected;
}

export function groupShipmentRows(rows: Record<string, any>[]): Record<string, any>[] {
  const groupsMap = new Map<string, {
    count: number;
    items: string[];
    date: string;
    country: string;
    importer: string;
    exporter: string;
    tot_fc_values: number[];
    qty_values: number[];
    sampleRow: Record<string, any>;
    contributors: string[];
  }>();

  for (const row of rows) {
    const normR = normalizeRow(row);

    const references = REFERENCE_FIELDS.map(fields => {
      for (const field of fields) {
        const value = String(row[field] ?? '').trim();
        if (value && !/^(?:null|undefined|n\/?a|unknown|[-?\u2014])$/i.test(value)) return value;
      }
      return '';
    });

    const dateVal = String(normR['Date'] || normR['BE_DATE'] || row['Date'] || '').trim();
    const countryVal = String(normR['Country'] || normR['COUNTRY'] || row['Country'] || '').trim();
    const importerVal = String(normR['Importer'] || normR['IMPORTER'] || row['Importer'] || '').trim();
    const exporterVal = String(normR['Exporter'] || normR['EXPORTER'] || row['Exporter'] || '').trim();

    const importer = canonicalCompanyIdentityKey(importerVal);
    const exporter = canonicalCompanyIdentityKey(exporterVal);
    // A reference can recur across parties and days. Keep conflicting fields separate.
    const groupKey = references.some(Boolean) || (dateVal && importer && exporter)
      ? JSON.stringify([dateVal, canonicalCountryIdentityKey(countryVal) || countryVal, importer, exporter, references])
      : 'unidentified-' + groupsMap.size;

    if (!groupsMap.has(groupKey)) {
      groupsMap.set(groupKey, {
        count: 0,
        items: [],
        date: dateVal,
        country: countryVal,
        importer: importerVal,
        exporter: exporterVal,
        tot_fc_values: [],
        qty_values: [],
        sampleRow: normR,
        contributors: [],
      });
    }

    const group = groupsMap.get(groupKey)!;
    const sourceRowId = String(row._source_row_id || normR._source_row_id || '');
    if (sourceRowId) group.contributors.push(sourceRowId);

    const itemVal = String(normR['Item'] || normR['ITEM'] || row['Item'] || '').trim();
    group.count++;
    if (itemVal) group.items.push(itemVal);

    const fcVal = normR['Total Value (USD)'] || normR['Total FC (USD)'] || normR['TOT_FC'] || row['Total Value (USD)'] || row['Total FC (USD)'];
    const numFc = Number(fcVal);
    if (!isNaN(numFc) && numFc > 0) {
      group.tot_fc_values.push(numFc);
    }

    const numQty = readQty(normR, row);
    if (!isNaN(numQty) && numQty > 0) {
      group.qty_values.push(numQty);
    }
  }

  const groupedResult: Record<string, any>[] = [];
  for (const grp of groupsMap.values()) {
    const combinedItems = grp.items.join(', ');

    let totFc = 0;
    if (grp.tot_fc_values.length > 0) {
      const allSame = grp.tot_fc_values.every((v) => Math.abs(v - grp.tot_fc_values[0]) < 0.001);
      if (allSame) {
        totFc = grp.tot_fc_values[0];
      } else {
        totFc = grp.tot_fc_values.reduce((sum, v) => sum + v, 0);
      }
    }

    let totQty = grp.sampleRow['Qty'] ?? grp.sampleRow['qty'] ?? grp.sampleRow['Quantity'] ?? '';
    if (grp.qty_values.length > 0) {
      const allSame = grp.qty_values.every((v) => Math.abs(v - grp.qty_values[0]) < 0.001);
      totQty = allSame ? grp.qty_values[0] : grp.qty_values.reduce((sum, v) => sum + v, 0);
    }

    groupedResult.push({
      ...grp.sampleRow,
      _isGroupedRow: true,
      _aggregationPolicy: 'REPEATED_VALUES_ASSUMED_SHIPMENT_TOTAL_V1',
      _aggregationAmbiguous: true,
      _groupCount: grp.count,
      _contributors: [...grp.contributors],
      Date: grp.date,
      Country: grp.country,
      Importer: grp.importer,
      Exporter: grp.exporter,
      'Total Value (USD)': totFc,
      'Total FC (USD)': totFc,
      Qty: totQty,
      Quantity: totQty,
      Item: combinedItems,
      date: grp.date,
      country: grp.country,
      importer: grp.importer,
      exporter: grp.exporter,
      total_fc_usd: totFc,
      item: combinedItems,
    });
  }

  return groupedResult;
}