import KaitaiStream from 'kaitai-struct/KaitaiStream.js';

/** Structural output used by the strict EdgeView admission adapter. */
export class Dbf {
  constructor(stream: KaitaiStream);
  header1: { version: number; lenHeader: number; lenRecord: number; numRecords: number };
  header2: { fields: { name: string; datatype: number; length: number; decimalCount: number }[] };
  records: { deleted: number; recordFields: Uint8Array[] }[];
}
