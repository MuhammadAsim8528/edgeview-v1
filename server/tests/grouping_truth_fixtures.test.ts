import assert from 'node:assert/strict';
import { groupShipmentRows } from '../../shared/grouping';

// Hand-calculated adversarial truth: these expectations are deliberately not
// derived by calling groupShipmentRows to compute their own oracle.
const base = { Date: '2026-01-01', Importer: 'Example Co.', Exporter: 'Supplier', Country: 'Pakistan', INVOICE_NO: 'INV-1' };
const rows = [
  { ...base, Item: 'Tea', TOT_FC: 100, Qty: 10, FC: 'USD', _source_row_id: 'r1' },
  { ...base, Item: 'Rice', TOT_FC: 60, Qty: 5, FC: 'USD', _source_row_id: 'r2' },
  { ...base, Item: 'Tea', TOT_FC: 100, Qty: 10, FC: 'USD', _source_row_id: 'r3' },
];
const grouped = groupShipmentRows(rows);
assert.equal(grouped.length, 1);
assert.deepEqual(grouped[0]._contributors, ['r1', 'r2', 'r3'], 'exact contributor occurrence membership');
assert.equal(grouped[0].Item, 'Tea, Rice, Tea', 'repeated product occurrences must not be silently deduplicated');
assert.equal(grouped[0]['Total Value (USD)'], 260, 'unequal source values sum under the declared heuristic');
assert.equal(grouped[0].Qty, 25, 'unequal quantities sum under the declared heuristic');
assert.equal(grouped[0]._aggregationAmbiguous, true, 'aggregates are inferred, not verified business facts');
assert.equal(grouped[0].FC, 'USD', 'currency evidence remains attached to the representative source row');

const equal = groupShipmentRows([
  { ...base, Item: 'Tea', TOT_FC: 100, Qty: 10, _source_row_id: 'equal-1' },
  { ...base, Item: 'Rice', TOT_FC: 100, Qty: 10, _source_row_id: 'equal-2' },
]);
assert.equal(equal[0]['Total Value (USD)'], 100, 'equal values are retained once, with ambiguity explicit');
assert.equal(equal[0].Qty, 10, 'equal quantities are retained once, with ambiguity explicit');
assert.equal(equal[0]._aggregationAmbiguous, true);

const blanks = groupShipmentRows([
  { ...base, Item: 'Tea', TOT_FC: '', Qty: '', FC: '', _source_row_id: 'blank-1' },
  { ...base, Item: 'Rice', TOT_FC: 0, Qty: 0, FC: 'PKR', _source_row_id: 'blank-2' },
]);
assert.equal(blanks[0]['Total Value (USD)'], 0, 'blank/zero values must not be fabricated into positive totals');
assert.equal(blanks[0].Qty, '', 'blank quantity must remain blank, not become a fabricated number');
assert.equal(blanks[0].FC, '', 'blank source currency must not become USD by inference');

const currencies = groupShipmentRows([
  { ...base, Item: 'Tea', TOT_FC: 100, FC: 'PKR', _source_row_id: 'currency-1' },
  { ...base, Item: 'Rice', TOT_FC: 100, FC: 'EUR', _source_row_id: 'currency-2' },
]);
assert.equal(currencies[0].FC, 'PKR', 'representative currency is not a group-wide currency proof');
assert.equal(currencies[0]['Total Value (USD)'], 100, 'the legacy numeric alias remains an ambiguous numeric projection, not a conversion');
console.log('PASS hand-calculated grouping, duplicate occurrence, blank/zero and currency ambiguity fixtures');
