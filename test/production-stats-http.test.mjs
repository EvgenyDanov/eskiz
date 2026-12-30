import test from 'node:test'
import assert from 'node:assert/strict'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
test('read-only statistical report preserves units, overlapping and partial work, current status, privacy and tenant roles',{timeout:120000},async()=>{
 const f=await makeStatsFixture()
 try{
  const path='/production/executions/stats?from='+f.day+'&to='+f.day
  const tables=['jobs','production_execution_plans','production_execution_tasks','production_execution_events','production_demands','production_demand_events','inventory_documents','inventory_positions','invoices','payments']
  const dump=()=>JSON.stringify(tables.map(t=>f.db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()))
  const before=dump()
  await f.expect(401,path,undefined,null);await f.expect(403,path,undefined,f.worker.cookie)
  const foreign=await f.expect(200,path,undefined,f.foreign.cookie);assert.deepEqual(foreign.rows,[])
  const ra=await f.req(path,undefined,f.manager.cookie);assert.equal(ra.status,200,JSON.stringify(ra.body));assert.equal(ra.headers.get('cache-control'),'private, no-store')
  const r=ra.body
  assert.equal(r.period.timezone,'UTC');assert.equal(r.selected_sessions,6);assert.equal(r.plan_count,2);assert.equal(r.rows.length,3)
  assert(!JSON.stringify(r).includes('Private'));assert(!JSON.stringify(r).includes('actor_id'))
  const cut=r.rows.find(x=>x.operation_id==='cut'&&x.unit==='piece')
  assert.deepEqual([cut.status,cut.closed,cut.reported_minor,cut.partial_reports,cut.completed_reports,cut.overlapping_closed,cut.duration_sample,cut.total_session_seconds,cut.median_session_seconds],['not_held',2,5,1,1,1,1,600,600])
  const sew=r.rows.find(x=>x.operation_id==='sew')
  assert.deepEqual([sew.closed,sew.pause,sew.manager_stops,sew.reported_minor,sew.zero_time,sew.open,sew.overlapping_closed,sew.overlapping_open,sew.duration_sample,sew.median_session_seconds],[2,1,1,1,1,1,1,1,0,null])
  const kg=r.rows.find(x=>x.unit==='kg');assert.deepEqual([kg.status,kg.precision,kg.reported_minor,kg.overlapping_closed,kg.duration_sample],['cancelled',3,3000,1,0])
  assert.equal(dump(),before)
  assert.equal((await f.expect(200,'/production/executions/stats?from='+f.yesterday+'&to='+f.today)).selected_sessions,0)
  await f.expect(400,'/production/executions/stats?from=2026-02-31&to='+f.today)
  await f.expect(400,'/production/executions/stats?from=2000-01-01&to='+f.today)
  await f.expect(400,'/production/executions/stats?from='+f.day+'&to='+f.day+'&extra=1')
  // An archived SKU causes the source to be held; history remains visible in a separate group.
  f.db.prepare('UPDATE inventory_variants SET archived=1 WHERE id=?').run(f.variant.id)
  assert.equal((await f.expect(200,path)).rows.find(x=>x.unit==='piece').status,'held')
 }finally{await f.close()}
})

