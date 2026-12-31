import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
test('physical resource registry scoped to manager and tenant, exact identity and immutable archive; no production writes',{timeout:120000},async()=>{
 const f=await makeStatsFixture()
 try{
  const D='/production/departments',dept=(await f.expect(201,D,{code:'resource-test',name:'Resource test',route_department_id:'fixture-resource'})).department,other=(await f.expect(201,D,{code:'other-resource',name:'Other resource'})).department
  const P=D+'/'+dept.code+'/resources',O=D+'/'+other.code+'/resources'
  const body={action:'create',code:'press-1',kind:'equipment',name:'Press A',reason:'Fixture real press',expected_revision:0,department_revision:dept.revision,request_id:randomUUID()}
  const tables=['jobs','production_execution_plans','production_execution_tasks','production_execution_events','production_demands','production_demand_events','inventory_documents','inventory_positions','invoices','payments','department_calendar_versions','operation_planning_norm_versions','production_task_planning_events','route_rule_versions']
  const dump=()=>JSON.stringify(tables.map(t=>f.db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()))
  const before=dump()
  await f.expect(401,P,undefined,null);await f.expect(403,P,undefined,f.worker.cookie);await f.expect(403,P,body,f.worker.cookie);await f.expect(404,P,undefined,f.foreign.cookie);await f.expect(404,P,body,f.foreign.cookie)
  assert.deepEqual((await f.expect(200,P)).resources,[])
  await f.expect(400,P,{...body,code:'Bad'});await f.expect(400,P,{...body,kind:'person'});await f.expect(400,P,{...body,quantity:3});await f.expect(400,P,{...body,reason:''});await f.expect(400,P,{...body,name:'Bad\nname'})
  const [a,b]=await Promise.all([f.req(P,body,f.manager.cookie),f.req(P,body,f.manager.cookie)])
  assert.deepEqual([a.status,b.status].sort(),[200,201]);assert.equal(a.body.resource.code,'press-1');assert.equal(a.body.resource.kind,'equipment');assert.equal(a.body.resource.actor_id,f.manager.id);assert.equal(a.body.applied_revision,1);assert.notEqual(a.body.replayed,b.body.replayed)
  await f.expect(409,P,{...body,name:'Changed same request'});await f.expect(409,O,{...body,request_id:randomUUID(),department_revision:other.revision});await f.expect(404,O+'/press-1')
  const listRes=await f.req(P,undefined,f.manager.cookie);assert.equal(listRes.headers.get('cache-control'),'private, no-store');assert.equal(listRes.body.resources.length,1)
  assert.equal((await f.expect(200,D)).departments.find(x=>x.code===dept.code).can_archive,false)
  const changeDept=async(status,code,body)=>{const r=await fetch(f.server.base+'/api'+D+'/'+code,{method:'PUT',headers:{Cookie:f.manager.cookie,'Content-Type':'application/json'},body:JSON.stringify(body)});assert.equal(r.status,status,await r.clone().text());return r.json()}
  assert.equal((await changeDept(409,dept.code,{revision:1,archived:true})).code,'department_resources_active')
  await f.expect(403,P+'/press-1',undefined,f.worker.cookie)
  const rename={action:'rename',code:'press-1',name:'Press A renamed',reason:'Better sign',expected_revision:1,department_revision:1,request_id:randomUUID()}
  await f.expect(400,P,{...rename,kind:'workplace'});await f.expect(400,P,{...rename,department:'other-resource'})
  await f.expect(201,P,rename,f.manager.cookie);await f.expect(409,P,{...rename,request_id:randomUUID()})
  const history=await f.expect(200,P+'/press-1?revision=1');assert.equal(history.resource.name,rename.name);assert.equal(history.historical.name,body.name);assert.deepEqual(history.history.map(x=>x.revision),[2,1]);assert.equal(history.history[0].reason,rename.reason)
  await f.expect(400,P+'/press-1?revision=bad');await f.expect(400,P+'/press-1?extra=1');await f.expect(404,P+'/press-1?revision=3')
  // Exact same code in another tenant is independent, not a way to see the first tenant's data.
  await f.expect(201,D,{code:dept.code,name:'Foreign work center'},f.foreign.cookie)
  assert.deepEqual((await f.expect(200,P,undefined,f.foreign.cookie)).resources,[])
  await f.expect(201,P,{...body,name:'Foreign machine'},f.foreign.cookie)
  assert.equal((await f.expect(200,P+'/press-1',undefined,f.foreign.cookie)).resource.name,'Foreign machine')
  assert.equal((await f.expect(200,P+'/press-1')).resource.name,rename.name)
  const archive={action:'archive',code:'press-1',reason:'Remove physical press',expected_revision:2,department_revision:1,request_id:randomUUID()}
  await f.expect(201,P,archive);assert.equal((await f.expect(200,P,archive)).applied_revision,3)
  await f.expect(409,P,{...rename,expected_revision:3,request_id:randomUUID()});await f.expect(409,P,{...body,request_id:randomUUID()})
  assert.equal((await f.expect(200,D)).departments.find(x=>x.code===dept.code).can_archive,true)
  await changeDept(200,dept.code,{revision:1,archived:true})
  const archived=await f.expect(200,P);assert.equal(archived.can_create,false);assert.equal(archived.resources[0].archived,1);assert.equal(archived.department.archived,1)
  await f.expect(409,P,{...body,code:'press-2',department_revision:2,request_id:randomUUID()})
  assert.equal((await f.expect(200,P+'/press-1?revision=1')).historical.name,body.name)
  await f.restart();assert.equal((await f.expect(200,P+'/press-1')).history.length,3)
  assert.equal(dump(),before)
 }finally{await f.close()}
})
