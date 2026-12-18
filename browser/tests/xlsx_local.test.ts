import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { parseLocalFile, projectLocalDataset, exportReviewedCsv } from '../src/local_projection';
import { XLSX_LIMITS } from '../src/xlsx_local';
import { MAIN, DOC_REL, header, normalWorksheet, xlsxParts, zipParts, fixtureFile } from './xlsx_fixture';

const mapping = {column:'TOT_FC',currency:'USD',semantics:'line',reviewed:true} as const;
const open = async (parts = xlsxParts(), level=0) => parseLocalFile(fixtureFile(await zipParts(parts,level)));

test('XLSX first visible sheet, original decimal lexemes, sparse physical rows, cached-only formulas', async () => {
  const data = await open();
  assert.deepEqual(data.columns,['Shipment ID','Date','Country','Importer','Exporter','Item','TOT_FC']);
  assert.deepEqual(data.sourceIndices,[1,4,99999,100000]);
  assert.deepEqual(data.sourceInfo,{sheet:'Visible source',sheetCount:3,formulas:3,uncachedFormulas:1});
  assert.equal(data.rows[0].TOT_FC,'9007199254740993.000001');
  assert.equal(data.rows[0].Item,'Item A & B');
  assert.equal(data.rows[1].Item,'Item B');
  assert.equal(data.rows[2].Date,'45291','display styles must not mutate stored numeric serials');
  assert.equal(data.rows[2].TOT_FC,'','formula without a saved cache stays blank');
  assert.equal(data.rows[3].Exporter,'','sparse missing cells stay blank');
  assert.equal(data.rows[3].Item,'=cached text');
  assert.ok(data.rows.every(row=>row['Shipment ID']!=='HIDDEN' && row['Shipment ID']!=='OTHER'));
  const before=structuredClone(data);
  const projected = projectLocalDataset(data,mapping);
  assert.equal(projected[0].amount,'9007199254740993.000003');
  assert.deepEqual(projected[0].sourceIndices,[1,4]);
  assert.equal(projected.find(row=>row.item==='No cache')?.amount,null);
  assert.equal(projected.find(row=>row.item==='=cached text')?.amount,'0');
  const csv=exportReviewedCsv(projected);
  assert.ok(csv.includes('"9007199254740993.000003"') && csv.includes('"1;4"') && csv.includes('"Visible source"') && csv.includes(String.fromCharCode(39)+'=cached text'));
  assert.match(csv,/Worksheet formula cache provenance/);
  assert.match(csv,/3 formula cell\(s\), 1 without saved value; saved values only, not recalculated and may be stale/);
  assert.deepEqual(data,before);
});

test('XLSX native deflate, exact repeated-header review and no inferred line semantics',async()=>{
  const data=await open(xlsxParts(normalWorksheet),6);
  assert.equal(projectLocalDataset(data,null)[0].amount,null);
  assert.equal(projectLocalDataset(data,mapping)[0].amount,'200');
  assert.equal(projectLocalDataset(data,{...mapping,semantics:'repeated-header'})[0].amount,'100');
  assert.equal(projectLocalDataset(data,{...mapping,currency:'non-USD'})[0].amount,null);
});

test('XLSX rejects malformed, external, missing, macro-enabled and ambiguous workbook relationships',async()=>{
  const external=xlsxParts();
  external['xl/_rels/workbook.xml.rels']=external['xl/_rels/workbook.xml.rels'].replace('Target="worksheets/sheet3.xml"','TargetMode="External" Target="https://example.invalid/external"');
  await assert.rejects(open(external),/External or unsupported/);
  const externalUnused=xlsxParts();
  externalUnused['xl/worksheets/_rels/sheet3.xml.rels']='<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="'+DOC_REL+'/hyperlink" TargetMode="External" Target="https://example.invalid"/></Relationships>';
  await assert.rejects(open(externalUnused),/External or unsupported/);
  const missing=xlsxParts(); delete missing['xl/worksheets/sheet3.xml'];
  await assert.rejects(open(missing),/Missing or malformed internal/);
  const dtd=xlsxParts(); dtd['xl/workbook.xml']='<!DOCTYPE workbook [<!ENTITY bad SYSTEM "https://example.invalid">]>'+dtd['xl/workbook.xml'];
  await assert.rejects(open(dtd),/DTD/);
  const macro=xlsxParts(); macro['xl/vbaProject.bin']='not executable, synthetic test only';
  await assert.rejects(open(macro),/Macro-enabled/);
  const malformed=xlsxParts(); malformed['xl/worksheets/sheet2.xml']='<worksheet xmlns="'+MAIN+'"><sheetData>';
  await assert.rejects(open(malformed),/Malformed XLSX XML/);
});

