import { LIMITS, supportedLocalFileName } from './limits';
import type { Mapping } from './local_projection';

export const MAPPING_METADATA_LIMIT = 16 * 1024;
type Metadata = { schema: 2; name: string; bytes: number; sha256: string; format: string; exportedAt: string; mapping: Mapping | null };

const record = (value: unknown): Record<string,unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid mapping metadata.');
  return value as Record<string,unknown>;
};
function exactKeys(value: Record<string,unknown>, keys: string[]) {
  if (Object.keys(value).length !== keys.length || !keys.every(key=>Object.hasOwn(value,key))) throw new Error('Unsupported mapping metadata fields.');
}
function sourceFormat(name: string): string {
  if (!supportedLocalFileName(name)) throw new Error('Unsupported source format.');
  return name.slice(name.lastIndexOf('.')+1).toLowerCase();
}
function checkedName(name: unknown): string {
  if (typeof name !== 'string' || name.length > 300 || /[\\/\u0000-\u001f]/.test(name)) throw new Error('Invalid source name in mapping metadata.');
  sourceFormat(name);
  return name;
}
function checkedMapping(value: unknown): Mapping | null {
  if (value === null) return null;
  const raw=record(value);
  exactKeys(raw,['column','currency','semantics','reviewed']);
  if (raw.reviewed !== true || typeof raw.column !== 'string' || !raw.column.trim() || raw.column.length > 300
    || typeof raw.currency !== 'string' || !['USD','non-USD','unknown'].includes(raw.currency)
    || typeof raw.semantics !== 'string' || !['line','repeated-header','unknown'].includes(raw.semantics)) throw new Error('Invalid reviewed mapping metadata.');
  return {column:raw.column,currency:raw.currency as Mapping['currency'],semantics:raw.semantics as Mapping['semantics'],reviewed:true};
}
export function sourceBindingAvailable(): boolean {
  return globalThis.isSecureContext !== false && !!globalThis.crypto?.subtle;
}
async function sourceDigest(file: File): Promise<string> {
  if (!sourceBindingAvailable()) throw new Error('Source matching requires a secure context with Web Crypto. Use manual mapping review.');
  if (!file.size || file.size > LIMITS.bytes) throw new Error('Invalid source size.');
  const digest=await globalThis.crypto.subtle.digest('SHA-256',await file.arrayBuffer());
  return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
}
export async function createMappingMetadata(file: File, mapping: Mapping | null): Promise<Metadata> {
  const name=checkedName(file.name);
  return {schema:2,name,bytes:file.size,sha256:await sourceDigest(file),format:sourceFormat(name),exportedAt:new Date().toISOString(),mapping:checkedMapping(mapping)};
}
export async function recoverMappingDraft(metadataFile: File, source: File, sourceColumns: readonly string[]): Promise<Mapping> {
  if (!metadataFile.size || metadataFile.size > MAPPING_METADATA_LIMIT) throw new Error('Mapping metadata must be a non-empty JSON file of at most 16 KiB.');
  let value: unknown, text: string;
  try { text=new TextDecoder('utf-8',{fatal:true}).decode(await metadataFile.arrayBuffer()); value=JSON.parse(text); }
  catch { throw new Error('Mapping metadata is not valid UTF-8 JSON.'); }
  const raw=record(value);
  if (raw.schema === 1) throw new Error('Legacy mapping has no source binding. Review and apply its fields manually.');
  if (raw.schema !== 2) throw new Error('Unsupported mapping metadata schema.');
  exactKeys(raw,['schema','name','bytes','sha256','format','exportedAt','mapping']);
  const name=checkedName(raw.name);
  if (typeof raw.bytes !== 'number' || !Number.isSafeInteger(raw.bytes) || raw.bytes <= 0 || raw.bytes > LIMITS.bytes
    || typeof raw.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(raw.sha256)
    || raw.format !== sourceFormat(name) || typeof raw.exportedAt !== 'string' || !Number.isFinite(Date.parse(raw.exportedAt))) throw new Error('Invalid source binding in mapping metadata.');
  if (source.size !== raw.bytes || sourceFormat(source.name) !== raw.format || await sourceDigest(source) !== raw.sha256)
    throw new Error('Mapping metadata does not match the current original source bytes and format.');
  const mapping=checkedMapping(raw.mapping);
  const keyCount = [...text.matchAll(/"(?:[^"\\]|\\.)*"/gs)].filter(token=>/^\s*:/.test(text.slice(token.index!+token[0].length))).length;
  if (keyCount !== 7 + (mapping ? 4 : 0)) throw new Error('Duplicate or unsupported mapping metadata keys.');
  if (!mapping) throw new Error('Metadata contains no reviewed mapping. Choose fields manually.');
  if (!sourceColumns.includes(mapping.column)) throw new Error('Mapping column is not present in the current original source.');
  return mapping;
}
