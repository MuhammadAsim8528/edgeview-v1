import './style.css';
import { LocalDiagnostics, type DiagnosticOperation } from './diagnostics';
import { LIMITS, XLSX_EXPORT_LIMITS, supportedLocalFileName } from './limits';
import type { Mapping, Filters, CountrySummary } from './local_projection';
import type { WorkerRequest, WorkerResponse } from './protocol';
import { createMappingMetadata, recoverMappingDraft, sourceBindingAvailable } from './mapping_recovery';
import { deleteSavedWorkspace, readDeletionRevision, metadataFor, originalFile, readSavedWorkspace, saveWorkspace, snapshotFor, validateSnapshot, type Snapshot } from './workspace_store';

const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const source = element<HTMLInputElement>('source');
const status = element('status');
const diagnostics = new LocalDiagnostics();
const diagnosticStatus = element('diagnostic-status');
const diagnosticCategory = (kind: WorkerRequest['kind'] | null): DiagnosticOperation | null =>
  kind === 'import' ? 'import' : kind === 'mapping' ? 'reviewedMapping'
    : kind === 'export' || kind === 'export-xlsx' ? 'groupedExport' : null;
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
const recoverMapping = element<HTMLInputElement>('recover-mapping');
const recoveryStatus = element('recovery-status');
let mappingIo = false, mappingIoEpoch = 0;

const deleteWorkspace = element<HTMLButtonElement>('delete-workspace');
const deleteConfirm = element<HTMLInputElement>('delete-confirm');
const rows = element('rows');
const viewStatus = element('view-status');
const worksheetScroll = element('worksheet-scroll');
const sourceName = element('source-name');
const sourceInfo = element('source-info');
const tableProvenance = element('table-provenance');
const countryBreakdown = element<HTMLDetailsElement>('country-breakdown');
const countryBuckets = element('country-buckets');
const countryPageStatus = element('country-page');
const countryPrev = element<HTMLButtonElement>('country-prev');
const countryNext = element<HTMLButtonElement>('country-next');
const printCountries = element<HTMLButtonElement>('print-countries');
const printRows = element('print-country-rows');
const printOverall = element('print-overall');
const printScope = element('print-scope');
const COUNTRY_PAGE_SIZE = 20;
let countries: CountrySummary[] = [], countryPage = 1, countryView = '';

const evidencePanel = element('evidence-panel');
const evidenceFields = element('evidence-fields');
const evidenceStatus = element('evidence-status');
const evidencePrevRow = element<HTMLButtonElement>('evidence-prev-row');
const evidenceNextRow = element<HTMLButtonElement>('evidence-next-row');
const evidencePrevField = element<HTMLButtonElement>('evidence-prev-field');
const evidenceNextField = element<HTMLButtonElement>('evidence-next-field');
const evidenceClose = element<HTMLButtonElement>('evidence-close');
let evidence: Extract<WorkerResponse,{kind:'evidence'}> | null = null;
let evidenceAnchor: HTMLButtonElement | null = null;
let evidenceFocus = false;

type NoticeTone = 'normal' | 'warning' | 'error' | 'pending';
function notice(target: HTMLElement, value: string, tone: NoticeTone = 'normal') {
  if (target.textContent !== value) target.textContent = value;
  target.dataset.tone = tone;
}
let worker: Worker | null = null;
let file: File | null = null; // Original byte download only; parsing is in the worker.
let pending = 0, counter = 0, revision = 0, page = 1, total = 0;
let pendingKind: WorkerRequest['kind'] | null = null;
let viewError: { kind: WorkerRequest['kind'] | null; text: string } | null = null;
let focusAnchor: HTMLElement | null = null;
let view = '', busy = false, loaded = false, mappingApplied = false;
let filterDraft = false, mappingDraft = false;
let appliedFilters: Filters = { country:'', importer:'', product:'' };
let selectedMapping: Mapping | null = null;
let pendingMapping: { value: Mapping | null } | null = null;
let restoring: Snapshot | null = null;
let storedRevision: string | null = null;
let deleteRevision: string | null | undefined; // undefined means not armed by an explicit confirmation
let storageMode: 'read' | 'save' | 'delete' | null = null;
let storageEpoch = 0;
const workspaceMessage = (value: string, tone: NoticeTone = 'normal') => notice(element('workspace-status'), value, tone);
const errorMessage = (error: unknown) => error instanceof Error ? error.message : 'Local workspace operation failed.';

