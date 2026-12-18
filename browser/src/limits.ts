export const LIMITS = { bytes: 10 * 1024 * 1024, rows: 20_000, columns: 160, cells: 500_000, cellLength: 16_384, page: 50 } as const;

export function supportedLocalFileName(name: string): boolean {
  return /\.(csv|tsv|xlsx)$/i.test(name);
}
