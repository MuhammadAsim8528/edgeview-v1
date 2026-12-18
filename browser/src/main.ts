import './style.css';
import { LIMITS, XLSX_EXPORT_LIMITS, supportedLocalFileName } from './limits';
import type { Mapping, Filters } from './local_projection';
import type { WorkerRequest, WorkerResponse } from './protocol';
import { deleteSavedWorkspace, metadataFor, originalFile, readSavedWorkspace, saveWorkspace, snapshotFor, validateSnapshot, type Snapshot } from './workspace_store';

const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const source = element<HTMLInputElement>('source');
const status = element('status');
const column = element<HTMLSelectElement>('column');
const currency = element<HTMLSelectElement>('currency');
const semantics = element<HTMLSelectElement>('semantics');
const confirmed = element<HTMLInputElement>('confirmed');
const save = element<HTMLButtonElement>('save');
const unmap = element<HTMLButtonElement>('unmap');
const country = element<HTMLInputElement>('country');
const importer = element<HTMLInputElement>('importer');
const product = element<HTMLInputElement>('product');
const filter = element<HTMLButtonElement>('filter');
const prev = element<HTMLButtonElement>('prev');
const next = element<HTMLButtonElement>('next');
const exportBtn = element<HTMLButtonElement>('export');
const xlsxExport = element<HTMLButtonElement>('export-xlsx');
const original = element<HTMLButtonElement>('original');
const clear = element<HTMLButtonElement>('clear');
const persist = element<HTMLButtonElement>('persist');
const persistConfirm = element<HTMLInputElement>('persist-confirm');
const resume = element<HTMLButtonElement>('resume');
const savedOriginal = element<HTMLButtonElement>('saved-original');
const savedMapping = element<HTMLButtonElement>('saved-mapping');
const currentMapping = element<HTMLButtonElement>('current-mapping');
const deleteWorkspace = element<HTMLButtonElement>('delete-workspace');
const deleteConfirm = element<HTMLInputElement>('delete-confirm');
const rows = element('rows');
let worker: Worker | null = null;
let file: File | null = null; // Original byte download only; parsing is in the worker.
let pending = 0, counter = 0, revision = 0, page = 1, total = 0;
let view = '', busy = false, loaded = false, mappingApplied = false;
let filterDraft = false, mappingDraft = false;
let appliedFilters: Filters = { country:'', importer:'', product:'' };
let selectedMapping: Mapping | null = null;
let pendingMapping: { value: Mapping | null } | null = null;
let restoring: Snapshot | null = null;
let storedRevision: string | null = null;
let storageMode: 'read' | 'save' | 'delete' | null = null;
let storageEpoch = 0;
const workspaceMessage = (value: string) => { element('workspace-status').textContent = value; };
const errorMessage = (error: unknown) => error instanceof Error ? error.message : 'Local workspace operation failed.';

