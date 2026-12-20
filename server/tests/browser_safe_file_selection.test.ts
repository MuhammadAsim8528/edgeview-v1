import assert from 'node:assert/strict';
import test from 'node:test';
import { selectFileViewRows } from '../file_view_selection';

test('browser-safe selector keeps exact country, importer, amount and evidence', () => {
  const rows = [
    { Date: '2026-01-01', Country: 'Niger', Importer: 'Alpha', Exporter: 'Seller', Item: 'Original one', TOT_FC: '9007199254740993.000001' },
    { Date: '2026-01-02', Country: 'Niger', Importer: 'Alpha Trading', Exporter: 'Seller', Item: 'Do not include', TOT_FC: '2' },
    { Date: '2026-01-03', Country: 'Nigeria', Importer: 'Alpha', Exporter: 'Seller', Item: 'Do not include either', TOT_FC: '3' },
    { Date: '2026-01-04', Country: 'Niger', Importer: 'Alpha', Exporter: 'Seller', Item: 'Original four', TOT_FC: '9007199254740993.000002' },
    { Date: '2026-01-05', Country: 'Niger', Importer: 'Alpha', Exporter: 'Seller', Item: 'Unknown amount', TOT_FC: '' },
  ];
  const before = structuredClone(rows);
  const scoped = selectFileViewRows(rows, { country: 'Niger', importer: 'Alpha', sort_by: 'total_fc_usd', sort_dir: 'desc' }, {
    amountColumn: 'TOT_FC', amountCurrency: 'USD', amountSemantics: 'line',
  });
  assert.deepEqual(scoped.map(row => row.Item), ['Original four', 'Original one', 'Unknown amount']);
  assert.deepEqual(scoped.slice(0, 2).map(row => row._edgeview_amount_decimal), ['9007199254740993.000002', '9007199254740993.000001']);
  assert.deepEqual(scoped.map(row => row._edgeview_source_row_indices), [[3], [0], [4]]);
  assert.deepEqual(rows, before);
});
