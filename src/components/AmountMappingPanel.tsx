import React, { useEffect, useState } from 'react';
import { safeFetchJson } from '../utils/safeFetch';

type Currency = 'USD' | 'non-USD' | 'unknown';
type Semantics = 'line' | 'repeated-header' | 'unknown';
type Mapping = { column: string; currency: Currency; semantics: Semantics; reviewed_at: string };
type Context = {
  source_revision: string;
  source_columns: string[];
  mapping_revision: string | null;
  mapping: Mapping | null;
  mapping_status: 'reviewed' | 'stale' | 'unreviewed';
  can_review: boolean;
};

const meaning = (value: Semantics) => value === 'line' ? 'Line amounts (add each product line)'
  : value === 'repeated-header' ? 'Repeated document total (count once)' : 'Unknown / needs review';
const currencyLabel = (value: Currency) => value === 'USD' ? 'US dollars' : value === 'non-USD' ? 'Non-USD currency' : 'Unknown currency';

export function AmountMappingPanel({ fileId, onChanged }: {fileId: string; onChanged: () => void}) {
  const [context, setContext] = useState<Context | null>(null);
  const [column, setColumn] = useState('');
  const [currency, setCurrency] = useState<Currency | ''>('');
  const [semantics, setSemantics] = useState<Semantics | ''>('');
  const [confirmed, setConfirmed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [reload, setReload] = useState(0);
  const [open, setOpen] = useState(false);
  const endpoint = '/api/files/' + encodeURIComponent(fileId) + '/amount-mapping';

  const applyContext = (value: Context) => {
    setContext(value);
    setColumn(value.mapping?.column ?? '');
    setCurrency(value.mapping?.currency ?? '');
    setSemantics(value.mapping?.semantics ?? '');
    setConfirmed(false);
  };

  useEffect(() => {
    const controller = new AbortController();
    setContext(null); setNotice(''); setConfirmed(false);
    void safeFetchJson<Context>(endpoint, { signal: controller.signal }).then(result => {
      if (controller.signal.aborted) return;
      if (result.ok && result.data) applyContext(result.data);
      else setNotice(result.error || 'Could not load source amount mapping.');
    });
    return () => controller.abort();
  }, [endpoint, reload]);

  async function save(clear = false) {
    if (!context || saving || (!clear && (!column || !currency || !semantics || !confirmed))) return;
    setSaving(true); setNotice('');
    const result = await safeFetchJson<Context>(endpoint, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expected_source_revision: context.source_revision,
        expected_mapping_revision: context.mapping_revision,
        mapping: clear ? null : { column, currency, semantics, reviewed: confirmed },
      }),
    });
    setSaving(false);
    if (!result.ok || !result.data) {
      setNotice(result.error || 'Could not save amount mapping.');
      return;
    }
    applyContext(result.data);
    setNotice(clear ? 'Mapping cleared; monetary totals require review.' : 'Reviewed mapping saved. The source rows are unchanged.');
    setOpen(false);
    onChanged();
  }

  const fieldClass = 'w-full min-w-0 rounded-md border border-[#444] bg-[#101010] text-white p-2 text-xs disabled:opacity-50';
  return (
    <section className="p-4 border-b border-[#333] bg-[#202020] text-xs text-gray-300" aria-label="Dataset amount mapping">
      <div className="flex items-start gap-3 justify-between flex-wrap">
        <div className="min-w-0">
          <h3 className="font-semibold text-white">Source amount review</h3>
          <p className="mt-1">
            {context?.mapping
              ? <>Reviewed <strong className="break-all">{context.mapping.column}</strong> · {currencyLabel(context.mapping.currency)} · {meaning(context.mapping.semantics)}</>
              : 'No reviewed mapping. Grouped monetary totals require review; original source values remain available.'}
          </p>
          {context?.mapping_status === 'stale' && <p className="text-amber-300">Source data changed since its previous review. Confirm the new source before interpreting amounts.</p>}
          {context && !context.can_review && <p className="text-amber-300 mt-1">Original unique source headings are unavailable. Re-upload the original file to verify them against stored rows. If verification fails, keep the existing dataset; do not infer an amount column from display aliases.</p>}
        </div>
        <button type="button" onClick={() => setOpen(!open)} disabled={saving || !context?.can_review}
          className="px-3 py-1.5 rounded-md border border-[#555] text-white disabled:opacity-40">
          {open ? 'Close review' : context?.mapping ? 'Change mapping' : 'Review amounts'}
        </button>
      </div>
      {notice && <p className="mt-2 text-amber-200" role="status">{notice} <button type="button" className="underline" onClick={() => setReload(n => n + 1)}>Reload mapping</button></p>}
      {open && context?.can_review && (
        <form className="space-y-3 mt-4" onSubmit={event => { event.preventDefault(); void save(); }}>
          <p>Use the supplier's schema or a known invoice to confirm what the amount means. Identical numbers alone do not establish a repeated document total. Non-USD values are never converted automatically.</p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="space-y-1"><span>Original amount column</span>
              <select required className={fieldClass} value={column} disabled={saving} onChange={event => { setColumn(event.target.value); setConfirmed(false); }}>
                <option value="">Choose a source column</option>
                {context.source_columns.map(name => <option key={name} value={name}>{name}</option>)}
              </select>
            </label>
            <label className="space-y-1"><span>Currency of this column</span>
              <select required className={fieldClass} value={currency} disabled={saving} onChange={event => { setCurrency(event.target.value as Currency | ''); setConfirmed(false); }}>
                <option value="">Choose currency</option>
                <option value="USD">USD — documented US dollars</option>
                <option value="non-USD">Non-USD — no automatic conversion</option>
                <option value="unknown">Unknown — needs review</option>
              </select>
            </label>
            <label className="space-y-1"><span>Meaning of the amount</span>
              <select required className={fieldClass} value={semantics} disabled={saving} onChange={event => { setSemantics(event.target.value as Semantics | ''); setConfirmed(false); }}>
                <option value="">Choose amount meaning</option>
                <option value="line">Line amounts: add each product line</option>
                <option value="repeated-header">Repeated document total: count once</option>
                <option value="unknown">Unknown — needs review</option>
              </select>
            </label>
          </div>
          <label className="flex gap-2 items-start"><input type="checkbox" checked={confirmed} disabled={saving} onChange={event => setConfirmed(event.target.checked)} className="mt-0.5" />
            <span>I reviewed the source or its documentation and selected the supported interpretation (or marked it unknown).</span>
          </label>
          <div className="flex gap-2 flex-wrap">
            <button type="submit" disabled={saving || !column || !currency || !semantics || !confirmed}
              className="px-4 py-2 rounded-md bg-emerald-600 text-white font-semibold disabled:opacity-40">{saving ? 'Saving…' : 'Save reviewed mapping'}</button>
            {context.mapping && <button type="button" disabled={saving} onClick={() => void save(true)} className="px-4 py-2 rounded-md border border-[#555] text-white disabled:opacity-40">Clear mapping</button>}
          </div>
        </form>
      )}
    </section>
  );
}