test('XLSX rejects oversize ZIP expansion, duplicate/sparse-out-of-width cells, and invalid shared strings',async()=>{
  const expanded=xlsxParts(); expanded['xl/unused.xml']='x'.repeat(XLSX_LIMITS.partBytes+1);
  await assert.rejects(open(expanded,6),/compressed expansion/);
  const many=xlsxParts(); for(let i=0;i<XLSX_LIMITS.entries;i++)many['xl/extra'+i+'.xml']='x';
  await assert.rejects(open(many),/Too many entries/);
  const wrap=(rows:string)=>'<worksheet xmlns="'+MAIN+'"><sheetData>'+rows+'</sheetData></worksheet>';
  await assert.rejects(open(xlsxParts(wrap(header+'<row r="2"><c r="A2"><v>1</v></c><c r="A2"><v>2</v></c></row>'))),/Duplicate XLSX cells/);
  await assert.rejects(open(xlsxParts(wrap(header+'<row r="2"><c r="XFD2"><v>1</v></c></row>'))),/160-column/);
  await assert.rejects(open(xlsxParts(wrap(header+'<row r="2"><c r="A2" t="s"><v>999999</v></c></row>'))),/shared-string reference/);
  await assert.rejects(open(xlsxParts(wrap(header+'<row r="2"><c r="A2"><v>not a number</v></c></row>'))),/numeric cell/);
  await assert.rejects(open(xlsxParts(wrap('<row r="10"><c r="A10"><v>1</v></c></row>'))),/row 1/);
});

test('XLSX logical shared-string reuse remains bounded regardless of archive compression',async()=>{
  const parts=xlsxParts();
  parts['xl/sharedStrings.xml']='<sst xmlns="'+MAIN+'"><si><t>Shipment ID</t></si><si><t>'+'z'.repeat(16000)+'</t></si></sst>';
  let rows=header;
  for(let n=2;n<700;n++)rows+='<row r="'+n+'"><c r="A'+n+'" t="s"><v>1</v></c></row>';
  parts['xl/worksheets/sheet2.xml']='<worksheet xmlns="'+MAIN+'"><sheetData>'+rows+'</sheetData></worksheet>';
  await assert.rejects(open(parts),/decoded cell text exceeds/);
});

test('XLSX forged declarations and malformed nested cell structures fail closed',async()=>{
  const bytes=await zipParts(xlsxParts(normalWorksheet),6);
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const decoder=new TextDecoder();
  // Alter only synthetic ZIP metadata, not its compressed contents. A
  // forged declared size must never become an accepted partial worksheet.
  let found=false;
  for(let offset=0;offset+46<bytes.length;offset++) {
    if(view.getUint32(offset,true)!==0x02014b50) continue;
    const nameLength=view.getUint16(offset+28,true);
    if(offset+46+nameLength>bytes.length) continue;
    const name=decoder.decode(bytes.slice(offset+46,offset+46+nameLength));
    if(name!=='xl/worksheets/sheet2.xml') continue;
    const local=view.getUint32(offset+42,true);
    view.setUint32(offset+24,16,true);
    if(view.getUint32(local,true)===0x04034b50 && !(view.getUint16(local+6,true)&8)) view.setUint32(local+22,16,true);
    found=true;break;
  }
  assert.ok(found);
  await assert.rejects(parseLocalFile(fixtureFile(bytes)),/XLSX archive is invalid|XLSX observed expansion|XLSX archive size/);
  const nested='<worksheet xmlns="'+MAIN+'"><sheetData>'+header+'<row r="2"><c r="A2"><c r="A2"><v>1</v></c></c></row></sheetData></worksheet>';
  await assert.rejects(open(xlsxParts(nested)),/Malformed XLSX cell structure/);
});

