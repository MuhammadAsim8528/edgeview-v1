import './style.css';
import { LIMITS } from './limits';
import type { Mapping, Filters } from './local_projection';
import type { WorkerRequest, WorkerResponse } from './protocol';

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
const original = element<HTMLButtonElement>('original');
const rows = element('rows');
let worker: Worker | null = null;
let file: File | null = null; // Original byte download only; parsing is in the worker.
let pending = 0, counter = 0, revision = 0, page = 1, total = 0;
let view = '', busy = false, loaded = false, mappingApplied = false;
let filterDraft = false, mappingDraft = false;
let appliedFilters: Filters = { country:'', importer:'', product:'' };
let selectedMapping: Mapping | null = null;

function controls() {
  source.disabled = busy;
  for (const el of [column,currency,semantics,confirmed,country,importer,product]) el.disabled = !loaded || busy;
  save.disabled = !loaded || busy || !column.value || !currency.value || !semantics.value || !confirmed.checked;
  unmap.disabled = !loaded || busy || (!mappingApplied && !mappingDraft);
  filter.disabled = !loaded || busy;
  prev.disabled = busy || !view || filterDraft || mappingDraft || page <= 1;
  next.disabled = busy || !view || filterDraft || mappingDraft || page * LIMITS.page >= total;
  exportBtn.disabled = busy || !view || filterDraft || mappingDraft || !total;
  original.disabled = !loaded || busy || !file;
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
  filterDraft = false; mappingDraft = false; appliedFilters = { country:'', importer:'', product:'' };
  source.value = ''; column.replaceChildren(new Option('Choose original column','')); currency.value = ''; semantics.value = '';
  confirmed.checked = false; country.value = ''; importer.value = ''; product.value = '';
  rows.replaceChildren(); element('counts').textContent = ''; element('page').textContent = '';
  element('mapping-status').textContent = 'Unreviewed; amounts require review.';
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
      if (!loaded) { clearSession(response.error); return; }
      message(response.error); controls(); return;
    case 'imported':
      loaded = true; revision = response.revision;
      column.replaceChildren(new Option('Choose original column',''), ...response.columns.map(name => new Option(name,name)));
      message(response.sourceRows.toLocaleString() + ' product lines loaded in local memory.');
      refresh(); break;
    case 'mapped':
      revision = response.revision; mappingDraft = false;
      mappingApplied = Boolean(selectedMapping); renderMapping();
      message('Reviewed mapping updated locally. Original file is unchanged.');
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
    case 'exported':
      download(response.csv,'edgeview-local-grouped.csv'); message('Grouped CSV generated locally.'); controls(); break;
  }
}

source.addEventListener('change', () => {
  const selected = source.files?.[0];
  if (!selected) return;
  clearSession('Opening source file in a local worker…');
  if (!/\.(csv|tsv)$/i.test(selected.name)) { message('Only UTF-8 CSV or TSV is supported.'); return; }
  if (!selected.size || selected.size > LIMITS.bytes) { message('File is empty or exceeds the 10 MiB local limit.'); return; }
  file = selected;
  const nextWorker = new Worker(new URL('./local.worker.ts',import.meta.url),{type:'module'});
  worker = nextWorker;
  nextWorker.onmessage = (event: MessageEvent<WorkerResponse>) => { if (worker === nextWorker) receive(event.data); };
  nextWorker.onerror = () => { if(worker === nextWorker) clearSession('Local worker could not load or process the file. Nothing was uploaded.'); };
  request({id:++counter,kind:'import',file:selected});
});
element('clear').addEventListener('click', () => clearSession());
for (const el of [column,currency,semantics]) el.addEventListener('change', () => {
  confirmed.checked = false; mappingDraft = true;
  element('mapping-status').textContent = 'Draft changed; apply or clear before exporting.'; controls();
});
confirmed.addEventListener('change',controls);
save.addEventListener('click', () => {
  if (save.disabled || !column.value || !currency.value || !semantics.value) return;
  selectedMapping = { column:column.value, currency:currency.value as Mapping['currency'], semantics:semantics.value as Mapping['semantics'], reviewed:true };
  view = ''; request({id:++counter,kind:'mapping',mapping:selectedMapping,expectedRevision:revision});
});
unmap.addEventListener('click', () => {
  if (unmap.disabled) return;
  selectedMapping = null; view = ''; column.value = ''; currency.value = ''; semantics.value = ''; confirmed.checked = false;
  request({id:++counter,kind:'mapping',mapping:null,expectedRevision:revision});
});
for (const el of [country,importer,product]) el.addEventListener('input', () => {filterDraft = true; controls();});
filter.addEventListener('click', () => {
  appliedFilters = {country:country.value,importer:importer.value,product:product.value};
  filterDraft = false; refresh();
});
prev.addEventListener('click', () => {if (!prev.disabled) refresh(page-1);});
next.addEventListener('click', () => {if (!next.disabled) refresh(page+1);});
exportBtn.addEventListener('click', () => {
  if (!exportBtn.disabled) request({id: ++counter,kind:'export',expectedView:view});
});
original.addEventListener('click', () => {
  if (!original.disabled && file) download(file,'original-' + file.name);
});
window.addEventListener('pagehide', () => clearSession());
controls();