test('job history with attached files is visibly unverified, and older open sessions are not counted as current period starts',{timeout:120000},async()=>{
 const f=await makeStatsFixture()
 try{
  const {randomUUID}=await import('node:crypto')
  const job=Number(f.db.prepare("INSERT INTO jobs(job_number,title,status,stage,line_sizes) VALUES('J-STATS','Fixture','active','production',?)").run(JSON.stringify([{description:'Shirt',sku:'PRIVATE-STATS-SKU',sizes:{M:5}}])).lastInsertRowid)
  const d=(await f.expect(201,'/production-demands/job/'+job,{request_id:randomUUID(),variant_id:f.variant.id,quantity_minor:5,source:'manufactured',purpose:'Fixture'})).demand
  const sp='/order-workspace/job/'+job+'/spec-revisions',list=await f.expect(200,sp)
  const rev=(await f.expect(200,sp,{base_id:null,source_hash:list.source_hash,request_id:randomUUID()})).revision
  await f.expect(200,sp+'/'+rev.id+'/events',{action:'submit',expected_status:'draft',hash:rev.hash,request_id:randomUUID()})
  await f.expect(200,sp+'/'+rev.id+'/events',{action:'approve',expected_status:'submitted',hash:rev.hash,request_id:randomUUID(),source:'email',client_name:'Client',client_at:new Date().toISOString(),evidence:'Approved'})
  const path='/production-demands/'+d.uid+'/execution',inputs={ruleset_revision:1,facts:{},spec_revision_id:rev.id,position_index:0}
  const preview=await f.expect(200,path+'/preview',inputs)
  const exec=(await f.expect(201,path,{...inputs,review_sha256:preview.review_sha256,verified_release:true,release_note:'Approved',request_id:randomUUID()})).execution
  const t=exec.tasks.find(x=>x.operation_id==='cut'),older=exec.tasks.find(x=>x.operation_id==='sew')
  const event=f.db.prepare('INSERT INTO production_execution_events(task_id,action,assignee_id,reported_minor,actor_id,actor,created_at,request_id,request_hash) VALUES(?,?,?,?,?,?,?,?,?)')
  const prior=new Date(Date.parse(f.day+'T00:00:00Z')-86400000).toISOString().slice(0,10)
  const record=(task,action,date,reported=0)=>event.run(task.task_id,action,action==='assign'?f.worker.id:null,reported,f.worker.id,'Employee',date,randomUUID(),'0'.repeat(64))
  record(t,'assign',f.day+' 07:00:00');record(t,'start',f.day+' 08:00:00');record(t,'finish',f.day+' 08:30:00',5)
  record(older,'assign',prior+' 08:00:00');record(older,'start',prior+' 09:00:00')
  const stats='/production/executions/stats?from='+f.day+'&to='+f.day
  let r=await f.expect(200,stats)
  assert.equal(r.selected_sessions,7);assert.equal(r.rows.reduce((a,x)=>a+x.open,0),1,'older open session is not counted as started in period')
  assert.equal(r.rows.find(x=>x.unit==='piece'&&x.operation_id==='cut').overlapping_closed,3,'older open session excludes overlapping closed measurements')
  // An attachment implies that exact current approval may require checking source bytes.
  // The missing synthetic file is never read by the statistics service.
  f.db.prepare("INSERT INTO art_assets(job_id,role,filename,original_name,mime,size,sha256,created_by) VALUES(?,?,?,?,?,?,?,?)").run(job,'source','fixture-not-on-disk.png','Private source.png','image/png',100,'a'.repeat(64),'Employee')
  r=await f.expect(200,stats)
  const unverified=r.rows.find(x=>x.status==='unverified')
  assert.equal(unverified.reported_minor,5);assert.equal(unverified.overlapping_closed,1)
  assert(!JSON.stringify(r).includes('fixture-not-on-disk'))
  assert((await f.expect(200,path)).held_reason,'actual route still checks attached files')
 }finally{await f.close()}
})

test('indicative pace is suppressed until five eligible sessions and three routes; exact rule and unit cohorts never pool',{timeout:120000},async()=>{
 const {addPaceEvidence}=await import('./helpers/production-stats-fixture.mjs')
 const f=await makeStatsFixture()
 try{
  const path='/production/executions/stats?from='+f.day+'&to='+f.day
  let r=await f.expect(200,path),cut=r.rows.find(x=>x.operation_id==='cut'&&x.unit==='piece')
  assert.equal(cut.pace.eligible_sessions,1);assert.equal(cut.pace.released_routes,1);assert.equal(cut.pace.insufficient,true)
  assert.equal(cut.pace.median_seconds_per_unit,null)
  assert.equal(cut.pace.excluded.overlap,1)
  await addPaceEvidence(f)
  const before=JSON.stringify(f.db.prepare('SELECT * FROM production_execution_events ORDER BY id').all())
  r=await f.expect(200,path)
  cut=r.rows.find(x=>x.operation_id==='cut'&&x.unit==='piece'&&x.ruleset_revision===1)
  assert.equal(cut.pace.eligible_sessions,5);assert.equal(cut.pace.distinct_tasks,3);assert.equal(cut.pace.released_routes,3)
  assert.equal(cut.pace.insufficient,false);assert.equal(cut.pace.median_seconds_per_unit,150);assert.equal(cut.pace.q25_seconds_per_unit,120);assert.equal(cut.pace.q75_seconds_per_unit,200)
  assert.deepEqual(cut.pace.excluded,{open:0,output_free:1,invalid:1,zero:1,overlap:1,actor_mismatch:1,unattributed_pause:1})
  assert.equal(cut.pace.eligible_sessions+Object.values(cut.pace.excluded).reduce((a,b)=>a+b,0),cut.closed+cut.open)
  const v2=r.rows.find(x=>x.operation_id==='cut'&&x.unit==='piece'&&x.ruleset_revision===2)
  assert.equal(v2.pace.eligible_sessions,1);assert.equal(v2.pace.median_seconds_per_unit,null)
  assert.notEqual(cut.ruleset_sha256,v2.ruleset_sha256)
  const kg=r.rows.find(x=>x.operation_id==='cut'&&x.unit==='kg'&&x.status==='not_held')
  assert.equal(kg.precision,3);assert.equal(kg.pace.eligible_sessions,1);assert.equal(kg.pace.median_seconds_per_unit,null)
  assert.equal(JSON.stringify(f.db.prepare('SELECT * FROM production_execution_events ORDER BY id').all()),before)
  assert(!JSON.stringify(r).includes('Private employee'));assert(!JSON.stringify(r).includes('actor_id'))
  await f.expect(403,path,undefined,f.worker.cookie);assert.deepEqual((await f.expect(200,path,undefined,f.foreign.cookie)).rows,[])
 }finally{await f.close()}
})
