import type { DisplayRow, Filters, Mapping, XlsxSourceInfo, DbfSourceInfo, ViewSummary, CountrySummary } from './local_projection';
export type WorkerRequest =
  | { id: number; kind: 'import'; file: File }
  | { id: number; kind: 'mapping'; mapping: Mapping | null; expectedRevision: number }
  | { id: number; kind: 'view'; filters: Filters; page: number }
  | { id: number; kind: 'evidence'; expectedView: string; group: number; row: number; fieldPage: number }
  | { id: number; kind: 'export' | 'export-xlsx'; expectedView: string };
export type WorkerResponse =
  | { id: number; kind: 'imported'; columns: string[]; sourceRows: number; revision: number; sourceInfo?: XlsxSourceInfo; dbfInfo?: DbfSourceInfo }
  | { id: number; kind: 'mapped'; revision: number }
  | { id: number; kind: 'viewed'; rows: DisplayRow[]; total: number; unresolved: number; page: number; revision: number; view: string; summary: ViewSummary; countries: CountrySummary[] }
  | { id: number; kind: 'evidence'; view: string; revision: number; group: number; row: number; rowCount: number; sourceIndex: number; fieldPage: number; fieldPages: number; fields: { heading: string; value: string }[] }
  | { id: number; kind: 'exported'; csv: Blob }
  | { id: number; kind: 'exported-xlsx'; xlsx: Blob }
  | { id: number; kind: 'error'; error: string };
