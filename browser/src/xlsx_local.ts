import { BlobReader, ZipReader, type FileEntry } from '@zip.js/zip.js/index-native.js';
import { SaxesParser, type SaxesTagNS } from 'saxes';
import type { LocalDataset } from './local_projection';
import { LIMITS } from './limits';

const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const DOC_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
const CONTENT_TYPES = 'http://schemas.openxmlformats.org/package/2006/content-types';
const WORKBOOK = 'xl/workbook.xml';
const WORKBOOK_RELS = 'xl/_rels/workbook.xml.rels';
export const XLSX_LIMITS = { entries: 256, expandedBytes: 32 * 1024 * 1024, partBytes: 16 * 1024 * 1024,
  ratio: 200, elements: 1_200_000, depth: 64, logicalChars: 10 * 1024 * 1024, sheets: 64 } as const;

class LocalXlsxError extends Error {}
function reject(message: string): never { throw new LocalXlsxError(message); }

function attr(tag: SaxesTagNS, name: string, uri = ''): string | undefined {
  return Object.values(tag.attributes).find(value => value.local === name && value.uri === uri)?.value;
}
function isTag(tag: SaxesTagNS | undefined, local: string, uri = MAIN): boolean {
  return tag?.local === local && tag.uri === uri;
}
function pathSafe(value: string): boolean {
  return !!value && value.length <= 300 && !/^[\/]|[\\\u0000-\u001f:%?#]/.test(value)
    && !value.split('/').some(segment => !segment || segment === '.' || segment === '..');
}
function partTarget(target: string, base: string): string {
  const path = target.startsWith('/') ? target.slice(1) : base + target;
  if (!pathSafe(path)) reject('Unsupported XLSX package relationship path.');
  return path;
}

type XmlVisitor = {
  open?: (tag: SaxesTagNS, ancestors: readonly SaxesTagNS[]) => void;
  close?: (tag: SaxesTagNS, ancestors: readonly SaxesTagNS[]) => void;
  text?: (value: string, ancestors: readonly SaxesTagNS[]) => void;
};
function readXml(xml: string, root: string, uri: string, budget: { elements: number }, visitor: XmlVisitor) {
  const parser = new SaxesParser({ xmlns: true } as const);
  const ancestors: SaxesTagNS[] = [];
  let seenRoot = false;
  parser.on('doctype', () => reject('DTD declarations are not supported in local XLSX.'));
  parser.on('error', () => reject('Malformed XLSX XML.'));
  parser.on('opentag', tag => {
    if (++budget.elements > XLSX_LIMITS.elements || ancestors.length >= XLSX_LIMITS.depth
      || Object.keys(tag.attributes).length > 64) reject('XLSX XML complexity exceeds the local limit.');
    if (!ancestors.length) {
      if (seenRoot || !isTag(tag, root, uri)) reject('Unsupported XLSX XML part.');
      seenRoot = true;
    }
    visitor.open?.(tag, ancestors);
    ancestors.push(tag);
  });
  parser.on('closetag', tag => { ancestors.pop(); visitor.close?.(tag, ancestors); });
  parser.on('text', value => visitor.text?.(value, ancestors));
  parser.on('cdata', value => visitor.text?.(value, ancestors));
  parser.write(xml).close();
  if (!seenRoot || ancestors.length) reject('Incomplete XLSX XML part.');
}

interface Relationship { id: string; type: string; target: string; external: boolean; }
function readRelationships(xml: string, budget: { elements: number }): Relationship[] {
  const relationships: Relationship[] = [];
  const ids = new Set<string>();
  readXml(xml, 'Relationships', PKG_REL, budget, { open(tag, ancestors) {
    if (!isTag(tag, 'Relationship', PKG_REL) || ancestors.length !== 1) return;
    const id = attr(tag, 'Id'), type = attr(tag, 'Type'), target = attr(tag, 'Target');
    const mode = attr(tag, 'TargetMode');
    if (!id || !type || !target || ids.has(id) || (mode && mode !== 'Internal' && mode !== 'External')) reject('Ambiguous XLSX package relationships.');
    ids.add(id);
    if (mode === 'External' || /^(?:[a-z][a-z0-9+.-]*:|\/\/)|[\\%\u0000-\u001f?#]/i.test(target)) reject('External or unsupported XLSX relationships are not supported.');
    relationships.push({ id, type, target, external: false });
    if (relationships.length > XLSX_LIMITS.entries) reject('Too many XLSX package relationships.');
  } });
  return relationships;
}
function requiredRelationship(relationships: Relationship[], match: (relationship: Relationship) => boolean): Relationship {
  const found = relationships.filter(match);
  if (found.length !== 1 || found[0].external) reject('Unsupported or external XLSX package relationship.');
  return found[0];
}

// A narrow CT_Rst reader shared by inline and shared strings. Only direct
// t or r/t are source text; styling/phonetic metadata cannot contribute data.
const RUN_PROPERTIES = new Set(['rFont','charset','family','b','i','strike','outline','shadow','condense','extend','color','sz','u','vertAlign','scheme']);
class RichText {
  private text = '';
  private direct = false;
  private runs = 0;
  private phonetic = false;
  private phoneticPr = false;
  private runText = false;
  private runProperties = false;
  private runPropertyNames = new Set<string>();
  private phoneticText = false;
  constructor(private readonly baseDepth: number, private readonly addChars?: (count:number)=>void) {}
  private invalid(): never { return reject('Malformed or unsupported XLSX rich text.'); }
  open(tag: SaxesTagNS, ancestors: readonly SaxesTagNS[]) {
    const relative = ancestors.slice(this.baseDepth);
    const parent = relative.at(-1);
    if (tag.uri !== MAIN) this.invalid();
    if (!relative.length) {
      if (tag.local === 't') {
        if (this.direct || this.runs || this.phonetic || this.phoneticPr) this.invalid();
        this.direct = true;
      } else if (tag.local === 'r') {
        if (this.direct || this.phonetic || this.phoneticPr) this.invalid();
        this.runs++; this.runText = false; this.runProperties = false; this.runPropertyNames.clear();
      } else if (tag.local === 'rPh') {
        if ((!this.direct && !this.runs) || this.phoneticPr) this.invalid();
        this.phonetic = true; this.phoneticText = false;
      } else if (tag.local === 'phoneticPr') {
        if ((!this.direct && !this.runs) || this.phoneticPr) this.invalid();
        this.phoneticPr = true;
      } else this.invalid();
    } else if (relative.length === 1 && isTag(parent,'r')) {
      if (tag.local === 't' && !this.runText) this.runText = true;
      else if (tag.local === 'rPr' && !this.runText && !this.runProperties) this.runProperties = true;
      else this.invalid();
    } else if (relative.length === 1 && isTag(parent,'rPh')) {
      if (tag.local !== 't' || this.phoneticText) this.invalid();
      this.phoneticText = true;
    } else if (relative.length === 2 && isTag(parent,'rPr') && isTag(relative[0],'r')) {
      if (!RUN_PROPERTIES.has(tag.local) || this.runPropertyNames.has(tag.local)) this.invalid();
      this.runPropertyNames.add(tag.local);
    } else this.invalid();
  }
  append(value: string, ancestors: readonly SaxesTagNS[]) {
    const relative = ancestors.slice(this.baseDepth);
    const parent = relative.at(-1);
    if (isTag(parent,'t')) {
      if (relative.length === 2 && isTag(relative[0],'rPh')) return;
      if (relative.length !== 1 && !(relative.length === 2 && isTag(relative[0],'r'))) this.invalid();
      this.text += value;
      this.addChars?.(value.length);
      if (this.text.length > LIMITS.cellLength) reject('XLSX rich text exceeds the local text limit.');
    } else if (value.trim()) this.invalid();
  }
  close(tag: SaxesTagNS, ancestors: readonly SaxesTagNS[]) {
    if (ancestors.length !== this.baseDepth) return;
    if ((isTag(tag,'r') && !this.runText) || (isTag(tag,'rPh') && !this.phoneticText)) this.invalid();
  }
  value(): string {
    // A deliberately explicit empty <t/> is valid. An absent text payload
    // is unsupported; never infer a source value from metadata alone.
    if (!this.direct && !this.runs) this.invalid();
    return this.text;
  }
}

function readSharedStrings(xml: string, budget: { elements: number }): string[] {
  const strings: string[] = [];
  let rich: RichText | null = null;
  let logical = 0, seenExtensions = false;
  readXml(xml, 'sst', MAIN, budget, {
    open(tag, ancestors) {
      if (rich) { rich.open(tag, ancestors); return; }
      if (ancestors.length === 1) {
        if (isTag(tag,'si') && !seenExtensions) {
          if (strings.length >= LIMITS.cells) reject('Too many XLSX shared strings.');
          rich = new RichText(2, count=>{
            logical += count;
            if (logical > XLSX_LIMITS.logicalChars) reject('XLSX shared text exceeds the local limit.');
          });
        } else if (isTag(tag,'extLst') && !seenExtensions) seenExtensions = true;
        else reject('Unsupported XLSX shared-string table child.');
      } else if (isTag(tag,'si')) reject('Malformed XLSX shared-string table.');
    },
    text(value, ancestors) {
      if (rich) rich.append(value, ancestors);
      else if (ancestors.length === 1 && value.trim()) reject('Unexpected text in XLSX shared-string table.');
    },
    close(tag, ancestors) {
      if (!rich) return;
      if (isTag(tag,'si') && ancestors.length === 1) { strings.push(rich.value()); rich = null; }
      else rich.close(tag, ancestors);
    },
  });
  return strings;
}

export function validSourceHeadings(cells: string[]): boolean {
  return cells.length >= 2 && cells.length <= LIMITS.columns && new Set(cells).size === cells.length &&
    cells.every(cell => !!cell.trim() && cell.length <= 300 && !/^(?:_edgeview_|__proto__$|prototype$|constructor$)/i.test(cell));
}

function rowNumber(value: string | undefined): number {
  if (!value || !/^[1-9]\d{0,6}$/.test(value)) reject('XLSX rows must have explicit worksheet addresses.');
  const number = Number(value);
  if (number > 1_048_576) reject('XLSX worksheet row address is outside Excel bounds.');
  return number;
}
function cellColumn(value: string | undefined, row: number): number {
  const match = value && /^([A-Z]{1,3})([1-9]\d{0,6})$/.exec(value);
  if (!match || Number(match[2]) !== row) reject('XLSX cell address does not match its worksheet row.');
  let column = 0;
  for (const letter of match[1]) column = column * 26 + letter.charCodeAt(0) - 64;
  if (column > LIMITS.columns) reject('XLSX cell column exceeds the 160-column local limit.');
  return column;
}

type Cell = { column: number; type: string; value: string | undefined; inline: string; inlinePresent: boolean; formula: boolean };
function cellValue(cell: Cell, sharedStrings: string[]): string {
  if (!['inlineStr','s','b','n','str','e','d'].includes(cell.type)) reject('Unsupported XLSX cell type.');
  if (cell.type === 'inlineStr') {
    if (cell.formula || !cell.inlinePresent || cell.value !== undefined) reject('Invalid XLSX inline-string cell.');
    return cell.inline;
  }
  if (cell.inlinePresent) reject('Invalid XLSX non-inline cell containing an inline string.');
  const raw = cell.value;
  // A missing formula cache is explicitly reported and is never interpreted
  // as a source amount; a non-formula shared string requires a valid index.
  if (cell.formula && (raw === undefined || raw === '')) return '';
  if (cell.type === 's') {
    if (raw === undefined || !/^\d{1,6}$/.test(raw) || Number(raw) >= sharedStrings.length) reject('Invalid XLSX shared-string reference.');
    return sharedStrings[Number(raw)];
  }
  if (raw === undefined || raw === '') return '';
  if (cell.type === 'b') {
    if (raw !== '0' && raw !== '1') reject('Invalid XLSX boolean cell.');
    return raw === '1' ? 'TRUE' : 'FALSE';
  }
  if (cell.type === 'n') {
    // Never convert an XML numeric lexeme into a binary JS number or infer a
    // displayed date/currency from a formatting style.
    const numeric = raw.trim();
    if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][+-]?\d+)?$/.test(numeric)) reject('Invalid XLSX numeric cell.');
    return numeric;
  }
  if (cell.type === 'str') return raw;
  if (cell.type === 'e') {
    if (!['#NULL!','#DIV/0!','#VALUE!','#REF!','#NAME?','#NUM!','#N/A','#GETTING_DATA',
      '#SPILL!','#CALC!','#FIELD!','#BLOCKED!','#UNKNOWN!','#CONNECT!','#BUSY!','#PYTHON!'].includes(raw)) reject('Invalid or unsupported XLSX error cell.');
    return raw;
  }
  if (cell.type === 'd') {
    // A typed date is a calendar string rather than a numeric serial. Do not
    // normalize timezone/date formatting or accept a numeric-looking value.
    if (!/^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?:T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?)?$/.test(raw)) reject('Invalid or unsupported XLSX typed date cell.');
    return raw;
  }
  return reject('Unsupported XLSX cell type.');
}

