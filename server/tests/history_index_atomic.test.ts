import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getDb, resetDbInstanceForTests } from '../sqlite';
import { saveFileToDb, loadAllFilesFromDb } from '../sqlite_persistence';
import { indexHistoryDataset, reconcileHistoryIndex } from '../history_index';
import { computeSummary } from '../summary';
import type { FileRecord } from '../db';
const temp = fs.mkdtempSync(path.join(os.tmpdir(),'edgeview-history-batch-'));
process.env.EDGEVIEW_TEST_MODE='1';
process.env.EDGEVIEW_JSON_DB=path.join(temp,'datasets.json');
process.env.EDGEVIEW_SQLITE_DB=path.join(temp,'operational.db');
const source = [{Date:'2026-01-01',Country:'Kenya',Importer:'Synthetic buyer',Exporter:'Synthetic seller',Item:'First'}];
const columns=Object.keys(source[0]);
const first: FileRecord={ id:'fixture-first',name:'same.csv',file_type:'CSV',size:1,upload_time:'2026-01-01',columns,rows:source,summary:computeSummary(columns,source) };
try {
  const record=await saveFileToDb(first,'stable-original-hash','test');
  const before=fs.readFileSync(process.env.EDGEVIEW_JSON_DB);
  await assert.rejects(saveFileToDb({...first,id:'fixture-second'},'stable-original-hash','test'), /Existing datasets were retained/);
  await assert.rejects(saveFileToDb({...first,rows:[{...source[0],Item:'Different'}]},'new-hash','test'), /Existing datasets were retained/);
  assert.deepEqual(fs.readFileSync(process.env.EDGEVIEW_JSON_DB),before);
  assert.equal((await saveFileToDb(first,'normalized-row-hash','test')).file_hash,'stable-original-hash');
  assert.equal((await loadAllFilesFromDb()).length,1);
  let conn=await getDb(); await indexHistoryDataset(first,record.source,conn);
  const original=await conn.all('SELECT dataset_id,source_row_index,item FROM history_data WHERE dataset_id=?',[first.id]);
  await assert.rejects(conn.runAtomicBatch([
    {sql:'DELETE FROM history_data WHERE dataset_id=?',params:[first.id]},
    {sql:'INSERT INTO table_that_does_not_exist(row) VALUES (?)',params:[1]},
  ]));
  assert.deepEqual(await conn.all('SELECT dataset_id,source_row_index,item FROM history_data WHERE dataset_id=?',[first.id]),original);
  await conn.flush();
  resetDbInstanceForTests(); conn=await getDb();
  assert.deepEqual(await conn.all('SELECT dataset_id,source_row_index,item FROM history_data WHERE dataset_id=?',[first.id]),original);
  await reconcileHistoryIndex([],conn,false); // No authoritative store exists/proves deletion.
  assert.deepEqual(await conn.all('SELECT dataset_id,source_row_index,item FROM history_data WHERE dataset_id=?',[first.id]),original);
  console.log('PASS stable original hash, duplicate/new-source ID conflict without overwrite, failed atomic batch rollback across reopen, and no orphan purge without authoritative-store proof.');
} finally { resetDbInstanceForTests(); fs.rmSync(temp,{recursive:true,force:true}); }
