import test from 'node:test'
import assert from 'node:assert/strict'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {addWorkloadFixture} from './helpers/production-workload-fixture.mjs'
import {addWindowReviewFixture} from './helpers/workload-review-fixture.mjs'
test('window review checks exact norm and calendar without reserving or claiming deadline',{timeout:120000},async()=>{
 const f=await makeStatsFixture()
 try{
  const fixture=await addWorkloadFixture(f),w=await addWindowReviewFixture(f,fixture)
  const tables=['jobs','production_execution_plans','production_execution_tasks','production_execution_events','production_demands','production_demand_events','inventory_documents','inventory_positions','invoices','payments','department_calendar_versions','operation_planning_norm_versions','production_task_planning_events']
  const dump=()=>JSON.stringify(tables.map(t=>f.db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()))
  const before=dump()
  await f.expect(401,w.path,undefined,null);await f.expect(403,w.path,undefined,f.worker.cookie)
  const foreign=await f.expect(200,w.path,undefined,f.foreign.cookie);assert.deepEqual(foreign.departments,[])
  const report=await f.expect(200,w.path,undefined,f.manager.cookie),department=report.departments[0]
  const row=(d,id)=>d.operations.flatMap(g=>g.tasks).find(t=>t.task_id===id).window_review
  assert.deepEqual(row(department,w.cut),{opening_milli_minutes:20000,required_milli_minutes:30000,norm_revision:1,dependency_wait:false,status:'short_if_serial'})
  assert.equal(row(department,w.sew).status,'closed');assert.equal(row(department,w.sew).opening_milli_minutes,0);assert.equal(row(department,w.sew).dependency_wait,true)
  assert.equal(row(department,w.elapsed).status,'elapsed');assert.equal(row(department,w.elapsed).opening_milli_minutes,null)
  assert.equal(department.window_review.counts.short_if_serial,1);assert.equal(department.window_review.counts.closed,1);assert.equal(department.window_review.counts.elapsed,1)
  assert.equal(Object.values(department.window_review.counts).reduce((a,b)=>a+b,0),report.task_count)
  assert(department.window_review.dependency_wait>0)
  assert.equal(department.window_review.full_window_overlap_tasks,1)
  assert.equal(department.operations.flatMap(g=>g.tasks).find(t=>t.task_id===w.sew).full_window_overlaps,1)
  assert.equal(row(department,w.prerequisite).status,'unknown_norm')
  assert.equal(dump(),before)
  await w.set(fixture.current,'cut',w.day,'08:00','09:00',1)
  let refreshed=(await f.expect(200,w.path)).departments[0]
  assert.deepEqual(row(refreshed,w.cut),{opening_milli_minutes:60000,required_milli_minutes:30000,norm_revision:1,dependency_wait:false,status:'fits_if_serial'})
  await f.expect(201,'/production/operation-norm',{identity:w.identity,enabled:false,expected_revision:1,reason:'Withdraw fixture norm'})
  refreshed=(await f.expect(200,w.path)).departments[0]
  assert.equal(row(refreshed,w.cut).status,'unknown_norm');assert.equal(row(refreshed,w.cut).required_milli_minutes,null)
  f.db.prepare("UPDATE settings SET value='Europe/Zurich' WHERE key='timezone'").run()
  refreshed=(await f.expect(200,w.path)).departments[0]
  assert.equal(row(refreshed,w.cut).status,'unknown_timezone');assert.equal(row(refreshed,w.cut).opening_milli_minutes,null)
  assert.equal(row(refreshed,w.elapsed).status,'elapsed')
 }finally{await f.close()}
})
