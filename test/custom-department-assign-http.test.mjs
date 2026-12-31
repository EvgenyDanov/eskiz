import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'

test('custom department leader assigns only exact active route departments and eligible owner-mapped workers; canonical execution and revocation',{timeout:150000},async()=>{
 const f=await makeStatsFixture({ESKIZ_CUSTOM_ACCESS_PILOT:'1'})
 try{
  const request=async(status,method,path,body,cookie=f.owner,headers={})=>{
   const r=await fetch(f.server.base+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie,...headers},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)});const raw=await r.text();let data;try{data=JSON.parse(raw)}catch{data=raw}
   assert.ok([status].flat().includes(r.status),method+' '+path+' '+raw.slice(0,200));return {status:r.status,data,headers:r.headers}
  }
  const login=async(email,password)=>(await request(200,'POST','/api/auth/login',{email,password},'')).headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
  const password='Synthetic-Dept-Assign-Password-58',base='/api/custom-workspace/assign-tasks',own='/api/custom-workspace/my-tasks'
  await f.expect(201,'/production/departments',{code:'SEW',name:'Швейный',route_department_id:'sewing'})
  await f.expect(201,'/production/departments',{code:'PRINT',name:'Печать',route_department_id:'printing'})
  await f.expect(201,'/production/departments',{code:'OTHER',name:'Непривязанный'})
  const makeRole=async(name,grants,owner=f.owner)=>(await request(201,'POST','/api/custom-access/roles',{name,grants},owner)).data.role
  const assignGrant={id:'production.tasks.assign',scope:'department'},workGrant={id:'production.tasks.work',scope:'own'}
  const leaderRole=await makeRole('Руководитель цеха',[assignGrant,workGrant])
  const allRole=await makeRole('Руководитель всех цехов',[{id:'production.tasks.assign',scope:'all'}])
  const workerRole=await makeRole('Исполнитель',[workGrant])
  const viewerRole=await makeRole('Наблюдатель',[{id:'production.tasks.read',scope:'department'}])
  const account=async(name,role,department_codes,owner=f.owner)=>{
   const email=name+'@example.test';const {account:a}=(await request(201,'POST','/api/custom-access/accounts',{name,email,password,role_id:role.id,department_codes},owner)).data
   return {...a,cookie:await login(email,password)}
  }
  const leader=await account('leader-sew',leaderRole,['SEW']),all=await account('leader-all',allRole,[])
  const none=await account('leader-no-map',leaderRole,['OTHER']),printLeader=await account('leader-print',leaderRole,['PRINT'])
  const worker=await account('worker-sew',workerRole,['SEW']),worker2=await account('worker-sew-two',workerRole,['SEW'])
  const print=await account('worker-print',workerRole,['PRINT']),unmapped=await account('worker-unmapped',workerRole,[]),viewer=await account('viewer-sew',viewerRole,['SEW'])
  const disabled=await account('worker-disabled',workerRole,['SEW'])
  await request(200,'PATCH','/api/custom-access/accounts/'+disabled.id,{revision:disabled.revision,role_id:workerRole.id,department_codes:['SEW'],status:'disabled'})
  const foreign=await login('stats-other-owner@example.test',f.secrets[1])
  await request(201,'POST','/api/production/departments',{code:'SEW',name:'Foreign sewing',route_department_id:'sewing'},foreign)
  const foreignRole=await makeRole('Foreign worker',[workGrant,assignGrant],foreign),foreignWorker=await account('foreign-assign-worker',foreignRole,['SEW'],foreign)
  const me=(await request(200,'GET','/api/auth/me',undefined,leader.cookie)).data
  assert(me.capabilities.some(g=>g.id==='production.tasks.assign'))
  assert(!(await request(200,'GET','/api/auth/me',undefined,none.cookie)).data.capabilities.some(g=>g.id==='production.tasks.assign'))
  for(const u of [none,viewer,worker])await request(403,'GET',base,undefined,u.cookie)
  await f.expect(201,'/production/route-rules',{expected_revision:1,request_id:randomUUID(),reason:'Test',operations:[
   {id:'sew',title:'Новая задача швейки',department_id:'sewing',quantity:'line',requires:[]},
   {id:'print',title:'Секрет чужого цеха',department_id:'printing',quantity:'line',requires:[{operation_id:'sew',mode:'full'}]}
  ]})
  const plan=await f.release(f.variant.id,5,2),sew=plan.e.tasks.find(t=>t.operation_id==='sew'),printTask=plan.e.tasks.find(t=>t.operation_id==='print')
  const path=base+'/'+plan.d.uid+'/'+sew.task_id,otherPath=base+'/'+plan.d.uid+'/'+printTask.task_id,canonical='/api/production-demands/'+plan.d.uid+'/execution/tasks/'
  const tables=['inventory_movements','inventory_documents','inventory_positions','storage_events','production_demands','invoices','payments','payment_collections','jobs'].filter(t=>f.db.prepare("SELECT 1 FROM sqlite_master WHERE name=? AND type='table'").get(t))
  const snapshot=()=>Object.fromEntries(tables.map(t=>[t,f.db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()]))
  const unchanged=snapshot(),list=(await request(200,'GET',base,undefined,leader.cookie)).data
  assert(list.rows.some(x=>x.task_id===sew.task_id));assert(!JSON.stringify(list).includes('Секрет чужого цеха'));assert(list.rows.every(x=>x.department_code==='SEW'))
  assert((await request(200,'GET',base,undefined,all.cookie)).data.rows.some(x=>x.task_id===printTask.task_id))
  assert((await request(200,'GET',base,undefined,printLeader.cookie)).data.rows.every(x=>x.department_code==='PRINT'))
  await request(404,'GET',otherPath,undefined,leader.cookie);await request(404,'GET',path,undefined,foreignWorker.cookie)
  await request(400,'GET',base+'?department_code=PRINT',undefined,leader.cookie)
  await request(403,'HEAD',base,undefined,leader.cookie);await request(403,'POST',path+'/',{},leader.cookie);await request(403,'PATCH',path,{},leader.cookie)
  for(const p of ['/api/members','/api/contacts','/api/orders'])await request(403,'GET',p,undefined,leader.cookie)
  await request(403,'POST',canonical+sew.task_id,{action:'assign',assigned_id:worker.id,revision:0,request_id:randomUUID()},leader.cookie)
  let detail=(await request(200,'GET',path,undefined,leader.cookie)).data
  assert.deepEqual(new Set(detail.candidates.map(c=>c.id)),new Set([worker.id,worker2.id]))
  assert(detail.candidates.every(x=>Object.keys(x).sort().join(',')==='id,name'))
  for(const forbidden of ['Private purpose','Private note','@example.test','identity'])assert(!JSON.stringify(detail).includes(forbidden))
  assert(detail.task.can_assign)
  const assign=(status,id,rev=detail.task.revision,cookie=leader.cookie,extra={})=>request(status,'POST',path,{action:'assign',assigned_id:id,revision:rev,request_id:randomUUID(),...extra},cookie)
  for(const id of [leader.id,print.id,unmapped.id,viewer.id,disabled.id,foreignWorker.id,f.worker.id,null])await assign(400,id)
  await request(403,'POST',path,{action:'assign',assigned_id:worker.id,revision:0,request_id:randomUUID()},viewer.cookie)
  await request(404,'POST',otherPath,{action:'assign',assigned_id:print.id,revision:0,request_id:randomUUID()},leader.cookie)
  await request(400,'POST',path,{action:'start',revision:0,request_id:randomUUID()},leader.cookie)
  await request(201,'POST',canonical+sew.task_id,{action:'assign',assigned_id:print.id,revision:0,request_id:randomUUID()},f.manager.cookie)
  detail=(await request(200,'GET',path,undefined,leader.cookie)).data
  assert.equal(detail.task.assigned,true);assert.equal(detail.task.assignee,null);assert(!JSON.stringify(detail).includes(print.name))
  const rev=detail.task.revision,id=randomUUID(),assignment={action:'assign',assigned_id:worker.id,revision:rev,request_id:id}
  const before=f.db.prepare('SELECT count(*) n FROM production_execution_events WHERE task_id=?').get(sew.task_id).n
  const twins=await Promise.all([request([200,201],'POST',path,assignment,leader.cookie),request([200,201],'POST',path,assignment,leader.cookie)])
  assert.deepEqual(twins.map(r=>r.status).sort(),[200,201]);assert.equal(f.db.prepare('SELECT count(*) n FROM production_execution_events WHERE task_id=?').get(sew.task_id).n,before+1)
  detail=(await request(200,'GET',path,undefined,leader.cookie)).data;assert.deepEqual(detail.task.assignee,{id:worker.id,name:worker.name})
  const proof=f.db.prepare(`SELECT p.member_id,p.worker_uid,e.actor_id FROM production_worker_assignment_proofs p JOIN production_execution_events e ON e.id=p.event_id WHERE e.id=?`).get(detail.task.revision)
  assert.equal(proof.member_id,worker.id);assert.equal(proof.actor_id,leader.id);assert.match(proof.worker_uid,/^[a-f0-9]{32}$/)
  await assign(409,worker2.id,rev);await request(409,'POST',path,{...assignment,assigned_id:worker2.id},leader.cookie)
  const wd=(await request(200,'GET',own+'/'+plan.d.uid,undefined,worker.cookie)).data.tasks.find(t=>t.task_id===sew.task_id)
  assert.equal(wd.revision,detail.task.revision)
  await request(404,'POST',own+'/'+plan.d.uid+'/'+sew.task_id,{action:'start',revision:wd.revision,request_id:randomUUID()},printLeader.cookie)
  const started=(await request(201,'POST',own+'/'+plan.d.uid+'/'+sew.task_id,{action:'start',revision:wd.revision,request_id:randomUUID()},worker.cookie)).data.execution.tasks[0]
  detail=(await request(200,'GET',path,undefined,leader.cookie)).data;assert(detail.task.running);assert(!detail.task.can_assign);await assign(409,worker2.id,detail.task.revision)
  const partial=(await request(201,'POST',own+'/'+plan.d.uid+'/'+sew.task_id,{action:'finish',quantity_minor:2,revision:started.revision,request_id:randomUUID()},worker.cookie)).data.execution.tasks[0]
  assert.equal(partial.completed_minor,2)
  const again=(await request(201,'POST',own+'/'+plan.d.uid+'/'+sew.task_id,{action:'start',revision:partial.revision,request_id:randomUUID()},worker.cookie)).data.execution.tasks[0]
  const complete=(await request(201,'POST',own+'/'+plan.d.uid+'/'+sew.task_id,{action:'finish',quantity_minor:3,revision:again.revision,request_id:randomUUID()},worker.cookie)).data.execution.tasks[0]
  assert.equal(complete.completed_minor,5)
  detail=(await request(200,'GET',path,undefined,leader.cookie)).data;assert.equal(detail.task.remaining_minor,0);assert(!detail.task.can_assign);await assign(409,worker2.id,detail.task.revision)
  assert(!(await request(200,'GET',base,undefined,leader.cookie)).data.rows.some(x=>x.task_id===sew.task_id))
  assert.equal((await request(201,'POST',otherPath,{action:'assign',assigned_id:print.id,revision:0,request_id:randomUUID()},all.cookie)).data.task.assignee.id,print.id)
  assert.deepEqual(snapshot(),unchanged)
  await request(200,'PATCH','/api/custom-access/accounts/'+printLeader.id,{revision:printLeader.revision,role_id:leaderRole.id,department_codes:['OTHER'],status:'active'})
  assert.equal((await request(200,'GET','/api/auth/me',undefined,printLeader.cookie)).data.authed,false)
  const movedLeader=await login(printLeader.email,password)
  await request(403,'GET',base,undefined,movedLeader);await request(403,'POST',otherPath,{action:'assign',assigned_id:print.id,revision:0,request_id:randomUUID()},movedLeader)
  const second=await f.release(f.variant.id,3,2),secondTask=second.e.tasks.find(t=>t.operation_id==='sew'),next=base+'/'+second.d.uid+'/'+secondTask.task_id
  await request(200,'PATCH','/api/custom-access/accounts/'+worker2.id,{revision:worker2.revision,role_id:workerRole.id,department_codes:['PRINT'],status:'active'})
  assert(!(await request(200,'GET',next,undefined,leader.cookie)).data.candidates.some(x=>x.id===worker2.id))
  await request(400,'POST',next,{action:'assign',assigned_id:worker2.id,revision:0,request_id:randomUUID()},leader.cookie)
  const race={action:'assign',assigned_id:worker.id,revision:0,request_id:randomUUID()}
  const [written,changed]=await Promise.all([request([201,401,403],'POST',next,race,leader.cookie),request(200,'PATCH','/api/custom-access/roles/'+leaderRole.id,{revision:leaderRole.revision,name:leaderRole.name,grants:[workGrant]})])
  assert.equal(f.db.prepare('SELECT count(*) n FROM production_execution_events WHERE request_id=?').get(race.request_id).n,written.status===201?1:0)
  assert(!changed.data.role.grants.some(g=>g.id==='production.tasks.assign'))
  await request(401,'POST',next,race,leader.cookie)
  const noAssign=await login(leader.email,password)
  await request(403,'POST',next,race,noAssign);await request(403,'GET',base,undefined,noAssign)
 }finally{await f.close()}
})
