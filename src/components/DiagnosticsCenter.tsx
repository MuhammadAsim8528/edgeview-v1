import React, { useState } from 'react';
import { Download, ShieldCheck, RefreshCw } from 'lucide-react';
import { safeFetchJson } from '../utils/safeFetch';

export const DiagnosticsCenter: React.FC = () => {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const download = async () => {
    setBusy(true); setMessage(''); setError('');
    try {
      const { ok, data, error: requestError } = await safeFetchJson<any>('/api/diagnostics/bundle');
      if (!ok || !data) throw new Error(requestError || 'Diagnostics bundle could not be created.');
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a'); link.href = url; link.download = `edgeview-diagnostics-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(link); link.click(); link.remove(); URL.revokeObjectURL(url);
      setMessage('Privacy-safe diagnostics bundle downloaded.');
    } catch (err: any) { setError(err?.message || 'Diagnostics bundle could not be created.'); }
    finally { setBusy(false); }
  };

  return <section className="rounded-xl border border-[#262626] bg-[#1a1a1a] p-5" aria-labelledby="diagnostics-center-title">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="flex gap-2"><ShieldCheck className="h-5 w-5 text-emerald-400" /><div><h2 id="diagnostics-center-title" className="text-sm font-semibold text-white">Diagnostics & recovery center</h2><p className="mt-1 text-xs text-gray-400">Local-only health, build, storage and redacted runtime evidence. No credentials, trade rows, raw evidence or provider responses are included.</p></div></div>
      <button type="button" disabled={busy} onClick={() => void download()} className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white disabled:opacity-50">{busy ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}{busy ? 'Preparing…' : 'Download diagnostics bundle'}</button>
    </div>
    {message && <p role="status" className="mt-3 rounded border border-emerald-800 bg-emerald-950/40 p-3 text-xs text-emerald-200">{message}</p>}
    {error && <p role="alert" className="mt-3 rounded border border-rose-800 bg-rose-950/40 p-3 text-xs text-rose-200">{error}</p>}
  </section>;
};