function controls() {
  const working = busy || storageMode !== null;
  source.disabled = working;
  for (const el of [column,currency,semantics,confirmed,country,importer,product]) el.disabled = !loaded || working;
  save.disabled = !loaded || working || !column.value || !currency.value || !semantics.value || !confirmed.checked;
  unmap.disabled = !loaded || working || (!mappingApplied && !mappingDraft);
  filter.disabled = !loaded || working;
  prev.disabled = working || !view || filterDraft || mappingDraft || page <= 1;
  next.disabled = working || !view || filterDraft || mappingDraft || page * LIMITS.page >= total;
  exportBtn.disabled = working || !view || filterDraft || mappingDraft || !total;
  xlsxExport.disabled = exportBtn.disabled || total > XLSX_EXPORT_LIMITS.rows;
  original.disabled = !loaded || working || !file;
  currentMapping.disabled = !loaded || working || mappingDraft || !file;
  persistConfirm.disabled = !loaded || working || mappingDraft || !file;
  persist.disabled = persistConfirm.disabled || !persistConfirm.checked;
  resume.disabled = working;
  savedOriginal.disabled = savedMapping.disabled = working;
  deleteConfirm.disabled = working;
  deleteWorkspace.disabled = working || !deleteConfirm.checked;
  // Reading/importing can be canceled; a write's commit result must not be
  // obscured by clearing the tab while it is pending.
  clear.disabled = storageMode === 'save' || storageMode === 'delete';
}
function message(value: string) { status.textContent = value; }
function request(value: WorkerRequest) {
  if (!worker) return;
  pending = value.id; busy = true; controls();
  worker.postMessage(value);
}
function refresh(newPage = 1) {
  if (!loaded || !worker) return;
  view = '';
  request({id: ++counter, kind:'view', filters: appliedFilters, page:newPage});
}
function clearSession(label = 'Local session cleared. No working dataset remains.') {
  worker?.terminate(); worker = null; pending = 0; file = null; loaded = false; busy = false;
  revision = 0; view = ''; page = 1; total = 0; mappingApplied = false; selectedMapping = null;
  pendingMapping = null; restoring = null; persistConfirm.checked = false;
  filterDraft = false; mappingDraft = false; appliedFilters = { country:'', importer:'', product:'' };
  source.value = ''; column.replaceChildren(new Option('Choose original column','')); currency.value = ''; semantics.value = '';
  confirmed.checked = false; country.value = ''; importer.value = ''; product.value = '';
  rows.replaceChildren(); element('counts').textContent = ''; element('page').textContent = '';
  element('mapping-status').textContent = 'Unreviewed; amounts require review.';
  element('source-info').textContent = '';
  message(label); controls();
}
function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a'); link.href = url; link.download = filename;
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function renderMapping() {
  element('mapping-status').textContent = selectedMapping
    ? 'Reviewed mapping: ' + selectedMapping.column + ' · ' + selectedMapping.currency + ' · ' + selectedMapping.semantics
    : 'Unreviewed; amounts require review.';
}
function receive(response: WorkerResponse) {
  if (response.id !== pending) return;
  busy = false;
  switch (response.kind) {
    case 'error':
      if (restoring) {
        clearSession('Saved workspace could not be resumed.');
        workspaceMessage(response.error + ' The saved copy is unchanged; download the saved original or delete it.');
        return;
      }
      if (!loaded) { clearSession(response.error); return; }
      if (pendingMapping) { pendingMapping = null; mappingDraft = true; }
      message(response.error); controls(); return;
    case 'imported':
      loaded = true; revision = response.revision;
      column.replaceChildren(new Option('Choose original column',''), ...response.columns.map(name => new Option(name,name)));
      message(response.sourceRows.toLocaleString() + ' product lines loaded in local memory.');
      if (response.sourceInfo) {
        const info = response.sourceInfo;
        element('source-info').textContent = 'First visible worksheet: ' + info.sheet + ' (' + info.sheetCount
          + ' worksheet(s) in workbook). Numeric cells retain stored text; display styles and date serial conversion are not applied. '
          + info.formulas + ' formula cell(s) read using saved cache only; ' + info.uncachedFormulas
          + ' uncached formula(s) blank. Cache may be stale. Source indices are zero-based physical worksheet rows.';
      }
      if (restoring?.mapping) {
        const mapping = restoring.mapping;
        column.value = mapping.column; currency.value = mapping.currency; semantics.value = mapping.semantics;
        confirmed.checked = true;
        pendingMapping = { value: mapping };
        request({id:++counter,kind:'mapping',mapping,expectedRevision:revision});
        break;
      }
      if (restoring) { workspaceMessage('Saved workspace resumed. Filters are reset; the saved copy remains on this browser.'); restoring = null; }
      refresh(); break;
    case 'mapped':
      revision = response.revision; mappingDraft = false; persistConfirm.checked = false;
      if (pendingMapping) selectedMapping = pendingMapping.value;
      pendingMapping = null; mappingApplied = Boolean(selectedMapping); renderMapping();
      message('Reviewed mapping updated locally. Original file is unchanged.');
      if (restoring) { workspaceMessage('Saved workspace resumed with its reviewed mapping. Filters are reset.'); restoring = null; }
      else workspaceMessage('Mapping changed in this tab only. Save explicitly to update the saved copy.');
      refresh(); break;
    case 'viewed':
      page = response.page; total = response.total; revision = response.revision; view = response.view;
      rows.replaceChildren(...response.rows.map(row => {
        const tr = document.createElement('tr');
        for (const value of [row.date,row.country,row.importer,row.exporter,row.item,row.amount ?? 'Needs review',row.amountReason,row.grouping,row.sourceIndices.join(';')]) {
          const td = document.createElement('td'); td.textContent = value; tr.append(td);
        }
        if (row.amount === null) tr.children[5].classList.add('review');
        return tr;
      }));
      element('counts').textContent = response.total.toLocaleString() + ' grouped records · ' + response.unresolved.toLocaleString() + ' amounts need review';
      element('page').textContent = 'Page ' + page + ' of ' + Math.max(1,Math.ceil(total/LIMITS.page));
      controls(); break;
    case 'exported-xlsx':
      download(response.xlsx,'edgeview-local-grouped.xlsx'); message('Grouped XLSX generated locally.'); controls(); break;
    case 'exported':
      download(response.csv,'edgeview-local-grouped.csv'); message('Grouped CSV generated locally.'); controls(); break;
  }
}

