import React, { useCallback, useMemo, useState } from 'react';
import {
  FileText,
  X,
  Loader2,
  AlertCircle,
  CheckCircle2,
  RefreshCw,
  Table,
  FileCode,
  Eye,
  SlidersHorizontal,
  Check,
  ChevronLeft,
  ArrowRight,
  RotateCcw,
} from 'lucide-react';

export interface ImportPreviewProps {
  isOpen: boolean;
  onClose: () => void;
  file: File;
  previewData: any;
  onConfirm: (params: {
    file: File;
    fieldMappings: Record<string, string | null>;
    selectedRowIndexes: number[];
    displayLabels: Record<string, string>;
  }) => void;
}

const SUGGESTED_FIELDS = ['Date', 'Importer', 'Country', 'Exporter', 'Item', 'Total FC (USD)'];

function confidenceColor(confidence: string): string {
  switch (confidence) {
    case 'high': return 'text-[#10b981]';
    case 'medium': return 'text-[#f59e0b]';
    case 'low': return 'text-[#9ca3af]';
    default: return 'text-[#9ca3af]';
  }
}

export const ImportPreview: React.FC<ImportPreviewProps> = ({
  isOpen,
  onClose,
  file,
  previewData,
  onConfirm,
}) => {
  const [view, setView] = useState<'raw' | 'table'>('table');
  const [mappings, setMappings] = useState<Record<string, string | null>>({});
  const [selectedRowIndexes, setSelectedRowIndexes] = useState<number[]>([]);
  const [displayLabels, setDisplayLabels] = useState<Record<string, string>>({});
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fieldSuggestions = useMemo(() => {
    const suggestions = previewData?.fieldSuggestions || [];
    return suggestions.map((s: any) => ({
      field: s.field,
      suggestedColumn: s.suggestedColumn ?? null,
      confidence: s.confidence ?? 'low',
      candidates: Array.isArray(s.candidates) ? s.candidates : [],
    }));
  }, [previewData]);

  const columns = useMemo(() => previewData?.columns || [], [previewData]);
  const sampleRows = useMemo(() => previewData?.sampleRows || [], [previewData]);
  const rowCount = useMemo(() => previewData?.rowCount ?? 0, [previewData]);
  const encoding = useMemo(() => previewData?.encoding || { encoding: 'UTF-8', confidence: 'low', replaced: false }, [previewData]);
  const fileType = useMemo(() => previewData?.fileType ?? 'Unknown', [previewData]);

  // Initialize mappings from suggestions on mount.
  useMemo(() => {
    const next: Record<string, string | null> = {};
    const labels: Record<string, string> = {};
    for (const s of fieldSuggestions) {
      next[s.field] = s.suggestedColumn;
      labels[s.field] = s.field;
    }
    for (const col of columns) {
      if (!Object.values(next).includes(col)) {
        // Unmapped columns: keep them available but not mapped to a target field.
      }
    }
    setMappings(next);
    setDisplayLabels(labels);
  }, [fieldSuggestions, columns]);

  const toggleRow = useCallback((index: number) => {
    setSelectedRowIndexes((prev) => {
      const has = prev.includes(index);
      return has ? prev.filter((i) => i !== index) : [...prev, index];
    });
  }, []);

  const toggleAllRows = useCallback(() => {
    if (selectedRowIndexes.length === rowCount) {
      setSelectedRowIndexes([]);
    } else {
      setSelectedRowIndexes(Array.from({ length: rowCount }, (_, i) => i));
    }
  }, [selectedRowIndexes.length, rowCount]);

  const setMapping = useCallback((field: string, column: string | null) => {
    setMappings((prev) => ({ ...prev, [field]: column }));
  }, []);

  const setLabel = useCallback((field: string, label: string) => {
    setDisplayLabels((prev) => ({ ...prev, [field]: label }));
  }, []);

  const allRowsSelected = rowCount > 0 && selectedRowIndexes.length === rowCount;

  const handleConfirm = async () => {
    setConfirming(true);
    setError(null);
    try {
      if (onConfirm) {
        await onConfirm({
          file,
          fieldMappings: mappings,
          selectedRowIndexes,
          displayLabels,
        });
      }
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Import confirmation failed.');
    } finally {
      setConfirming(false);
    }
  };

  if (!isOpen) return null;

  const mappingRows = fieldSuggestions.map((s) => {
    const current = mappings[s.field] ?? null;
    return (
      <tr key={s.field} className="border-b border-[#262626] hover:bg-[#262626]/40">
        <td className="px-3 py-2 text-[10px] font-semibold text-[#9ca3af] w-20">{s.field}</td>
        <td className="px-3 py-2">
          <select
            value={current ?? ''}
            onChange={(e) => setMapping(s.field, e.target.value || null)}
            className="w-full text-xs rounded border px-2 py-1 bg-[#1a1a1a] border-[#333333] text-white"
          >
            <option value="">- Unmapped -</option>
            {columns.map((col) => (
              <option key={col} value={col}>{col}</option>
            ))}
          </select>
        </td>
        <td className="px-3 py-2 text-[10px]">
          <span className={`font-bold ${confidenceColor(s.confidence)}`}>{s.confidence}</span>
        </td>
        <td className="px-3 py-2 text-[10px] text-[#9ca3af] truncate max-w-xs">
          {s.candidates.join(', ') || '-'}
        </td>
        <td className="px-3 py-2">
          <input
            value={displayLabels[s.field] ?? s.field}
            onChange={(e) => setLabel(s.field, e.target.value)}
            className="w-full text-xs rounded border px-2 py-1 bg-[#1a1a1a] border-[#333333] text-white"
            placeholder={s.field}
          />
        </td>
      </tr>
    );
  });

  const rawPreview = useMemo(() => {
    // Reconstruct a raw text preview from sample rows for delimited formats.
    if (!sampleRows.length) return '';
    const keys = Object.keys(sampleRows[0] || {});
    const lines = [keys.join('\t'), ...sampleRows.map((r) => keys.map((k) => String(r[k] ?? '')).join('\t'))];
    return lines.join('\n');
  }, [sampleRows]);

  return (
    <dialog
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      className="fixed inset-0 m-0 w-full h-full max-w-none max-h-none open:flex items-center justify-center p-3 sm:p-4 bg-transparent backdrop:bg-black/75 overflow-hidden"
    >
      <div
        className="bg-[#1a1a1a] rounded-xl border border-[#333333] shadow-2xl w-full max-w-4xl flex flex-col overflow-hidden my-auto"
        style={{ maxHeight: 'min(94vh, calc(100dvh - 1.5rem))' }}
      >
        {/* Header */}
        <div className="px-4 sm:px-5 py-3 sm:py-4 border-b border-[#333333] flex items-center justify-between bg-[#262626] shrink-0">
          <div className="flex items-center space-x-3">
            <div className="w-8 h-8 rounded-lg bg-blue-950/20 border border-blue-900/40 flex items-center justify-center">
              <FileCode className="w-4 h-4 text-blue-400" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-white">Import Preview</h3>
              <p className="text-[11px] text-blue-400 font-mono">Dry-run: no data is persisted until you confirm.</p>
            </div>
          </div>
          <button
            onClick={onClose}
            disabled={confirming}
            className="text-[#9ca3af] hover:text-white p-1 rounded-md hover:bg-[#333333] transition-colors cursor-pointer disabled:opacity-50"
            aria-label="Close import preview"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* File info strip */}
        <div className="px-4 sm:px-5 py-3 bg-[#1a1a1a] border-b border-[#333333] shrink-0 grid grid-cols-2 sm:grid-cols-4 gap-3 text-[10px]">
          <div className="bg-[#0f172a] rounded border border-[#333333] p-2">
            <span className="text-[#9ca3af] block text-[9px] uppercase">File</span>
            <span className="text-xs font-mono text-white truncate">{file.name}</span>
          </div>
          <div className="bg-[#0f172a] rounded border border-[#333333] p-2">
            <span className="text-[#9ca3af] block text-[9px] uppercase">Format</span>
            <span className="text-xs font-mono text-[#10b981]">{fileType}</span>
          </div>
          <div className="bg-[#0f172a] rounded border border-[#333333] p-2">
            <span className="text-[#9ca3af] block text-[9px] uppercase">Encoding</span>
            <span className={`text-xs font-mono ${confidenceColor(encoding.confidence)}`}>
              {encoding.encoding} {encoding.replaced ? '!' : ''}
            </span>
          </div>
          <div className="bg-[#0f172a] rounded border border-[#333333] p-2">
            <span className="text-[#9ca3af] block text-[9px] uppercase">Rows / Cols</span>
            <span className="text-xs font-mono text-white">{rowCount} / {columns.length}</span>
          </div>
        </div>

        {/* Body: mapping + preview */}
        <div className="flex-1 overflow-hidden flex">
          {/* Left: field mappings */}
          <div className="w-full lg:w-2/5 border-r border-[#333333] overflow-y-auto p-4 sm:p-5">
            <div className="flex items-center justify-between mb-4">
              <label className="text-[11px] font-semibold text-[#9ca3af] uppercase tracking-wider">Field mappings</label>
              <span className="text-[10px] text-[#10b981]">{fieldSuggestions.length} mapped fields</span>
            </div>
            <div className="space-y-1 overflow-y-auto max-h-[400px] pr-2">
              {mappingRows}
            </div>
            {fieldSuggestions.length === 0 && (
              <div className="mt-4 p-3 text-center text-xs text-[#9ca3af] bg-[#1a1a1a] rounded border border-[#262626]">
                No standard fields detected. Columns can still be renamed below.
              </div>
            )}
            <div className="mt-4 p-3 text-xs text-[#9ca3af] bg-[#1a1a1a] rounded border border-[#262626]">
              <p className="mb-2">Renaming a display label does not change source bytes.</p>
              <p>Unmapped fields are excluded from the imported record projection.</p>
            </div>
          </div>

          {/* Right: preview */}
          <div className="flex-1 border-l border-[#333333] overflow-y-auto p-4 sm:p-5 bg-[#0f172a]">
            <div className="flex items-center justify-between mb-3">
              <label className="text-[11px] font-semibold text-[#9ca3af] uppercase tracking-wider">Preview</label>
              <div className="flex gap-1">
                <button
                  onClick={() => setView('raw')}
                  className={`px-2 py-1 rounded text-xs border ${view === 'raw' ? 'bg-[#262626] text-white border-blue-500' : 'bg-[#1a1a1a] border-[#333333] text-[#9ca3af] hover:text-white'}`}
                >
                  <Eye className="w-3 h-3 mr-1" /> Raw
                </button>
                <button
                  onClick={() => setView('table')}
                  className={`px-2 py-1 rounded text-xs border ${view === 'table' ? 'bg-[#262626] text-white border-blue-500' : 'bg-[#1a1a1a] border-[#333333] text-[#9ca3af] hover:text-white'}`}
                >
                  <Table className="w-3 h-3 mr-1" /> Table
                </button>
              </div>
            </div>

            <div className="border border-[#333333] rounded bg-[#1a1a1a] overflow-auto">
              {view === 'raw' ? (
                <pre className="p-3 text-xs font-mono text-[#9ca3af] overflow-auto">{rawPreview || '(no raw preview available)'}</pre>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-[10px] border-collapse">
                    <thead>
                      <tr className="border-b border-[#333333]">
                        <th className="px-2 py-1 text-left w-10">#</th>
                        {columns.map((col) => (
                          <th key={col} className="px-2 py-1 text-left text-[#9ca3af] font-semibold truncate max-w-xs">
                            {col}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {sampleRows.map((row: any, i) => (
                        <tr key={i} className="border-b border-[#262626] hover:bg-[#262626]/30 group">
                          <td className="px-2 py-1 text-[#9ca3af] font-mono">{i + 1}</td>
                          {columns.map((col) => (
                            <td key={col} className="px-2 py-1 text-left truncate max-w-xs text-white">
                              {row[col] ?? ''}
                            </td>
                          ))}
                        </tr>
                      ))}
                      {sampleRows.length === 0 && (
                        <tr>
                          <td colSpan={columns.length + 1} className="px-2 py-4 text-center text-[#9ca3af]">
                            No rows available for preview.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Row selection */}
            <div className="mt-3 p-2 bg-[#1a1a1a] rounded border border-[#333333]">
              <div className="flex items-center justify-between mb-2">
                <label className="text-[10px] font-semibold text-[#9ca3af] uppercase">Rows to import</label>
                <span className="text-xs font-mono text-white">{selectedRowIndexes.length} / {rowCount} selected</span>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={allRowsSelected}
                  onChange={toggleAllRows}
                  className="rounded border-[#333333] bg-[#1a1a1a] text-blue-600 focus:ring-blue-500"
                />
                <label className="text-[10px] text-[#9ca3af] cursor-pointer">Select all</label>
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-5 py-3 border-t border-[#333333] bg-[#262626] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            {error && (
              <span className="text-xs text-red-400 flex items-center gap-1">
                <AlertCircle className="w-3 h-3" /> {error}
              </span>
            )}
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={confirming}
              className="px-4 py-2 rounded-lg bg-[#1a1a1a] border border-[#333333] text-[#9ca3af] hover:text-white disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleConfirm}
              disabled={confirming}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white font-semibold disabled:cursor-not-allowed"
            >
              {confirming ? 'Confirming...' : 'Confirm and Import'}
            </button>
          </div>
        </div>
      </div>
    </dialog>
  );
};
