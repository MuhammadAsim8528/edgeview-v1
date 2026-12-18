import KaitaiStream from 'kaitai-struct/KaitaiStream.js';
import { Dbf } from './vendor/dbf-generated.mjs';
import { LIMITS } from './limits';
import type { LocalDataset } from './local_projection';

// Only dBASE III-compatible standard 0x03 files without extensions/memo,
// using the explicitly marked Windows ANSI code page, are in this slice.
// Do not copy the desktop's permissive DBF/NVL heuristic fallback here.
const conversion = ' Export the original with its known encoding and original headings to UTF-8 CSV/TSV in source software, then review amounts.';
function fail(reason: string): never { throw new Error('DBF: ' + reason + '.' + conversion); }
const decoder = new TextDecoder('windows-1252', { fatal: true });
const undefined1252 = new Set([0x81,0x8d,0x8f,0x90,0x9d]);
const reservedHeading = /^(?:_edgeview_|__proto__$|prototype$|constructor$)/i;
type Field = { name: string; type: 'C'|'N'|'D'|'L'; width: number; decimals: number };

function admission(buffer: ArrayBuffer) {
  // Size/count/width preflight precedes the generated parser's eager arrays.
  if (buffer.byteLength < 33 || buffer.byteLength > LIMITS.bytes) fail('File is truncated or exceeds the 10 MiB local limit');
  const bytes = new Uint8Array(buffer), header = new DataView(buffer);
  if (bytes[0] !== 0x03) fail('Unsupported format marker; only dBASE III-compatible 0x03 without memo is supported');
  if (bytes[29] !== 0x03) fail('Unsupported or unmarked encoding; only explicit language driver 0x03 (Windows-1252) is supported');
  for (let index=12;index<32;index++) if (index !== 29 && bytes[index] !== 0) fail('Unsupported extended, encrypted, indexed or unfinished table header');
  const records = header.getUint32(4,true), headerLength = header.getUint16(8,true), recordLength = header.getUint16(10,true);
  if (headerLength < 97 || headerLength > bytes.length || (headerLength-33)%32 !== 0 || bytes[headerLength-1] !== 0x0d) fail('Invalid standard field-descriptor header length or terminator');
  const count = (headerLength-33)/32;
  if (count < 2 || count > LIMITS.columns) fail('Column count exceeds the 2–160 local heading limit');
  if (!records) fail('No physical data records are declared');
  if (records > LIMITS.rows || records*count > LIMITS.cells) fail('Physical record count exceeds the local row/cell limit (20,000 rows; 500,000 cells), including deleted records');
  if (!recordLength) fail('Invalid record length');
  const expected = headerLength + records*recordLength;
  if (bytes.length !== expected && !(bytes.length === expected+1 && bytes[expected] === 0x1a)) fail('Record count/length does not match the complete original file');
  const fields: Field[] = [], names = new Set<string>();
  let widthSum = 1; // Standard deletion marker.
  for (let offset=32;offset<headerLength-1;offset+=32) {
    const rawName = bytes.subarray(offset,offset+11), terminator = rawName.indexOf(0);
    if (terminator < 1 || terminator > 10 || rawName.subarray(terminator).some(value=>value!==0)) fail('Invalid dBASE III original field name');
    const name = String.fromCharCode(...rawName.subarray(0,terminator));
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,9}$/.test(name) || reservedHeading.test(name) || names.has(name.toUpperCase())) fail('Duplicate, reserved or nonstandard original field name');
    names.add(name.toUpperCase());
    const type = String.fromCharCode(bytes[offset+11]), width = bytes[offset+16], decimals = bytes[offset+17];
    if (bytes.subarray(offset+18,offset+32).some(value=>value!==0)) fail('Unsupported extended field flags');
    if (type !== 'C' && type !== 'N' && type !== 'D' && type !== 'L') fail('Unsupported field type; only fixed C/N/D/L fields are admitted (no memo or binary/float/currency fields)');
    if (!(type==='C' ? width>=1 && width<=254 && decimals===0
      : type==='N' ? width>=1 && width<=20 && (decimals===0 || decimals<=width-2)
      : type==='D' ? width===8 && decimals===0 : width===1 && decimals===0)) fail('Invalid field width or decimal metadata');
    fields.push({ name, type, width, decimals }); widthSum += width;
  }
  if (widthSum !== recordLength) fail('Field widths do not match the physical record length');
  for (let index=0;index<records;index++) {
    const flag = bytes[headerLength+index*recordLength];
    if (flag !== 0x20 && flag !== 0x2a) fail('Invalid physical record deletion marker');
  }
  return { fields, records, headerLength, recordLength };
}

