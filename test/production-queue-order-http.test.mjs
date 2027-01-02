import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'

test('own work canonical current/held/unknown routes precede completed history before pagination, retain exact scope',{timeout:120000},async()=>{
 const f=await makeStatsFixture({ESKIZ_CUSTOM_ACCESS_PILOT:'1'})
 try{
  await f.expect(201,'/production/departments',{code:'CUT',name:'Раскрой',route_department_id:'cutting'})
  const role=(await f.expect(201,'/custom-access/roles',{name:'Раскройщик',grants:[{id:'production.tasks.work',scope:'own'}]})).role,password='Synthetic-Queue-Order-Password-27'
  const account=async(n)=>{const email=n+'@example.test',a=(await f.expect(201,'/custom-access/accounts',{name:n,email,password,role_id:role.id,department_codes:['CUT']})).account
   const response=await fetch(f.server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password})});assert.equal(response.status,200)
   return {...a,cookie:response.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ')}
  }
  const worker=await account('queue-worker'),other=await account('queue-other')
  await f.expect(201,'/production/route-rules',{expected_revision:1,request_id:randomUUID(),reason:'Test',operations:[{id:'cut',title:'Раскрой бланка',department_id:'cutting',quantity:'line',requires:[]}]})
  const base='/custom-workspace/my-tasks'
  const create=async(actor=worker,reported=null,qty=2)=>{
   const {d,e}=await f.release(f.variant.id,qty,2),task=e.tasks[0],path=base+'/'+d.uid+'/'+task.task_id
   await f.expect(201,'/production-demands/'+d.uid+'/execution/tasks/'+task.task_id,{action:'assign',assigned_id:actor.id,revision:0,request_id:randomUUID()},f.manager.cookie)
   if(reported!==null){
    const detail=await f.expect(200,base+'/'+d.uid,undefined,actor.cookie)
    const start=await f.expect(201,path,{action:'start',request_id:randomUUID(),revision:detail.tasks[0].revision},actor.cookie)
    await f.expect(201,path,{action:'finish',request_id:randomUUID(),revision:start.execution.tasks[0].revision,quantity_minor:reported},actor.cookie)
   }
   return {d,task,path}
  }
  const partial=await create(worker,1,2),held=await create()
  await f.expect(201,'/production-demands/'+held.d.uid+'/cancel',{request_id:randomUUID(),revision:1,reason:'Synthetic held control'},f.manager.cookie)
  const completed=[]
  for(let n=0;n<26;n++)completed.push(await create(worker,2,2))
  const corrupt=await create(worker,2,2),malformed=await create(worker,2,2),foreign=await create(other,1,2)
  const before=await f.expect(200,base+'?page=1',undefined,worker.cookie)
  assert.deepEqual(before.rows.slice(0,2).map(r=>r.uid),[held.d.uid,partial.d.uid])
  assert(before.rows.slice(2).every(r=>r.tasks[0].state==='complete'))
  // Corruption is a synthetic negative control on the disposable database only.
  // Immutable plan trigger prevents these changes in the normal application.
  f.db.exec('DROP TRIGGER production_execution_plan_no_update')
  f.db.prepare("UPDATE production_execution_plans SET plan=json_set(plan,'$.nodes[0].title','tampered') WHERE demand_id=?").run(corrupt.d.id)
  f.db.prepare("UPDATE production_execution_plans SET plan='{}' WHERE demand_id=?").run(malformed.d.id)
  const t0=Date.now(),first=await f.expect(200,base+'?page=1',undefined,worker.cookie),elapsed=Date.now()-t0
  assert.equal(first.rows.length,25);assert.equal(first.truncated,true)
  const expected=[malformed.d.uid,corrupt.d.uid,held.d.uid,partial.d.uid]
  assert.deepEqual(first.rows.slice(0,4).map(r=>r.uid),expected)
  assert(first.rows[0].unavailable);assert(first.rows[1].unavailable)
  assert.equal(first.rows[2].tasks[0].state,'held');assert.equal(first.rows[3].tasks[0].state,'candidate')
  assert(first.rows.slice(4).every(r=>!r.unavailable&&r.tasks.every(t=>t.state==='complete')))
  assert(first.rows.every(r=>!Object.hasOwn(r,'history_rank')&&r.uid!==foreign.d.uid))
  const second=await f.expect(200,base+'?page=2',undefined,worker.cookie)
  assert.equal(second.rows.length,5);assert.equal(second.truncated,false)
  assert(second.rows.every(r=>r.tasks[0].state==='complete'))
  assert.equal(new Set([...first.rows,...second.rows].map(r=>r.uid)).size,30)
  const repeated=await f.expect(200,base+'?page=1',undefined,worker.cookie)
  assert.deepEqual(repeated,first)
  const isolated=await f.expect(200,base,undefined,other.cookie);assert.deepEqual(isolated.rows.map(r=>r.uid),[foreign.d.uid])
  await f.expect(404,base+'/'+partial.d.uid,undefined,other.cookie)
  console.log('Canonical first-page ranking, 26 history rows, two corrupt/one held/one partial active, exact own scope, repeated query:',elapsed,'ms')
 }finally{await f.close()}
})
