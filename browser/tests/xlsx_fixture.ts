import { ZipWriter, Uint8ArrayWriter, TextReader } from '@zip.js/zip.js/index-native.js';

export const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
export const DOC_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
const CONTENT_TYPES = 'http://schemas.openxmlformats.org/package/2006/content-types';
const inline = (address:string,value:string) => '<c r="'+address+'" t="inlineStr"><is><t>'+value+'</t></is></c>';
const numeric = (address:string,value:string) => '<c r="'+address+'"><v>'+value+'</v></c>';
export const header = '<row r="1"><c r="A1" t="s"><v>0</v></c>'
  + ['Date','Country','Importer','Exporter','Item','TOT_FC'].map((name,i)=>inline(String.fromCharCode(66+i)+'1',name)).join('')+'</row>';
const standardRow = (number:number,id:string,item:string,amount:string) =>
  '<row r="'+number+'">'+inline('A'+number,id)+inline('B'+number,'2026-09-01')+
  inline('C'+number,'Kenya')+inline('D'+number,'Buyer')+inline('E'+number,'Seller')+
  inline('F'+number,item)+numeric('G'+number,amount)+'</row>';
export const richWorksheet = '<worksheet xmlns="'+MAIN+'"><dimension ref="A1:XFD1048576"/><sheetData>'+header+
  '<row r="2">'+inline('A2','S1')+'<c r="B2" t="d"><v>2026-09-01</v></c>'+inline('C2','Kenya')+
  inline('D2','Buyer')+inline('E2','Seller')+
  '<c r="F2" t="inlineStr"><is><r><t xml:space="preserve">Item </t></r><r><t>A &amp; B</t></r></is></c>'+
  '<c r="G2" t="n"><f>1+1</f><v>9007199254740993.000001</v></c></row>'+
  '<row r="5">'+inline('A5','S1')+inline('B5','2026-09-01')+inline('C5','Kenya')+inline('D5','Buyer')+inline('E5','Seller')+
  '<c r="F5" t="s"><v>1</v></c>'+numeric('G5','0.000002')+'</row>'+
  '<row r="100000">'+inline('A100000','S2')+'<c r="B100000" s="1"><v>45291</v></c>'+inline('C100000','Kenya')+
  inline('D100000','Buyer')+inline('E100000','Seller')+inline('F100000','No cache')+'<c r="G100000"><f>2+3</f></c></row>'+
  '<row r="100001">'+inline('A100001','S3')+inline('B100001','2026-09-01')+inline('C100001','Uganda')+
  inline('D100001','Buyer')+'<c r="F100001" t="str"><f>1+1</f><v>=cached text</v></c>'+numeric('G100001','0')+'</row>'+
  '</sheetData></worksheet>';

export const normalWorksheet = '<worksheet xmlns="'+MAIN+'"><sheetData>'+header+
  standardRow(2,'S1','Item A','100')+standardRow(5,'S1','Item B','100')+'</sheetData></worksheet>';

export function xlsxParts(worksheet = richWorksheet): Record<string,string> {
  return {
    '[Content_Types].xml':'<Types xmlns="'+CONTENT_TYPES+'"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'+
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'+
      [1,2,3].map(n=>'<Override PartName="/xl/worksheets/sheet'+n+'.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join('')+
      '<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/></Types>',
    '_rels/.rels':'<Relationships xmlns="'+PKG_REL+'"><Relationship Id="r1" Type="'+DOC_REL+'/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    'xl/workbook.xml':'<workbook xmlns="'+MAIN+'" xmlns:r="'+DOC_REL+'"><sheets><sheet name="Hidden source" sheetId="1" state="hidden" r:id="r1"/><sheet name="Visible source" sheetId="2" r:id="r2"/><sheet name="Other source" sheetId="3" r:id="r3"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels':'<Relationships xmlns="'+PKG_REL+'">'+[1,2,3].map(n=>'<Relationship Id="r'+n+'" Type="'+DOC_REL+'/worksheet" Target="worksheets/sheet'+n+'.xml"/>').join('')+
      '<Relationship Id="strings" Type="'+DOC_REL+'/sharedStrings" Target="sharedStrings.xml"/></Relationships>',
    'xl/sharedStrings.xml':'<sst xmlns="'+MAIN+'"><si><t>Shipment ID</t></si><si><r><t xml:space="preserve">Item </t></r><r><t>B</t></r></si></sst>',
    'xl/worksheets/sheet1.xml':'<worksheet xmlns="'+MAIN+'"><sheetData>'+header+standardRow(2,'HIDDEN','Do not import','999')+'</sheetData></worksheet>',
    'xl/worksheets/sheet2.xml':worksheet,
    'xl/worksheets/sheet3.xml':'<worksheet xmlns="'+MAIN+'"><sheetData>'+header+standardRow(2,'OTHER','Do not import','888')+'</sheetData></worksheet>',
  };
}

export async function zipParts(parts: Record<string,string>, level = 0): Promise<Uint8Array> {
  const zip = new ZipWriter(new Uint8ArrayWriter(),{useWebWorkers:false,useCompressionStream:true});
  for (const [name,content] of Object.entries(parts)) await zip.add(name,new TextReader(content),{level,useWebWorkers:false,useCompressionStream:true});
  return zip.close();
}
export function fixtureFile(bytes: Uint8Array): File {
  return new File([new Uint8Array(bytes)],'synthetic.xlsx',{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
}