function readWorksheet(xml: string, sharedStrings: string[], budget: { elements: number }, info: NonNullable<LocalDataset['sourceInfo']>): LocalDataset {
  let currentRow = 0, lastRow = 0, physicalRows = 0, physicalCells = 0, logicalChars = 0;
  let row: Map<number,string> | null = null;
  let seenSheetData = false;
  let cell: Cell | null = null;
  let inlineRich: RichText | null = null;
  let columns: string[] = [];
  const rows: Record<string,string>[] = [];
  const sourceIndices: number[] = [];
  readXml(xml, 'worksheet', MAIN, budget, {
    open(tag, ancestors) {
      const parent = ancestors.at(-1);
      if (inlineRich) { inlineRich.open(tag, ancestors); return; }
      if (isTag(tag,'sheetData')) {
        if (seenSheetData || ancestors.length !== 1 || !isTag(parent,'worksheet')) reject('Malformed XLSX sheet data.');
        seenSheetData = true;
      } else if (ancestors.some(ancestor=>isTag(ancestor,'sheetData'))) {
        if (isTag(tag,'row') && (!isTag(parent,'sheetData') || ancestors.length !== 2)) reject('Malformed XLSX row structure.');
        if (isTag(tag,'c') && (!isTag(parent,'row') || ancestors.length !== 3)) reject('Malformed XLSX cell structure.');
        if (['v','f','is'].some(name=>isTag(tag,name)) && (!isTag(parent,'c') || ancestors.length !== 4)) reject('Malformed XLSX cell value structure.');
        // CT_SheetData permits only row; CT_Row permits c and optional
        // extLst; CT_Cell permits f/v/is and optional extLst. Unsupported
        // direct children must not silently remove source cells or values.
        if (isTag(parent,'sheetData') && !isTag(tag,'row')) reject('Unsupported XLSX sheetData child.');
        if (isTag(parent,'row') && !isTag(tag,'c') && !isTag(tag,'extLst')) reject('Unsupported XLSX row child.');
        if (isTag(parent,'c') && !['f','v','is','extLst'].some(name=>isTag(tag,name))) reject('Unsupported XLSX cell child.');
        if (isTag(parent,'v') || isTag(parent,'f')) reject('Malformed nested XLSX cell value.');
      }
      if (isTag(tag,'row') && isTag(parent,'sheetData') && ancestors.length === 2) {
        currentRow = rowNumber(attr(tag,'r'));
        if (currentRow <= lastRow || ++physicalRows > LIMITS.rows + 1) reject('Duplicate/unordered XLSX rows or row limit exceeded.');
        lastRow = currentRow; row = new Map();
      } else if (row && isTag(tag,'c') && isTag(parent,'row') && ancestors.length === 3) {
        const column = cellColumn(attr(tag,'r'),currentRow);
        if (row.has(column) || ++physicalCells > LIMITS.cells + LIMITS.columns) reject('Duplicate XLSX cells or cell limit exceeded.');
        cell = {column,type:attr(tag,'t') ?? 'n',value:undefined,inline:'',inlinePresent:false,formula:false};
      } else if (cell && isTag(tag,'v') && isTag(parent,'c')) {
        if (cell.value !== undefined) reject('Duplicate XLSX cached cell value.');
        cell.value = '';
      } else if (cell && isTag(tag,'is') && isTag(parent,'c')) {
        if (cell.inlinePresent) reject('Duplicate XLSX inline string.');
        cell.inlinePresent = true;
        inlineRich = new RichText(5);
      } else if (cell && isTag(tag,'f') && isTag(parent,'c')) {
        if (cell.formula) reject('Duplicate XLSX formula.');
        cell.formula = true;
      }
    },
    text(value, ancestors) {
      if (inlineRich) { inlineRich.append(value, ancestors); return; }
      if (['sheetData','row','c'].some(name=>isTag(ancestors.at(-1),name)) && value.trim()) reject('Unexpected text in XLSX worksheet structure.');
      if (!cell) return;
      if (isTag(ancestors.at(-1),'v') && isTag(ancestors.at(-2),'c')) {
        cell.value = (cell.value ?? '') + value;
        if (cell.value.length > LIMITS.cellLength) reject('XLSX cell exceeds the local text limit.');
      }
      // Formula expressions are ignored. Only the saved <v> cache is read.
    },
    close(tag, ancestors) {
      if (inlineRich) {
        if (cell && isTag(tag,'is') && ancestors.length === 4) { cell.inline = inlineRich.value(); inlineRich = null; }
        else inlineRich.close(tag, ancestors);
        return;
      }
      if (cell && row && isTag(tag,'c') && isTag(ancestors.at(-1),'row')) {
        if (cell.formula) {
          if (currentRow === 1) reject('XLSX headings must be original text, not formulas.');
          info.formulas++;
          if (cell.value === undefined || (cell.value === '' && cell.type !== 'str')) info.uncachedFormulas++;
        }
        const value = cellValue(cell,sharedStrings);
        logicalChars += value.length;
        if (value.length > LIMITS.cellLength || logicalChars > XLSX_LIMITS.logicalChars) reject('XLSX decoded cell text exceeds the local limit.');
        row.set(cell.column,value); cell = null;
      } else if (row && isTag(tag,'row') && isTag(ancestors.at(-1),'sheetData')) {
        if (currentRow === 1) {
          const width = Math.max(0,...row.keys());
          columns = Array.from({length:width},(_,i)=>row!.get(i+1) ?? '');
          if (!validSourceHeadings(columns)) reject('Use unique non-empty original headings in worksheet row 1.');
        } else {
          if (!columns.length) reject('XLSX worksheet row 1 must contain original headings.');
          if ([...row.keys()].some(column=>column > columns.length && row!.get(column) !== '')) reject('XLSX data extends beyond the original headings.');
          const values = columns.map((_,index)=>row!.get(index+1) ?? '');
          if (values.some(value=>value !== '')) {
            if (rows.length >= LIMITS.rows || (rows.length + 1) * columns.length > LIMITS.cells) reject('XLSX dataset exceeds the local row/cell limit.');
            rows.push(Object.fromEntries(columns.map((column,index)=>[column,values[index]])));
            sourceIndices.push(currentRow-1); // actual zero-based worksheet position, not compressed row index
          }
        }
        row = null;
      }
    },
  });
  if (!columns.length || !rows.length) reject('XLSX worksheet has no source data rows.');
  return { columns, rows, sourceIndices, sourceInfo: info };
}