function openFile(selected: File, recovered?: Snapshot) {
  clearSession('Opening source file in a local worker…');
  if (!supportedLocalFileName(selected.name)) { message('Only UTF-8 CSV, TSV or standard XLSX is supported.'); return; }
  if (!selected.size || selected.size > LIMITS.bytes) { message('File is empty or exceeds the 10 MiB local limit.'); return; }
  file = selected; restoring = recovered ?? null;
  const nextWorker = new Worker(new URL('./local.worker.ts',import.meta.url),{type:'module'});
  worker = nextWorker;
  nextWorker.onmessage = (event: MessageEvent<WorkerResponse>) => { if (worker === nextWorker) receive(event.data); };
  nextWorker.onerror = () => {
    if(worker === nextWorker) {
      if (restoring) workspaceMessage('Saved original could not be processed. The saved copy is unchanged.');
      clearSession('Local worker could not load or process the file. Nothing was uploaded.');
    }
  };
  request({id:++counter,kind:'import',file:selected});
}
source.addEventListener('change', () => {
  const selected = source.files?.[0];
  if (!selected || source.disabled) return;
  workspaceMessage('Current dataset is in this tab only. Any saved copy remains unchanged until you save explicitly.');
  openFile(selected);
});
clear.addEventListener('click', () => {
  if (clear.disabled) return;
  if (storageMode === 'read') { storageEpoch++; storageMode = null; }
  clearSession();
  workspaceMessage('Current tab cleared. A previously saved copy remains until explicitly deleted.');
});
for (const el of [column,currency,semantics]) el.addEventListener('change', () => {
  confirmed.checked = false; mappingDraft = true; persistConfirm.checked = false;
  element('mapping-status').textContent = 'Draft changed; apply or clear before exporting.'; controls();
});
confirmed.addEventListener('change',controls);
save.addEventListener('click', () => {
  if (save.disabled || !column.value || !currency.value || !semantics.value) return;
  pendingMapping = { value: { column:column.value, currency:currency.value as Mapping['currency'], semantics:semantics.value as Mapping['semantics'], reviewed:true } };
  view = ''; request({id:++counter,kind:'mapping',mapping:pendingMapping.value,expectedRevision:revision});
});
unmap.addEventListener('click', () => {
  if (unmap.disabled) return;
  pendingMapping = { value: null }; view = ''; column.value = ''; currency.value = ''; semantics.value = ''; confirmed.checked = false;
  request({id:++counter,kind:'mapping',mapping:null,expectedRevision:revision});
});
for (const el of [country,importer,product]) el.addEventListener('input', () => {filterDraft = true; controls();});
filter.addEventListener('click', () => {
  appliedFilters = {country:country.value,importer:importer.value,product:product.value};
  filterDraft = false; refresh();
});
prev.addEventListener('click', () => {if (!prev.disabled) refresh(page-1);});
next.addEventListener('click', () => {if (!next.disabled) refresh(page+1);});
xlsxExport.addEventListener('click', () => {
  if (!xlsxExport.disabled) request({id: ++counter,kind:'export-xlsx',expectedView:view});
});
exportBtn.addEventListener('click', () => {
  if (!exportBtn.disabled) request({id: ++counter,kind:'export',expectedView:view});
});
original.addEventListener('click', () => {
  if (!original.disabled && file) download(file,'original-' + file.name);
});
currentMapping.addEventListener('click', () => {
  if (!currentMapping.disabled && file) download(new Blob([JSON.stringify({ schema: 1, name:file.name, bytes:file.size, mapping:selectedMapping, exportedAt:new Date().toISOString() },null,2)],{type:'application/json'}),'edgeview-current-mapping.json');
});
persistConfirm.addEventListener('change', controls);
deleteConfirm.addEventListener('change', controls);

