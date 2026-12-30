import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
test('manager advisory task windows are immutable and separate from actual route execution, visible only to assigned staff',{timeout:120000},async()=>{
 const f=await makeStatsFixture()
 try{
  const fresh=await f.release(f.variant.id,5),path='/production-demands/'+fresh.d.uid+'/execution',task=fresh.e.tasks.find(t=>t.operation_id==='cut'),other=fresh.e.tasks.find(t=>t.operation_id==='sew')
  const schedule=path+'/tasks/'+task.task_id+'/schedule',setZone=value=>f.db.prepare("INSERT INTO settings(key,value) VALUES('timezone',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(value)
  const base={action:'set',expected_revision:0,local_start:'2026-12-28T08:30',local_end:'2026-12-28T12:00',timezone:'Europe/Zurich',reason:'Manager confidential reason',request_id:randomUUID()}
  await f.expect(401,schedule,undefined,null);await f.expect(403,schedule,base,f.worker.cookie);await f.expect(403,schedule,undefined,f.worker.cookie);await f.expect(404,schedule,base,f.foreign.cookie)
  setZone('');assert.equal((await f.expect(409,schedule,base)).code,'task_schedule_timezone')
  setZone('Europe/Zurich')
  for(const d of ['2026-03-29T02:30','2026-10-25T02:30'])assert.equal((await f.expect(400,schedule,{...base,local_start:d,local_end:d.slice(0,10)+'T04:00',request_id:randomUUID()})).code,'task_schedule_dst')
  await f.expect(400,schedule,{...base,local_end:base.local_start,request_id:randomUUID()})
  await f.expect(400,schedule,{...base,local_end:'2029-01-01T10:00',request_id:randomUUID()})
  const tables=['jobs','production_execution_plans','production_execution_tasks','production_execution_events','production_demands','production_demand_events','inventory_documents','inventory_positions','invoices','payments','department_calendar_versions','operation_planning_norm_versions']
  const dump=()=>JSON.stringify(tables.map(t=>f.db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()))
  const before=dump(),saved=await f.expect(201,schedule,base,f.manager.cookie)
  const current=saved.execution.tasks.find(t=>t.task_id===task.task_id)
  assert.equal(current.schedule_revision,1);assert.equal(current.revision,0)
  assert.deepEqual(current.planned_window,{local_start:base.local_start,local_end:base.local_end,timezone:'Europe/Zurich',planned_start_utc:'2026-12-28T07:30:00.000Z',planned_end_utc:'2026-12-28T11:00:00.000Z'})
  assert.equal(saved.execution.schedule_timezone,'Europe/Zurich')
  assert.equal(saved.execution.held_reason,null)
  assert.equal((await f.expect(200,schedule,base,f.manager.cookie)).replayed,true)
  await f.expect(409,schedule,{...base,reason:'Different'},f.manager.cookie)
  await f.expect(409,schedule,{...base,request_id:randomUUID()},f.manager.cookie)
  assert.throws(()=>f.db.prepare("UPDATE production_task_planning_events SET reason='Tampered'").run(),/immutable/)
  assert.equal(dump(),before)
  // The actual assignment and start do not depend on planned window, nor vice versa.
  let a=(await f.expect(201,path+'/tasks/'+task.task_id,{request_id:randomUUID(),action:'assign',assigned_id:f.worker.id,revision:0},f.manager.cookie)).execution.tasks.find(t=>t.task_id===task.task_id)
  let own=(await f.expect(200,path,undefined,f.worker.cookie)).tasks[0]
  assert.equal(own.planned_window.planned_start_utc,'2026-12-28T07:30:00.000Z')
  assert(!Object.hasOwn(own,'schedule_revision'));assert(!JSON.stringify(own).includes(base.reason))
  const queue=await f.expect(200,'/production/executions/mine',undefined,f.worker.cookie)
  assert.deepEqual(queue.rows.find(r=>r.uid===fresh.d.uid).tasks[0].planned_window,own.planned_window)
  await f.expect(404,path,undefined,f.other.cookie)
  const live=(await f.expect(201,path+'/tasks/'+task.task_id,{request_id:randomUUID(),action:'start',revision:a.revision},f.worker.cookie)).execution.tasks[0]
  assert.equal(live.running,true);assert(live.started_at)
  const workload=await f.expect(200,'/production/executions/workload')
  const row=workload.departments.flatMap(d=>d.operations).flatMap(g=>g.tasks).find(t=>t.task_id===task.task_id)
  assert.equal(row.actual_started_at,live.started_at);assert.deepEqual(row.planned_window,own.planned_window)
  setZone('Europe/Moscow')
  const historical=(await f.expect(200,path)).tasks.find(t=>t.task_id===task.task_id)
  assert.equal(historical.planned_window.timezone,'Europe/Zurich')
  await f.expect(409,schedule,{...base,expected_revision:1,request_id:randomUUID()})
  const corrected={...base,expected_revision:1,timezone:'Europe/Moscow',reason:'Corrected timezone',request_id:randomUUID()}
  const newWindow=(await f.expect(201,schedule,corrected,f.manager.cookie)).execution.tasks.find(t=>t.task_id===task.task_id)
  assert.equal(newWindow.revision,live.revision);assert.equal(newWindow.running,true)
  assert.equal(newWindow.planned_window.planned_start_utc,'2026-12-28T05:30:00.000Z')
  const clear={action:'clear',expected_revision:2,reason:'Withdraw tentative plan',request_id:randomUUID()}
  const cleared=(await f.expect(201,schedule,clear,f.manager.cookie)).execution.tasks.find(t=>t.task_id===task.task_id)
  assert.equal(cleared.planned_window,null);assert.equal(cleared.schedule_revision,3);assert.equal(cleared.revision,live.revision)
  const history=await f.expect(200,schedule,undefined,f.manager.cookie)
  assert.deepEqual(history.history.map(r=>[r.revision,r.action]),[[3,'clear'],[2,'set'],[1,'set']])
  assert.equal(history.history[2].timezone,'Europe/Zurich')
  assert.equal((await f.expect(201,path+'/tasks/'+task.task_id,{request_id:randomUUID(),action:'finish',quantity_minor:5,revision:live.revision},f.worker.cookie)).execution.tasks[0].readiness.status,'complete')
  await f.expect(409,schedule,{...corrected,expected_revision:3,request_id:randomUUID()})
  const final=(await f.expect(200,path,undefined,f.worker.cookie)).tasks[0];assert(final.actual_last_report_at);assert.equal(final.planned_window,null)
  // Separate operation can be given its own window, without imposing dependency or calendar authorization.
  const second=path+'/tasks/'+other.task_id+'/schedule'
  await f.expect(201,second,{...corrected,expected_revision:0,request_id:randomUUID()},f.manager.cookie)
  await f.expect(201,'/production-demands/'+fresh.d.uid+'/cancel',{request_id:randomUUID(),revision:1,reason:'Cancelled fixture'})
  await f.expect(409,second,{...corrected,expected_revision:1,request_id:randomUUID()},f.manager.cookie)
 }finally{await f.close()}
})
