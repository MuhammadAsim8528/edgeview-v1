import React, { useCallback, useMemo, useState } from 'react';
import {
  FileText,
  X,
  Trash2,
  Plus,
  AlertCircle,
  Loader2,
} from 'lucide-react';

export interface InvoiceLineItem {
  id: string;
  description: string;
  quantity: number;
  unitPrice: number;
  amount: number;
}

export interface InvoiceDraft {
  invoiceNumber: string;
  invoiceDate: string;
  sellerName: string;
  sellerAddress: string;
  buyerName: string;
  buyerAddress: string;
  currency: string;
  taxRate: number;
  discountRate: number;
  notes: string;
  items: InvoiceLineItem[];
}

const EMPTY_ITEM: InvoiceLineItem = {
  id: crypto.randomUUID(),
  description: '',
  quantity: 0,
  unitPrice: Number.NaN,
  amount: 0,
};

function money(value: number): string {
  return Number.isFinite(value) ? value.toFixed(2) : '\u2014';
}

function blank(value: string | undefined | null): string {
  // Never invent missing facts: render missing values as an em dash.
  if (value === undefined || value === null) return '—';
  const trimmed = String(value).trim();
  return trimmed.length === 0 ? '—' : trimmed;
}

export interface InvoiceBuilderProps {
  isOpen: boolean;
  onClose: () => void;
  initialDraft?: InvoiceDraft | null;
  onExport?: (draft: InvoiceDraft) => void;
}

