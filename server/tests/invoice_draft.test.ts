import assert from 'node:assert/strict';
import { invoiceFromRow } from '../../src/components/InvoiceBuilder';

const row = Object.freeze({ IMPORTER: ' Buyer A ', Exporter: 'Seller B', Item: 'Goods', QTY: 44, 'Total FC (USD)': 99 });
const draft = invoiceFromRow(row);
assert.equal(draft.buyerName, 'Buyer A');
assert.equal(draft.sellerName, 'Seller B');
assert.equal(draft.items[0].description, 'Goods');
assert.equal(draft.currency, '');
assert.equal(draft.invoiceDate, '');
assert.equal(draft.items[0].quantity, 0);
assert.ok(Number.isNaN(draft.items[0].unitPrice));
assert.equal(invoiceFromRow({ ...row, buyer: 'Different' }).buyerName, '');
assert.equal(invoiceFromRow({ exporter: {} }).sellerName, '');
assert.equal(invoiceFromRow().buyerName, '');
assert.notEqual(invoiceFromRow(row).items[0].id, draft.items[0].id);
console.log('PASS invoice row mapping, ambiguity and missing financial fields');