/** Deliberately narrow XLSX reader: canonical transitional workbook, first
 * visible worksheet; ZIP and XML parsers are mature libraries. No extraction
 * to a filesystem, formula evaluator, network lookup, or displayed-format guess. */
export async function parseLocalXlsx(file: File): Promise<LocalDataset> {
  if (!file.size || file.size > LIMITS.bytes) reject('File is empty or exceeds the 10 MiB local limit.');
  try { new DecompressionStream('deflate-raw'); }
  catch { return reject('This browser lacks native raw-deflate streaming. Use the desktop reader or export UTF-8 CSV.'); }
  const reader = new ZipReader(new BlobReader(file), { strictness:'strict', useWebWorkers:false, useCompressionStream:true });
  try {
    const entries = new Map<string,FileEntry>();
    const names = new Set<string>();
    let declared = 0, count = 0;
    for await (const entry of reader.getEntriesGenerator()) {
      if (++count > XLSX_LIMITS.entries) reject('Too many entries in XLSX archive.');
      const filename = entry.directory ? entry.filename.replace(/\/$/,'') : entry.filename;
      if (!pathSafe(filename) || names.has(filename.toLowerCase()) || entry.symlink || entry.encrypted) reject('Unsupported or ambiguous XLSX ZIP entry.');
      names.add(filename.toLowerCase());
      if (entry.directory) { if (entry.uncompressedSize !== 0) reject('Malformed XLSX directory entry.'); continue; }
      if (/vbaProject\.bin$|(?:^|\/)macrosheets\//i.test(filename)) reject('Macro-enabled spreadsheets are not supported.');
      if (![0,8].includes(entry.compressionMethod) || !Number.isSafeInteger(entry.uncompressedSize) || !Number.isSafeInteger(entry.compressedSize)
        || entry.uncompressedSize < 0 || entry.compressedSize < 0 || entry.compressedSize > file.size
        || entry.uncompressedSize > XLSX_LIMITS.partBytes
        || entry.uncompressedSize > Math.max(1,entry.compressedSize)*XLSX_LIMITS.ratio) reject('XLSX compressed expansion exceeds the local limit.');
      declared += entry.uncompressedSize;
      if (declared > XLSX_LIMITS.expandedBytes) reject('XLSX total expanded bytes exceed the local limit.');
      entries.set(filename,entry);
    }
    let observed = 0;
    async function extract(path: string): Promise<string> {
      const entry = entries.get(path);
      if (!entry) return reject('Required XLSX package part is missing.');
      const decoder = new TextDecoder('utf-8',{fatal:true});
      const chunks: string[] = [];
      let actual = 0;
      await entry.getData(new WritableStream<Uint8Array>({ write(chunk) {
        actual += chunk.byteLength; observed += chunk.byteLength;
        if (actual > entry.uncompressedSize || actual > XLSX_LIMITS.partBytes || observed > XLSX_LIMITS.expandedBytes) reject('XLSX observed expansion exceeds the local limit.');
        chunks.push(decoder.decode(chunk,{stream:true}));
      } }), { checkCrc32:true,checkOverlappingEntry:true,useWebWorkers:false,useCompressionStream:true,strictness:'strict' });
      if (actual !== entry.uncompressedSize) reject('XLSX archive size does not match extracted data.');
      chunks.push(decoder.decode());
      return chunks.join('');
    }
    const budget = {elements:0};
    const types = new Map<string,string>();
    const typeNames = new Set<string>();
    readXml(await extract('[Content_Types].xml'),'Types',CONTENT_TYPES,budget,{open(tag,ancestors) {
      if (isTag(tag,'Override',CONTENT_TYPES) && ancestors.length === 1) {
        const name = attr(tag,'PartName'), type = attr(tag,'ContentType');
        if (!name || !type || typeNames.has(name.toLowerCase()) || types.size >= XLSX_LIMITS.entries * 2) reject('Ambiguous XLSX content types.');
        typeNames.add(name.toLowerCase()); types.set(name,type);
      }
    }});
    if (types.get('/'+WORKBOOK) !== 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml') reject('Only standard non-macro XLSX workbooks are supported.');
    // Validate all relationship parts, including unused sheets, without ever
    // following external targets. Resolve only the canonical required parts.
    const relationshipsByPart = new Map<string,Relationship[]>();
    for (const path of entries.keys()) if (path.toLowerCase().endsWith('.rels')) {
      const relationships = readRelationships(await extract(path),budget);
      const marker = path.lastIndexOf('/_rels/');
      const base = marker >= 0 ? path.slice(0,marker+1) : '';
      for (const relationship of relationships) {
        const target = relationship.target;
        const segments = (target.startsWith('/') ? target.slice(1) : base + target).split('/');
        const resolved: string[] = [];
        for (const segment of segments) {
          if (!segment || segment === '.') reject('Malformed XLSX relationship target.');
          if (segment === '..') {
            if (!resolved.length) reject('XLSX relationship target escapes the package.');
            resolved.pop();
          } else resolved.push(segment);
        }
        const internal = resolved.join('/');
        if (!pathSafe(internal) || !entries.has(internal)) reject('Missing or malformed internal XLSX relationship target.');
      }
      relationshipsByPart.set(path,relationships);
    }
    const rootRels = relationshipsByPart.get('_rels/.rels') ?? [];
    const workbookRel = requiredRelationship(rootRels,relationship=>relationship.type === DOC_REL+'/officeDocument');
    if (partTarget(workbookRel.target,'') !== WORKBOOK) reject('Unsupported XLSX workbook package layout.');
    const sheets: {id:string;name:string;visible:boolean}[] = [];
    const sheetIds = new Set<string>();
    const sheetNames = new Set<string>();
    readXml(await extract(WORKBOOK),'workbook',MAIN,budget,{open(tag,ancestors) {
      if (isTag(tag,'sheet') && isTag(ancestors.at(-1),'sheets') && ancestors.length === 2) {
        const id = attr(tag,'id',DOC_REL), name = attr(tag,'name'), state = attr(tag,'state');
        if (!id || !name || name.length>31 || sheetIds.has(id) || sheetNames.has(name.toLowerCase()) || (state && !['visible','hidden','veryHidden'].includes(state))) reject('Invalid XLSX worksheet metadata.');
        sheetIds.add(id); sheetNames.add(name.toLowerCase()); sheets.push({id,name,visible:!state || state==='visible'});
        if (sheets.length > XLSX_LIMITS.sheets) reject('Too many worksheets in XLSX.');
      }
    }});
    const selected = sheets.find(sheet=>sheet.visible);
    if (!selected) return reject('XLSX has no visible worksheet.');
    const workbookRels = relationshipsByPart.get(WORKBOOK_RELS) ?? [];
    const sheetRel = requiredRelationship(workbookRels,relationship=>relationship.id===selected.id && relationship.type===DOC_REL+'/worksheet');
    const sheetPath = partTarget(sheetRel.target,'xl/');
    if (!sheetPath.startsWith('xl/worksheets/') || types.get('/'+sheetPath) !== 'application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml') reject('Unsupported XLSX worksheet layout.');
    const stringsRels = workbookRels.filter(relationship=>relationship.type === DOC_REL+'/sharedStrings');
    const strings = stringsRels.length
      ? readSharedStrings(await extract(partTarget(requiredRelationship(workbookRels,relationship=>relationship.type===DOC_REL+'/sharedStrings').target,'xl/')),budget)
      : [];
    return readWorksheet(await extract(sheetPath),strings,budget,{sheet:selected.name,sheetCount:sheets.length,formulas:0,uncachedFormulas:0});
  } catch (error) {
    if (error instanceof LocalXlsxError) throw error;
    throw new LocalXlsxError('XLSX archive is invalid, unsupported, or exceeded the local limits. Use a standard UTF-8 CSV or supported XLSX.');
  } finally { await reader.close(); }
}
