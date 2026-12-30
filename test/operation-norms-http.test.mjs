import test from 'node:test'
import assert from 'node:assert/strict'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {addWorkloadFixture} from './helpers/production-workload-fixture.mjs'
const fields=['ruleset_id','ruleset_revision','ruleset_sha256','department_id','operation_id','unit','precision']
const identity=g=>Object.fromEntries(fields.map(k=>[k,g[k]]))
test('reviewed manual norms scope exact rule and unit, preserve history, reject stale writes and never alter work or finances',{timeout:120000},async()=>{
 const f=await makeStatsFixture()
 try{
  await addWorkloadFixture(f)
  const workload='/production/executions/workload?from=2026-12-28&to=2027-01-03&pace_from='+f.day+'&pace_to='+f.day
  const path='/production/operation-norm'
  const groups=async()=> (await f.expect(200,workload)).departments.flatMap(d=>d.operations)
  const find=(rows,op,version,unit='piece')=>rows.find(g=>g.operation_id===op&&g.ruleset_revision===version&&g.unit===unit)
  let rows=await groups(),cut=find(rows,'cut',1),sew=find(rows,'sew',1)
  assert.equal(cut.norm,null);assert.equal(cut.norm_estimate.status,'not_configured')
  const cutIdentity=identity(cut),sewIdentity=identity(sew)
  const body={identity:cutIdentity,expected_revision:0,enabled:true,setup_milli_minutes:5000,per_unit_milli_minutes:3125,reason:'Manual measured-work guideline'}
  const tables=['jobs','production_execution_plans','production_execution_tasks','production_execution_events','production_demands','production_demand_events','inventory_documents','inventory_positions','invoices','payments','department_calendar_versions','route_rule_versions']
  const dump=()=>JSON.stringify(tables.map(t=>f.db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()))
  const before=dump()
  await f.expect(401,path+'?'+new URLSearchParams(cutIdentity),undefined,null)
  await f.expect(403,path+'?'+new URLSearchParams(cutIdentity),undefined,f.worker.cookie)
  await f.expect(403,path,body,f.worker.cookie)
  await f.expect(404,path,body,f.foreign.cookie)
  await f.expect(409,path,{...body,identity:{...cutIdentity,ruleset_sha256:'a'.repeat(64)}})
  await f.expect(400,path,{...body,identity:{...cutIdentity,department_id:'different'}})
  await f.expect(400,path,{...body,identity:{...cutIdentity,unit:'meter',precision:3}})
  await f.expect(400,path,{...body,per_unit_milli_minutes:0})
  await f.expect(400,path,{...body,setup_milli_minutes:1.5})
  const saved=await f.expect(201,path,body,f.manager.cookie)
  assert.equal(saved.current.revision,1);assert.equal(saved.current.actor_id,f.manager.id)
  await f.expect(409,path,body,f.manager.cookie)
  rows=await groups();cut=find(rows,'cut',1)
  assert.equal(cut.remaining_minor,8);assert.equal(cut.norm_estimate.status,'complete');assert.equal(cut.norm_estimate.required_milli_minutes,30000)
  assert.equal(cut.pace.median_seconds_per_unit,150,'manual norm does not replace actual measured pace')
  assert.equal(find(rows,'cut',2).norm,null)
  assert.equal(find(rows,'sew',1,'kg').norm,null)
  await f.expect(201,path,{...body,identity:sewIdentity},f.manager.cookie)
  rows=await groups();sew=find(rows,'sew',1)
  assert.equal(sew.norm_estimate.status,'partial');assert.equal(sew.norm_estimate.required_milli_minutes,null)
  assert(sew.norm_estimate.started_tasks>0);assert(sew.norm_estimate.unstarted_tasks>0)
  assert(sew.norm_estimate.started_variable_milli_minutes>0)
  assert.equal((await f.expect(200,workload)).departments[0].calendar.minutes,1920)
  await f.expect(201,path,{identity:cutIdentity,enabled:false,expected_revision:1,reason:'Withdraw guideline'},f.manager.cookie)
  rows=await groups();cut=find(rows,'cut',1);assert.equal(cut.norm_estimate.status,'disabled');assert.equal(cut.norm_estimate.required_milli_minutes,null)
  const history=await f.expect(200,path+'?'+new URLSearchParams(cutIdentity),undefined,f.manager.cookie)
  assert.deepEqual(history.history.map(n=>[n.revision,n.enabled]),[[2,0],[1,1]])
  assert.throws(()=>f.db.prepare('UPDATE operation_planning_norm_versions SET reason=?').run('Changed'),/immutable/)
  await f.expect(201,path,{...body,expected_revision:2,setup_milli_minutes:0,reason:'New guideline'},f.manager.cookie)
  assert.equal(find(await groups(),'cut',1).norm_estimate.required_milli_minutes,25000)
  const registry=await f.expect(200,'/production/operation-norms?page=1',undefined,f.manager.cookie)
  assert.equal(registry.rows.length,2);assert(registry.rows.every(x=>x.available));assert(registry.rows.some(x=>x.norm.revision===3))
  await f.expect(403,'/production/operation-norms?page=1',undefined,f.worker.cookie)
  assert.deepEqual((await f.expect(200,'/production/operation-norms?page=1',undefined,f.foreign.cookie)).rows,[])
  await f.expect(400,'/production/operation-norms?page=0')
  assert.equal(dump(),before)
  f.db.prepare('UPDATE inventory_variants SET archived=1 WHERE id=?').run(f.variant.id)
  rows=await groups();cut=find(rows,'cut',1)
  assert.equal(cut.norm_estimate.required_milli_minutes,null);assert.equal(cut.norm_estimate.excluded_tasks,1)
  assert.equal(cut.norm_estimate.unstarted_milli_minutes,null)
 }finally{await f.close()}
})
