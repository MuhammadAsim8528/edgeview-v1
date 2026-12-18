export const LIMITS = { bytes: 10 * 1024 * 1024, rows: 20_000, columns: 160, cells: 500_000, cellLength: 16_384, page: 50, evidenceFields: 16 } as const;

export function supportedLocalFileName(name: string): boolean {
  return /\.(csv|tsv|xlsx|dbf)$/i.test(name);
}

// XLSX writer holds the archive in memory; preflight guards all derived content.
export const XLSX_EXPORT_LIMITS = { rows: 5_000, cells: 60_012, textBytes: 2 * 1024 * 1024, cellLength: 16_384 } as const;
