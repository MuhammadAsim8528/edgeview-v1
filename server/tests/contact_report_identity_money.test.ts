import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import ExcelJS from 'exceljs';
import { db, type FileRecord } from '../db';
import { computeSummary } from '../summary';
import { fileAmountMapping, reviewAmountMapping, type MappingCurrency } from '../amount_mapping';
import { TradeRelationshipResolver } from '../trade_relationship_resolver';
import { buildContactReport, mergeContacts } from '../contact_report_model';
import { processExportRequest } from '../export_manager';
import { getInternationalImporterDirectory } from '../international_importer_directory';
import { extractPdfText, pdfTextContains } from './pdf_inspect';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'edgeview-report-identity-'));
process.env.EDGEVIEW_TEST_MODE = '1';
process.env.EDGEVIEW_TEST_DB_DIR = dir;
process.env.EDGEVIEW_SQLITE_DB = path.join(dir, 'synthetic.db');
const row = (buyer: string, country: string, seller: string, sellerCountry: string, invoice: string, item: string, value: string) => ({
  Date: '2026-01-01', Importer: buyer, Country: country, Exporter: seller,
  Exporter_Country: sellerCountry, Invoice_No: invoice, Item: item, TOT_FC: value,
});
function file(id: string, rows: ReturnType<typeof row>[], currency?: MappingCurrency, semantics: 'line' | 'repeated-header' = 'line') {
  const columns = Object.keys(rows[0]);
  const record: FileRecord = {
    id, name: id + '.csv', rows, columns, source_columns: columns, file_type: 'CSV',
    size: 0, upload_time: new Date().toISOString(), summary: computeSummary(columns, rows),
  };
  if (currency) {
    const state = fileAmountMapping(record);
    record.amount_mapping = reviewAmountMapping(record, {
      expected_source_revision: state.source_revision, expected_mapping_revision: state.mapping_revision,
      mapping: { column: 'TOT_FC', currency, semantics, reviewed: true },
    });
  }
  db.files.set(id, record);
  return record;
}
const contact = (id: string, company_name: string, country: string, type: 'Importer'|'Exporter'|'Both') => ({ id, company_name, country, type });
const kenya = contact('kenya','Synthetic Buyer','Kenya','Importer');
const uganda = contact('uganda','Synthetic Buyer','Uganda','Importer');
const labs = contact('labs','Synthetic Buyer Labs','Kenya','Importer');
const pk = contact('pk','Shared Seller','Pakistan','Exporter');
const india = contact('india','Shared Seller','India','Exporter');
const cn = contact('cn','Shared Seller','China','Exporter');

