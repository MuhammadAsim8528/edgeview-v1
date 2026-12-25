import type { useAppStore } from '../store/appStore';
import { ErrorBoundary } from './ErrorBoundary';
import { InvoiceBuilder } from './InvoiceBuilder';
import { buildInvoiceExportPayload } from '../utils/invoiceExport';

type AppStore = ReturnType<typeof useAppStore>;

export function InvoiceBuilderModal({ store }: { store: AppStore }) {

  return (
    <ErrorBoundary fallbackTitle="Invoice Builder Modal Error">
      {store.invoiceModalOpen && <InvoiceBuilder
        isOpen={store.invoiceModalOpen}
        onClose={store.closeInvoiceBuilder}
        initialDraft={store.invoiceDraft}
        onExport={(draft) => {
          store.closeInvoiceBuilder();
          const invoiceExport = buildInvoiceExportPayload(draft);
          store.openGlobalExport({
            dataset: 'invoice',
            title: `Invoice_${draft.invoiceNumber}`,
            records: invoiceExport.records,
            columns: invoiceExport.columns,
            filenamePrefix: `EdgeView_Invoice_${draft.invoiceNumber}`,
            format: 'pdf',
          });
          store.showToast('Invoice draft ready for PDF/DOCX export.', 'info');
        }}
      />}
    </ErrorBoundary>
  );
}
