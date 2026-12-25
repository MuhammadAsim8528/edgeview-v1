import React from 'react';
import { useAppStore } from './store/appStore';
import { Header } from './components/Header';
import { Sidebar } from './components/Sidebar';
import { Summary } from './components/Summary';
import { CountryView } from './components/CountryView';
import { StatsTab } from './components/StatsTab';
import { Contacts } from './components/Contacts';
import { Reports } from './components/Reports';
import { SettingsTabV1 as SettingsTab } from './components/SettingsTabV1';
import { invoiceFromRow } from './components/InvoiceBuilder';
import { ToastContainer } from './components/Toast';
import { GlobalExportModal } from './components/GlobalExportModal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ResearchWorkspace } from './components/ResearchWorkspace';
import { FilesWorkspace } from './components/FilesWorkspace';
import { ImportPreviewWorkspace } from './components/ImportPreviewWorkspace';
import { InvoiceBuilderModal } from './components/InvoiceBuilderModal';

export default function App() {
  const store = useAppStore();
  const mainRef = React.useRef<HTMLElement>(null);

  React.useLayoutEffect(() => {
    const saved = Number(localStorage.getItem(`edgeview_scroll_${store.activeTab}`)) || 0;
    const frame = requestAnimationFrame(() => {
      if (mainRef.current) mainRef.current.scrollTop = saved;
    });
    return () => cancelAnimationFrame(frame);
  }, [store.activeTab]);

  return (
    <div className="h-dvh w-screen flex flex-col bg-[#0a0a0a] overflow-hidden font-sans antialiased text-white">
      {/* Toast Overlay */}
      <ToastContainer toasts={store.toasts} onDismiss={store.dismissToast} />

      {/* Top Header Window Bar */}
      <Header
        sidebarOpen={store.sidebarOpen}
        onToggleSidebar={store.toggleSidebar}
        selectedFileName={store.selectedFile?.name}
      />

      {/* Main Body with Sidebar + Main Area */}
      <div className="flex-1 flex overflow-hidden relative">
        {/* Black Sidebar */}
        <Sidebar
          sidebarOpen={store.sidebarOpen}
          onToggleSidebar={store.toggleSidebar}
          activeTab={store.activeTab}
          onTabChange={store.setActiveTab}
          files={store.files}
          selectedFileId={store.selectedFileId}
          onSelectFile={store.selectFile}
          onDeleteFile={store.deleteFile}
        />

        {/* Dark Main Area (#0a0a0a) */}
        <main
          ref={mainRef}
          onScroll={(event) => localStorage.setItem(`edgeview_scroll_${store.activeTab}`, String(event.currentTarget.scrollTop))}
          className="flex-1 bg-[#0a0a0a] overflow-y-auto p-4 md:p-6 custom-scrollbar relative"
        >
          <ErrorBoundary fallbackTitle="Main Shell Error" onReset={store.refreshData}>
            {/* Active View Router */}
            {store.activeTab === 'files' && <FilesWorkspace store={store} />}

            {store.activeTab === 'summary' && (
              <div className="max-w-7xl mx-auto">
                <ErrorBoundary fallbackTitle="Summary View Error">
                  <Summary file={store.selectedFile} onOpenExport={store.openGlobalExport} />
                </ErrorBoundary>
              </div>
            )}

            {store.activeTab === 'country' && (
              <div className="max-w-7xl mx-auto">
                <ErrorBoundary fallbackTitle="Country View Error">
                  <CountryView files={store.files} selectedFile={store.selectedFile} onOpenExport={store.openGlobalExport} />
                </ErrorBoundary>
              </div>
            )}

            {store.activeTab === 'stats' && (
              <div className="max-w-7xl mx-auto">
                <ErrorBoundary fallbackTitle="Stats Tab Error">
                  <StatsTab
                    files={store.files}
                    selectedFileId={store.selectedFileId}
                    onOpenExport={store.openGlobalExport}
                    onSelectFile={(fileId) => {
                      store.selectFile(fileId);
                      store.setActiveTab('files');
                    }}
                  />
                </ErrorBoundary>
              </div>
            )}

            {store.activeTab === 'contacts' && (
              <div className="max-w-7xl mx-auto">
                <ErrorBoundary fallbackTitle="Contacts Tab Error" onReset={store.refreshData}>
                  <Contacts
                    onInvoiceBuyer={name => store.openInvoiceBuilder(invoiceFromRow({ Buyer: name }))}
                    contacts={store.contacts || []}
                    onFetchDetailsAutomated={store.enrichCompanyAutomated}
                    onOpenExport={store.openGlobalExport}
                    refreshData={store.refreshData}
                  />
                </ErrorBoundary>
              </div>
            )}

            {store.activeTab === 'research' && (
              <div className="max-w-7xl mx-auto">
                <ErrorBoundary fallbackTitle="Research Workspace Error">
                  <ResearchWorkspace />
                </ErrorBoundary>
              </div>
            )}

            {store.activeTab === 'reports' && (
              <div className="max-w-7xl mx-auto">
                <ErrorBoundary fallbackTitle="Reports Tab Error">
                  <Reports reports={store.reports || []} onOpenExport={store.openGlobalExport} />
                </ErrorBoundary>
              </div>
            )}

            {store.activeTab === 'settings' && (
              <div className="max-w-7xl mx-auto">
                <ErrorBoundary fallbackTitle="Settings Tab Error">
                  <SettingsTab showToast={store.showToast} contacts={store.contacts || []} />
                </ErrorBoundary>
              </div>
            )}

            {store.activeTab === 'invoice' && (
              <button className="m-6 rounded bg-emerald-700 px-4 py-2 text-white" onClick={() => store.openInvoiceBuilder()}>
                Create invoice draft
              </button>
            )}

            {store.activeTab === 'import-preview' && <ImportPreviewWorkspace store={store} />}
          </ErrorBoundary>
        </main>
      </div>

      {/* Global Export Manager Modal */}
      <ErrorBoundary fallbackTitle="Export Modal Error">
        <GlobalExportModal
          isOpen={store.exportModalOpen}
          onClose={store.closeGlobalExport}
          payload={store.exportPayload}
        />
      </ErrorBoundary>

      <InvoiceBuilderModal store={store} />
    </div>
  );
}