function decodeField(bytes: Uint8Array, field: Field): string {
  // Do not permit decoder substitution or extension controls in active cells.
  if (bytes.some(value=>value<0x20 || value===0x7f || undefined1252.has(value))) fail('Unsupported control or undefined Windows-1252 byte in active record');
  const raw = decoder.decode(bytes);
  const text = field.type==='C' ? raw.replace(/ +$/,'') : raw.replace(/^ +| +$/g,'');
  if (!text || field.type==='C') return text;
  if (field.type==='N') {
    const match = /^[+-]?\d+(?:\.(\d+))?$/.exec(text);
    if (!match || (match[1]?.length ?? 0)>field.decimals) fail('Invalid or overflowing fixed numeric field');
    // Deliberately return lexemes, not Number or a rounded value.
    return text;
  }
  if (field.type==='L') {
    if (!/^[YyNnTtFf?]$/.test(text)) fail('Invalid fixed logical field');
    return text;
  }
  if (!/^\d{8}$/.test(text) || text.startsWith('0000')) fail('Invalid fixed date field');
  const iso = text.slice(0,4)+'-'+text.slice(4,6)+'-'+text.slice(6,8);
  const date = new Date(iso+'T00:00:00Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0,10)!==iso) fail('Invalid fixed date field');
  return text;
}

export async function parseLocalDbf(file: File): Promise<LocalDataset> {
  if (!/\.dbf$/i.test(file.name)) fail('Only an explicitly selected .dbf file is admitted; NVL format is not inferred');
  if (!file.size || file.size>LIMITS.bytes) fail('File is empty or exceeds the 10 MiB local limit');
  const buffer = await file.arrayBuffer();
  const meta = admission(buffer);
  let parsed: Dbf;
  try { parsed = new Dbf(new KaitaiStream(buffer)); }
  catch { return fail('The bounded structural parser rejected the original table'); }
  if (parsed.header1.version!==0x03 || parsed.header1.numRecords!==meta.records
    || parsed.header1.lenHeader!==meta.headerLength || parsed.header1.lenRecord!==meta.recordLength
    || parsed.records.length!==meta.records || parsed.header2.fields.length!==meta.fields.length
    || parsed.header2.fields.some((field,index)=>field.name!==meta.fields[index].name || field.datatype!==meta.fields[index].type.charCodeAt(0)
      || field.length!==meta.fields[index].width || field.decimalCount!==meta.fields[index].decimals)) fail('Structural parser metadata disagrees with admission checks');
  const columns = meta.fields.map(field=>field.name), rows: Record<string,string>[] = [], sourceIndices: number[] = [];
  let deletedRecords=0;
  for (const [index,record] of parsed.records.entries()) {
    if (record.deleted===0x2a) { deletedRecords++; continue; }
    if (record.deleted!==0x20 || record.recordFields.length!==meta.fields.length) fail('Invalid parsed physical record');
    const values = meta.fields.map((field,position)=>{
      const bytes = record.recordFields[position];
      if (bytes.length!==field.width) fail('Truncated parsed field');
      return [field.name,decodeField(bytes,field)] as const;
    });
    rows.push(Object.fromEntries(values)); sourceIndices.push(index);
  }
  if (!rows.length) fail('No active data records remain after excluding deleted records');
  return { columns, rows, sourceIndices, dbfInfo:{ format:'dBASE III-compatible 0x03', encoding:'Windows-1252 (LDID 0x03)', physicalRecords:meta.records, deletedRecords } };
}
