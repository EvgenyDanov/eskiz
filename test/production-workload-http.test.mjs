import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {addWorkloadFixture} from './helpers/production-workload-fixture.mjs'
test('read-only workload uses exact queue states, opening calendar and matching measured pace without delivery promises',{timeout:120000},async()=>{
 const f=await makeStatsFixture()
 try{
  const {current,blocked}=await addWorkloadFixture(f)
  const path='/production/executions/workload?from=2026-12-28&to=2027-01-03&pace_from='+f.day+'&pace_to='+f.day
  const tables=['jobs','production_execution_plans','production_execution_tasks','production_execution_events','production_demands','production_demand_events','inventory_documents','inventory_positions','invoices','payments','department_calendar_versions']
  const dump=()=>JSON.stringify(tables.map(t=>f.db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()))
  const before=dump()
  await f.expect(401,path,undefined,null);await f.expect(403,path,undefined,f.worker.cookie)
  const foreign=await f.expect(200,path,undefined,f.foreign.cookie);assert.deepEqual(foreign.departments,[]);assert.deepEqual(foreign.unreleased,[])
  const response=await f.req(path,undefined,f.manager.cookie);assert.equal(response.status,200,JSON.stringify(response.body))
  assert.equal(response.headers.get('cache-control'),'private, no-store');const r=response.body
  assert.equal(r.mode,'current_released_queue');assert.equal(r.departments.length,1);const dept=r.departments[0]
  assert.equal(dept.name,'Швейный цех');assert.equal(dept.calendar.status,'current');assert.equal(dept.calendar.minutes,1920)
  assert.equal(r.unreleased.find(x=>x.source==='manufactured').n,1)
  const cut=dept.operations.find(x=>x.operation_id==='cut'&&x.unit==='piece'&&x.ruleset_revision===1)
  assert.equal(cut.remaining_minor,8);assert.equal(cut.task_counts.ready,1)
  assert.equal(cut.tasks[0].demand_uid,current.d.uid);assert.equal(cut.tasks[0].dependency_minor,8)
  assert.equal(cut.pace.median_seconds_per_unit,150);assert.equal(cut.pace.eligible_sessions,5)
  const second=dept.operations.find(x=>x.operation_id==='cut'&&x.ruleset_revision===2)
  assert.equal(second.pace.insufficient,true);assert.equal(second.pace.median_seconds_per_unit,null)
  const waiting=dept.operations.find(x=>x.operation_id==='sew'&&x.ruleset_revision===2)
  assert.equal(waiting.tasks.find(t=>t.demand_uid===blocked.d.uid).state,'blocked')
  assert.equal(waiting.tasks.find(t=>t.demand_uid===blocked.d.uid).dependency_minor,0)
  assert(r.task_counts.running>0);assert(r.task_counts.unassigned>0)
  assert.equal(Object.values(r.task_counts).reduce((a,b)=>a+b,0),r.task_count)
  assert(!JSON.stringify(r).includes('Private employee'));assert(!JSON.stringify(r).includes('release_note'));assert(!JSON.stringify(r).includes('due_date'))
  assert(!JSON.stringify(r).includes('forecast'));assert.equal(dump(),before)
  await f.expect(400,'/production/executions/workload?from=not-date')
  await f.expect(400,'/production/executions/workload?from=2026-12-28&to=2027-04-03')
  await f.expect(400,'/production/executions/workload?extra=1')
  const noPace=await f.expect(200,path.replaceAll(f.day,f.yesterday));assert.equal(noPace.task_count,r.task_count)
  assert(noPace.departments.every(d=>d.operations.every(o=>o.pace===null)))
  f.db.prepare("UPDATE settings SET value='Europe/Zurich' WHERE key='timezone'").run()
  let changed=await f.expect(200,path);assert.equal(changed.departments[0].calendar.status,'timezone_changed');assert.equal(changed.departments[0].calendar.minutes,null)
  f.db.prepare('UPDATE inventory_variants SET archived=1 WHERE id=?').run(f.variant.id)
  changed=await f.expect(200,path);assert(changed.task_counts.held>0)
  assert(changed.departments[0].operations.find(x=>x.operation_id==='cut'&&x.unit==='piece'&&x.ruleset_revision===1).tasks.every(x=>x.state==='held'&&x.dependency_minor===null))
  // Synthetic impossible overreport remains visible as an integrity review, not a completed route.
  const impossible=current.e.tasks.find(t=>t.operation_id==='cut')
  f.write(impossible,'finish','20:04:00',f.worker,99)
  changed=await f.expect(200,path)
  assert(changed.unavailable_plans.some(p=>p.demand_uid===current.d.uid))
  assert(!changed.departments.flatMap(d=>d.operations).flatMap(o=>o.tasks).some(t=>t.demand_uid===current.d.uid))
  assert.equal(changed.pace_period.status,'unavailable')
 }finally{await f.close()}
})
test('attached specification remains unverified even when a session has started',{timeout:120000},async()=>{
 const f=await makeStatsFixture()
 try{
  const job=Number(f.db.prepare("INSERT INTO jobs(job_number,title,status,stage,line_sizes) VALUES('WORKLOAD-SPEC','Fixture','active','production',?)").run(JSON.stringify([{description:'Shirt',sku:'PRIVATE-STATS-SKU',sizes:{M:5}}])).lastInsertRowid)
  const d=(await f.expect(201,'/production-demands/job/'+job,{request_id:randomUUID(),variant_id:f.variant.id,quantity_minor:5,source:'manufactured',purpose:'Fixture'})).demand
  const sp='/order-workspace/job/'+job+'/spec-revisions',list=await f.expect(200,sp)
  const rev=(await f.expect(200,sp,{base_id:null,source_hash:list.source_hash,request_id:randomUUID()})).revision
  await f.expect(200,sp+'/'+rev.id+'/events',{action:'submit',expected_status:'draft',hash:rev.hash,request_id:randomUUID()})
  await f.expect(200,sp+'/'+rev.id+'/events',{action:'approve',expected_status:'submitted',hash:rev.hash,request_id:randomUUID(),source:'email',client_name:'Client',client_at:new Date().toISOString(),evidence:'Approved'})
  const path='/production-demands/'+d.uid+'/execution',inputs={ruleset_revision:1,facts:{},spec_revision_id:rev.id,position_index:0}
  const review=await f.expect(200,path+'/preview',inputs),exec=(await f.expect(201,path,{...inputs,review_sha256:review.review_sha256,verified_release:true,release_note:'Approved',request_id:randomUUID()})).execution
  const task=exec.tasks.find(x=>x.operation_id==='cut');f.write(task,'assign','20:00:00');f.write(task,'start','20:01:00')
  f.db.prepare("INSERT INTO art_assets(job_id,role,filename,original_name,mime,size,sha256,created_by) VALUES(?,?,?,?,?,?,?,?)").run(job,'source','fixture-not-on-disk.png','Private source.png','image/png',100,'a'.repeat(64),'Employee')
  const report=await f.expect(200,'/production/executions/workload')
  const row=report.departments.flatMap(x=>x.operations).flatMap(x=>x.tasks).find(t=>t.demand_uid===d.uid&&t.running)
  assert.equal(row.state,'unverified');assert.equal(row.dependency_minor,null)
  assert(!JSON.stringify(report).includes('fixture-not-on-disk'))
 }finally{await f.close()}
})
