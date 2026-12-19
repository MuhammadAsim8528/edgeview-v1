import assert from 'node:assert/strict';
import { EXPRESS_COLUMN_MAP, groupShipmentRows, normalizeFileRows, normalizeRow } from '../grouping.ts';

const base = { FC: 'USD', Date: '2026-11-02', Country: 'Kenya', Importer: 'Example importer', Exporter: 'Example supplier' };
const row = (fields: Record<string, unknown>) => ({ ...base, ...fields });
const amount = (record: Record<string, unknown>) => record['Total Value (USD)'];

const raw = [
  row({ Item: 'Synthetic A', TOT_FC: '100.000001', QTY: 10 }),
  row({ Item: 'Synthetic B', TOT_FC: '100.000002', QTY: 10 }),
];
const untouched = structuredClone(raw);
const inferred = groupShipmentRows(raw);
assert.equal(inferred.length, 1);
assert.equal(inferred[0]._edgeview_grouping_status, 'inferred');
assert.equal(inferred[0]._edgeview_amount_status, 'review');
assert.equal(amount(inferred[0]), null);
assert.equal(inferred[0].TOT_FC, null, 'never expose a stale amount alias');
assert.equal(inferred[0].Qty, 20, 'equal line quantities still sum');
assert.deepEqual(inferred[0]._edgeview_source_row_indices, [0, 1]);
assert.deepEqual(raw, untouched, 'raw input is never modified');
assert.equal(groupShipmentRows(raw, { amountSemantics: 'line' })[0]._edgeview_amount_decimal, '200.000003');
assert.equal(groupShipmentRows(raw, { amountSemantics: 'repeated-header' })[0]._edgeview_amount_status, 'review');

const identified = [row({ 'Shipment ID': 'SHIP1', TOT_FC: 100 }), row({ SHIPMENT_ID: 'SHIP1', TOT_FC: '100.00' })];
assert.equal(groupShipmentRows(identified).length, 1);
assert.equal(amount(groupShipmentRows(identified)[0]), null, 'same document and equal values do not prove money semantics');
assert.equal(amount(groupShipmentRows(identified, { amountSemantics: 'line' })[0]), 200);
assert.equal(amount(groupShipmentRows(identified, { amountSemantics: 'repeated-header' })[0]), 100);
assert.equal(amount(groupShipmentRows([
  row({ 'Invoice No': '42', TOT_FC: 100 }), row({ invoice_no: '42', TOT_FC: 101 }),
], { amountSemantics: 'repeated-header' })[0]), null, 'conflicting header totals require review');

assert.equal(groupShipmentRows([row({ Invoice_No: '42' }), row({ Invoice_No: '42', Country: 'Uganda' })]).length, 2);
assert.equal(groupShipmentRows([row({ Invoice_No: '42' }), row({ Invoice_No: '42', Exporter: 'Different supplier' })]).length, 2);
assert.equal(groupShipmentRows([row({ Invoice_No: '42' }), row({ Invoice_No: '42', Date: '2026-11-03' })]).length, 2);
assert.equal(groupShipmentRows([row({ Invoice_No: '42' }), row({ Shipment_ID: '42' })]).length, 2, 'document types are distinct');
assert.equal(groupShipmentRows([row({ BE_LINK: 'BE1', Invoice_No: '42' }), row({ BE_LINK: 'BE1', Invoice_No: '43' })]).length, 2);
assert.equal(groupShipmentRows([
  row({ BE_LINK: 'BE1', Invoice_No: '42' }),
  row({ BE_LINK: 'BE1' }),
  row({ Invoice_No: '43', BE_LINK: 'BE1' }),
  row({ Item: 'no document id' }),
]).length, 4, 'missing identifiers must not bridge distinct documents');
assert.equal(groupShipmentRows([
  row({ Date: '2026-11-02', BE_DATE: '2026-11-02T08:02:00Z' }),
  row({ Date: '2026-11-02', BE_DATE: '2026-11-02T09:02:00Z' }),
]).length, 2, 'meaningful shipment times remain distinct');
assert.equal(groupShipmentRows([row({ Country: '' }), row({ Country: '' })]).length, 2);
assert.equal(groupShipmentRows([{}, {}]).length, 2, 'no random grouping or missing-identity merge');
assert.equal(groupShipmentRows([row({ Date: '2026-02-30' }), row({ Date: '2026-02-30' })]).length, 2);
assert.equal(groupShipmentRows([row({ Country: 'Kenya', COUNTRY: 'Uganda' })])[0]._edgeview_grouping_status, 'review');

