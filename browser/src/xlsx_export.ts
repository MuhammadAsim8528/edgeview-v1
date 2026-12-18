import type { Row } from 'write-excel-file/universal-single-thread';
import { XLSX_EXPORT_LIMITS as bounds, LIMITS } from './limits';
import { reviewedExportHasWorksheet, reviewedExportHasDbf, reviewedExportHeader, reviewedExportCells, type DisplayRow, type XlsxSourceInfo, type DbfSourceInfo } from './local_projection';

const unsupportedText = /[\u0000-\u0008\u000B-\u000D\u000E-\u001F\u007F-\u009F\uFDD0-\uFDEF\uFFFD-\uFFFF]|[\uD800-\uDFFF]|_x[0-9a-f]{4}_/iu;
const fallback = 'XLSX export exceeds safe local limits or contains unsupported text; use CSV instead.';

/** Explicit bounded, inert shared strings; never infer numbers, dates or formulas. */
export async function exportReviewedXlsx(rows: DisplayRow[], sourceInfo?: XlsxSourceInfo, dbfInfo?: DbfSourceInfo): Promise<Blob> {
  if (rows.length > bounds.rows) throw new Error(fallback);
  const worksheet = reviewedExportHasWorksheet(rows, sourceInfo), dbf = reviewedExportHasDbf(rows, dbfInfo);
  const header = reviewedExportHeader(worksheet,dbf);
  if ((rows.length + 1) * header.length > bounds.cells) throw new Error(fallback);
  const encoder = new TextEncoder();
  let bytes = 0;
  const checked = (values: string[]): Row => values.map(value => {
    // Reject content the XML writer could silently normalize or reinterpret.
    if (value.length > bounds.cellLength || unsupportedText.test(value)) throw new Error(fallback);
    // The selected writer removes Unicode noncharacters as well as invalid
    // XML characters. Fail closed rather than silently changing source text.
    for (const character of value) {
      if ((character.codePointAt(0)! & 0xffff) >= 0xfffe) throw new Error(fallback);
    }
    bytes += encoder.encode(value).byteLength;
    if (bytes > bounds.textBytes) throw new Error(fallback);
    return value === '' ? null : { type: String, value, format: '@' };
  });
  const cells: Row[] = [checked(header)];
  for (const row of rows) cells.push(checked(reviewedExportCells(row, worksheet, sourceInfo, dbf, dbfInfo)));
  // Do not load the archive writer or allocate its XML/ZIP buffers until we
  // have bounded input. This entry point runs inside our existing worker.
  const { default: writeXlsxFile } = await import('write-excel-file/universal-single-thread');
  const blob = await writeXlsxFile(cells, { sheet: 'Reviewed groups' }).toBlob();
  if (!blob.size || blob.size > LIMITS.bytes) throw new Error(fallback);
  return blob;
}
