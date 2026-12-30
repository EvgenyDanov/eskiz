import test from 'node:test'
import assert from 'node:assert/strict'
import {makeWorkInboxFixture} from './helpers/work-inbox-fixture.mjs'

test('paged stock matches single stock, immutable source views, and exact tenant scope', {timeout:120000},async()=>{
 const f=await makeWorkInboxFixture()
 try{
  const report=(await f.post('/quarantine/reports',{warehouse_id:f.w.id,variant_id:f.variant.id,quantity_minor:2,reason:'Synthetic defect'},f.worker.cookie)).report
  await f.post('/quarantine/reports/'+report.uid+'/commands',{kind:'accept',revision:1,reason:'Confirmed',source_kind:'unassigned',source_revision:1})
  const snapshot=()=>Object.fromEntries(['inventory_positions','inventory_documents','inventory_movements','storage_commands','storage_events','picking_commands','quarantine_commands','warehouse_transfer_commands','handling_events'].map(t=>[t,f.db.prepare('SELECT * FROM '+t).all()]))
  const before=snapshot()
  const get=(url,c=f.manager.cookie)=>f.expect(200,url,undefined,c)
  // Two warehouse positions precisely account for R as a subset of C, plus H/Q/T.
  const source=await get('/inventory/position?warehouse_id='+f.w.id+'&variant_id='+f.variant.id)
  assert.deepEqual([source.quantity_minor,source.cell_allocated_minor,source.reserved_minor,source.allocated_minor,source.quarantined_minor,source.outbound_transit_minor,source.inbound_transit_minor,source.unassigned_minor],[40,20,8,5,2,5,0,8])
  const destination=await get('/inventory/position?warehouse_id='+f.w2.id+'&variant_id='+f.variant.id)
  assert.deepEqual([destination.quantity_minor,destination.inbound_transit_minor,destination.unassigned_minor],[0,5,0])
  const path='/inventory/positions?variant_id='+f.variant.id+'&page_size=1'
  for(const cookie of [f.manager.cookie,f.worker.cookie]){
   const all=await get(path+'&page=1',cookie),next=await get(path+'&page=2',cookie),empty=await get(path+'&page=3',cookie)
   assert.equal(all.total,2);assert.equal(all.pages,2);assert.deepEqual(all.rows,[source]);assert.deepEqual(next.rows,[destination]);assert.deepEqual(empty.rows,[])
   assert.equal(all.can_manage,cookie===f.manager.cookie)
  }
  assert.deepEqual((await get(path,f.foreign.cookie)).rows,[])
  assert.equal((await f.req(path,undefined,null)).status,401)
  assert.deepEqual(snapshot(),before)
 }finally{await f.close()}
})
