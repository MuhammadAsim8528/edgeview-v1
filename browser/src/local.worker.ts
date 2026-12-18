import { LIMITS, parseLocalFile, projectLocalDataset, filterLocalRows, summarizeLocalView, exportReviewedCsv, type LocalDataset, type DisplayRow } from './local_projection';
import type { WorkerRequest, WorkerResponse } from './protocol';

const port = self as unknown as { onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null; postMessage(value: WorkerResponse): void };
let dataset: LocalDataset | null = null;
let projected: DisplayRow[] = [];
let filtered: DisplayRow[] = [];
let revision = 0;
let displayedView = '';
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
      revision++; displayedView = ''; filtered = [];
      port.postMessage({ id, kind: 'mapped', revision }); return;
    }
    if (request.kind === 'view') {
      if (!Number.isSafeInteger(request.page) || request.page < 1) throw new Error('Invalid view page.');
      filtered = filterLocalRows(projected, request.filters);
      const page = Math.min(request.page, Math.max(1, Math.ceil(filtered.length / LIMITS.page)));
      displayedView = revision + ':' + (++viewSequence);
      const summary = summarizeLocalView(filtered);
      port.postMessage({ id, kind: 'viewed', rows: filtered.slice((page-1)*LIMITS.page,page*LIMITS.page),
        total: filtered.length, unresolved: summary.unresolvedGroups, page, revision, view: displayedView, summary });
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
