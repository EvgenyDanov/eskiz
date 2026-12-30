import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {makeWorkInboxFixture} from './helpers/work-inbox-fixture.mjs'
test('personal home inbox is read-only, own-only and derived from current canonical assignments',{timeout:120000},async()=>{
 const f=await makeWorkInboxFixture()
 try{
  const path='/work-inbox',get=async(c=f.worker.cookie)=>{const r=await f.req(path,undefined,c);assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'private, no-store');return Object.fromEntries(r.body.sections.map(s=>[s.kind,s]))}
  const tables=['jobs','production_execution_events','production_demands','picking_commands','handling_custody_events','warehouse_transfer_commands','inventory_positions','inventory_documents','invoices','payments']
  const dump=()=>JSON.stringify(tables.map(t=>f.db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()))
  const before=dump()
  await f.expect(401,path,undefined,null);await f.expect(400,path+'?member_id='+f.other.id,undefined,f.worker.cookie)
  const foreign=await get(f.foreign.cookie);assert(Object.values(foreign).every(s=>s.available&&s.rows.length===0))
  const own=await get(),manager=await get(f.manager.cookie),other=await get(f.other.cookie)
  assert(Object.values(own).every(s=>s.available))
  assert.equal(own.route.rows.find(r=>r.task_id===f.cut.task_id).state,'ready')
  assert.equal(own.route.rows.find(r=>r.task_id===f.sew.task_id).state,'blocked')
  assert.equal(own.picking.rows[0].uid,f.picking.uid);assert.equal(own.picking.rows[0].quantity_minor,8)
  assert.equal(own.handoff.rows[0].id,f.handoff.id);assert.equal(own.handoff.rows[0].state,'awaiting_receipt')
  assert.equal(own.transfer.rows[0].uid,f.transfer.uid);assert.equal(own.transfer.rows[0].state,'awaiting_receipt')
  assert(manager.route.rows.some(r=>r.uid===f.managed.d.uid));assert(!manager.route.rows.some(r=>r.uid===f.route.d.uid))
  for(const s of ['picking','handoff','transfer']){assert.equal(other[s].rows.length,0);assert.equal(manager[s].rows.length,0)}
  assert(!other.route.rows.some(r=>r.uid===f.route.d.uid));for(const secret of ['PRIVATE ORDER PURPOSE','PRIVATE HANDOFF REASON','PRIVATE PICK REASON','PRIVATE TRANSFER REASON'])assert(!JSON.stringify(own).includes(secret));assert(!JSON.stringify(own).includes('customer title'))
  assert.equal(dump(),before)
  const started=await f.routeAction(f.cut.task_id,{action:'start',revision:f.cut.revision},f.worker.cookie)
  assert.equal((await get()).route.rows.find(r=>r.task_id===f.cut.task_id).state,'running')
  const running=started.execution.tasks.find(t=>t.task_id===f.cut.task_id)
  await f.routeAction(f.cut.task_id,{action:'finish',quantity_minor:5,revision:running.revision},f.worker.cookie)
  assert(!(await get()).route.rows.some(r=>r.task_id===f.cut.task_id));assert.equal((await get()).route.rows.find(r=>r.task_id===f.sew.task_id).state,'ready')
  await f.post('/production-demands/'+f.route.d.uid+'/cancel',{revision:1,reason:'Held fixture'})
  assert.equal((await get()).route.rows.find(r=>r.task_id===f.sew.task_id).state,'held')
  await f.post('/picking/tasks/'+f.picking.uid+'/commands',{kind:'reassign',revision:f.picking.revision,assigned_id:f.other.id,reason:'New assignee'})
  assert.equal((await get()).picking.rows.length,0);assert.equal((await get(f.other.cookie)).picking.rows[0].uid,f.picking.uid)
  await f.post('/handling-custody/commands',{kind:'receive',dispatch_id:f.handoff.id,custody_revision:f.handoff.custody_revision,quantity_minor:f.handoff.quantity_minor,reason:'Actual receipt'},f.worker.cookie)
  assert.equal((await get()).handoff.rows.length,0)
  const partial=await f.post('/warehouse-transfers/'+f.transfer.uid+'/commands',{kind:'receive',revision:f.transfer.revision,quantity_minor:2,from_revision:1,to_revision:1,reason:'Actual partial'},f.worker.cookie)
  assert.equal((await get()).transfer.rows[0].quantity_minor,3)
  await f.post('/warehouse-transfers/'+f.transfer.uid+'/commands',{kind:'receive',revision:partial.transfer.revision,quantity_minor:3,from_revision:2,to_revision:2,reason:'Actual remainder'},f.worker.cookie)
  assert.equal((await get()).transfer.rows.length,0)
  // The Home sample must not hash an attachment or infer that the file-bearing route is safe.
  const j=Number(f.db.prepare("INSERT INTO jobs(job_number,title,status,stage,line_sizes,due_date) VALUES('INBOX-FILES','Private file order','active','production',?,'2001-01-01')").run(JSON.stringify([{description:'Shirt',sku:f.variant.sku,sizes:{M:5}}])).lastInsertRowid)
  const fileDemand=(await f.post('/production-demands/job/'+j,{variant_id:f.variant.id,quantity_minor:5,source:'manufactured',purpose:'Fixture'})).demand
  const sp='/order-workspace/job/'+j+'/spec-revisions',list=await f.expect(200,sp)
  const rev=(await f.expect(200,sp,{base_id:null,source_hash:list.source_hash,request_id:randomUUID()})).revision
  await f.expect(200,sp+'/'+rev.id+'/events',{action:'submit',expected_status:'draft',hash:rev.hash,request_id:randomUUID()})
  await f.expect(200,sp+'/'+rev.id+'/events',{action:'approve',expected_status:'submitted',hash:rev.hash,request_id:randomUUID(),source:'email',client_name:'Client',client_at:new Date().toISOString(),evidence:'Approved'})
  const er='/production-demands/'+fileDemand.uid+'/execution',inputs={ruleset_revision:2,facts:{},spec_revision_id:rev.id,position_index:0}
  const review=await f.expect(200,er+'/preview',inputs)
  const exec=(await f.post(er,{...inputs,review_sha256:review.review_sha256,verified_release:true,release_note:'Approved'})).execution
  await f.post(er+'/tasks/'+exec.tasks[0].task_id,{action:'assign',revision:0,assigned_id:f.worker.id})
  f.db.prepare("INSERT INTO art_assets(job_id,role,filename,original_name,mime,size,sha256,created_by) VALUES(?,?,?,?,?,?,?,?)").run(j,'source','fixture-not-on-disk.png','Private source.png','image/png',100,'a'.repeat(64),'Employee')
  const fileInbox=await get();assert.equal(fileInbox.route.rows.find(r=>r.uid===fileDemand.uid).state,'review_required')
  assert(!JSON.stringify(fileInbox).includes('fixture-not-on-disk'))
  const last=dump();await get();await get(f.manager.cookie);assert.equal(dump(),last)
 }finally{await f.close()}
})
