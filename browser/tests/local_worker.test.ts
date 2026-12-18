import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { WorkerRequest, WorkerResponse } from '../src/protocol';

test('worker protocol pins mapping and filtered download revision, retains only local session', async () => {
  const output: WorkerResponse[] = [];
  const port: {
    onmessage: null | ((message: {data: WorkerRequest}) => Promise<void>);
    postMessage: (message: WorkerResponse) => void;
  } = { onmessage: null, postMessage: response => output.push(response) };
  Object.defineProperty(globalThis, 'self', { value: port, configurable: true });
  try {
    await import('../src/local.worker');
    const send = async (request: WorkerRequest) => {
      assert.ok(port.onmessage);
      await port.onmessage!({data:request});
      const result = output.shift();
      assert.ok(result);
      assert.equal(result.id,request.id);
      assert.equal(output.length,0);
      return result;
    };
    const original = 'Shipment ID,Date,Country,Importer,Exporter,Item,TOT_FC\nS1,2026-09-01,Kenya,Buyer,Seller,A,100\nS1,2026-09-01,Kenya,Buyer,Seller,B,100\n';
    const imported = await send({id:1,kind:'import',file:new File([original],'fixture.csv')});
    assert.ok(imported.kind === 'imported');
    const initial = await send({id:2,kind:'view',filters:{country:'Kenya',importer:'',product:''},page:1});
    assert.ok(initial.kind === 'viewed');
    assert.equal(initial.unresolved,1);
    assert.deepEqual(initial.countries.map(bucket=>[bucket.country,bucket.coverage]),[['Kenya','unreviewed']]);
    assert.deepEqual(initial.summary,{groups:1,sourceRows:2,knownGroups:0,unresolvedGroups:1,knownUsdSubtotal:null,coverage:"unreviewed"});
    assert.equal(initial.rows[0].amount,null);
    const firstEvidence=await send({id:20,kind:'evidence',expectedView:initial.view,group:0,row:0,fieldPage:0});
    assert.ok(firstEvidence.kind==='evidence');
    assert.equal(firstEvidence.sourceIndex,0);
    assert.equal(firstEvidence.revision,initial.revision);
    assert.equal(firstEvidence.rowCount,2);
    assert.deepEqual(firstEvidence.fields.find(field=>field.heading==='Item'),{heading:'Item',value:'A'});
    const secondEvidence=await send({id:21,kind:'evidence',expectedView:initial.view,group:0,row:1,fieldPage:0});
    assert.ok(secondEvidence.kind==='evidence');
    assert.equal(secondEvidence.sourceIndex,1);
    assert.deepEqual(secondEvidence.fields.find(field=>field.heading==='Item'),{heading:'Item',value:'B'});
    for(const [group,row,fieldPage] of [[1,0,0],[0,2,0],[0,0,1],[0,-1,0],[0,0,-1]]) {
      assert.equal((await send({id:22,kind:'evidence',expectedView:initial.view,group,row,fieldPage})).kind,'error');
    }
    const staleMapping = await send({id:3,kind:'mapping',expectedRevision:0,mapping:null});
    assert.ok(staleMapping.kind === 'error');
    const mapped = await send({id:4,kind:'mapping',expectedRevision:imported.revision,mapping:{column:'TOT_FC',currency:'USD',semantics:'line',reviewed:true}});
    assert.ok(mapped.kind === 'mapped');
    assert.ok((await send({id:5,kind:'export',expectedView:initial.view})).kind === 'error');
    assert.ok((await send({id:23,kind:'evidence',expectedView:initial.view,group:0,row:0,fieldPage:0})).kind==='error');
    assert.ok((await send({id:51,kind:'export-xlsx',expectedView:initial.view})).kind === 'error');
    const nextView = await send({id:6,kind:'view',filters:{country:'Kenya',importer:'Buyer',product:'B'},page:1});
    assert.ok(nextView.kind === 'viewed');
    assert.equal(nextView.rows[0].amount,'200');
    assert.deepEqual(nextView.countries.map(bucket=>[bucket.country,bucket.knownUsdSubtotal]),[['Kenya','200']]);
    assert.deepEqual(nextView.summary,{groups:1,sourceRows:2,knownGroups:1,unresolvedGroups:0,knownUsdSubtotal:'200',coverage:'resolved'});
    assert.equal(nextView.revision,mapped.revision);
    const exported = await send({id:7,kind:'export',expectedView:nextView.view});
    assert.ok(exported.kind === 'exported');
    assert.ok((await exported.csv.text()).includes('"200"'));
    const xlsx = await send({id:81,kind:'export-xlsx',expectedView:nextView.view});
    assert.ok(xlsx.kind === 'exported-xlsx');
    const {parseLocalFile} = await import('../src/local_projection');
    const decoded = await parseLocalFile(new File([xlsx.xlsx],'grouped.xlsx'));
    assert.equal(decoded.rows[0]['Exact amount (USD)'],'200');
    // A concurrent mapping change invalidates the pinned async export.
    const inFlight = port.onmessage!({data:{id:82,kind:'export-xlsx',expectedView:nextView.view}});
    await port.onmessage!({data:{id:83,kind:'export-xlsx',expectedView:nextView.view}});
    await port.onmessage!({data:{id:84,kind:'mapping',expectedRevision:mapped.revision,mapping:null}});
    await inFlight;
    assert.equal(output.find(r=>r.id===83)?.kind,'error');
    assert.equal(output.find(r=>r.id===84)?.kind,'mapped');
    assert.equal(output.find(r=>r.id===82)?.kind,'error');
    output.length=0;
    assert.ok((await send({id:8,kind:'import',file:new File([original],'other.csv')})).kind === 'error');
  } finally { Reflect.deleteProperty(globalThis,'self'); }
});
