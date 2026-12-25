import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const readText = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');
const app = readText('src/App.tsx');
for (const required of [
  "import { FilesWorkspace } from './components/FilesWorkspace'",
  "import { ImportPreviewWorkspace } from './components/ImportPreviewWorkspace'",
  "import { InvoiceBuilderModal } from './components/InvoiceBuilderModal'",
  "store.activeTab === 'files' && <FilesWorkspace store={store} />",
  "store.activeTab === 'import-preview' && <ImportPreviewWorkspace store={store} />",
  '<InvoiceBuilderModal store={store} />',
  '<Header', '<Sidebar', '<Summary', '<CountryView', '<StatsTab', '<Contacts', '<ResearchWorkspace', '<Reports', '<SettingsTab', '<GlobalExportModal', '<ToastContainer',
]) assert.ok(app.includes(required), `App shell must retain wiring: ${required}`);
assert.ok(app.split(/\r?\n/).length <= 180, 'App.tsx must remain a composition shell');
assert.equal(app.includes('function buildInvoiceExportPayload'), false, 'invoice export logic must live outside App.tsx');
assert.equal(app.includes('<UploadArea'), false, 'files workspace must own upload rendering');
assert.equal(/<ImportPreview[\s>]/.test(app), false, 'import-preview workspace must own preview rendering');

for (const [file, markers] of [
  ['src/components/FilesWorkspace.tsx', ['export function FilesWorkspace({ store }', '<UploadArea', '<FileViewer', 'fetchAllFileRows', 'openGlobalExport', 'onOpenInvoice']],
  ['src/components/ImportPreviewWorkspace.tsx', ['export function ImportPreviewWorkspace({ store }', '<ImportPreview', 'pendingImportFile', 'importPreviewData', 'onConfirm']],
  ['src/components/InvoiceBuilderModal.tsx', ['export function InvoiceBuilderModal({ store }', '<InvoiceBuilder', 'buildInvoiceExportPayload', 'invoiceModalOpen']],
  ['src/utils/invoiceExport.ts', ['export function buildInvoiceExportPayload', 'subtotal', 'discount', 'tax', 'grandTotal']],
] as Array<[string, string[]]>) {
  const source = readText(file);
  for (const marker of markers) assert.ok(source.includes(marker), `${file} must retain extracted responsibility: ${marker}`);
  assert.equal(/useAppStore\(\)/.test(source), false, `${file} must receive App's hook-local store through props instead of creating independent state`);
}

for (const file of ['src/components/FilesWorkspace.tsx', 'src/components/ImportPreviewWorkspace.tsx', 'src/components/InvoiceBuilderModal.tsx']) {
  assert.match(readText(file), /type AppStore = ReturnType<typeof useAppStore>/, `${file} must retain the typed App store contract`);
}

const storeSource = readText('src/store/appStore.ts');
assert.match(storeSource, /export function useAppStore\(\)/, 'this regression guard is required because useAppStore is hook-local state');

console.log('PASS frontend module invariants: App composition, files/import workspaces, invoice modal and export helper boundaries are coherent');