test('independently generated openpyxl standard workbook preserves sparse and cached-only source data',async()=>{
  const encoded = await readFile(new URL('./fixtures/openpyxl-standard.xlsx.base64',import.meta.url),'utf8');
  const data = await parseLocalFile(fixtureFile(new Uint8Array(Buffer.from(encoded,'base64'))));
  assert.deepEqual(data.sourceIndices,[1,4,7]);
  assert.equal(data.sourceInfo?.sheet,'Visible office-generated');
  assert.equal(data.sourceInfo?.uncachedFormulas,1);
  assert.equal(data.rows[0].Item,'Synthetic A');
  assert.equal(data.rows[1].Item,'Synthetic B');
  assert.match(data.rows[2].Date,/^\d+$/,'styled date remains stored numeric serial');
  assert.equal(data.rows[2].TOT_FC,'');
  assert.equal(projectLocalDataset(data,mapping)[0].amount,'200');
});

test('XLSX rejects contradictory cell payloads rather than silently choosing an amount',async()=>{
  for (const invalid of [
    '<c r="G2" t="inlineStr"><is><t>999</t></is><v>100</v></c>',
    '<c r="G2" t="inlineStr"><f>1+1</f><is><t>999</t></is></c>',
    '<c r="G2" t="inlineStr"><v>100</v></c>',
    '<c r="G2" t="inlineStr"/>',
    '<c r="G2"><is><t>999</t></is><v>100</v></c>',
    '<c r="G2"><is><t>999</t></is><f>1+1</f></c>',
    '<c r="G2" t="s"/>',
    '<c r="G2" t="s"><v/></c>',
    '<c r="G2" t="unknown"/>',
    '<c r="G2" t="e"><v>100</v></c>',
    '<c r="G2" t="d"><v>100</v></c>',
  ]) {
    const worksheet=normalWorksheet.replace('<c r="G2"><v>100</v></c>',invalid);
    assert.notEqual(worksheet,normalWorksheet);
    await assert.rejects(open(xlsxParts(worksheet)),/Invalid XLSX|Invalid or unsupported XLSX|Unsupported XLSX cell type/);
  }
  for(const valid of ['<c r="G2" t="s"><f>1+1</f></c>','<c r="G2"><f>1+1</f><v/></c>','<c r="G2" t="inlineStr"><is><t/></is></c>','<c r="G2"/>']) {
    const data=await open(xlsxParts(normalWorksheet.replace('<c r="G2"><v>100</v></c>',valid)));
    assert.equal(data.rows[0].TOT_FC,'');
    assert.equal(data.sourceInfo?.uncachedFormulas,valid.includes('<f>')?1:0);
  }
});

test('XLSX rejects unknown direct sheetData, row and cell children but permits extension lists',async()=>{
  for (const worksheet of [
    normalWorksheet.replace('</sheetData>','<unknown/></sheetData>'),
    normalWorksheet.replace('</row>','<unknown/></row>'),
    normalWorksheet.replace('<c r="G2"><v>100</v></c>','<c r="G2"><unknown/><v>100</v></c>'),
    normalWorksheet.replace('<row r="2">','<row r="2"><q:c xmlns:q="urn:unknown" r="G2"><q:v>999</q:v></q:c>'),
    normalWorksheet.replace('<row r="2">','<row r="2">999'),
  ]) await assert.rejects(open(xlsxParts(worksheet)),/Unsupported XLSX (sheetData|row|cell) child|Unexpected text/);
  const data=await open(xlsxParts(normalWorksheet.replace('</row>','<extLst><ext uri="urn:test"/></extLst></row>')
    .replace('<c r="G2"><v>100</v></c>','<c r="G2"><v>100</v><extLst><ext uri="urn:test"/></extLst></c>')));
  assert.equal(projectLocalDataset(data,mapping)[0].amount,'200');
});

