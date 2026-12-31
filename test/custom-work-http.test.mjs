import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'

test('custom own-work grant uses canonical exact assignment proof and atomic reports; no broader role access',{timeout:150000},async()=>{
 const f=await makeStatsFixture({ESKIZ_CUSTOM_ACCESS_PILOT:'1'})
 try{
  const request=async(status,method,path,body,cookie=f.owner)=>{
   const r=await fetch(f.server.base+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)});const raw=await r.text();let data;try{data=JSON.parse(raw)}catch{data=raw}
   assert.ok([status].flat().includes(r.status),method+' '+path+' '+raw.slice(0,200));return {status:r.status,data,headers:r.headers}
  }
  const login=async(email,password)=>(await request(200,'POST','/api/auth/login',{email,password},'')).headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
  const password='Synthetic-Work-Password-58',base='/api/custom-workspace/my-tasks'
  const role=(await request(201,'POST','/api/custom-access/roles',{name:'Произвольный исполнитель',grants:[{id:'production.tasks.work',scope:'own'}]})).data.role
  const readerRole=(await request(201,'POST','/api/custom-access/roles',{name:'Наблюдатель',grants:[{id:'production.tasks.read',scope:'all'}]})).data.role
  const account=async(name,role,owner=f.owner)=>{
   const email=name+'@example.test'
   const {account:a}=(await request(201,'POST','/api/custom-access/accounts',{name,email,password,role_id:role.id,department_codes:[]},owner)).data
   return {...a,cookie:await login(email,password)}
  }
  const w=await account('custom-work-one',role),other=await account('custom-work-two',role),reader=await account('custom-read-only',readerRole)
  const foreign=await login('stats-other-owner@example.test',f.secrets[1])
  const foreignRole=(await request(201,'POST','/api/custom-access/roles',{name:'Foreign worker',grants:[{id:'production.tasks.work',scope:'own'}]},foreign)).data.role
  const foreignWorker=await account('custom-work-foreign',foreignRole,foreign)
  assert.deepEqual((await request(200,'GET','/api/auth/me',undefined,w.cookie)).data.capabilities,[{id:'production.tasks.work',scope:'own'}])
  const a=await f.release(f.variant.id,5),b=await f.release(f.variant.id,4),path='/api/production-demands/'+a.d.uid+'/execution',bp='/api/production-demands/'+b.d.uid+'/execution'
  const cut=a.e.tasks.find(t=>t.operation_id==='cut'),sew=a.e.tasks.find(t=>t.operation_id==='sew'),otherTask=b.e.tasks[0]
  const manager=f.manager.cookie
  const roster=(await request(200,'GET',path,undefined,manager)).data.members
  assert(roster.some(m=>m.id===w.id));assert(!roster.some(m=>m.id===reader.id));assert(!roster.some(m=>m.id===foreignWorker.id))
  const assign=(p,t,id,revision=0,status=201)=>request(status,'POST',p+'/tasks/'+t.task_id,{action:'assign',assigned_id:id,revision,request_id:randomUUID()},manager)
  await assign(path,cut,reader.id,0,400)
  await assign(path,cut,foreignWorker.id,0,400)
  await assign(path,cut,w.id);await assign(path,sew,other.id);await assign(bp,otherTask,other.id)
  const own=base+'/'+a.d.uid,cmd=own+'/'+cut.task_id
  const me=(await request(200,'GET',base,undefined,w.cookie)).data
  assert.deepEqual(me.rows.map(x=>x.uid),[a.d.uid]);assert.deepEqual(me.rows[0].tasks.map(t=>t.task_id),[cut.task_id])
  assert(!JSON.stringify(me).includes('Private purpose'))
  await request(403,'GET',base,undefined,reader.cookie)
  await request(403,'POST',cmd,{action:'start',revision:1,request_id:randomUUID()},reader.cookie)
  await request(404,'GET',own,undefined,foreignWorker.cookie)
  await request(404,'GET',base+'/'+b.d.uid,undefined,w.cookie)
  await request(404,'POST',own+'/'+sew.task_id,{action:'start',revision:1,request_id:randomUUID()},w.cookie)
  await request(403,'POST',path+'/tasks/'+cut.task_id,{action:'start',revision:1,request_id:randomUUID()},w.cookie)
  await request(400,'POST',cmd,{action:'assign',assigned_id:w.id,revision:1,request_id:randomUUID()},w.cookie)
  // Immutable latest assignment must carry the exact UUID proof; old raw integer assignment never authorizes.
  const proof=f.db.prepare('SELECT p.worker_uid,p.member_id FROM production_worker_assignment_proofs p JOIN production_execution_events e ON e.id=p.event_id WHERE e.task_id=?').get(cut.task_id)
  assert.equal(proof.member_id,w.id);assert.match(proof.worker_uid,/^[a-f0-9]{32}$/)
  const raw=f.db.prepare("INSERT INTO production_execution_events(task_id,action,assignee_id,reported_minor,actor_id,actor,created_at,request_id,request_hash) VALUES(?,'assign',?,0,1,'Old assignment',?,?,?)")
  const oldTask=b.e.tasks[1]
  raw.run(oldTask.task_id,w.id,new Date().toISOString(),randomUUID(),'0'.repeat(64))
  assert.equal((await request(200,'GET',base,undefined,w.cookie)).data.rows.length,1)
  await request(404,'POST',base+'/'+b.d.uid+'/'+oldTask.task_id,{action:'start',revision:1,request_id:randomUUID()},w.cookie)
  const tables=['inventory_movements','inventory_documents','inventory_positions','storage_events','stock_reservations','manufactured_stock_receipts','production_demands','invoices','payments','payment_collections','payment_collection_receipts','jobs'].filter(name=>f.db.prepare("SELECT 1 FROM sqlite_master WHERE name=? AND type='table'").get(name))
  const snapshot=()=>Object.fromEntries(tables.map(t=>[t,f.db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()]))
  const before=snapshot()
  let detail=(await request(200,'GET',own,undefined,w.cookie)).data
  const action=async(type,extra={},cookie=w.cookie,status=201,revision=detail.tasks[0].revision,id=randomUUID())=>{
   const r=await request(status,'POST',cmd,{action:type,revision,request_id:id,...extra},cookie)
   if(r.data.execution)detail=r.data.execution
   return r
  }
  await action('start');assert(detail.tasks[0].running)
  await action('finish',{quantity_minor:6},w.cookie,409)
  const id=randomUUID(),rev=detail.tasks[0].revision
  await action('finish',{quantity_minor:2},w.cookie,201,rev,id)
  assert.equal(detail.tasks[0].completed_minor,2)
  assert((await action('finish',{quantity_minor:2},w.cookie,200,rev,id)).data.replayed)
  await action('finish',{quantity_minor:3},w.cookie,409,rev,id)
  await action('start');await action('pause');assert.equal(detail.tasks[0].completed_minor,2)
  // Reassignment invalidates even a formerly successful retry; latest proof, not raw ID.
  await assign(path,cut,other.id,detail.tasks[0].revision)
  await request(404,'POST',cmd,{action:'finish',quantity_minor:2,revision:rev,request_id:id},w.cookie)
  await request(404,'GET',own,undefined,w.cookie)
  const otherDetail=(await request(200,'GET',own,undefined,other.cookie)).data
  const otherCut=otherDetail.tasks.find(t=>t.task_id===cut.task_id)
  await request(201,'POST',cmd,{action:'start',revision:otherCut.revision,request_id:randomUUID()},other.cookie)
  const full=(await request(201,'POST',cmd,{action:'finish',quantity_minor:3,revision:otherCut.revision+1,request_id:randomUUID()},other.cookie)).data.execution.tasks.find(t=>t.task_id===cut.task_id)
  assert.equal(full.completed_minor,5);assert.equal(full.state,'complete')
  assert.deepEqual(snapshot(),before,'task reports must not mutate inventory, stock, jobs or finance')
  // Two real concurrent requests: same revision can assign OR start, never both.
  const cPlan=await f.release(f.variant.id,3),ct=cPlan.e.tasks[0],cp='/api/production-demands/'+cPlan.d.uid+'/execution',wc=base+'/'+cPlan.d.uid+'/'+ct.task_id
  const assigned=(await assign(cp,ct,w.id)).data.execution.tasks.find(t=>t.task_id===ct.task_id)
  const [started,reassigned]=await Promise.all([
   request([201,404,409],'POST',wc,{action:'start',revision:assigned.revision,request_id:randomUUID()},w.cookie),
   request([201,409],'POST',cp+'/tasks/'+ct.task_id,{action:'assign',assigned_id:other.id,revision:assigned.revision,request_id:randomUUID()},manager)
  ])
  assert.equal(Number(started.status===201)+Number(reassigned.status===201),1)
  assert.equal(f.db.prepare('SELECT count(*) n FROM production_execution_events WHERE task_id=?').get(ct.task_id).n,2)
  if(started.status===201)await request(201,'POST',cp+'/tasks/'+ct.task_id,{action:'pause',revision:started.data.execution.tasks[0].revision,request_id:randomUUID()},manager)
  // Revocation races a real start against a still-assigned task. Either it committed before the
  // owner change or it failed. No stale cookie is allowed to perform any later action.
  const sewDetail=(await request(200,'GET',own,undefined,other.cookie)).data.tasks.find(t=>t.task_id===sew.task_id)
  const [raceStart,revoked]=await Promise.all([
   request([201,401,403],'POST',own+'/'+sew.task_id,{action:'start',revision:sewDetail.revision,request_id:randomUUID()},other.cookie),
   request(200,'PATCH','/api/custom-access/roles/'+role.id,{revision:role.revision,name:'Произвольный исполнитель',grants:[]})
  ])
  const changed=revoked.data.role
  assert.equal(f.db.prepare("SELECT count(*) n FROM production_execution_events WHERE task_id=? AND action='start'").get(sew.task_id).n,raceStart.status===201?1:0)
  await request(401,'POST',own+'/'+sew.task_id,{action:'finish',quantity_minor:1,revision:sewDetail.revision+1,request_id:randomUUID()},other.cookie)
  if(raceStart.status===201)await request(201,'POST',path+'/tasks/'+sew.task_id,{action:'pause',revision:raceStart.data.execution.tasks.find(t=>t.task_id===sew.task_id).revision,request_id:randomUUID()},manager)
  // Revocation and disabled account invalidate minted sessions and reject subsequent work.
  assert.equal((await request(200,'GET','/api/auth/me',undefined,other.cookie)).data.authed,false)
  const newCookie=await login(other.email,password)
  await request(403,'GET',base,undefined,newCookie)
  await request(403,'POST',own+'/'+sew.task_id,{action:'start',revision:1,request_id:randomUUID()},newCookie)
  await request(200,'PATCH','/api/custom-access/roles/'+role.id,{revision:changed.revision,name:role.name,grants:role.grants})
  const restored=await login(other.email,password)
  await request(200,'PATCH','/api/custom-access/accounts/'+other.id,{revision:other.revision,role_id:role.id,department_codes:[],status:'disabled'})
  assert.equal((await request(200,'GET','/api/auth/me',undefined,restored)).data.authed,false)
  await request(401,'POST',own+'/'+sew.task_id,{action:'start',revision:1,request_id:randomUUID()},restored)
 }finally{await f.close()}
})
