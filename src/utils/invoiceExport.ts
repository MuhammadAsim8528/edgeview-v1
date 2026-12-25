import type { InvoiceDraft } from '../components/InvoiceBuilder';

export function buildInvoiceExportPayload(draft: InvoiceDraft): {
  records: Record<string, any>[];
  columns: { key: string; header: string }[];
} {
  let subtotal = 0;
  for (const item of draft.items) {
    subtotal += (Number.isFinite(item.quantity) ? item.quantity : 0) * (Number.isFinite(item.unitPrice) ? item.unitPrice : 0);
  }
  const discount = subtotal * (Number.isFinite(draft.discountRate) ? draft.discountRate : 0) / 100;
  const taxable = subtotal - discount;
  const tax = taxable * (Number.isFinite(draft.taxRate) ? draft.taxRate : 0) / 100;
  const grandTotal = taxable + tax;
  const money = (v: number) => Number.isFinite(v) ? v.toFixed(2) : '0.00';

  const records: Record<string, any>[] = [];
  for (const item of draft.items) {
    records.push({
      'Invoice No': draft.invoiceNumber,
      'Date': draft.invoiceDate,
      'Seller': draft.sellerName,
      'Buyer': draft.buyerName,
      'Currency': draft.currency,
      'Item': item.description,
      'Qty': item.quantity,
      'Unit Price': money(item.unitPrice),
      'Amount': money(item.amount),
    });
  }
  records.push({
    'Invoice No': '',
    'Date': '',
    'Seller': '',
    'Buyer': '',
    'Item': 'TOTALS',
    'Qty': '',
    'Unit Price': '',
    'Amount': money(grandTotal),
  });
  records.push({
    'Invoice No': '',
    'Date': '',
    'Seller': '',
    'Buyer': '',
    'Item': `Subtotal / Discount(${money(draft.discountRate)}%) / Tax(${money(draft.taxRate)}%)`,
    'Qty': '',
    'Unit Price': '',
    'Amount': `${money(subtotal)} / ${money(discount)} / ${money(tax)}`,
  });

  const columns: { key: string; header: string }[] = [
    { key: 'Invoice No', header: 'Invoice No' },
    { key: 'Date', header: 'Date' },
    { key: 'Seller', header: 'Seller' },
    { key: 'Buyer', header: 'Buyer' },
    { key: 'Currency', header: 'Currency' },
    { key: 'Item', header: 'Item' },
    { key: 'Qty', header: 'Qty' },
    { key: 'Unit Price', header: 'Unit Price' },
    { key: 'Amount', header: 'Amount' },
  ];

  return { records, columns };
}
