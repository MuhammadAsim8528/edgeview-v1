import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getV1EvidencePath } from './db_paths';
import { decodeWindows1252, isValidDbfDate, isValidDbfNumber } from './text_encoding';

export interface SourceFieldDescriptor {
  ordinal: number;
  name: string;
  type: string;
  length: number;
  decimals: number;
}

export interface SourceRowManifest {
  source_row_id: string;
  index: number;
  offset: number;
  deleted: boolean;
  record_sha256: string;
  occurrence: number;
}

export interface SourceDatasetManifest {
  format: 1;
  dataset_id: string;
  file_sha256: string;
  source_file_path?: string;
  dbf_version: number;
  code_page_mark: number;
  codec: 'windows-1252';
  declared_records: number;
  active_records: number;
  deleted_records: number;
  header_length: number;
  record_length: number;
  field_count: number;
  cell_count: number;
  fields: SourceFieldDescriptor[];
  rows: SourceRowManifest[];
}

function digest(value: Buffer | string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

/** Compact byte-first DBF evidence. Exact source bytes are stored once; the
 * manifest retains row identity/provenance, not a second copy of every cell.
 */
export function createDbfSourceManifest(buffer: Buffer): SourceDatasetManifest {
  if (buffer.length < 32) throw new Error('DBF header is incomplete.');
  const declaredRecords = buffer.readUInt32LE(4);
  const headerLength = buffer.readUInt16LE(8);
  const recordLength = buffer.readUInt16LE(10);
  if (headerLength < 33 || recordLength < 1 || headerLength + declaredRecords * recordLength + 1 !== buffer.length || buffer[buffer.length - 1] !== 0x1a) {
    throw new Error('DBF record sizes, EOF marker or file length are inconsistent; refusing partial import.');
  }
  const fields: SourceFieldDescriptor[] = [];
  const names = new Set<string>();
  for (let offset = 32; offset + 32 <= headerLength && buffer[offset] !== 0x0d; offset += 32) {
    const name = buffer.subarray(offset, offset + 11).toString('ascii').replace(/\0/g, '').trim();
    if (!name || names.has(name.toUpperCase())) throw new Error('DBF contains an empty or duplicate field name.');
    names.add(name.toUpperCase());
    const type = String.fromCharCode(buffer[offset + 11]);
    const length = buffer[offset + 16];
    if (!['C', 'N', 'D'].includes(type) || length < 1) throw new Error(`DBF field ${name} has an unsupported type or width.`);
    fields.push({ ordinal: fields.length + 1, name, type, length, decimals: buffer[offset + 17] });
  }
  if (!fields.length || fields.reduce((total, field) => total + field.length, 1) !== recordLength) {
    throw new Error('DBF field widths do not match the declared record length.');
  }
  const fileHash = digest(buffer);
  const rows: SourceRowManifest[] = [];
  const occurrences = new Map<string, number>();
  for (let index = 1; index <= declaredRecords; index++) {
    const offset = headerLength + (index - 1) * recordLength;
    const record = buffer.subarray(offset, offset + recordLength);
    const recordHash = digest(record);
    const occurrence = (occurrences.get(recordHash) || 0) + 1;
    occurrences.set(recordHash, occurrence);
    let fieldOffset = 1;
    for (const field of fields) {
      const text = decodeWindows1252(record.subarray(fieldOffset, fieldOffset + field.length)).trim();
      if (field.type === 'N' && text && !isValidDbfNumber(text)) throw new Error(`DBF field ${field.name} contains an invalid numeric value.`);
      if (field.type === 'D' && text && !isValidDbfDate(text)) throw new Error(`DBF field ${field.name} contains an invalid date.`);
      fieldOffset += field.length;
    }
    rows.push({ source_row_id: `sha256:${fileHash}/r/${index}/${recordHash}/${occurrence}`, index, offset, deleted: record[0] === 0x2a, record_sha256: recordHash, occurrence });
  }
  if (!rows.some(row => !row.deleted)) throw new Error('DBF contains no active records.');
  return {
    format: 1, dataset_id: `sha256:${fileHash}`, file_sha256: fileHash,
    dbf_version: buffer[0], code_page_mark: buffer[29], codec: 'windows-1252',
    declared_records: declaredRecords, active_records: rows.filter(row => !row.deleted).length,
    deleted_records: rows.filter(row => row.deleted).length, header_length: headerLength,
    record_length: recordLength, field_count: fields.length, cell_count: declaredRecords * fields.length, fields, rows,
  };
}

export function resolveDbfSourcePath(manifest: SourceDatasetManifest): string | null {
  // Derive from authenticated manifest identity, not a persisted arbitrary path.
  if (!/^[a-f0-9]{64}$/.test(manifest.file_sha256)) return null;
  return path.join(getV1EvidencePath(), 'source-datasets', `${manifest.file_sha256}.dbf`);
}

/** Persist immutable uploaded bytes once under the isolated V1 evidence root. */
export function persistDbfSourceBytes(buffer: Buffer, manifest: SourceDatasetManifest): SourceDatasetManifest {
  const directory = path.join(getV1EvidencePath(), 'source-datasets');
  fs.mkdirSync(directory, { recursive: true });
  const target = path.join(directory, `${manifest.file_sha256}.dbf`);
  if (!fs.existsSync(target)) {
    const temporary = path.join(directory, `.${process.pid}-${crypto.randomBytes(5).toString('hex')}.tmp`);
    let handle: number | undefined;
    try {
      handle = fs.openSync(temporary, 'wx');
      fs.writeFileSync(handle, buffer);
      fs.fsyncSync(handle);
      fs.closeSync(handle);
      handle = undefined;
      fs.renameSync(temporary, target);
    } catch (error) {
      if (handle !== undefined) try { fs.closeSync(handle); } catch { /* best effort */ }
      try { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); } catch { /* best effort */ }
      throw error;
    }
  }
  if (digest(fs.readFileSync(target)) !== manifest.file_sha256) throw new Error('Persisted source bytes failed integrity verification.');
  return { ...manifest, source_file_path: target };
}
