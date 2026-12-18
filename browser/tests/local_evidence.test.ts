import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { WorkerRequest, WorkerResponse } from '../src/protocol';

test('evidence discloses only current visible group, exact row and bounded original field page',async()=>{
  const output: WorkerResponse[]=[];
  const port: { onmessage: null | ((message:{data:WorkerRequest})=>Promise<void>); postMessage:(message:WorkerResponse)=>void }={onmessage:null,postMessage:response=>output.push(response)};
  Object.defineProperty(globalThis,'self',{value:port,configurable:true});
  try {
    await import('../src/local.worker');
    let id=0;
    const send=async(request: Omit<Extract<WorkerRequest,{kind:'import'}>,'id'> | Omit<Extract<WorkerRequest,{kind:'view'}>,'id'> | Omit<Extract<WorkerRequest,{kind:'evidence'}>,'id'>)=>{
      await port.onmessage!({data:{...request,id:++id} as WorkerRequest});
      const result=output.shift(); assert.ok(result); assert.equal(result.id,id); assert.equal(output.length,0); return result;
    };
    const columns=['Shipment ID','Date','Country','Importer','Exporter','Item','TOT_FC',...Array.from({length:15},(_,i)=>'Original '+i)];
    const text=columns.join(',')+'\n'+Array.from({length:51},(_,i)=>['S'+i,'2025-01-01','Canada','Synthetic Buyer','Synthetic Seller','Item '+i,'1',...Array.from({length:15},(_,j)=>j===14?'  <b>literal '+i+'</b>  ':j===13?'':String(i)+':'+j)].join(',')).join('\n');
    assert.equal((await send({kind:'import',file:new File([text],'wide.csv')})).kind,'imported');
    const filters={country:'Canada',importer:'',product:''};
    const view=await send({kind:'view',filters,page:1});
    assert.ok(view.kind==='viewed'); assert.equal(view.rows.length,50);
    assert.equal((await send({kind:'evidence',expectedView:view.view,group:50,row:0,fieldPage:0})).kind,'error');
    const first=await send({kind:'evidence',expectedView:view.view,group:49,row:0,fieldPage:0});
    assert.ok(first.kind==='evidence'); assert.equal(first.sourceIndex,49); assert.equal(first.fields.length,16);
    const lastFields=await send({kind:'evidence',expectedView:view.view,group:49,row:0,fieldPage:1});
    assert.ok(lastFields.kind==='evidence'); assert.equal(lastFields.fieldPages,2); assert.equal(lastFields.fields.length,6);
    assert.deepEqual(lastFields.fields.at(-1),{heading:'Original 14',value:'  <b>literal 49</b>  '});
    assert.deepEqual(lastFields.fields.at(-2),{heading:'Original 13',value:''});
    assert.equal((await send({kind:'evidence',expectedView:view.view,group:49,row:0,fieldPage:2})).kind,'error');
    const second=await send({kind:'view',filters,page:2});
    assert.ok(second.kind==='viewed'); assert.equal(second.rows.length,1);
    assert.equal((await send({kind:'evidence',expectedView:view.view,group:0,row:0,fieldPage:0})).kind,'error');
    const last=await send({kind:'evidence',expectedView:second.view,group:0,row:0,fieldPage:0});
    assert.ok(last.kind==='evidence'); assert.equal(last.sourceIndex,50);
    const empty=await send({kind:'view',filters:{...filters,country:'Never matches'},page:1});
    assert.ok(empty.kind==='viewed'); assert.equal(empty.rows.length,0);
    assert.equal((await send({kind:'evidence',expectedView:second.view,group:0,row:0,fieldPage:0})).kind,'error');
    assert.equal((await send({kind:'evidence',expectedView:empty.view,group:0,row:0,fieldPage:0})).kind,'error');
  } finally { Reflect.deleteProperty(globalThis,'self'); }
});
