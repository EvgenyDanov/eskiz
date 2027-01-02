import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
test('manager followups are bounded, tenant-local, read-only and exclude hidden financial approval data',{timeout:150000},async()=>{
 const f=await makeStatsFixture()
 try{
  f.db.prepare("INSERT INTO settings(key,value) VALUES('currency','RUB'),('locale','ru-RU') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run()
  f.db.exec("UPDATE invoices SET status='void'; UPDATE estimates SET status='draft'; UPDATE jobs SET status='complete',stage='complete'")
  const contact=await f.expect(200,'/contacts',{name:'Synthetic reminder bound',email:'private-bound@example.test'})
  for(let n=0;n<51;n++){
   const j=await f.expect(201,'/jobs/create/structured',{request_id:randomUUID(),contact_id:contact.id,title:'Synthetic bound '+n,line_sizes:[{description:'Private item',sizes:{M:1}}]},f.manager.cookie)
   const scope='/order-workspace/job/'+j.id+'/spec-revisions',p=await f.expect(200,scope,undefined,f.manager.cookie)
   const v=(await f.expect(200,scope,{base_id:p.latest_id,source_hash:p.source_hash,request_id:randomUUID(),note:'PRIVATE_BOUND'},f.manager.cookie)).revision
   await f.expect(200,scope+'/'+v.id+'/events',{action:'submit',expected_status:'draft',hash:v.hash,request_id:randomUUID()},f.manager.cookie)
   await f.expect(201,'/invoices',{request_id:randomUUID(),contact_id:contact.id,currency:'RUB',tax_mode:'none',tax_rate:0,verified:true,due_date:f.today,basis:'PRIVATE_BOUND',items:[{description:'Private invoice',qty:1,unit:'piece',unit_price:100}]},f.manager.cookie)
  }
  const tables=['jobs','spec_revisions','spec_revision_events','invoices','payments','email_log','activities']
  const take=()=>JSON.stringify(tables.map(t=>f.db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()))
  const before=take(),r=await f.req('/followups',undefined,f.manager.cookie)
  assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'private, no-store')
  assert.equal(r.body.spec_waiting.length,50);assert.equal(r.body.more_spec_candidates,true)
  assert.equal(r.body.due_soon.length,50);assert.equal(r.body.more_due_soon,true);assert.equal(r.body.spec_review.length,0)
  assert(!JSON.stringify(r.body.spec_waiting).includes('PRIVATE_BOUND'));assert(!JSON.stringify(r.body.due_soon).includes('PRIVATE_BOUND'));assert(!JSON.stringify(r.body.due_soon).includes('private-bound@example.test'));assert.equal(take(),before)
  const staff=await f.req('/followups',undefined,f.worker.cookie);assert.equal(staff.status,200);assert.equal(staff.body.spec_waiting,undefined);assert.equal(staff.body.due_soon,undefined)
  const foreign=await f.req('/followups',undefined,f.foreign.cookie);assert.equal(foreign.body.spec_waiting.length,0);assert.equal(foreign.body.due_soon.some(x=>x.contact_name==='Synthetic reminder bound'),false)
 }finally{await f.close()}
})