function renderViewStatus() {
  worksheetScroll.setAttribute('aria-busy', String(busy && (pendingKind === 'import' || pendingKind === 'mapping' || pendingKind === 'view')));
  if (busy) {
    if (pendingKind === 'evidence') notice(viewStatus, 'Reading only selected original evidence locally…', 'pending');
    else if (pendingKind === 'import') notice(viewStatus, 'Opening source and preparing the local worksheet…', 'pending');
    else if (pendingKind === 'export' || pendingKind === 'export-xlsx') notice(viewStatus, 'Preparing the applied filtered download locally…', 'pending');
    else notice(viewStatus, 'Updating the worksheet… Previous rows, if visible, are not the requested new view yet.', 'pending');
    return;
  }
  if (viewError) {
    const isExport = viewError.kind === 'export' || viewError.kind === 'export-xlsx';
    notice(viewStatus, (isExport ? 'Download failed: ' : 'Worksheet update failed: ') + viewError.text
      + (isExport && view ? ' The applied view is unchanged; apply filters again to refresh, retry or choose CSV.' : ' Previous rows, if visible, are not a current result.'), 'error');
    return;
  }
  if (!loaded) { notice(viewStatus, 'Open a local file to see grouped records and review amounts.'); return; }
  if (filterDraft || mappingDraft) {
    const drafts = [mappingDraft ? 'mapping' : '', filterDraft ? 'filters' : ''].filter(Boolean).join(' and ');
    notice(viewStatus, 'Showing the last applied view. Draft ' + drafts + ' not applied; apply or clear the changes before downloading grouped records. Original bytes remain available.', 'warning');
    return;
  }
  if (!view) { notice(viewStatus, 'No current grouped view. Apply filters to refresh; grouped downloads are unavailable.', 'warning'); return; }
  if (!total) { notice(viewStatus, 'No grouped records match the applied filters. Change or clear the filters, then apply again.', 'warning'); return; }
  const first = (page - 1) * LIMITS.page + 1, last = Math.min(page * LIMITS.page, total);
  notice(viewStatus, 'Showing ' + first.toLocaleString() + '–' + last.toLocaleString() + ' of ' + total.toLocaleString()
    + ' groups. Grouped downloads include all applied matches, not just this page.'
    + (total > XLSX_EXPORT_LIMITS.rows ? ' XLSX is unavailable above 5,000 groups; use CSV.' : ''));
}
function restoreControlFocus(working: boolean) {
  if (working || !focusAnchor) return;
  const anchor = focusAnchor; focusAnchor = null;
  // Disabled native controls can move keyboard focus to body. Do not steal
  // focus if the operator deliberately moved elsewhere while processing.
  if (document.activeElement !== document.body && document.activeElement !== anchor) return;
  if (anchor.isConnected && !anchor.matches(':disabled')) anchor.focus({ preventScroll: true });
  else if (anchor === next && !prev.disabled) prev.focus({ preventScroll: true });
  else if (anchor === prev && !next.disabled) next.focus({ preventScroll: true });
  else if ([persist, deleteWorkspace, resume, savedOriginal, savedMapping].includes(anchor as HTMLButtonElement)) element('workspace-status').focus({ preventScroll: true });
  else if (loaded) worksheetScroll.focus({ preventScroll: true });
  else if (!source.disabled) source.focus({ preventScroll: true });
}
function controls() {
  const working = busy || storageMode !== null || mappingIo;
  const active = document.activeElement;
  if (working && !focusAnchor && active instanceof HTMLElement && active.matches('button, input, select')) focusAnchor = active;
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
  recoverMapping.disabled = !loaded || working || !file;
  persistConfirm.disabled = !loaded || working || mappingDraft || !file;
  persist.disabled = persistConfirm.disabled || !persistConfirm.checked;
  resume.disabled = working;
  savedOriginal.disabled = savedMapping.disabled = working;
  deleteConfirm.disabled = working;
  deleteWorkspace.disabled = working || !deleteConfirm.checked || deleteRevision === undefined;
  // Reading/importing can be canceled; a write's commit result must not be
  // obscured by clearing the tab while it is pending.
  clear.disabled = storageMode === 'save' || storageMode === 'delete';
  const canEvidence = !working && !!view && !filterDraft && !mappingDraft;
  for (const button of rows.querySelectorAll<HTMLButtonElement>('button[data-evidence]')) button.disabled = !canEvidence;
  evidencePrevRow.disabled = !canEvidence || !evidence || evidence.row <= 0;
  evidenceNextRow.disabled = !canEvidence || !evidence || evidence.row + 1 >= evidence.rowCount;
  evidencePrevField.disabled = !canEvidence || !evidence || evidence.fieldPage <= 0;
  evidenceNextField.disabled = !canEvidence || !evidence || evidence.fieldPage + 1 >= evidence.fieldPages;
  evidenceClose.disabled = working;

  const canCountries = !!view && countryView === view && !filterDraft && !mappingDraft;
  countryBreakdown.hidden = !canCountries;
  printCountries.disabled = working || !canCountries || !total || countries.length > 300;
  if (printCountries.disabled) clearPrintCountryReport();
  countryPrev.disabled = working || !canCountries || countryPage <= 1;
  countryNext.disabled = working || !canCountries || countryPage * COUNTRY_PAGE_SIZE >= countries.length;
  renderViewStatus(); restoreControlFocus(working);
}
function message(value: string, tone: NoticeTone = 'normal') { notice(status, value, tone); }
function request(value: WorkerRequest) {
  if (!worker) return;
  const category = diagnosticCategory(value.kind);
  // The import timer starts before file admission, not after it.
  if (category && category !== 'import') diagnostics.start(category);
  pending = value.id; pendingKind = value.kind; viewError = null; busy = true; controls();
  try { worker.postMessage(value); }
  catch {
    if (category) diagnostics.finish(category,'worker-error');
    receive({id:value.id,kind:'error',error:'Local worker request could not be sent.'});
  }
}
function clearEvidence(restoreFocus = false) {
  evidenceFields.replaceChildren(); evidenceStatus.textContent = ''; evidencePanel.hidden = true;
  evidence = null; evidenceFocus = false;
  if (restoreFocus && evidenceAnchor?.isConnected && !evidenceAnchor.disabled) evidenceAnchor.focus({preventScroll:true});
  evidenceAnchor = null;
}
function inspectEvidence(group: number, row: number, fieldPage: number, focus = false) {
  if (!view || busy || storageMode || mappingIo || filterDraft || mappingDraft) return;
  evidenceFocus = focus;
  evidencePanel.hidden = false; evidenceFields.replaceChildren(); evidenceStatus.textContent = 'Reading selected source row locally…';
  request({id:++counter,kind:'evidence',expectedView:view,group,row,fieldPage});
}
evidenceClose.addEventListener('click',()=>{ if (!evidenceClose.disabled) clearEvidence(true); });
evidencePrevRow.addEventListener('click',()=>{if (evidence && !evidencePrevRow.disabled) inspectEvidence(evidence.group,evidence.row-1,0);});
evidenceNextRow.addEventListener('click',()=>{if (evidence && !evidenceNextRow.disabled) inspectEvidence(evidence.group,evidence.row+1,0);});
evidencePrevField.addEventListener('click',()=>{if (evidence && !evidencePrevField.disabled) inspectEvidence(evidence.group,evidence.row,evidence.fieldPage-1);});
evidenceNextField.addEventListener('click',()=>{if (evidence && !evidenceNextField.disabled) inspectEvidence(evidence.group,evidence.row,evidence.fieldPage+1);});
function clearCountries() {
  countries = []; countryPage = 1; countryView = '';
  countryBuckets.replaceChildren(); countryPageStatus.textContent = '';
  countryBreakdown.hidden = true;
}
function countryRow(bucket: CountrySummary) {
    const tr = document.createElement('tr');
    const values = [bucket.country ?? 'Unknown or ambiguous',String(bucket.groups),bucket.sourceRows === null ? 'Unavailable' : String(bucket.sourceRows),
      String(bucket.knownGroups),String(bucket.unresolvedGroups),bucket.knownUsdSubtotal ?? 'Unavailable',
      bucket.coverage === 'inconsistent' ? 'Withheld: view inconsistent' : bucket.coverage === 'partial' ? 'Partial: unresolved excluded' :
      bucket.coverage === 'unreviewed' ? 'No known USD amount' : 'All group amounts resolved'];
    for (const value of values) { const cell=document.createElement('td'); cell.textContent=value; tr.append(cell); }
    return tr;
}
function renderCountries() {
  countryBuckets.replaceChildren(...countries.slice((countryPage-1)*COUNTRY_PAGE_SIZE,countryPage*COUNTRY_PAGE_SIZE).map(countryRow));
  countryPageStatus.textContent = countries.length ? 'Countries '+((countryPage-1)*COUNTRY_PAGE_SIZE+1)+'–'+Math.min(countryPage*COUNTRY_PAGE_SIZE,countries.length)+' of '+countries.length : 'No country buckets match';
  controls();
}
function clearPrintCountryReport() {
  printRows.replaceChildren();
  printOverall.textContent = 'No current applied country summary.';
  printScope.textContent = '';
}
function preparePrintCountryReport() {
  clearPrintCountryReport();
  if (printCountries.disabled || countryView !== view || filterDraft || mappingDraft || busy) return;
  // Report only the worker's canonical country aggregates and exact summary.
  // Never include original labels, source names/paths, filter text or evidence.
  printOverall.textContent = element('view-summary').textContent;
  printScope.textContent = Object.values(appliedFilters).some(value=>value.trim()) ? 'Filters are applied (details omitted).' : 'No filters applied.';
  printRows.replaceChildren(...countries.map(countryRow));
}
printCountries.addEventListener('click', () => {
  if (printCountries.disabled) return;
  preparePrintCountryReport();
  window.print();
});
window.addEventListener('beforeprint', preparePrintCountryReport);
window.addEventListener('afterprint', clearPrintCountryReport);
countryPrev.addEventListener('click',()=>{if (!countryPrev.disabled) { countryPage--; renderCountries(); if (countryPrev.disabled) countryNext.focus(); }});
countryNext.addEventListener('click',()=>{if (!countryNext.disabled) { countryPage++; renderCountries(); if (countryNext.disabled) countryPrev.focus(); }});
function refresh(newPage = 1) {
  if (!loaded || !worker) return;
  clearCountries(); clearEvidence(); view = '';
  element('view-summary').textContent = 'Applied view summary updating…';
  request({id: ++counter, kind:'view', filters: appliedFilters, page:newPage});
}
function clearSession(label = 'Local session cleared. No working dataset remains.', tone: NoticeTone = 'normal', preservePicker = false) {
  mappingIoEpoch++; mappingIo = false; recoverMapping.value = ''; recoveryStatus.textContent = 'Open an original file first. A source-bound metadata file can suggest a draft; you must review and apply it.';
  const category = diagnosticCategory(pendingKind);
  if (category) diagnostics.finish(category,'cancelled');
  clearCountries(); clearEvidence(); worker?.terminate(); worker = null; pending = 0; pendingKind = null; viewError = null; file = null; loaded = false; busy = false;
  revision = 0; view = ''; page = 1; total = 0; mappingApplied = false; selectedMapping = null;
  pendingMapping = null; restoring = null; persistConfirm.checked = false;
  deleteConfirm.checked = false; deleteRevision = undefined;
  filterDraft = false; mappingDraft = false; appliedFilters = { country:'', importer:'', product:'' };
  if (!preservePicker) source.value = '';
  column.replaceChildren(new Option('Choose original column','')); currency.value = ''; semantics.value = '';
  confirmed.checked = false; country.value = ''; importer.value = ''; product.value = '';
  rows.replaceChildren(); element('counts').textContent = 'No grouped view yet.'; element('page').textContent = 'No pages'; element('view-summary').textContent = 'No applied view summary yet.';
  notice(element('mapping-status'), 'Unreviewed; amounts require review.', 'warning');
  for (const el of [sourceName, sourceInfo, tableProvenance]) { el.textContent = ''; el.hidden = true; }
  message(label, tone); controls();
}
function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a'); link.href = url; link.download = filename;
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const semanticsLabels: Record<Mapping['semantics'], string> = { line:'each product line amount', 'repeated-header':'repeated document total', unknown:'unknown meaning' };
const reasonLabels: Record<string, string> = {
  'unknown-currency':'Currency not established', 'non-usd-currency':'Non-USD; no conversion applied',
  'missing-or-conflicting-value':'Missing, invalid or conflicting amount', 'conflicting-currency-evidence':'Currency evidence conflicts with reviewed mapping',
  'unknown-semantics':'Amount meaning not established', 'inferred-header-identity':'Inferred grouping cannot prove a repeated document total',
  'ambiguous-header-identity':'Document identity is ambiguous', 'conflicting-header-totals':'Repeated document totals disagree',
};
const groupingLabels: Record<string, string> = { identified:'Document identity supplied', inferred:'Inferred same-day grouping', 'single-row':'Separate source row', review:'Conflicting identity; review' };
const displayLabel = (labels: Record<string, string>, code: string) => Object.hasOwn(labels, code) ? labels[code] : code;
function renderMapping() {
  const mapping = selectedMapping;
  notice(element('mapping-status'), mapping
    ? 'Reviewed mapping: ' + mapping.column + ' · ' + mapping.currency + ' · ' + semanticsLabels[mapping.semantics]
    : 'Unreviewed; amounts require review.', mapping && mapping.currency === 'USD' && mapping.semantics !== 'unknown' ? 'normal' : 'warning');
}
function receive(response: WorkerResponse) {
  if (response.id !== pending) return;
  const requestedKind = pendingKind;
  const category = diagnosticCategory(requestedKind);
  if (category) diagnostics.finish(category,response.kind==='error' ? 'processing-failed' : 'completed');
  pendingKind = null; busy = false;
  switch (response.kind) {
    case 'error':
      if (restoring) {
        clearSession('Saved workspace could not be resumed.', 'error');
        workspaceMessage(response.error + ' The saved copy is unchanged; download the saved original or delete it.', 'error');
        return;
      }
      if (!loaded) { clearSession(response.error, 'error'); return; }
      if (requestedKind === 'evidence') {
        evidence = null; evidenceFields.replaceChildren(); evidenceStatus.textContent = response.error; controls(); return;
      }
      if (pendingMapping) { pendingMapping = null; mappingDraft = true; }
      if (requestedKind === 'view') element('view-summary').textContent = 'Applied view summary unavailable; apply filters again.';
      viewError = { kind: requestedKind, text: response.error };
      message(response.error, 'error'); controls(); return;
    case 'imported':
      loaded = true; revision = response.revision;
      recoveryStatus.textContent = 'Choose source-bound metadata for this original file. Legacy metadata must be reviewed manually.';
      column.replaceChildren(new Option('Choose original column',''), ...response.columns.map(name => new Option(name,name)));
      message(response.sourceRows.toLocaleString() + ' product lines loaded in local memory.');
      if (file) sourceName.textContent = 'Current source: ' + file.name + ' · ' + response.sourceRows.toLocaleString() + ' source data rows';
      sourceInfo.hidden = false; tableProvenance.hidden = false;
      if (response.sourceInfo) {
        const info = response.sourceInfo;
        sourceInfo.textContent = 'First visible worksheet: ' + info.sheet + ' (' + info.sheetCount
          + ' worksheet(s) in workbook). Numeric cells retain stored text; display styles and date serial conversion are not applied. '
          + info.formulas + ' formula cell(s) read using saved cache only; ' + info.uncachedFormulas
          + ' uncached formula(s) blank. Cache may be stale. Source indices are zero-based physical worksheet rows.';
        tableProvenance.textContent = 'Worksheet: ' + info.sheet + ' · Zero-based physical row indices (header is index 0). Formula caches are saved values only, not recalculated.';
      } else if (response.dbfInfo) {
        const info = response.dbfInfo;
        sourceInfo.textContent = info.format + ' without memo; ' + info.encoding + '. ' + info.physicalRecords.toLocaleString() + ' physical records, ' + info.deletedRecords.toLocaleString() + ' deleted record(s) excluded. Numeric lexemes are retained as text; blanks stay blank.';
        tableProvenance.textContent = 'DBF source · Zero-based physical record indices including gaps for deleted records; ' + info.encoding + '.';
      } else {
        sourceInfo.textContent = 'UTF-8 text source. Source indices count parsed data records from zero, excluding headings and skipped empty lines.';
        tableProvenance.textContent = 'Text source · Zero-based parsed record indices, excluding headings and skipped empty lines.';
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
      rows.replaceChildren(...response.rows.map((row,group) => {
        const tr = document.createElement('tr');
        const values = [row.date,row.country,row.importer,row.exporter,row.item,row.amount ?? 'Needs review',
          row.amountReason ? displayLabel(reasonLabels, row.amountReason) : '—', displayLabel(groupingLabels, row.grouping), row.sourceIndices.join(';')];
        for (const [index, value] of values.entries()) {
          const td = document.createElement('td'); td.textContent = value;
          if (index === 5) { td.classList.add('amount'); if (row.amount === null) td.classList.add('review'); }
          if (index === 6 && row.amountReason) td.dataset.code = row.amountReason;
          if (index === 7) { td.classList.add('grouping'); td.dataset.code = row.grouping; }
          tr.append(td);
        }
        const action = document.createElement('td'), button = document.createElement('button');
        button.type = 'button'; button.textContent = 'Inspect source'; button.dataset.evidence = String(group);
        button.setAttribute('aria-label','Inspect source evidence for displayed group '+(group+1));
        button.addEventListener('click',()=>{if (!button.disabled && button.isConnected && response.view === view) { clearEvidence(); evidenceAnchor = button; inspectEvidence(group,0,0,true); }});
        action.append(button); tr.append(action);
        return tr;
      }));
      worksheetScroll.scrollTo({ top: 0, behavior: 'instant' });
      element('counts').textContent = response.total.toLocaleString() + (response.total === 1 ? ' grouped record · ' : ' grouped records · ')
        + response.unresolved.toLocaleString() + (response.unresolved === 1 ? ' amount needs review' : ' amounts need review');
      const summary = response.summary;
      const prefix = 'Applied filtered view (all pages): ' + summary.groups + (summary.groups === 1 ? ' group · ' : ' groups · ');
      element('view-summary').textContent = prefix + (summary.sourceRows === null ? 'source-row count unavailable' : summary.sourceRows + ' distinct source rows')
        + ' · ' + summary.knownGroups + (summary.knownGroups === 1 ? ' known USD group · ' : ' known USD groups · ') + summary.unresolvedGroups + (summary.unresolvedGroups === 1 ? ' unresolved group. ' : ' unresolved groups. ')
        + (summary.coverage === 'inconsistent' ? 'Subtotal withheld: inconsistent source rows or amounts.' :
          summary.coverage === 'empty' ? 'No matching records; no subtotal.' :
          summary.coverage === 'unreviewed' ? 'No known USD subtotal; review or verify amounts and currency.' :
          (summary.coverage === 'partial' ? 'Partial known USD subtotal: ' : 'Known USD subtotal: ') + summary.knownUsdSubtotal
          + (summary.coverage === 'partial' ? ' (unresolved amounts excluded; not a complete total).' : ' (all displayed group amounts resolved; not an audit of original shipments).'));
      element('page').textContent = total ? 'Page ' + page + ' of ' + Math.ceil(total/LIMITS.page) : 'No pages';
      countries = response.countries; countryView = response.view; countryPage = 1; renderCountries(); break;
    case 'evidence':
      if (response.view !== view || response.revision !== revision || filterDraft || mappingDraft) { clearEvidence(); controls(); break; }
      evidence = response; evidencePanel.hidden = false;
      evidenceStatus.textContent = 'Mapping revision '+response.revision+' · Group source row '+(response.row+1)+' of '+response.rowCount
        +' · Source index '+response.sourceIndex+' (zero-based) · Fields page '+(response.fieldPage+1)+' of '+response.fieldPages;
      evidenceFields.replaceChildren(...response.fields.flatMap(field=>{
        const heading = document.createElement('dt'), value = document.createElement('dd');
        heading.textContent = field.heading; value.textContent = field.value === '' ? '(blank)' : field.value;
        value.dataset.blank = String(field.value === ''); return [heading,value];
      }));
      controls();
      if (evidenceFocus) { element('evidence-heading').focus(); evidenceFocus = false; }
      break;
    case 'exported-xlsx':
      download(response.xlsx,'edgeview-local-grouped.xlsx'); message('Grouped XLSX generated locally.'); controls(); break;
    case 'exported':
      download(response.csv,'edgeview-local-grouped.csv'); message('Grouped CSV generated locally.'); controls(); break;
  }
}

function openFile(selected: File, recovered?: Snapshot) {
  clearSession('Opening source file in a local worker…', 'pending', !recovered);
  diagnostics.start('import');
  if (!supportedLocalFileName(selected.name)) { diagnostics.finish('import','unsupported-input'); source.value = ''; message('Only UTF-8 CSV, TSV, standard XLSX or bounded dBASE III DBF is supported. NVL format is not inferred; export UTF-8 CSV/TSV from source software.', 'error'); return; }
  if (!selected.size || selected.size > LIMITS.bytes) { diagnostics.finish('import','input-limit'); source.value = ''; message('File is empty or exceeds the 10 MiB local limit.', 'error'); return; }
  file = selected; restoring = recovered ?? null;
  sourceName.textContent = 'Current source: ' + selected.name; sourceName.hidden = false;
  let nextWorker: Worker;
  try { nextWorker = new Worker(new URL('./local.worker.ts',import.meta.url),{type:'module'}); }
  catch {
    diagnostics.finish('import','worker-error');
    if (restoring) workspaceMessage('Saved original could not be processed. The saved copy is unchanged.', 'error');
    clearSession('Local worker could not start. Nothing was uploaded.', 'error');
    return;
  }
  worker = nextWorker;
  nextWorker.onmessage = (event: MessageEvent<WorkerResponse>) => { if (worker === nextWorker) receive(event.data); };
  nextWorker.onerror = () => {
    if(worker === nextWorker) {
      const category = diagnosticCategory(pendingKind);
      if (category) diagnostics.finish(category,'worker-error');
      if (restoring) workspaceMessage('Saved original could not be processed. The saved copy is unchanged.', 'error');
      clearSession('Local worker could not load or process the file. Nothing was uploaded.', 'error');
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
  if (storageMode === 'read') { diagnostics.finish('savedCopy','cancelled'); storageEpoch++; storageMode = null; }
  deleteConfirm.checked = false; deleteRevision = undefined;
  clearSession();
  workspaceMessage('Current tab cleared. A previously saved copy remains until explicitly deleted.');
});
for (const el of [column,currency,semantics]) el.addEventListener('change', () => {
  clearCountries(); clearEvidence(); confirmed.checked = false; mappingDraft = true; persistConfirm.checked = false; viewError = null;
  notice(element('mapping-status'), 'Draft changed; apply or clear before downloading grouped records.', 'warning'); controls();
});
confirmed.addEventListener('change',controls);
save.addEventListener('click', () => {
  if (save.disabled || !column.value || !currency.value || !semantics.value) return;
  pendingMapping = { value: { column:column.value, currency:currency.value as Mapping['currency'], semantics:semantics.value as Mapping['semantics'], reviewed:true } };
  clearEvidence(); view = ''; request({id:++counter,kind:'mapping',mapping:pendingMapping.value,expectedRevision:revision});
});
unmap.addEventListener('click', () => {
  if (unmap.disabled) return;
  pendingMapping = { value: null }; clearEvidence(); view = ''; column.value = ''; currency.value = ''; semantics.value = ''; confirmed.checked = false;
  request({id:++counter,kind:'mapping',mapping:null,expectedRevision:revision});
});
for (const el of [country,importer,product]) el.addEventListener('input', () => {clearCountries(); clearEvidence(); filterDraft = true; viewError = null; controls();});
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
async function runMappingIo(operation: (source: File, active: () => boolean)=>Promise<void>) {
  if (!loaded || !file || busy || storageMode || mappingIo) return;
  const source = file, originalWorker = worker, originalRevision = revision, epoch = ++mappingIoEpoch;
  const active = () => epoch === mappingIoEpoch && file === source && worker === originalWorker && revision === originalRevision && loaded;
  mappingIo = true; controls();
  try { await operation(source,active); }
  catch (error) { if (active()) notice(recoveryStatus,errorMessage(error),'error'); }
  finally { if (epoch === mappingIoEpoch) { mappingIo = false; controls(); } }
}
currentMapping.addEventListener('click', () => {
  if (currentMapping.disabled) return;
  const mapping = selectedMapping;
  void runMappingIo(async(source,active)=>{
    const metadata = sourceBindingAvailable() ? await createMappingMetadata(source,mapping)
      : {schema:1,name:source.name,bytes:source.size,mapping,exportedAt:new Date().toISOString()};
    if (!active()) return;
    download(new Blob([JSON.stringify(metadata,null,2)],{type:'application/json'}),'edgeview-current-mapping.json');
    notice(recoveryStatus,metadata.schema===2?'Source-bound mapping metadata downloaded.':'Legacy metadata downloaded; manual reapplication is required.');
  });
});
recoverMapping.addEventListener('change', () => {
  const metadata = recoverMapping.files?.[0];
  if (!metadata || recoverMapping.disabled) return;
  recoverMapping.value = '';
  const headings = Array.from(column.options).map(option=>option.value).filter(Boolean);
  notice(recoveryStatus,'Checking the selected metadata against local original bytes…','pending');
  void runMappingIo(async(source,active)=>{
    const mapping = await recoverMappingDraft(metadata,source,headings);
    if (!active()) return;
    clearCountries(); clearEvidence(); column.value = mapping.column; currency.value = mapping.currency; semantics.value = mapping.semantics;
    confirmed.checked = false; mappingDraft = true; persistConfirm.checked = false; viewError = null;
    notice(element('mapping-status'),'Recovered draft only; review and apply before downloading grouped records.','warning');
    notice(recoveryStatus,'Original bytes and format match. Review the proposed fields, confirm and apply. No mapping has been applied or saved.');
  });
});
persistConfirm.addEventListener('change', controls);
deleteConfirm.addEventListener('change', async () => {
  deleteRevision = undefined;
  if (!deleteConfirm.checked) { controls(); return; }
  if (storageMode || busy || mappingIo) { deleteConfirm.checked = false; controls(); return; }
  const epoch = ++storageEpoch;
  diagnostics.start('savedCopy'); storageMode = 'read'; controls();
  workspaceMessage('Checking the saved copy before arming deletion…', 'pending');
  try {
    const observedRevision = await readDeletionRevision();
    if (epoch !== storageEpoch) return;
    deleteRevision = observedRevision;
    diagnostics.finish('savedCopy', observedRevision === null ? 'no-saved-copy' : 'completed');
    workspaceMessage(observedRevision === null
      ? 'Delete is armed for the currently absent saved copy. If another tab saves one, deletion will be refused.'
      : 'Delete is armed for this saved-copy revision only. If another tab changes it, deletion will be refused.');
  } catch (error) {
    if (epoch === storageEpoch) {
      deleteConfirm.checked = false; deleteRevision = undefined;
      diagnostics.finish('savedCopy','storage-failed'); workspaceMessage(errorMessage(error), 'error');
    }
  } finally { if (epoch === storageEpoch) { storageMode = null; controls(); } }
});

persist.addEventListener('click', async () => {
  if (persist.disabled || !file) return;
  diagnostics.start('savedCopy'); storageMode = 'save'; controls();
  workspaceMessage('Saving local snapshot… Do not close the tab until completion.', 'pending');
  try {
    const snapshot = snapshotFor(file, selectedMapping);
    await saveWorkspace(snapshot, storedRevision);
    diagnostics.finish('savedCopy','completed');
    storedRevision = snapshot.revision;
    persistConfirm.checked = false; deleteConfirm.checked = false; deleteRevision = undefined;
    workspaceMessage('Local workspace saved on this browser. Resume it after reload; keep a downloaded backup.');
  } catch (error) { diagnostics.finish('savedCopy','storage-failed'); workspaceMessage(errorMessage(error), 'error'); }
  finally { storageMode = null; controls(); }
});

async function useSaved(action: 'resume' | 'original' | 'mapping') {
  if (storageMode || busy || mappingIo) return;
  const epoch = ++storageEpoch;
  diagnostics.start('savedCopy'); storageMode = 'read'; controls(); workspaceMessage('Reading saved local workspace…', 'pending');
  try {
    const stored = await readSavedWorkspace();
    if (epoch !== storageEpoch) return;
    if (stored === null) { diagnostics.finish('savedCopy','no-saved-copy'); storedRevision = null; workspaceMessage('No saved local workspace exists on this browser.'); return; }
    if (action === 'original') {
      const original = originalFile(stored);
      download(original,'original-' + original.name);
      diagnostics.finish('savedCopy','completed'); workspaceMessage('Saved original downloaded byte-for-byte.'); return;
    }
    if (action === 'mapping') {
      const snapshot = validateSnapshot(stored);
      const metadata = sourceBindingAvailable() ? await createMappingMetadata(originalFile(snapshot),snapshot.mapping) : metadataFor(stored);
      if (epoch !== storageEpoch) return;
      download(new Blob([JSON.stringify(metadata,null,2)],{type:'application/json'}),'edgeview-saved-mapping.json');
      diagnostics.finish('savedCopy','completed'); workspaceMessage(metadata.schema===2?'Source-bound saved mapping metadata downloaded.':'Legacy saved mapping metadata downloaded; manual reapplication is required.'); return;
    }
    const snapshot = validateSnapshot(stored);
    diagnostics.finish('savedCopy','completed');
    storedRevision = snapshot.revision;
    storageMode = null;
    workspaceMessage('Validating the saved original and mapping in the local worker…', 'pending');
    openFile(originalFile(snapshot), snapshot);
  } catch (error) { if (epoch === storageEpoch) { diagnostics.finish('savedCopy','storage-failed'); workspaceMessage(errorMessage(error), 'error'); } }
  finally { if (epoch === storageEpoch) { storageMode = null; controls(); } }
}
resume.addEventListener('click', () => { if (!resume.disabled) void useSaved('resume'); });
savedOriginal.addEventListener('click', () => { if (!savedOriginal.disabled) void useSaved('original'); });
savedMapping.addEventListener('click', () => { if (!savedMapping.disabled) void useSaved('mapping'); });
deleteWorkspace.addEventListener('click', async () => {
  if (deleteWorkspace.disabled || deleteRevision === undefined) return;
  const expectedRevision = deleteRevision;
  diagnostics.start('savedCopy'); storageMode = 'delete'; controls(); workspaceMessage('Deleting saved local workspace…', 'pending');
  try {
    await deleteSavedWorkspace(expectedRevision); diagnostics.finish('savedCopy','completed'); storedRevision = null;
    workspaceMessage('No saved workspace remains. The current tab and downloaded files are unchanged.');
  } catch (error) { diagnostics.finish('savedCopy','storage-failed'); workspaceMessage(errorMessage(error), 'error'); }
  finally { deleteRevision = undefined; deleteConfirm.checked = false; storageMode = null; controls(); }
});
element<HTMLButtonElement>('download-diagnostics').addEventListener('click',()=>{
  // No source data, storage reads, network or automatic report generation.
  download(new Blob([JSON.stringify(diagnostics.report(),null,2)],{type:'application/json'}),'edgeview-local-diagnostics.json');
  notice(diagnosticStatus,'Sanitized local report generated. Review it before sharing.');
});
element<HTMLButtonElement>('clear-diagnostics').addEventListener('click',()=>{
  diagnostics.clear(); notice(diagnosticStatus,'Diagnostic status cleared. No source or saved copy changed.');
});
window.addEventListener('pagehide', () => { deleteRevision = undefined; deleteConfirm.checked = false; storageEpoch++; if (storageMode === 'read') storageMode = null; clearSession(); diagnostics.clear(); });
controls();