const conflicting = row({ TOT_FC: 100, Invoice_Value: 500 });
const conflictingReverse = row({ Invoice_Value: 500, TOT_FC: 100 });
assert.equal(amount(groupShipmentRows([normalizeRow(conflicting)])[0]), null);
assert.equal(amount(groupShipmentRows([normalizeRow(conflictingReverse)])[0]), null);
assert.equal(amount(groupShipmentRows([conflicting], { amountColumn: 'Invoice_Value' })[0]), 500);
assert.equal(amount(groupShipmentRows([row({ TOT_FC: 0 })])[0]), 0);
assert.equal(amount(groupShipmentRows([row({ TOT_FC: '' })])[0]), null);
assert.equal(amount(groupShipmentRows([row({ TOT_FC: 'not money' })])[0]), null);
assert.equal(amount(groupShipmentRows([row({ TOT_FC: 'USD 100 of 200' })])[0]), null);
assert.equal(amount(groupShipmentRows([row({ TOT_FC: '1,250.50' })])[0]), 1250.5);
assert.equal(groupShipmentRows([row({ TOT_FC: '9007199254740993.1' }), row({ TOT_FC: '0.2' })], { amountSemantics: 'line' })[0]._edgeview_amount_decimal, '9007199254740993.3');
assert.equal(amount(groupShipmentRows([row({ TOT_FC: 0.1 }), row({ TOT_FC: 0.2 })], { amountSemantics: 'line' })[0]), 0.3);
assert.equal(groupShipmentRows([row({ QTY: 10, UNT: 'PCS' }), row({ QTY: 20, UNT: 'KG' })])[0].Qty, null);
assert.equal(groupShipmentRows([row({ QTY: 10 }), row({ QTY: '' })])[0].Qty, null);
assert.equal(normalizeRow({ TOT_FC: 777, FC: 'USD' })['Total Value (USD)'], 777);
assert.equal(normalizeRow({ TOT_FC: 777 })['Total Value (USD)'], undefined);
assert.equal(normalizeRow({ Invoice_Value: 777 })['Total Value (USD)'], undefined);
const unknownCurrency = groupShipmentRows([row({ FC: '', Invoice_Value: 777 })])[0];
assert.equal(amount(unknownCurrency), null);
assert.equal(unknownCurrency._edgeview_amount_reason, 'unknown-currency');
assert.equal(amount(groupShipmentRows([row({ FC: 'EUR', Invoice_Value: 777 })])[0]), null);
assert.equal(amount(groupShipmentRows([row({ FC: '', Invoice_Value: 777 })], { amountColumn: 'Invoice_Value' })[0]), null);
assert.equal(amount(groupShipmentRows([row({ FC: '', Invoice_Value: 777 })], { amountColumn: 'Invoice_Value', amountCurrency: 'USD' })[0]), 777);
assert.equal(amount(groupShipmentRows([row({ FC: '', 'Total Value (USD)': 100 })])[0]), 100);
assert.equal(inferred[0]._edgeview_amount_reason, 'unknown-semantics');
// Canonical heading memo must retain original property order, duplicate
// normalized aliases, scalar type selection and conflict decisions.
const aliasFirstNumber = { BE_DATE: 20261102, 'be-date': '20261102' };
const aliasFirstText = { 'be-date': '20261102', BE_DATE: 20261102 };
assert.equal(normalizeRow(aliasFirstNumber).Date, 20261102);
assert.equal(normalizeRow(aliasFirstText).Date, '20261102');
assert.equal(normalizeRow({ BE_DATE: 20261102, 'be-date': '20261103' }).Date, undefined);
assert.deepEqual(aliasFirstNumber, { BE_DATE: 20261102, 'be-date': '20261102' });

// No persistent alias or row-value cache between invocations.
const syntheticAlias = 'SYNTHETIC_LABEL';
try {
  EXPRESS_COLUMN_MAP[syntheticAlias] = 'Item';
  assert.equal(normalizeRow({ [syntheticAlias]: 'Synthetic metric' }).Item, 'Synthetic metric');
} finally { delete EXPRESS_COLUMN_MAP[syntheticAlias]; }
assert.equal(normalizeRow({ [syntheticAlias]: 'Synthetic metric' }).Item, undefined);
const mutable: Record<string, unknown>[] = [
  row({ Shipment_ID: 'SYNTHETIC', TOT_FC: '9007199254740993.01', Item: 'Aggregate A' }),
  row({ Shipment_ID: 'SYNTHETIC', TOT_FC: '0.10', Item: 'Aggregate B' }),
];
const exactOptions = { amountSemantics: 'line', amountColumn: 'TOT_FC', amountCurrency: 'USD' } as const;
assert.equal(groupShipmentRows(mutable, exactOptions)[0]._edgeview_amount_decimal, '9007199254740993.11');
mutable[1].TOT_FC = '';
const beforeBlank = structuredClone(mutable);
assert.equal(groupShipmentRows(mutable, exactOptions)[0]._edgeview_amount_decimal, null);
assert.deepEqual(groupShipmentRows(mutable, exactOptions)[0]._edgeview_source_row_indices, [0, 1]);
assert.deepEqual(mutable, beforeBlank);
mutable[1].TOT_FC = '0';
assert.equal(groupShipmentRows(mutable, exactOptions)[0]._edgeview_amount_decimal, '9007199254740993.01');
// Exercise the bounded memo's exact uncached fallback for heterogeneous
// pure-helper inputs beyond supported import widths, without changing limits.
const manyHeadings = Object.fromEntries(Array.from({ length: 4200 }, (_, index) => ['Synthetic metric ' + index, String(index)]));
assert.equal(normalizeRow({ ...manyHeadings, BE_DATE: 20261102, 'be-date': '20261102' }).Date, 20261102);

// The desktop prefilter batch must preserve exact scalar types, order, and
// isolation while sharing the bounded lookup across heterogeneous rows.
const batchInputs = [aliasFirstNumber, aliasFirstText, conflicting, {}, { ...manyHeadings, country_name: 'Kenya' }];
const batchOriginal = structuredClone(batchInputs);
assert.equal(JSON.stringify(normalizeFileRows(batchInputs)), JSON.stringify(batchInputs.map(normalizeRow)));
assert.deepEqual(batchInputs, batchOriginal);
EXPRESS_COLUMN_MAP[syntheticAlias] = 'Item';
try {
  assert.equal(normalizeFileRows([{ [syntheticAlias]: 'One' }, { [syntheticAlias]: 'Two' }])[1].Item, 'Two');
} finally { delete EXPRESS_COLUMN_MAP[syntheticAlias]; }
assert.equal(normalizeFileRows([{ [syntheticAlias]: 'One' }])[0].Item, undefined);

console.log('Shipment grouping accuracy regression passed (synthetic rows only).');
