import test from 'node:test'
import {randomUUID} from 'node:crypto'
import assert from 'node:assert/strict'
import {makeActualEvidenceFixture} from './helpers/cost-actual-evidence-fixture.mjs'
test('exact order purchasing evidence: no sum, no cost, immutable current receipts, tenant and manager boundaries',{timeout:120000},async()=>{
 const f=await makeActualEvidenceFixture()
 try{
  const path='/costing/jobs/'+f.job+'/actual-evidence'
  const tables=['jobs','production_demands','production_demand_events','inventory_documents','inventory_movements','inventory_positions','procurement_events','procurement_receipt_evidence','costing_jobs','costing_operations','invoices','payments']
  const dump=()=>JSON.stringify(tables.map(t=>f.db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()))
  const before=dump(),cost=await f.expect(200,'/costing/jobs/'+f.job)
  await f.expect(401,path,undefined,null);await f.expect(403,path,undefined,f.worker.cookie);await f.expect(404,path,undefined,f.foreign.cookie)
  await f.expect(400,path+'?extra=1');await f.expect(400,'/costing/jobs/0/actual-evidence')
  const response=await f.req(path,undefined,f.manager.cookie);assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'private, no-store')
  const r=response.body
  assert.equal(r.actual_cost,null);assert.deepEqual(r.coverage,{current_receipts:4,documented_receipts:2,missing_documents:1,void_documents:1,reversed_receipts:1})
  assert.equal(r.demands.length,3);assert.equal(r.unknown_components.length,5)
  const d=r.demands.find(x=>x.id===f.d.id);assert.equal(d.received_minor,4000);assert.equal(d.quantity_minor,5000)
  assert.deepEqual(d.receipts.map(x=>[x.status,x.document?.amount_minor??null,x.document?.currency??null]),[['documented',12,'JPY'],['documented',12345,'RUB'],['void',null,null],['missing',null,null],['reversed',null,null]])
  assert.equal(d.receipts[0].evidence_revision,2)
  assert.equal(d.receipts[0].document.reference,d.receipts[1].document.reference)
  assert.equal(r.demands.find(x=>x.id===f.stock.id).receipts.length,0);assert.equal(r.demands.find(x=>x.id===f.manufactured.id).receipts.length,0)
  assert(!JSON.stringify(r).includes('OTHER JOB PRIVATE'));assert(!JSON.stringify(r).includes('RESTOCK PRIVATE'))
  const other=await f.expect(200,'/costing/jobs/'+f.otherJob+'/actual-evidence')
  assert.equal(other.coverage.documented_receipts,1);assert.equal(other.demands[0].receipts[0].document.amount_minor,99999)
  assert.equal(dump(),before);assert.deepEqual(await f.expect(200,'/costing/jobs/'+f.job),cost)
  await f.record(f.fourth,{amount_minor:0})
  const refreshed=await f.expect(200,path)
  assert.equal(refreshed.coverage.documented_receipts,3);assert.equal(refreshed.demands.find(x=>x.id===f.d.id).receipts[3].document.amount_minor,0)
  assert.equal(refreshed.actual_cost,null)
  // Large histories must be rejected rather than displaying a misleading partial count.
  const source=f.db.prepare('SELECT * FROM production_demands WHERE job_id=? LIMIT 1').get(f.otherJob)
  const insert=f.db.prepare('INSERT INTO production_demands(uid,kind,job_id,original_job_id,job_number,variant_id,sku,item_name,unit,precision,quantity_minor,source,purpose,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
  for(let i=0;i<100;i++)insert.run(randomUUID(),source.kind,source.job_id,source.original_job_id,source.job_number,source.variant_id,source.sku,source.item_name,source.unit,source.precision,source.quantity_minor,source.source,source.purpose,source.created_at)
  assert.equal((await f.expect(413,'/costing/jobs/'+f.otherJob+'/actual-evidence')).code,'cost_evidence_limit')
  f.db.prepare("UPDATE jobs SET status='completed' WHERE id=?").run(f.job)
  assert.deepEqual(await f.expect(200,path),refreshed)
  // Corruption of the immutable movement in a disposable fixture is rejected, never guessed.
  f.db.exec('DROP TRIGGER inventory_movements_no_update')
  f.db.prepare('UPDATE inventory_movements SET delta_minor=delta_minor+1 WHERE document_id=?').run(f.first.inventory_document_id)
  assert.equal((await f.expect(409,path)).code,'cost_evidence_inconsistent')
 }finally{await f.close()}
})
