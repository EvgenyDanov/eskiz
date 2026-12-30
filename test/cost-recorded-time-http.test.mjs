import test from 'node:test'
import assert from 'node:assert/strict'
import {makeCostTimeFixture} from './helpers/cost-recorded-time-fixture.mjs'
test('costing shows only exact order route time, independent overlap and explicit exclusions, without financial mutation',{timeout:120000},async()=>{
 const f=await makeCostTimeFixture()
 try{
  const path='/costing/jobs/'+f.job+'/recorded-time'
  const tables=['jobs','production_execution_plans','production_execution_events','production_demands','inventory_documents','inventory_positions','invoices','payments']
  const dump=()=>JSON.stringify(tables.map(t=>f.db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()))
  const costing=await f.expect(200,'/costing/jobs/'+f.job),before=dump()
  await f.expect(401,path,undefined,null);await f.expect(403,path,undefined,f.worker.cookie);await f.expect(404,path,undefined,f.foreign.cookie)
  await f.expect(400,path+'?extra=1');await f.expect(400,'/costing/jobs/0/recorded-time')
  const response=await f.req(path,undefined,f.manager.cookie);assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'private, no-store')
  const r=response.body
  assert.deepEqual([r.job_id,r.plan_count,r.selected_sessions,r.total_seconds,r.estimated_cost],[f.job,1,9,900,false])
  const cut=r.rows.find(x=>x.operation_id==='cut'),sew=r.rows.find(x=>x.operation_id==='sew'&&x.actor_id===f.worker.id),open=r.rows.find(x=>x.actor_id===f.other.id)
  assert.deepEqual([cut.closed,cut.finish,cut.pause,cut.measured_finish,cut.measured_pause,cut.finish_seconds,cut.pause_seconds,cut.total_seconds,cut.overlapping,cut.overlapping_outside,cut.actor_mismatch,cut.invalid_time,cut.zero_time],[7,6,1,1,1,600,300,900,2,1,1,1,1])
  assert.deepEqual([sew.pause,sew.overlapping,sew.overlapping_outside,sew.total_seconds],[1,1,0,0])
  assert.deepEqual([open.open,open.overlapping,open.overlapping_outside,open.total_seconds],[1,1,1,0])
  assert(/^[a-f0-9]{64}$/.test(cut.ruleset_sha256));assert.equal(cut.ruleset_revision,1)
  assert(!JSON.stringify(r).includes('Private order requirement'));assert(!JSON.stringify(r).includes('PRIVATE-STATS-SKU'))
  assert.equal(dump(),before);assert.deepEqual(await f.expect(200,'/costing/jobs/'+f.job),costing)
  // Historical measurements remain visible when order or demand later closes.
  f.db.prepare("UPDATE jobs SET status='completed' WHERE id=?").run(f.job)
  assert.equal((await f.expect(200,path)).total_seconds,900)
 }finally{await f.close()}
})
