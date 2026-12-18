import { LIMITS, parseLocalFile, projectLocalDataset, filterLocalRows, summarizeLocalView, summarizeCountries, exportReviewedCsv, type LocalDataset, type DisplayRow } from './local_projection';
import type { WorkerRequest, WorkerResponse } from './protocol';

const port = self as unknown as { onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null; postMessage(value: WorkerResponse): void };
let dataset: LocalDataset | null = null;
let projected: DisplayRow[] = [];
let filtered: DisplayRow[] = [];
let revision = 0;
let displayedView = '';
let displayedRows: DisplayRow[] = [];
let viewSequence = 0;
let importing = false;
let exporting = false;

port.onmessage = async ({ data: request }) => {
  const id = request.id;
  try {
    if (request.kind === 'import') {
      if (importing || dataset) throw new Error('Clear the current session before importing.');
      importing = true;
      try {
        const nextDataset = await parseLocalFile(request.file);
        const nextProjection = projectLocalDataset(nextDataset, null);
        dataset = nextDataset; projected = nextProjection; revision++;
        port.postMessage({ id, kind: 'imported', columns: dataset.columns, sourceRows: dataset.rows.length, revision, ...(dataset.sourceInfo ? { sourceInfo: dataset.sourceInfo } : {}), ...(dataset.dbfInfo ? { dbfInfo: dataset.dbfInfo } : {}) });
      } finally { importing = false; }
      return;
    }
    if (!dataset || importing) throw new Error('Import a local dataset first.');
    if (request.kind === 'mapping') {
      if (request.expectedRevision !== revision) throw new Error('Mapping changed. Review the current view and retry.');
      projected = projectLocalDataset(dataset, request.mapping);
      revision++; displayedView = ''; filtered = []; displayedRows = [];
      port.postMessage({ id, kind: 'mapped', revision }); return;
    }
    if (request.kind === 'view') {
      if (!Number.isSafeInteger(request.page) || request.page < 1) throw new Error('Invalid view page.');
      filtered = filterLocalRows(projected, request.filters);
      const page = Math.min(request.page, Math.max(1, Math.ceil(filtered.length / LIMITS.page)));
      displayedView = revision + ':' + (++viewSequence);
      displayedRows = filtered.slice((page-1)*LIMITS.page,page*LIMITS.page);
      const summary = summarizeLocalView(filtered);
      port.postMessage({ id, kind: 'viewed', rows: displayedRows,
        total: filtered.length, unresolved: summary.unresolvedGroups, page, revision, view: displayedView, summary, countries:summarizeCountries(filtered,summary) });
      return;
    }
    if (request.kind === 'evidence') {
      if (!displayedView || request.expectedView !== displayedView) throw new Error('View changed. Refresh before inspecting source evidence.');
      if (![request.group,request.row,request.fieldPage].every(Number.isSafeInteger)
        || request.group < 0 || request.group >= displayedRows.length || request.row < 0 || request.fieldPage < 0) throw new Error('Invalid displayed evidence selection.');
      const group = displayedRows[request.group];
      if (request.row >= group.sourceIndices.length || new Set(group.sourceIndices).size !== group.sourceIndices.length) throw new Error('Invalid grouped source-row positions.');
      const sourceIndex = group.sourceIndices[request.row];
      const ordinal = dataset.sourceIndices ? dataset.sourceIndices.indexOf(sourceIndex) : sourceIndex;
      if (!Number.isSafeInteger(ordinal) || ordinal < 0 || ordinal >= dataset.rows.length
        || (dataset.sourceIndices && dataset.sourceIndices.lastIndexOf(sourceIndex) !== ordinal)) throw new Error('Grouped source evidence could not be verified.');
      const fieldPages = Math.ceil(dataset.columns.length / LIMITS.evidenceFields);
      if (request.fieldPage >= fieldPages) throw new Error('Invalid evidence field page.');
      const fields = dataset.columns.slice(request.fieldPage * LIMITS.evidenceFields, (request.fieldPage + 1) * LIMITS.evidenceFields).map(heading=>{
        const value = dataset!.rows[ordinal][heading];
        if (typeof value !== 'string' || value.length > LIMITS.cellLength) throw new Error('Original source value could not be verified.');
        return {heading,value};
      });
      port.postMessage({id,kind:'evidence',view:displayedView,revision,group:request.group,row:request.row,rowCount:group.sourceIndices.length,sourceIndex,
        fieldPage:request.fieldPage,fieldPages,fields});
      return;
    }
    if (request.kind === 'export' || request.kind === 'export-xlsx') {
      if (!displayedView || request.expectedView !== displayedView) throw new Error('View changed. Refresh before downloading.');
      if (exporting) throw new Error('An export is already in progress.');
      if (request.kind === 'export-xlsx') {
        const snapshot = filtered;
        exporting = true;
        try {
          const { exportReviewedXlsx } = await import('./xlsx_export');
          const xlsx = await exportReviewedXlsx(snapshot, dataset.sourceInfo, dataset.dbfInfo);
          if (request.expectedView !== displayedView || filtered !== snapshot) throw new Error('View changed. Refresh before downloading.');
          port.postMessage({ id, kind: 'exported-xlsx', xlsx });
        } finally { exporting = false; }
        return;
      }
      const csv = new Blob([exportReviewedCsv(filtered,dataset?.sourceInfo,dataset?.dbfInfo)], {type:'text/csv;charset=utf-8'});
      port.postMessage({ id, kind: 'exported', csv }); return;
    }
    throw new Error('Unsupported local request.');
  } catch (error) {
    port.postMessage({ id, kind: 'error', error: error instanceof Error ? error.message : 'Local processing failed.' });
  }
};