persist.addEventListener('click', async () => {
  if (persist.disabled || !file) return;
  storageMode = 'save'; controls();
  workspaceMessage('Saving local snapshot… Do not close the tab until completion.');
  try {
    const snapshot = snapshotFor(file, selectedMapping);
    await saveWorkspace(snapshot, storedRevision);
    storedRevision = snapshot.revision;
    persistConfirm.checked = false;
    workspaceMessage('Local workspace saved on this browser. Resume it after reload; keep a downloaded backup.');
  } catch (error) { workspaceMessage(errorMessage(error)); }
  finally { storageMode = null; controls(); }
});

async function useSaved(action: 'resume' | 'original' | 'mapping') {
  if (storageMode || busy) return;
  const epoch = ++storageEpoch;
  storageMode = 'read'; controls(); workspaceMessage('Reading saved local workspace…');
  try {
    const stored = await readSavedWorkspace();
    if (epoch !== storageEpoch) return;
    if (stored === null) { storedRevision = null; workspaceMessage('No saved local workspace exists on this browser.'); return; }
    if (action === 'original') {
      const original = originalFile(stored);
      download(original,'original-' + original.name);
      workspaceMessage('Saved original downloaded byte-for-byte.'); return;
    }
    if (action === 'mapping') {
      download(new Blob([JSON.stringify(metadataFor(stored),null,2)],{type:'application/json'}),'edgeview-saved-mapping.json');
      workspaceMessage('Saved mapping metadata downloaded.'); return;
    }
    const snapshot = validateSnapshot(stored);
    storedRevision = snapshot.revision;
    storageMode = null;
    workspaceMessage('Validating the saved original and mapping in the local worker…');
    openFile(originalFile(snapshot), snapshot);
  } catch (error) { if (epoch === storageEpoch) workspaceMessage(errorMessage(error)); }
  finally { if (epoch === storageEpoch) { storageMode = null; controls(); } }
}
resume.addEventListener('click', () => { if (!resume.disabled) void useSaved('resume'); });
savedOriginal.addEventListener('click', () => { if (!savedOriginal.disabled) void useSaved('original'); });
savedMapping.addEventListener('click', () => { if (!savedMapping.disabled) void useSaved('mapping'); });
deleteWorkspace.addEventListener('click', async () => {
  if (deleteWorkspace.disabled) return;
  storageMode = 'delete'; controls(); workspaceMessage('Deleting saved local workspace…');
  try {
    await deleteSavedWorkspace(); storedRevision = null; deleteConfirm.checked = false;
    workspaceMessage('No saved workspace remains. The current tab and downloaded files are unchanged.');
  } catch (error) { workspaceMessage(errorMessage(error)); }
  finally { storageMode = null; controls(); }
});
window.addEventListener('pagehide', () => { storageEpoch++; if (storageMode === 'read') storageMode = null; clearSession(); });
controls();
