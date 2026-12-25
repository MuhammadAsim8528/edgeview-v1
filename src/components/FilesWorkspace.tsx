import type { useAppStore } from '../store/appStore';
import { UploadArea } from './UploadArea';
import { FileViewer } from './FileViewer';
import { ErrorBoundary } from './ErrorBoundary';
import { invoiceFromRow } from './InvoiceBuilder';
import { Download } from 'lucide-react';
import { formatCurrency, formatFullCurrency } from '../utils/formatters';
import { fetchAllFileRows } from '../utils/safeFetch';

type AppStore = ReturnType<typeof useAppStore>;

export function FilesWorkspace({ store }: { store: AppStore }) {

  return (
    <div className={`max-w-7xl mx-auto ${store.selectedFile ? 'space-y-3' : 'space-y-6'}`}>
      <ErrorBoundary fallbackTitle="Upload Component Error">
        <UploadArea
          onFileUpload={store.uploadFile}
          onPreviewFile={store.previewFile}
          uploading={store.uploading}
          error={store.error}
          existingFiles={store.files}
        />
      </ErrorBoundary>

      <ErrorBoundary fallbackTitle="File Viewer Error">
        <FileViewer
          file={store.selectedFile}
          onExportCSV={store.exportCurrentFileToCSV}
          onSaveToHistory={store.saveCurrentFileToHistory}
          onOpenExport={store.openGlobalExport}
          onOpenInvoice={(row) => {
            store.openInvoiceBuilder(invoiceFromRow(row));
          }}
        />
      </ErrorBoundary>

      {store.selectedFile && (
        <ErrorBoundary fallbackTitle="Quick Summary Error">
          <div className="p-4 bg-[#1a1a1a] border border-[#262626] rounded-xl flex flex-wrap items-center justify-between gap-4 text-xs shadow-xs">
            <div className="flex items-center space-x-8">
              <div>
                <span className="text-gray-400 block text-[10px] uppercase font-bold tracking-widest">Total Records</span>
                <span className="font-light text-white font-mono text-xl mt-0.5 block">
                  {store.selectedFile.summary?.total_rows?.toLocaleString() || 0}
                </span>
              </div>

              <div>
                <span className="text-gray-400 block text-[10px] uppercase font-bold tracking-widest">Exporters Found</span>
                <span className="font-light text-[#10b981] font-mono text-xl mt-0.5 block">
                  {store.selectedFile.summary?.exporters_count || 0}
                </span>
              </div>

              <div>
                <span className="text-gray-400 block text-[10px] uppercase font-bold tracking-widest">Importers Found</span>
                <span className="font-light text-[#10b981] font-mono text-xl mt-0.5 block">
                  {store.selectedFile.summary?.importers_count || 0}
                </span>
              </div>

              <div className="max-w-[200px]">
                <span className="text-gray-400 block text-[10px] uppercase font-bold tracking-widest">Total Value (USD)</span>
                <span
                  className="font-light text-white font-mono text-xl mt-0.5 block truncate"
                  title={formatFullCurrency(store.selectedFile.summary?.total_cost_usd || 0)}
                >
                  {formatCurrency(store.selectedFile.summary?.total_cost_usd || 0)}
                </span>
              </div>
            </div>

            <button
              onClick={async () => {
                if (!store.selectedFile) return;
                let exportRecords = store.selectedFile.rows || [];
                if (exportRecords.length === 0) {
                  try {
                    const { ok, data } = await fetchAllFileRows(store.selectedFile.id);
                    if (ok && data) {
                      exportRecords = data.rows;
                    }
                  } catch (err) {
                    console.warn('Failed to load full dataset for quick export:', err);
                  }
                }
                store.openGlobalExport({
                  dataset: 'files',
                  title: store.selectedFile.name,
                  records: exportRecords,
                  filenamePrefix: `EdgeView_${store.selectedFile.name.replace(/\.[^/.]+$/, '')}`,
                });
              }}
              className="inline-flex items-center space-x-2 px-4 py-2 rounded-lg bg-[#10b981] hover:bg-[#0ea5e9] text-white font-medium text-xs shadow-xs transition-colors cursor-pointer"
            >
              <Download className="w-4 h-4 text-white" />
              <span>Export Data</span>
            </button>
          </div>
        </ErrorBoundary>
      )}
    </div>
  );
}
