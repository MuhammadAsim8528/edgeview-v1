import assert from 'node:assert/strict';
import { buildInvoiceExportPayload } from '../../src/utils/invoiceExport';

const draft: any = {
  invoiceNumber: 'INV-SYNTHETIC-001',
  invoiceDate: '2026-12-24',
  sellerName: 'Synthetic Seller',
  buyerName: 'Synthetic Buyer',
  currency: 'USD',
  discountRate: 10,
  taxRate: 5,
  items: [
    { description: 'Synthetic item A', quantity: 2, unitPrice: 10.5, amount: 21 },
    { description: 'Synthetic item B', quantity: 1.5, unitPrice: 4, amount: 6 },
  ],
};
const result = buildInvoiceExportPayload(draft);
assert.equal(result.records.length, 4);
assert.equal(result.columns.length, 9);
assert.equal(result.records[0]['Invoice No'], 'INV-SYNTHETIC-001');
assert.equal(result.records[0]['Date'], '2026-12-24');
assert.equal(result.records[0]['Seller'], 'Synthetic Seller');
assert.equal(result.records[0]['Buyer'], 'Synthetic Buyer');
assert.equal(result.records[0]['Currency'], 'USD');
assert.equal(result.records[0]['Item'], 'Synthetic item A');
assert.equal(result.records[0]['Qty'], 2);
assert.equal(result.records[0]['Unit Price'], '10.50');
assert.equal(result.records[0]['Amount'], '21.00');
assert.equal(result.records[1]['Amount'], '6.00');
assert.equal(result.records[2]['Item'], 'TOTALS');
assert.equal(result.records[2]['Amount'], '25.52');
assert.equal(result.records[3]['Item'], 'Subtotal / Discount(10.00%) / Tax(5.00%)');
assert.equal(result.records[3]['Amount'], '27.00 / 2.70 / 1.22');
assert.deepEqual(Object.keys(result.records[0]), ['Invoice No', 'Date', 'Seller', 'Buyer', 'Currency', 'Item', 'Qty', 'Unit Price', 'Amount']);
const empty = buildInvoiceExportPayload({ ...draft, items: [], discountRate: Number.NaN, taxRate: Number.NaN });
assert.equal(empty.records[0]['Item'], 'TOTALS');
assert.equal(empty.records[0]['Amount'], '0.00');
assert.equal(empty.records[1]['Amount'], '0.00 / 0.00 / 0.00');

console.log('PASS invoice export helper preserves synthetic line items and decimal totals');
