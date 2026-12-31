import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'

test('Отдельное право создаёт только связанную потребность на замену реально изолированного брака',{timeout:150000},async()=>{
 const f=await makeStatsFixture({ESKIZ_CUSTOM_ACCESS_PILOT:'1'})
 try{
  const req=async(status,method,path,body,cookie=f.owner,headers={})=>{
   const r=await fetch(f.server.base+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie,...headers},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)})
   const raw=await r.text();assert.ok([status].flat().includes(r.status),method+' '+path+' '+r.status+' '+raw.slice(0,200));return {status:r.status,data:JSON.parse(raw),headers:r.headers}
  }
  const login=async(email,password)=>(await req(200,'POST','/api/auth/login',{email,password},'')).headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
  const password='Synthetic-Defect-Replacement-59',read={id:'warehouse.defects.read',scope:'all'},replace={id:'warehouse.defects.replacement.request',scope:'all'}
  const makeRole=async(name,grants,owner=f.owner)=>(await req(201,'POST','/api/custom-access/roles',{name,grants},owner)).data.role
  const account=async(name,role,owner=f.owner)=>{
   const email=name+'@example.test';const {account:a}=(await req(201,'POST','/api/custom-access/accounts',{name,email,password,role_id:role.id,department_codes:[]},owner)).data
   return {...a,cookie:await login(email,password)}
  }
  const role=await makeRole('Замена на складе',[read,replace]),a=await account('replacement-worker',role)
  const viewer=await account('replacement-viewer',await makeRole('Приёмка без замены',[read,{id:'warehouse.defects.accept',scope:'all'}]))
  const missing=await account('replacement-missing',await makeRole('Неполное право',[replace]))
  const foreign=await login('stats-other-owner@example.test',f.secrets[1]),foreignUser=await account('replacement-foreign',await makeRole('Foreign replacement',[read,replace],foreign),foreign)
  assert.match((await req(200,'GET','/api/auth/me',undefined,a.cookie)).data.draft_scope,/^[A-Za-z0-9_-]{43}$/)
  assert(!(await req(200,'GET','/api/auth/me',undefined,missing.cookie)).data.capabilities.some(g=>g.id===replace.id))
  assert.equal((await req(200,'GET','/api/auth/me',undefined,missing.cookie)).data.draft_scope,undefined)
  await req(400,'POST','/api/custom-access/roles',{name:'Недоказанный отдел',grants:[{...replace,scope:'department'}]})
  const w=(await req(201,'POST','/api/inventory/warehouses',{code:'REPL-W',name:'Склад'})).data.warehouse,variant_id=f.variant.id
  await req(201,'POST','/api/inventory/documents',{kind:'opening',reason:'Synthetic',request_id:randomUUID(),lines:[{warehouse_id:w.id,variant_id,quantity_minor:50,revision:0}]})
  const cell=(await req(201,'POST','/api/storage/locations',{kind:'bin',name:'A1',code:'A1',warehouse_id:w.id,parent_uid:null})).data.location
  await req(201,'POST','/api/storage/commands',{request_id:randomUUID(),kind:'place',variant_id,quantity_minor:10,to_uid:cell.uid,to_revision:0})
  const buyer=(await req(200,'POST','/api/contacts',{name:'SECRET CUSTOMER',email:'secret@example.test'})).data
  const makeDemand=async()=>{
   const job=(await req(200,'POST','/api/jobs',{contact_id:buyer.id,title:'SECRET DESIGN',notes:'SECRET CUSTOMER NOTE'})).data
   const d=(await req(201,'POST','/api/production-demands/job/'+job.id,{request_id:randomUUID(),variant_id,quantity_minor:10,source:'from_stock',purpose:'SECRET DEMAND PURPOSE'})).data.demand
   const unit=(await req(201,'POST','/api/handling-commands',{request_id:randomUUID(),kind:'create',reason:'Synthetic',demand_uid:d.uid,warehouse_id:w.id})).data.units[0]
   const packed=(await req(201,'POST','/api/handling-commands',{request_id:randomUUID(),kind:'pack',reason:'Synthetic',unit_id:unit.id,revision:1,quantity_minor:8})).data.units[0]
   return {d,job,unit:packed}
  }
  const legacy='/api/quarantine/reports',base='/api/custom-workspace/defects/reports'
  const report=async(d,quantity_minor=4)=>(await req(201,'POST',legacy,{request_id:randomUUID(),warehouse_id:w.id,variant_id,quantity_minor,reason:'SECRET DEFECT NOTE',demand_uid:d.uid},f.worker.cookie)).data.report
  const accept=async(r,u)=>(await req(201,'POST',legacy+'/'+r.uid+'/commands',{request_id:randomUUID(),kind:'accept',revision:r.revision,reason:'Physical acceptance',source_kind:'handling',source_uid:u.id,source_revision:u.revision,custody_revision:0})).data.report
  const first=await makeDemand(),second=await makeDemand(),third=await makeDemand()
  const pending=await report(first.d),path=r=>base+'/'+r.uid+'/replacements'
  assert.equal((await req(200,'GET',path(pending),undefined,a.cookie)).data.reason_code,'quarantine_not_accepted')
  const r=await accept(pending,first.unit),r2=await accept(await report(second.d),second.unit),r3=await accept(await report(third.d),third.unit)
  const unassigned=await report(first.d,1)
  await req(201,'POST',legacy+'/'+unassigned.uid+'/commands',{request_id:randomUUID(),kind:'accept',revision:1,reason:'Unassigned',source_kind:'unassigned',source_revision:1})
  assert.equal((await req(200,'GET',path(unassigned),undefined,a.cookie)).data.reason_code,'replacement_source')
  await req(403,'GET',path(r),undefined,viewer.cookie);await req(403,'GET',path(r),undefined,missing.cookie);await req(404,'GET',path(r),undefined,foreignUser.cookie)
  await req(403,'GET',base+'/'+r.uid+'/sources',undefined,a.cookie);await req(403,'GET',legacy+'/'+r.uid+'/replacements',undefined,a.cookie)
  const review=async o=>(await req(200,'GET',path(o),undefined,a.cookie)).data
  const submit=(s,quantity_minor=1,source='from_stock',extra={})=>({request_id:randomUUID(),report_revision:s.report_revision,original_demand_uid:s.original_demand_uid,basis:s.basis,quantity_minor,source,reason:'Physical defect replacement reviewed',confirmed:true,...extra})
  const initial=await review(r);assert(initial.eligible);assert.equal(initial.available_minor,4)
  assert.deepEqual(Object.keys(initial).sort(),['report_uid','report_revision','original_demand_uid','job_number','sku','item_name','unit','precision','confirmed_minor','quarantined_minor','replaced_minor','remaining_minor','isolated_remaining_minor','available_minor','eligible','reason_code','rows','basis'].sort())
  assert(!JSON.stringify(initial).includes('SECRET'))
  // Legacy manager's already-linked request is included in the new conservative review.
  const legacyChild=(await req(201,'POST',legacy+'/'+r.uid+'/replacements',{request_id:randomUUID(),quantity_minor:1,source:'from_stock',reason:'SECRET LEGACY REPLACEMENT'})).data.replacement
  const withLegacy=await review(r)
  assert.deepEqual([withLegacy.replaced_minor,withLegacy.available_minor,withLegacy.rows[0].uid],[1,3,legacyChild.uid])
  assert(!JSON.stringify(withLegacy).includes('SECRET'));assert.notEqual(withLegacy.basis,initial.basis)
  await req(409,'POST',path(r),submit(initial),a.cookie)
  // Reserve/release same original demand; net available returns but the
  // immutable event evidence still changes, so stale review cannot submit.
  const task=(await req(201,'POST','/api/picking/tasks',{request_id:randomUUID(),demand_uid:first.d.uid,warehouse_id:w.id,assigned_id:f.worker.id,requested_minor:1,allow_partial:false,reason:'Synthetic reserve',lines:[{location_uid:cell.uid,quantity_minor:1,stock_revision:1}]})).data.task
  await req(201,'POST','/api/picking/tasks/'+task.uid+'/commands',{kind:'release',revision:task.revision,request_id:randomUUID(),reason:'Synthetic release'})
  const current=await review(r);assert.equal(current.available_minor,withLegacy.available_minor);assert.notEqual(current.basis,withLegacy.basis)
  await req(409,'POST',path(r),submit(withLegacy),a.cookie)
  const protectedTables=['inventory_positions','inventory_documents','inventory_movements','handling_events','storage_events','quarantine_commands','quarantine_receipts','quarantine_custom_accept_proofs','jobs','estimates','invoices','payments','production_execution_plans','production_execution_tasks','procurement_orders','picking_tasks','picking_commands']
  const movementTables=['production_demands','production_demand_events','quarantine_replacements','quarantine_custom_replacement_proofs']
  const take=tables=>Object.fromEntries(tables.map(t=>[t,f.db.prepare('SELECT * FROM '+t).all()]))
  const before=take(movementTables),protectedBefore=take(protectedTables)
  const input=submit(current,1,'purchased')
  await req(403,'POST',path(r),input,viewer.cookie);await req(404,'POST',path(r),input,foreignUser.cookie)
  await req(403,'POST',legacy+'/'+r.uid+'/replacements',input,a.cookie)
  await req(403,'POST','/api/production-demands/job/'+first.job.id,{},a.cookie)
  for(const extra of [{quantity_minor:4},{original_demand_uid:second.d.uid},{basis:'0'.repeat(64)},{report_revision:99}])await req(409,'POST',path(r),{...input,...extra},a.cookie)
  for(const extra of [{quantity_minor:0},{confirmed:false},{source:'auto'},{warehouse_id:w.id},{issue:true}])await req(400,'POST',path(r),{...input,...extra},a.cookie)
  await req(403,'POST',path(r),input,a.cookie,{'Sec-Fetch-Site':'cross-site'})
  assert.deepEqual(take(movementTables),before)
  f.db.exec("CREATE TRIGGER fixture_abort_replacement_proof BEFORE INSERT ON quarantine_custom_replacement_proofs BEGIN SELECT RAISE(ABORT,'proof fixture rollback'); END;")
  await req(500,'POST',path(r),input,a.cookie)
  assert.deepEqual(take(movementTables),before)
  f.db.exec('DROP TRIGGER fixture_abort_replacement_proof')
  const twins=await Promise.all([req([200,201],'POST',path(r),input,a.cookie),req([200,201],'POST',path(r),input,a.cookie)])
  assert.deepEqual(twins.map(r=>r.status).sort(),[200,201])
  const saved=twins.find(r=>r.status===201).data
  assert.deepEqual(Object.keys(saved.replacement).sort(),['uid','number','quantity_minor','source','status','created_at'].sort())
  assert.equal(saved.replacement.quantity_minor,1);assert.equal(saved.replacement.source,'purchased')
  const proof=f.db.prepare('SELECT * FROM quarantine_custom_replacement_proofs').get();assert.equal(proof.actor_id,a.id);assert.match(proof.account_uid,/^[a-f0-9-]{36}$/)
  assert.throws(()=>f.db.prepare('UPDATE quarantine_custom_replacement_proofs SET account_uid=? WHERE replacement_id=?').run(randomUUID(),proof.replacement_id),/immutable/)
  const newDemand=f.db.prepare('SELECT * FROM production_demands WHERE uid=?').get(saved.replacement.uid)
  assert.equal(newDemand.job_id,first.job.id);assert.equal(newDemand.variant_id,variant_id);assert.equal(newDemand.quantity_minor,1)
  assert.equal(f.db.prepare('SELECT count(*) n FROM production_demands').get().n,before.production_demands.length+1)
  assert.equal(f.db.prepare('SELECT count(*) n FROM production_demand_events').get().n,before.production_demand_events.length+1)
  assert.deepEqual(take(protectedTables),protectedBefore)
  await req(409,'POST',path(r),{...input,source:'manufactured'},a.cookie)
  await req(409,'POST',path(r),{...input,basis:saved.summary.basis},a.cookie)
  // Cancelled linked child never frees the cumulative earmark. Goods released
  // from Q can't generate new scoped replacement even if canonical legacy headroom exists.
  await req(201,'POST','/api/production-demands/'+saved.replacement.uid+'/cancel',{request_id:randomUUID(),revision:1,reason:'Synthetic cancelled replacement'})
  const cancelled=await review(r);assert.equal(cancelled.replaced_minor,2);assert.equal(cancelled.rows.find(x=>x.uid===saved.replacement.uid).status,'cancelled')
  await req(201,'POST',legacy+'/'+r.uid+'/commands',{request_id:randomUUID(),kind:'release',revision:r.revision,quantity_minor:3,reason:'Goods fit again'})
  const released=await review(r)
  assert.deepEqual([released.quarantined_minor,released.replaced_minor,released.remaining_minor,released.isolated_remaining_minor,released.available_minor,released.reason_code],[1,2,2,0,0,'custom_replacement_not_isolated'])
  await req(409,'POST',path(r),submit(released),a.cookie)
  // Same reviewed state with two distinct requests: only one can commit.
  const secondReview=await review(r2)
  const competing=await Promise.all([req([201,409],'POST',path(r2),submit(secondReview,2,'manufactured'),a.cookie),req([201,409],'POST',path(r2),submit(secondReview,2,'from_stock'),a.cookie)])
  assert.deepEqual(competing.map(x=>x.status).sort(),[201,409])
  const afterSecond=await review(r2);assert.equal(afterSecond.replaced_minor,2);assert.equal(afterSecond.available_minor,2)
  // Active source cancellation invalidates both prior review and fresh eligibility.
  const thirdReview=await review(r3)
  await req(201,'POST','/api/production-demands/'+third.d.uid+'/cancel',{request_id:randomUUID(),revision:1,reason:'Synthetic cancelled original'})
  await req(409,'POST',path(r3),submit(thirdReview),a.cookie)
  const inactive=await review(r3);assert.equal(inactive.reason_code,'replacement_original_inactive');assert.equal(inactive.available_minor,0)
  await req(409,'POST',path(r3),submit(inactive),a.cookie)
  const beforeReplay=take(movementTables)
  assert((await req(200,'POST',path(r),input,a.cookie)).data.replayed)
  assert.deepEqual(take(movementTables),beforeReplay)
  await req(200,'PATCH','/api/custom-access/roles/'+role.id,{revision:role.revision,name:role.name,grants:[read]})
  await req(401,'POST',path(r),input,a.cookie)
  const fresh=await login(a.email,password);await req(403,'GET',path(r),undefined,fresh);await req(403,'POST',path(r),input,fresh)
  assert.equal((await req(200,'GET','/api/auth/me',undefined,fresh)).data.draft_scope,undefined)
  assert.deepEqual(take(movementTables),beforeReplay)
  for(const name of protectedTables.filter(t=>!['quarantine_commands','quarantine_receipts'].includes(t)))assert.deepEqual(take([name])[name],protectedBefore[name],name)
  assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(),[])
 }finally{await f.close()}
})
