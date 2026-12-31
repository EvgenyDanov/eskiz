import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'

test('Сообщение о браке из неизменённой полученной тары и точное подтверждение кладовщиком',{timeout:150000},async()=>{
 const f=await makeStatsFixture({ESKIZ_CUSTOM_ACCESS_PILOT:'1'})
 try{
  const req=async(status,method,path,body,cookie=f.owner,headers={})=>{
   const r=await fetch(f.server.base+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie,...headers},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)})
   const raw=await r.text();assert.ok([status].flat().includes(r.status),method+' '+path+' '+r.status+' '+raw.slice(0,200));return {status:r.status,data:JSON.parse(raw),headers:r.headers}
  }
  const login=async(email,password)=>(await req(200,'POST','/api/auth/login',{email,password},'')).headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
  const password='Synthetic-Handoff-Receive-59'
  const read={id:'handling.handoffs.read',scope:'own'},receive={id:'handling.handoffs.receive',scope:'own'}
  const makeRole=async(name,grants,owner=f.owner)=>(await req(201,'POST','/api/custom-access/roles',{name,grants},owner)).data.role
  const account=async(name,role,owner=f.owner)=>{
   const email=name+'@example.test';const {account:a}=(await req(201,'POST','/api/custom-access/accounts',{name,email,password,role_id:role.id,department_codes:[]},owner)).data
   return {...a,cookie:await login(email,password)}
  }

  const report={id:'warehouse.defects.report',scope:'own'}
  const roleA=await makeRole('Получатель и брак',[read,receive,report]),a=await account('report-a',roleA)
  const b=await account('report-b',await makeRole('Другой получатель',[read,receive,report]))
  const viewer=await account('report-viewer',await makeRole('Без сообщения',[read,receive]))
  const missing=await account('report-missing',await makeRole('Нет чтения',[report]))
  const keeper=await account('report-keeper',await makeRole('Учёт брака',[{id:'warehouse.defects.read',scope:'all'},{id:'warehouse.defects.accept',scope:'all'}]))
  const foreign=await login('stats-other-owner@example.test',f.secrets[1]),foreignUser=await account('report-foreign',await makeRole('Foreign report',[read,receive,report],foreign),foreign)
  const base='/api/custom-workspace/my-handoffs',ownerBase='/api/custom-access/handling-handoffs',legacy='/api/handling-custody/commands'
  const warehouse=async(code)=>(await req(201,'POST','/api/inventory/warehouses',{code,name:'Склад '+code})).data.warehouse
  const w=await warehouse('HANDOFF-A'),w2=await warehouse('HANDOFF-B'),variant_id=f.variant.id
  await req(201,'POST','/api/inventory/documents',{kind:'opening',reason:'Synthetic',request_id:randomUUID(),lines:[{warehouse_id:w.id,variant_id,quantity_minor:30,revision:0}]})
  const loc=async(warehouse_id,code)=>(await req(201,'POST','/api/handling-custody/locations',{warehouse_id,code,name:code+' address',request_id:randomUUID()})).data.location
  const x=await loc(w.id,'CUT'),y=await loc(w.id,'PRINT'),z=await loc(w2.id,'OTHER')
  const buyer=(await req(200,'POST','/api/contacts',{name:'SECRET CUSTOMER',email:'secret@example.test'})).data
  const createUnit=async()=>{
   const job=(await req(200,'POST','/api/jobs',{contact_id:buyer.id,title:'SECRET DESIGN',notes:'SECRET CUSTOMER NOTE'})).data
   const d=(await req(201,'POST','/api/production-demands/job/'+job.id,{request_id:randomUUID(),variant_id,quantity_minor:5,source:'from_stock',purpose:'SECRET DEMAND PURPOSE'})).data.demand
   const unit=(await req(201,'POST','/api/handling-commands',{request_id:randomUUID(),kind:'create',reason:'Synthetic',demand_uid:d.uid,warehouse_id:w.id})).data.units[0]
   await req(201,'POST','/api/handling-commands',{request_id:randomUUID(),kind:'pack',reason:'Synthetic',unit_id:unit.id,revision:1,quantity_minor:5})
   await req(201,'POST',legacy,{kind:'place',request_id:randomUUID(),unit_id:unit.id,stock_revision:2,custody_revision:0,to_location_id:x.id,reason:'Synthetic initial position'})
   return unit.id
  }

  const u=await createUnit(),u2=await createUnit(),u3=await createUnit()
  const send=(unit_id,receiver_id,extra={})=>({request_id:randomUUID(),unit_id,stock_revision:2,custody_revision:1,to_location_id:y.id,receiver_id,reason:'Передача',physical_confirmed:true,...extra})
  const protectedTables=['inventory_positions','inventory_documents','inventory_movements','handling_events','handling_commands','handling_units','jobs','estimates','invoices','payments','production_demands','picking_tasks']
  const take=tables=>Object.fromEntries(tables.map(t=>[t,f.db.prepare('SELECT * FROM '+t).all()]))
  const t=(await req(201,'POST',ownerBase+'/dispatch',send(u,a.id))).data.transfer
  const path=base+'/'+t.id+'/defects'
  const reportBody=(x={})=>({request_id:randomUUID(),stock_revision:2,custody_revision:3,quantity_minor:2,reason:'Повреждение ткани',physical_confirmed:true,...x})
  const receipt=(t)=>({request_id:randomUUID(),stock_revision:t.stock_revision,custody_revision:t.custody_revision,quantity_minor:t.quantity_minor,reason:'Проверено',physical_confirmed:true})
  const expectReview=async(cookie=a.cookie)=> (await req(200,'GET',path,undefined,cookie)).data
  assert.equal((await expectReview()).can_report,false)
  await req(409,'POST',path,reportBody(),a.cookie)
  for(const user of [b,foreignUser])await req(404,'GET',path,undefined,user.cookie)
  for(const user of [viewer,missing,keeper])await req(403,'GET',path,undefined,user.cookie)
  assert(!(await req(200,'GET','/api/auth/me',undefined,missing.cookie)).data.capabilities.some(g=>g.id===report.id))
  assert((await req(200,'GET','/api/auth/me',undefined,a.cookie)).data.capabilities.some(g=>g.id===report.id))
  await req(201,'POST',base+'/'+t.id+'/receive',receipt(t),a.cookie)
  const initial=await expectReview();assert.equal(initial.available_minor,5);assert.equal(initial.custody_revision,3);assert.equal(initial.can_report,true)
  const before=take(protectedTables),reports=['quarantine_reports','quarantine_commands','quarantine_receipts','quarantine_custom_report_proofs'],empty=take(reports)
  const body=reportBody()
  await req(409,'POST',path,{...body,quantity_minor:6},a.cookie)
  await req(409,'POST',path,{...body,custody_revision:1},a.cookie)
  await req(400,'POST',path,{...body,variant_id:f.variant.id},a.cookie)
  await req(400,'POST',path,{...body,physical_confirmed:false},a.cookie)
  await req(403,'POST','/api/quarantine/reports',{request_id:randomUUID()},a.cookie)
  f.db.exec("CREATE TRIGGER fixture_abort_report BEFORE INSERT ON quarantine_custom_report_proofs BEGIN SELECT RAISE(ABORT,'proof fixture rollback'); END;")
  await req(500,'POST',path,body,a.cookie)
  assert.deepEqual(take(reports),empty)
  f.db.exec('DROP TRIGGER fixture_abort_report')
  const pair=await Promise.all([req([200,201],'POST',path,body,a.cookie),req([200,201],'POST',path,body,a.cookie)])
  assert.deepEqual(pair.map(r=>r.status).sort(),[200,201])
  const first=pair[0].data.report
  assert.equal(first.status,'reported');assert.equal((await expectReview()).available_minor,3)
  await req(409,'POST',path,{...body,quantity_minor:1},a.cookie)
  const competing=await Promise.all([req([201,409],'POST',path,reportBody({quantity_minor:3}),a.cookie),req([201,409],'POST',path,reportBody({quantity_minor:3}),a.cookie)])
  assert.deepEqual(competing.map(r=>r.status).sort(),[201,409])
  const second=competing.find(r=>r.status===201).data.report
  assert.equal((await expectReview()).available_minor,0)
  assert.deepEqual(take(protectedTables),before)
  assert.equal(f.db.prepare('SELECT count(*) n FROM quarantine_custom_report_proofs').get().n,2)
  const qp='/api/custom-workspace/defects/reports/',sources=(await req(200,'GET',qp+first.uid+'/sources',undefined,keeper.cookie)).data
  assert.equal(sources.received_source.unit_id,u)
  assert.deepEqual(sources.units.map(x=>x.id),[u]);assert.deepEqual(sources.cells,[]);assert.equal(sources.position.unassigned_minor,null)
  const accept={request_id:randomUUID(),revision:1,quantity_minor:2,reason:'Изоляция',source_kind:'handling',source_uid:u,source_revision:2,custody_revision:3,physical_confirmed:true}
  await req(409,'POST',qp+first.uid+'/accept',{...accept,source_uid:u2,custody_revision:1},keeper.cookie)
  const wrong={kind:'accept',request_id:randomUUID(),revision:1,reason:'Ошибка',source_kind:'unassigned',source_revision:sources.position.revision}
  await req(409,'POST','/api/quarantine/reports/'+first.uid+'/commands',wrong)
  assert.deepEqual(take(protectedTables),before)
  await req(201,'POST',qp+first.uid+'/accept',accept,keeper.cookie)
  const blocked=(await req(200,'GET',qp+second.uid+'/sources',undefined,keeper.cookie)).data
  assert(!blocked.received_source.eligible);assert.deepEqual(blocked.units,[])
  await req(409,'POST',qp+second.uid+'/accept',{...accept,request_id:randomUUID(),quantity_minor:3,source_revision:3},keeper.cookie)
  assert.equal((await expectReview()).reason_code,'custom_defect_report_source_changed')
  assert((await req(200,'POST',path,body,a.cookie)).data.replayed)
  const t2=(await req(201,'POST',ownerBase+'/dispatch',send(u2,a.id))).data.transfer
  await req(201,'POST',base+'/'+t2.id+'/receive',receipt(t2),a.cookie)
  const path2=base+'/'+t2.id+'/defects'
  await req(201,'POST',ownerBase+'/dispatch',send(u2,b.id,{custody_revision:3,to_location_id:x.id}))
  await req(409,'POST',path2,reportBody(),a.cookie)
  // Ordinary legacy report and alternative source acceptance remain valid.
  const legacyReport=(await req(201,'POST','/api/quarantine/reports',{request_id:randomUUID(),warehouse_id:w.id,variant_id,quantity_minor:1,reason:'Обычное сообщение'})).data.report
  const legacySrc=(await req(200,'GET','/api/quarantine/reports/'+legacyReport.uid+'/sources')).data
  await req(201,'POST','/api/quarantine/reports/'+legacyReport.uid+'/commands',{kind:'accept',request_id:randomUUID(),revision:1,reason:'Обычная изоляция',source_kind:'unassigned',source_revision:legacySrc.position.revision})
  await req(200,'PATCH','/api/custom-access/roles/'+roleA.id,{revision:roleA.revision,name:roleA.name,grants:[read,receive]})
  await req(401,'POST',path,body,a.cookie)
  const freshA=await login(a.email,password);await req(403,'POST',path,body,freshA)
  assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(),[])
  const untouched=protectedTables.filter(t=>!['handling_events','handling_commands'].includes(t))
  assert.deepEqual(take(untouched),Object.fromEntries(untouched.map(t=>[t,before[t]])))
 }finally{await f.close()}
})
