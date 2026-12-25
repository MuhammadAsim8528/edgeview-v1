import type { useAppStore } from '../store/appStore';
import { ImportPreview } from './ImportPreview';
import { ErrorBoundary } from './ErrorBoundary';
import { FileCode } from 'lucide-react';

type AppStore = ReturnType<typeof useAppStore>;

export function ImportPreviewWorkspace({ store }: { store: AppStore }) {

  return (
    <div className="max-w-7xl mx-auto">
      <ErrorBoundary fallbackTitle="Import Preview Error">
        <div className="p-4">
          {store.pendingImportFile && store.importPreviewData ? (
            <ImportPreview
              isOpen={store.importPreviewOpen}
              onClose={store.closeImportPreview}
              file={store.pendingImportFile}
              previewData={store.importPreviewData}
              onConfirm={async (params) => {
                store.closeImportPreview();
                try {
                  await store.uploadFile(
                    params.file,
                    params.fieldMappings,
                    params.selectedRowIndexes,
                    params.displayLabels,
                  );
                  store.showToast(`Imported ${params.file.name}`, 'success');
                } catch (err: any) {
                  store.showToast(err?.message || `Failed to import ${params.file.name}`, 'error');
                }
              }}
            />
          ) : (
            <div className="p-8 text-center text-[#9ca3af]">
              <FileCode className="w-8 h-8 mx-auto mb-2 text-[#10b981]" />
              <p className="text-sm text-white">No file selected for preview.</p>
              <p className="text-[10px] text-[#666] mt-1">Upload a file from the Files tab to preview and configure its import.</p>
            </div>
          )}
        </div>
      </ErrorBoundary>
    </div>
  );
}