test('XLSX valid typed date and spreadsheet error remain non-monetary source text',async()=>{
  for(const [type,value] of [['e','#DIV/0!'],['d','2026-09-01T12:30:15Z']]) {
    const data=await open(xlsxParts(normalWorksheet.replace('<c r="G2"><v>100</v></c>','<c r="G2" t="'+type+'"><v>'+value+'</v></c>')));
    assert.equal(data.rows[0].TOT_FC,value);
    assert.equal(projectLocalDataset(data,mapping)[0].amount,null);
    assert.match(exportReviewedCsv([],data.sourceInfo),/Worksheet formula cache provenance/);
  }
});

test('XLSX rich text rejects contradictory, missing, nested, or duplicate text blocks in both inline and shared strings',async()=>{
  const malformed=[
    '<t>100</t><junk><t>999</t></junk>',
    '<t>100<t>999</t></t>',
    '<t>100</t><t>999</t>',
    '<t>100</t><r><t>999</t></r>',
    '<r><t>100</t><t>999</t></r>',
    '<r><rPr><t>999</t></rPr><t>100</t></r>',
    '<r><rPr><b><t>999</t></b></rPr><t>100</t></r>',
    '<r><rPr/>100</r>',
    '<r><rPr/></r>',
    '<r/>',
    '<t>100</t><rPh><t>9</t><t>99</t></rPh>',
    '<t>100</t><phoneticPr><t>999</t></phoneticPr>',
    '<rPh><t>999</t></rPh>',
    '<t>100</t><q:t xmlns:q="urn:test">999</q:t>',
    '100',
    '',
  ];
  for(const payload of malformed) {
    const inline=normalWorksheet.replace('<c r="G2"><v>100</v></c>','<c r="G2" t="inlineStr"><is>'+payload+'</is></c>');
    await assert.rejects(open(xlsxParts(inline)),/Malformed or unsupported XLSX rich text/);
    const shared=xlsxParts(normalWorksheet.replace('<c r="G2"><v>100</v></c>','<c r="G2" t="s"><v>1</v></c>'));
    shared['xl/sharedStrings.xml']='<sst xmlns="'+MAIN+'"><si><t>Shipment ID</t></si><si>'+payload+'</si></sst>';
    await assert.rejects(open(shared),/Malformed or unsupported XLSX rich text/);
  }
  const valid='<r><rPr><rFont val="Arial"/><b/><color rgb="FF000000"/></rPr><t>10</t></r><r><t>0</t></r><rPh sb="0" eb="3"><t>999</t></rPh><phoneticPr fontId="0"/>';
  const inline=await open(xlsxParts(normalWorksheet.replace('<c r="G2"><v>100</v></c>','<c r="G2" t="inlineStr"><is>'+valid+'</is></c>')));
  assert.equal(inline.rows[0].TOT_FC,'100');
  assert.equal(projectLocalDataset(inline,mapping)[0].amount,'200');
  const shared=xlsxParts(normalWorksheet.replace('<c r="G2"><v>100</v></c>','<c r="G2" t="s"><v>1</v></c>'));
  shared['xl/sharedStrings.xml']='<sst xmlns="'+MAIN+'"><si><t>Shipment ID</t></si><si>'+valid+'</si></sst>';
  assert.equal((await open(shared)).rows[0].TOT_FC,'100');
  const explicitEmpty=normalWorksheet.replace('<c r="G2"><v>100</v></c>','<c r="G2" t="inlineStr"><is><t/></is></c>');
  assert.equal((await open(xlsxParts(explicitEmpty))).rows[0].TOT_FC,'');
  const blankType=normalWorksheet.replace('<c r="G2"><v>100</v></c>','<c r="G2" t=""/>');
  await assert.rejects(open(xlsxParts(blankType)),/Unsupported XLSX cell type/);
});

test('XLSX shared string table rejects unknown direct children rather than reindexing entries',async()=>{
  const parts=xlsxParts();
  parts['xl/sharedStrings.xml']=parts['xl/sharedStrings.xml'].replace('</si>','</si><junk><si><t>999</t></si></junk>');
  await assert.rejects(open(parts),/Unsupported XLSX shared-string table child/);
});