export function invoiceFromRow(row: Record<string, unknown> = {}): InvoiceDraft {
  function field(...aliases: string[]) {
    const values = new Set<string>();
    for (const [key, value] of Object.entries(row)) {
      if (!aliases.includes(key.trim().toLowerCase()) || value == null || value === '') continue;
      if (typeof value !== 'string') return '';
      if (value.trim()) values.add(value.trim());
    }
    return values.size === 1 ? [...values][0] : '';
  }
  return {
    invoiceNumber: `INV-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
    invoiceDate: '', sellerName: field('exporter', 'seller', 'supplier', 'supplier_name'),
    buyerName: field('importer', 'buyer', 'buyer_name'), buyerAddress: '', sellerAddress: '',
    currency: '', taxRate: 0, discountRate: 0, notes: '',
    items: [{ ...EMPTY_ITEM, id: crypto.randomUUID(), description: field('item', 'product', 'description') }],
  };
}

export const InvoiceBuilder: React.FC<InvoiceBuilderProps> = ({
  isOpen,
  onClose,
  initialDraft,
  onExport,
}) => {
  const [draft, setDraft] = useState<InvoiceDraft>(() => initialDraft ?? invoiceFromRow());
  const dialog = React.useRef<HTMLDialogElement>(null);
  React.useEffect(() => {
    const element = dialog.current;
    if (isOpen && element && !element.open) element.showModal();
    return () => element?.close();
  }, [isOpen]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [exporting, setExporting] = useState(false);

  const computeTotals = useCallback((d: InvoiceDraft) => {
    let subtotal = 0;
    for (const item of d.items) {
      subtotal += item.quantity > 0 ? item.quantity * item.unitPrice : Number.NaN;
    }
    const discount = subtotal * (Number.isFinite(d.discountRate) ? d.discountRate : 0) / 100;
    const taxable = subtotal - discount;
    const tax = taxable * (Number.isFinite(d.taxRate) ? d.taxRate : 0) / 100;
    const grandTotal = taxable + tax;
    return { subtotal, discount, tax, grandTotal };
  }, []);

  const { subtotal, discount, tax, grandTotal } = useMemo(() => computeTotals(draft), [draft, computeTotals]);

  const validate = useCallback((d: InvoiceDraft): Record<string, string> => {
    const next: Record<string, string> = {};
    if (!d.invoiceNumber.trim()) next.invoiceNumber = 'Invoice number is required.';
    if (!d.invoiceDate) next.invoiceDate = 'Invoice date is required.';
    if (!d.sellerName.trim()) next.sellerName = 'Seller is required.';
    if (!d.buyerName.trim()) next.buyerName = 'Buyer is required.';
    if (!d.currency.trim()) next.currency = 'Currency is required.';
    if (d.items.length === 0) next.items = 'At least one line item is required.';
    else {
      for (const item of d.items) {
        if (!item.description.trim()) next[`item_${item.id}`] = 'Line item description is required.';
        if (!Number.isFinite(item.quantity) || item.quantity <= 0) next[`item_${item.id}`] = 'Quantity must be greater than zero.';
        if (!Number.isFinite(item.unitPrice) || item.unitPrice < 0) next[`item_${item.id}`] = 'Unit price must be zero or greater.';
      }
    }
    if (!Number.isFinite(d.taxRate) || d.taxRate < 0) next.taxRate = 'Tax rate must be zero or greater.';
    if (!Number.isFinite(d.discountRate) || d.discountRate < 0) next.discountRate = 'Discount rate must be zero or greater.';
    return next;
  }, []);

  const setField = useCallback((key: keyof InvoiceDraft, value: any) => {
    setDraft(prev => {
      const next = { ...prev, [key]: value };
      return next;
    });
    // Clear field-level error on edit.
    setErrors(prev => { const n = { ...prev }; delete n[key]; return n; });
  }, []);

  const updateItem = useCallback((index: number, key: keyof InvoiceLineItem, value: any) => {
    setDraft(prev => {
      const next = { ...prev };
      next.items = prev.items.map((item, i) => i === index ? { ...item, [key]: value } : item);
      return next;
    });
  }, []);

  const addItem = useCallback(() => {
    setDraft(prev => ({ ...prev, items: [...prev.items, { ...EMPTY_ITEM, id: crypto.randomUUID() }] }));
  }, []);

  const removeItem = useCallback((index: number) => {
    setDraft(prev => {
      if (prev.items.length <= 1) return prev;
      const next = { ...prev };
      next.items = prev.items.filter((_, i) => i !== index);
      return next;
    });
  }, []);

  const handleExport = () => {
    const next = validate(draft);
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    setExporting(true);
    if (onExport) onExport({ ...draft, items: draft.items.map(i => ({ ...i, amount: i.quantity * i.unitPrice })) });
    setExporting(false);
  };

  if (!isOpen) return null;

  return (
    <dialog ref={dialog}
      onCancel={event => { event.preventDefault(); onClose(); }}
      className="fixed inset-0 m-0 w-full h-full max-w-none max-h-none open:flex items-center justify-center p-3 sm:p-4 bg-transparent backdrop:bg-black/75 overflow-hidden"
    >
      <div
        className="bg-[#1a1a1a] rounded-xl border border-[#333333] shadow-2xl w-full max-w-4xl flex flex-col overflow-hidden my-auto"
        style={{ maxHeight: 'min(94vh, calc(100dvh - 1.5rem))' }}
      >
        {/* Header */}
        <div className="px-4 sm:px-5 py-3 sm:py-4 border-b border-[#333333] flex items-center justify-between bg-[#262626] shrink-0">
          <div className="flex items-center space-x-3">
            <div className="w-8 h-8 rounded-lg bg-amber-950/20 border border-amber-900/40 flex items-center justify-center">
              <FileText className="w-4 h-4 text-amber-400" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-white">Invoice Builder — Draft</h3>
              <p className="text-[11px] text-amber-400 font-mono">DRAFT — generated document. Not an original invoice. Verify all facts before use.</p>
            </div>
          </div>
          <button
            onClick={onClose}
            disabled={exporting}
            className="text-[#9ca3af] hover:text-white p-1 rounded-md hover:bg-[#333333] transition-colors cursor-pointer disabled:opacity-50"
            aria-label="Close invoice builder"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Draft warning banner */}
        <div className="px-4 sm:px-5 py-2 bg-[#1a1a1a] border-b border-[#333333] shrink-0">
          <div className="flex items-start space-x-2 text-xs text-amber-300 bg-amber-950/10 rounded-lg border border-amber-900/30 p-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <div className="leading-relaxed">
              <span className="font-bold">Generated draft — verify before relying on it.</span>{' '}
              Fields left blank are shown as “—”; no value is invented or inferred. This document does not replace an original supplier invoice and does not confirm shipment, price, or terms.
            </div>
          </div>
        </div>

        {/* Body: form left, preview right */}
        <div className="flex-1 overflow-hidden flex">
          {/* Form */}
          <div className="w-full lg:w-1/2 border-r border-[#333333] overflow-y-auto p-4 sm:p-5">
            <div className="space-y-4">
              {/* Invoice header */}
              <div className="space-y-3">
                <label className="text-[11px] font-semibold text-[#9ca3af] uppercase tracking-wider">Invoice details</label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="text-[10px] text-[#9ca3af] block mb-1">Invoice number <span className="text-rose-400">*</span></label>
                    <input
                      value={draft.invoiceNumber}
                      onChange={e => setField('invoiceNumber', e.target.value)}
                      className={`w-full text-xs rounded border px-2 py-1.5 bg-[#1a1a1a] ${errors.invoiceNumber ? 'border-rose-500' : 'border-[#333333]'} text-white placeholder-[#666]`}
                      placeholder="e.g. INV-2026-001"
                    />
                    {errors.invoiceNumber && <p className="text-[10px] text-rose-400 mt-0.5">{errors.invoiceNumber}</p>}
                  </div>
                  <div>
                    <label className="text-[10px] text-[#9ca3af] block mb-1">Invoice date <span className="text-rose-400">*</span></label>
                    <input
                      type="date"
                      value={draft.invoiceDate}
                      onChange={e => setField('invoiceDate', e.target.value)}
                      className={`w-full text-xs rounded border px-2 py-1.5 bg-[#1a1a1a] ${errors.invoiceDate ? 'border-rose-500' : 'border-[#333333]'} text-white`}
                    />
                    {errors.invoiceDate && <p className="text-[10px] text-rose-400 mt-0.5">{errors.invoiceDate}</p>}
                  </div>
                  <div sm:col-span={2}>
                    <label className="text-[10px] text-[#9ca3af] block mb-1">Seller (exporter) <span className="text-rose-400">*</span></label>
                    <input
                      value={draft.sellerName}
                      onChange={e => setField('sellerName', e.target.value)}
                      className={`w-full text-xs rounded border px-2 py-1.5 bg-[#1a1a1a] ${errors.sellerName ? 'border-rose-500' : 'border-[#333333]'} text-white`}
                      placeholder="Exporter / supplier legal name"
                    />
                    {errors.sellerName && <p className="text-[10px] text-rose-400 mt-0.5">{errors.sellerName}</p>}
                  </div>
                  <div sm:col-span={2}>
                    <label className="text-[10px] text-[#9ca3af] block mb-1">Buyer (importer) <span className="text-rose-400">*</span></label>
                    <input
                      value={draft.buyerName}
                      onChange={e => setField('buyerName', e.target.value)}
                      className={`w-full text-xs rounded border px-2 py-1.5 bg-[#1a1a1a] ${errors.buyerName ? 'border-rose-500' : 'border-[#333333]'} text-white`}
                      placeholder="Importer / buyer legal name"
                    />
                    {errors.buyerName && <p className="text-[10px] text-rose-400 mt-0.5">{errors.buyerName}</p>}
                  </div>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="text-[10px] text-[#9ca3af] block mb-1">Seller address</label>
                    <input
                      value={draft.sellerAddress}
                      onChange={e => setField('sellerAddress', e.target.value)}
                      className="w-full text-xs rounded border px-2 py-1.5 bg-[#1a1a1a] border-[#333333] text-white"
                      placeholder="—"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-[#9ca3af] block mb-1">Buyer address / country</label>
                    <input
                      value={draft.buyerAddress}
                      onChange={e => setField('buyerAddress', e.target.value)}
                      className="w-full text-xs rounded border px-2 py-1.5 bg-[#1a1a1a] border-[#333333] text-white"
                      placeholder="—"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-[#9ca3af] block mb-1">Currency <span className="text-rose-400">*</span></label>
                    <select
                      value={draft.currency}
                      onChange={e => setField('currency', e.target.value)}
                      className={`w-full text-xs rounded border px-2 py-1.5 bg-[#1a1a1a] ${errors.currency ? 'border-rose-500' : 'border-[#333333]'} text-white`}
                    >
                      <option value="">Select currency</option>
                      <option value="USD">USD</option>
                      <option value="EUR">EUR</option>
                      <option value="GBP">GBP</option>
                      <option value="PKR">PKR</option>
                      <option value="KES">KES</option>
                    </select>
                    {errors.currency && <p className="text-[10px] text-rose-400 mt-0.5">{errors.currency}</p>}
                  </div>
                </div>
              </div>

              {/* Line items */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-semibold text-[#9ca3af] uppercase tracking-wider">Line items</label>
                  <button
                    type="button"
                    onClick={addItem}
                    disabled={exporting}
                    className="flex items-center gap-1.5 text-xs border rounded px-2 py-1 bg-[#262626] border-[#333333] text-[#10b981] hover:bg-[#333333] disabled:opacity-50"
                  >
                    <Plus className="w-3 h-3" /> Add line
                  </button>
                </div>
                <div className="space-y-2">
                  {draft.items.map((item, index) => (
                    <div key={item.id} className="grid grid-cols-12 gap-2 border border-[#333333] rounded p-2 bg-[#1a1a1a]">
                      <div className="col-span-5">
                        <label className="text-[10px] text-[#9ca3af] block mb-1">Description</label>
                        <input
                          value={item.description}
                          onChange={e => updateItem(index, 'description', e.target.value)}
                          className="w-full text-xs rounded border px-2 py-1 bg-[#1a1a1a] border-[#333333] text-white"
                          placeholder="e.g. Tea"
                        />
                        {errors[`item_${item.id}`] && <p className="text-[10px] text-rose-400 mt-0.5">{errors[`item_${item.id}`]}</p>}
                      </div>
                      <div className="col-span-2">
                        <label className="text-[10px] text-[#9ca3af] block mb-1">Qty</label>
                        <input
                          type="number"
                          value={!item.quantity ? '' : item.quantity}
                          onChange={e => updateItem(index, 'quantity', e.target.valueAsNumber)}
                          className="w-full text-xs rounded border px-2 py-1 bg-[#1a1a1a] border-[#333333] text-white"
                        />
                      </div>
                      <div className="col-span-2">
                        <label className="text-[10px] text-[#9ca3af] block mb-1">Unit price</label>
                        <input
                          type="number"
                          step="0.01"
                          value={!Number.isFinite(item.unitPrice) ? '' : item.unitPrice}
                          onChange={e => updateItem(index, 'unitPrice', e.target.valueAsNumber)}
                          className="w-full text-xs rounded border px-2 py-1 bg-[#1a1a1a] border-[#333333] text-white"
                        />
                      </div>
                      <div className="col-span-2">
                        <label className="text-[10px] text-[#9ca3af] block mb-1">Amount</label>
                        <input
                          type="text"
                          readOnly
                          value={money(item.quantity > 0 ? item.quantity * item.unitPrice : Number.NaN)}
                          className="w-full text-xs rounded border px-2 py-1 bg-[#0f172a] border-[#333333] text-[#10b981]"
                        />
                      </div>
                      <div className="col-span-1 flex items-end">
                        <button
                          type="button"
                          onClick={() => removeItem(index)}
                          disabled={draft.items.length <= 1 || exporting}
                          className="text-[#9ca3af] hover:text-rose-400 p-1 disabled:opacity-50"
                          aria-label="Remove line item"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Totals */}
              <div className="border border-[#333333] rounded p-3 bg-[#1a1a1a]">
                <div className="space-y-2">
                  <div className="flex justify-between text-xs">
                    <span className="text-[#9ca3af]">Subtotal</span>
                    <span className="font-mono text-right text-white">{money(subtotal)} {draft.currency}</span>
                  </div>
                  <div className="flex justify-between text-xs">
                    <span className="text-[#9ca3af]">Discount ({money(draft.discountRate)}%)</span>
                    <span className="font-mono text-right text-white">-{money(discount)} {draft.currency}</span>
                  </div>
                  <div className="flex justify-between text-xs">
                    <span className="text-[#9ca3af]">Tax ({money(draft.taxRate)}%)</span>
                    <span className="font-mono text-right text-white">{money(tax)} {draft.currency}</span>
                  </div>
                  <div className="flex justify-between text-xs border-t border-[#333333] pt-2">
                    <span className="text-[#9ca3af] font-semibold">Grand total</span>
                    <span className="font-mono text-right text-[#10b981]">{money(grandTotal)} {draft.currency}</span>
                  </div>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-3">
                  <div>
                    <label className="text-[10px] text-[#9ca3af] block mb-1">Tax rate (%)</label>
                    <input
                      type="number"
                      step="0.01"
                      value={draft.taxRate === 0 ? '' : draft.taxRate}
                      onChange={e => setField('taxRate', e.target.valueAsNumber)}
                      className={`w-full text-xs rounded border px-2 py-1.5 bg-[#1a1a1a] ${errors.taxRate ? 'border-rose-500' : 'border-[#333333]'} text-white`}
                    />
                    {errors.taxRate && <p className="text-[10px] text-rose-400 mt-0.5">{errors.taxRate}</p>}
                  </div>
                  <div>
                    <label className="text-[10px] text-[#9ca3af] block mb-1">Discount (%)</label>
                    <input
                      type="number"
                      step="0.01"
                      value={draft.discountRate === 0 ? '' : draft.discountRate}
                      onChange={e => setField('discountRate', e.target.valueAsNumber)}
                      className={`w-full text-xs rounded border px-2 py-1.5 bg-[#1a1a1a] ${errors.discountRate ? 'border-rose-500' : 'border-[#333333]'} text-white`}
                    />
                    {errors.discountRate && <p className="text-[10px] text-rose-400 mt-0.5">{errors.discountRate}</p>}
                  </div>
                </div>
              </div>

              <div>
                <label className="text-[10px] text-[#9ca3af] block mb-1">Notes</label>
                <textarea
                  value={draft.notes}
                  onChange={e => setField('notes', e.target.value)}
                  rows={2}
                  className="w-full text-xs rounded border px-2 py-1.5 bg-[#1a1a1a] border-[#333333] text-white"
                  placeholder="Optional notes (no invented facts)"
                />
              </div>
            </div>

            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={onClose}
                disabled={exporting}
                className="flex-1 px-4 py-2 rounded-lg bg-[#1a1a1a] border border-[#333333] text-[#9ca3af] hover:text-white disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleExport}
                disabled={exporting || Object.keys(errors).length > 0}
                className="flex-1 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white font-semibold disabled:cursor-not-allowed"
              >
                {exporting ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : 'Generate draft'}
              </button>
            </div>
          </div>

          {/* Preview */}
          <div className="w-full lg:w-1/2 border-l border-[#333333] overflow-y-auto p-4 sm:p-5 bg-[#0f172a]">
            <div className="flex items-center justify-between mb-3">
              <span className="text-[11px] font-semibold text-[#9ca3af]">Preview</span>
              <button
                type="button"
                onClick={() => window.print()}
                disabled={exporting}
                className="text-xs border rounded px-2 py-1 bg-[#1a1a1a] border-[#333333] text-[#9ca3af] hover:text-white disabled:opacity-50"
              >
                Print
              </button>
            </div>
            <div className="max-w-sm mx-auto border border-[#333333] bg-white p-6 shadow-lg relative">
              {/* Draft watermark */}
              <div className="absolute inset-0 flex items-center justify-center pointer-events-none select-none">
                <span className="text-[6px] text-amber-200/20 italic font-bold rotate-[-15deg]">DRAFT — GENERATED</span>
              </div>
              <div className="relative z-10">
                <div className="flex justify-between items-start mb-2">
                  <div>
                    <div className="text-xs font-bold text-amber-800">EDGEVIEW — GENERATED DRAFT</div>
                    <div className="text-[10px] text-gray-500">Not an original invoice — verify all facts.</div>
                  </div>
                  <div className="text-right">
                    <div className="text-xs font-bold text-gray-900">Invoice No.</div>
                    <div className="text-[10px] text-gray-600">{blank(draft.invoiceNumber)}</div>
                  </div>
                </div>
                <div className="flex justify-between mb-4">
                  <div>
                    <div className="text-[10px] font-bold text-gray-700 uppercase">From</div>
                    <div className="text-sm text-gray-900 font-medium">{blank(draft.sellerName)}</div>
                    <div className="text-[10px] text-gray-500">{blank(draft.sellerAddress)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] font-bold text-gray-700 uppercase">Date</div>
                    <div className="text-sm text-gray-900 font-medium">{blank(draft.invoiceDate)}</div>
                  </div>
                  <div className="text-right">
                    <div className="text-[10px] font-bold text-gray-700 uppercase">Currency</div>
                    <div className="text-sm text-gray-900 font-medium">{blank(draft.currency)}</div>
                  </div>
                </div>
                <div className="flex justify-between mb-4">
                  <div>
                    <div className="text-[10px] font-bold text-gray-700 uppercase">To</div>
                    <div className="text-sm text-gray-900 font-medium">{blank(draft.buyerName)}</div>
                    <div className="text-[10px] text-gray-500">{blank(draft.buyerAddress)}</div>
                  </div>
                </div>
                <table className="w-full text-sm border-collapse mb-4">
                  <thead>
                    <tr className="border-b border-gray-300">
                      <th className="text-[10px] text-gray-500 font-semibold text-left pb-2">Description</th>
                      <th className="text-[10px] text-gray-500 font-semibold text-right pb-2">Qty</th>
                      <th className="text-[10px] text-gray-500 font-semibold text-right pb-2">Unit price</th>
                      <th className="text-[10px] text-gray-500 font-semibold text-right pb-2">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {draft.items.map((item, i) => (
                      <tr key={item.id} className="border-b border-gray-100">
                        <td className="text-[10px] text-gray-800 py-2">{blank(item.description)}</td>
                        <td className="text-[10px] text-gray-800 text-right py-2">{item.quantity || '\u2014'}</td>
                        <td className="text-[10px] text-gray-800 text-right py-2">{money(item.unitPrice)}</td>
                        <td className="text-[10px] text-gray-800 font-medium text-right py-2">{money(item.quantity > 0 ? item.quantity * item.unitPrice : Number.NaN)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="w-full border-t border-gray-300 mt-3"></div>
                <table className="w-full text-sm border-collapse mb-2">
                  <tbody>
                    <tr className="justify-between">
                      <td className="text-[10px] text-gray-600 py-1">Subtotal</td>
                      <td className="text-[10px] text-gray-900 text-right py-1 font-medium">{money(subtotal)} {draft.currency}</td>
                    </tr>
                    {draft.discountRate > 0 && (
                      <tr>
                        <td className="text-[10px] text-gray-600 py-1">Discount</td>
                        <td className="text-[10px] text-gray-900 text-right py-1 font-medium">-{money(discount)} {draft.currency}</td>
                      </tr>
                    )}
                    {draft.taxRate > 0 && (
                      <tr>
                        <td className="text-[10px] text-gray-600 py-1">Tax</td>
                        <td className="text-[10px] text-gray-900 text-right py-1 font-medium">{money(tax)} {draft.currency}</td>
                      </tr>
                    )}
                    <tr className="border-t border-gray-300 pt-2">
                      <td className="text-[10px] font-bold text-gray-900 py-1">Grand total</td>
                      <td className="text-[10px] font-bold text-gray-900 text-right py-1">{money(grandTotal)} {draft.currency}</td>
                    </tr>
                  </tbody>
                </table>
                {draft.notes.trim() && (
                  <div className="mt-3 p-2 bg-gray-50 rounded border border-gray-200">
                    <div className="text-[10px] text-gray-700 italic">{blank(draft.notes)}</div>
                  </div>
                )}
                <div className="mt-4 pt-2 border-t border-gray-200">
                  <div className="text-[9px] text-gray-400 text-center">
                    This is a computer-generated draft prepared from trade-record data. It is not an original invoice, receipt, or tax document. Amounts, parties, and dates shown are taken from the selected record or entered manually; verify against source documents before use.
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </dialog>
  );
};