try {
  // An orphan legacy record deliberately has the same qualified buyer. It
  // must not appear in verified relationship counts or any generated report.
  const { getDb } = await import('../sqlite');
  const sqlite = await getDb();
  await sqlite.run('INSERT INTO history_data (importer, exporter, country, item, tot_fc, file_name) VALUES (?, ?, ?, ?, ?, ?)',
    ['Synthetic Buyer','LEGACY-ORPHAN-MARKER','Kenya','ORPHAN-PRODUCT',987654,'orphan.csv']);
  await sqlite.flush();
  const rows = [
    row('Synthetic Buyer','Kenya','Shared Seller','Pakistan','A','KENYA-ONLY-PRODUCT','12.000001'),
    row('Synthetic Buyer','Uganda','Shared Seller','India','A','UGANDA-ONLY-PRODUCT','200'),
    row('Synthetic Buyer Labs','Kenya','Labs Seller','Pakistan','B','LABS-ONLY-PRODUCT','30'),
    row('Synthetic Buyer','Kenya','Shared Seller','China','A','CHINA-ONLY-PRODUCT','0.100001'),
    row('Synthetic Buyer','Kenya','Unqualified Seller','','C','UNQUALIFIED-PRODUCT','99'),
  ];
  const source = file('one-source', rows, 'USD');
  const index = await TradeRelationshipResolver.buildTradeIndex();
  const k = TradeRelationshipResolver.resolveFromIndex(kenya.company_name,index,'importer','Kenya').importedFrom;
  const u = TradeRelationshipResolver.resolveFromIndex(uganda.company_name,index,'importer','Uganda').importedFrom;
  assert.equal(k.length,3, 'same-name suppliers with distinct countries remain separate; unqualified source observation also retained');
  assert.equal(u.length,1);
  assert.equal(u[0].itemDescription,'UGANDA-ONLY-PRODUCT');
  assert.ok(!k.some(r=>/UGANDA|LABS|ORPHAN/.test(r.itemDescription || '')));
  assert.equal(k.find(r=>r.country==='Pakistan')?.totalValDecimal,'12.000001');
  assert.equal(k.find(r=>r.country==='China')?.totalValDecimal,'0.100001');
  const unknown = k.find(r=>r.partnerName==='Unqualified Seller')!;
  assert.equal(unknown.identityStatus,'partner-country-unverified');
  assert.equal(unknown.totalValDecimal,null);
  assert.equal(TradeRelationshipResolver.resolveFromIndex(kenya.company_name,index,'importer').importedFrom.length,0);
  assert.equal(TradeRelationshipResolver.resolveFromIndex(kenya.company_name,index,'importer','Kenya / Uganda').importedFrom.length,0);
  assert.equal(TradeRelationshipResolver.resolveFromIndex(kenya.company_name,index,'importer','3004').importedFrom.length,0);
  assert.equal(TradeRelationshipResolver.resolveFromIndex(labs.company_name,index,'importer','Kenya').importedFrom[0].itemDescription,'LABS-ONLY-PRODUCT');
  for (const [seller, item] of [[pk,'KENYA-ONLY-PRODUCT'],[india,'UGANDA-ONLY-PRODUCT'],[cn,'CHINA-ONLY-PRODUCT']] as const) {
    const buyers=TradeRelationshipResolver.resolveFromIndex(seller.company_name,index,'exporter',seller.country).suppliedTo;
    assert.equal(buyers.length,1);
    assert.equal(buyers[0].itemDescription,item);
  }
  assert.equal(TradeRelationshipResolver.resolveFromIndex('Unqualified Seller',index,'exporter','Kenya').suppliedTo.length,0);
  assert.equal((await TradeRelationshipResolver.resolveRelationships(pk.company_name,'exporter','Pakistan')).suppliedTo[0].itemDescription,'KENYA-ONLY-PRODUCT');
  assert.equal(mergeContacts([kenya,labs,uganda]).length,3);
  const report=await buildContactReport([kenya],'importer',index);
  assert.equal(report.countrySections[0].importers[0].totalValueDecimal,null,'one unknown counterpart withholds total');
  assert.equal(report.countrySections[0].importers[0].totalValue,null);
  const common={dataset:'contacts',title:'Synthetic trade report',records:[kenya],report_type:'importer' as const};
  for(const format of ['csv','xlsx','docx','pdf'] as const){
    const output=await processExportRequest({...common,format});
    let text='';
    if(format==='csv') text=String(output.buffer);
    else if(format==='xlsx') {
      const wb=new ExcelJS.Workbook(); await wb.xlsx.load(output.buffer as Buffer);
      const sheet=wb.worksheets[0]; sheet.eachRow(r=>{text+=r.values.toString()+'\\n';});
    } else if(format==='docx') text=await (await JSZip.loadAsync(output.buffer)).file('word/document.xml')!.async('string');
    else text=extractPdfText(output.buffer as Buffer);
    assert.ok(pdfTextContains(text,'KENYA-ONLY-PRODUCT'),format+' Kenya history');
    assert.ok(pdfTextContains(text,'CHINA-ONLY-PRODUCT'),format+' China supplier history');
    assert.ok(pdfTextContains(text,'USD 12.000001'),format+' exact reviewed USD');
    assert.ok(pdfTextContains(text,'partner country unverified'),format+' unqualified supplier label');
    for(const forbidden of ['UGANDA-ONLY-PRODUCT','LABS-ONLY-PRODUCT','ORPHAN-PRODUCT','987654']) assert.ok(!pdfTextContains(text,forbidden),format+' must not include '+forbidden);
  }
  const exportReport=await processExportRequest({dataset:'contacts',title:'Synthetic seller',records:[pk],report_type:'exporter',format:'csv'});
  assert.ok(String(exportReport.buffer).includes('KENYA-ONLY-PRODUCT'));
  assert.ok(!String(exportReport.buffer).includes('UGANDA-ONLY-PRODUCT'));
  const directory=await getInternationalImporterDirectory([kenya,labs,uganda],index);
  const dirKenya=directory.countrySections.find(s=>s.country==='Kenya')!.importers.find(r=>r.importer==='Synthetic Buyer')!;
  assert.ok(dirKenya.tradedWith.includes('Shared Seller (Pakistan)')&&dirKenya.tradedWith.includes('Shared Seller (China)'));
  const both=await processExportRequest({dataset:'contacts',title:'Both roles',records:[kenya,pk],report_type:'both',format:'csv'});
  const bothZip=await JSZip.loadAsync(both.buffer); assert.equal(Object.values(bothZip.files).filter(f=>!f.dir).length,2);

  // Explicit non-USD mapping (and unreviewed mapping) never become a dollar sum.
  db.files.clear();
  file('non-usd', [
    row('Synthetic Buyer','Kenya','EUR Seller','France','EU1','EURO-PRODUCT','100'),
    row('Synthetic Buyer','Kenya','EUR Seller','France','EU2','EURO-PRODUCT','200'),
  ], 'non-USD');
  const eur=(await TradeRelationshipResolver.resolveRelationships(kenya.company_name,'importer','Kenya')).importedFrom[0];
  assert.equal(eur.totalValDecimal,null);
  assert.equal(eur.totalVal,null);
  const eurExport=await processExportRequest({...common,format:'csv'});
  assert.ok(String(eurExport.buffer).includes('amount needs review'));
  assert.ok(String(eurExport.buffer).includes('non-USD source'));
  assert.ok(!String(eurExport.buffer).includes('USD 300'));
  db.files.clear();
  file('unreviewed',[row('Synthetic Buyer','Kenya','EUR Seller','France','EU1','EURO-PRODUCT','100')]);
  assert.equal((await TradeRelationshipResolver.resolveRelationships(kenya.company_name,'importer','Kenya')).importedFrom[0].totalValDecimal,null);

  // A repeated invoice header cannot become two singleton country totals
  // merely because exporter identity requires country partitioning.
  db.files.clear();
  file('split-header',[
    row('Synthetic Buyer','Kenya','Shared Seller','Pakistan','H1','HEADER-PK','100'),
    row('Synthetic Buyer','Kenya','Shared Seller','China','H1','HEADER-CN','100'),
  ],'USD','repeated-header');
  const split = (await TradeRelationshipResolver.resolveRelationships(kenya.company_name,'importer','Kenya')).importedFrom;
  assert.equal(split.length,2);
  assert.ok(split.every(r=>r.totalValDecimal===null && r.amountReason?.includes('cross-country-header-scope-unreviewed')));
  const splitExport=await processExportRequest({...common,format:'csv'});
  assert.ok(String(splitExport.buffer).includes('cross-country invoice scope unreviewed'));
  assert.ok(!String(splitExport.buffer).includes('USD 100'));

  // Two distinct source snapshots may contain the same invoice: no additive money.
  db.files.clear();
  db.files.set(source.id,source);
  file('overlap',[rows[0]],'USD');
  const overlapping=(await TradeRelationshipResolver.resolveRelationships(kenya.company_name,'importer','Kenya')).importedFrom.find(r=>r.country==='Pakistan')!;
  assert.equal(overlapping.shipmentCount,2);
  assert.equal(overlapping.totalValDecimal,null);
  assert.ok(overlapping.overlapPossible);
  const overlapExport=await processExportRequest({...common,format:'csv'});
  assert.ok(String(overlapExport.buffer).includes('source overlap unchecked'));
  assert.ok(!String(overlapExport.buffer).includes('USD 24.000002'));
  assert.equal((await sqlite.all('SELECT exporter FROM history_data')).length,1, 'orphan evidence remains in storage, not silently destroyed');
  console.log('PASS country-scoped report identities, Labs distinction, exact reviewed amounts, EUR/unknown abstention, source overlap, orphan exclusion, and actual report formats');
} finally {
  db.files.clear();
  fs.rmSync(dir,{recursive:true,force:true});
}
