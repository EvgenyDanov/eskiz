import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
test('department rosters are advisory multi-department links, immutable and manager/tenant scoped',{timeout:120000},async()=>{
 const f=await makeStatsFixture()
 try{
  const P='/production/departments',create=async(code,route_department_id)=>(await f.expect(201,P,{code,name:code,route_department_id},f.manager.cookie)).department
  const sewing=await create('sewing-team','sewing'),another=await create('print-team','printing'),R=code=>P+'/'+code+'/roster'
  const first=R(sewing.code),second=R(another.code)
  await f.expect(401,first,undefined,null);await f.expect(403,first,undefined,f.worker.cookie);await f.expect(404,first,undefined,f.foreign.cookie)
  const blank=await f.expect(200,first);assert.equal(blank.revision,0);assert(blank.members.some(m=>m.id===f.worker.id));assert(!JSON.stringify(blank).includes('@example.test'))
  const req={expected_revision:0,department_revision:sewing.revision,member_ids:[f.worker.id],reason:'Reviewed department group',request_id:randomUUID()}
  await f.expect(403,first,req,f.worker.cookie)
  await f.expect(409,first,{...req,member_ids:[f.foreign.id]})
  await f.expect(400,first,{...req,member_ids:[f.worker.id,f.worker.id]})
  const [a,b]=await Promise.all([f.req(first,req,f.manager.cookie),f.req(first,req,f.manager.cookie)])
  assert.deepEqual([a.status,b.status].sort(),[200,201]);assert.equal(a.body.revision,1);assert.deepEqual(a.body.effective_member_ids,[f.worker.id]);assert.notEqual(a.body.replayed,b.body.replayed)
  await f.expect(409,first,{...req,reason:'Changed same request'})
  await f.expect(409,first,{...req,request_id:randomUUID()})
  await f.expect(201,second,{...req,department_revision:another.revision,request_id:randomUUID()})
  const {d,e}=await f.release(f.variant.id,5)
  const route='/production-demands/'+d.uid+'/execution',task=e.tasks.find(n=>n.operation_id==='sew')
  const before=JSON.stringify(f.db.prepare('SELECT * FROM production_execution_events ORDER BY id').all())
  const info=await f.expect(200,route,undefined,f.manager.cookie)
  assert.deepEqual(info.members.find(m=>m.id===f.worker.id).department_ids,['sewing'])
  assert.deepEqual(info.members.find(m=>m.id===f.other.id).department_ids,[])
  assert.equal(JSON.stringify(f.db.prepare('SELECT * FROM production_execution_events ORDER BY id').all()),before)
  await f.expect(404,route,undefined,f.worker.cookie) // association grants no access
  await f.expect(201,route+'/tasks/'+task.task_id,{action:'assign',assigned_id:f.other.id,revision:0,request_id:randomUUID()},f.manager.cookie)
  const workerView=await f.expect(200,route,undefined,f.other.cookie)
  assert.equal(workerView.tasks[0].assigned_id,f.other.id);assert(!Object.hasOwn(workerView,'members'))
  const change=async(method,path,body)=>{const r=await fetch(f.server.base+'/api'+path,{method,headers:{Cookie:f.manager.cookie,'Content-Type':'application/json'},body:JSON.stringify(body)});assert.equal(r.status,200,await r.clone().text());return r.json()}
  // Control DB remains authoritative. Disabled member remains historical but no longer suggested.
  await change('PATCH','/members/'+f.worker.id,{status:'disabled'})
  const disabled=await f.expect(200,first)
  assert.equal(disabled.recorded[0].active,false);assert.deepEqual(disabled.effective_member_ids,[])
  assert(!disabled.members.some(m=>m.id===f.worker.id))
  assert(!(await f.expect(200,route)).members.some(m=>m.id===f.worker.id))
  await f.expect(409,first,{...req,expected_revision:1,request_id:randomUUID()})
  await change('PATCH','/members/'+f.worker.id,{status:'active'})
  assert.deepEqual((await f.expect(200,first)).effective_member_ids,[f.worker.id])
  await f.expect(201,first,{...req,expected_revision:1,member_ids:[],reason:'Remove current membership',request_id:randomUUID()})
  assert.deepEqual((await f.expect(200,first+'?revision=1')).historical.members.map(m=>m.id),[f.worker.id])
  assert.deepEqual((await f.expect(200,first)).effective_member_ids,[])
  assert.equal((await f.expect(200,route)).tasks.find(n=>n.task_id===task.task_id).assigned_id,f.other.id)
  // Archiving a department hides its suggestions but never deletes the roster.
  await change('PUT',P+'/'+another.code,{revision:1,archived:true})
  const archived=await f.expect(200,second)
  assert.equal(archived.can_edit,false);assert.deepEqual(archived.effective_member_ids,[]);assert.equal(archived.recorded[0].id,f.worker.id)
  await f.expect(409,second,{...req,expected_revision:1,department_revision:2,request_id:randomUUID(),member_ids:[]})
  assert.throws(()=>f.db.prepare('UPDATE department_roster_revisions SET reason=? WHERE code=?').run('changed',sewing.code),/immutable/)
  assert.throws(()=>f.db.prepare('DELETE FROM department_roster_revisions WHERE code=?').run(sewing.code),/immutable/)
 }finally{await f.close()}
})
