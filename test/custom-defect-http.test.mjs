import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'

test('Приёмка брака отдельным складским правом изолирует Q из точного источника без списания P и замены',{timeout:150000},async()=>{
 const f=await makeStatsFixture({ESKIZ_CUSTOM_ACCESS_PILOT:'1'})
 try{
  const req=async(status,method,path,body,cookie=f.owner,headers={})=>{
   const r=await fetch(f.server.base+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie,...headers},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)})
   const raw=await r.text();assert.ok([status].flat().includes(r.status),method+' '+path+' '+r.status+' '+raw.slice(0,200));return {status:r.status,data:JSON.parse(raw),headers:r.headers}
  }
  const login=async(email,password)=>(await req(200,'POST','/api/auth/login',{email,password},'')).headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
  const password='Synthetic-Defect-Accept-59'
  const read={id:'warehouse.defects.read',scope:'all'},acceptGrant={id:'warehouse.defects.accept',scope:'all'}
  const makeRole=async(name,grants,owner=f.owner)=>(await req(201,'POST','/api/custom-access/roles',{name,grants},owner)).data.role
  const account=async(name,role,owner=f.owner)=>{
   const email=name+'@example.test';const {account:a}=(await req(201,'POST','/api/custom-access/accounts',{name,email,password,role_id:role.id,department_codes:[]},owner)).data
   return {...a,cookie:await login(email,password)}
  }
  const role=await makeRole('Кладовщик брак',[read,acceptGrant]),a=await account('defect-accept',role)
  const viewer=await account('defect-reader',await makeRole('Просмотр брака',[read]))
  const missing=await account('defect-missing',await makeRole('Неполное право',[acceptGrant]))
  const other=await account('defect-other',await makeRole('Отбор',[{id:'warehouse.picking.read',scope:'all'}]))
  const foreign=await login('stats-other-owner@example.test',f.secrets[1]),foreignUser=await account('defect-foreign',await makeRole('Foreign defect',[read,acceptGrant],foreign),foreign)
  const base='/api/custom-workspace/defects/reports',legacy='/api/quarantine/reports'
  assert.match((await req(200,'GET','/api/auth/me',undefined,a.cookie)).data.draft_scope,/^[A-Za-z0-9_-]{43}$/)
  assert.equal((await req(200,'GET','/api/auth/me',undefined,viewer.cookie)).data.draft_scope,undefined)
  assert(!(await req(200,'GET','/api/auth/me',undefined,missing.cookie)).data.capabilities.some(g=>g.id===acceptGrant.id))
  await req(400,'POST','/api/custom-access/roles',{name:'Недоказанный склад',grants:[{...read,scope:'department'}]})
  await req(403,'GET',base,undefined,missing.cookie);await req(403,'GET',base,undefined,other.cookie)
  await req(403,'GET','/api/custom-workspace/cells',undefined,a.cookie)
  const warehouse=async(code)=>(await req(201,'POST','/api/inventory/warehouses',{code,name:'Склад '+code})).data.warehouse
  const w=await warehouse('DEFECT-W'),w2=await warehouse('DEFECT-OTHER'),variant_id=f.variant.id
  await req(201,'POST','/api/inventory/documents',{kind:'opening',reason:'Synthetic',request_id:randomUUID(),lines:[{warehouse_id:w.id,variant_id,quantity_minor:30,revision:0},{warehouse_id:w2.id,variant_id,quantity_minor:5,revision:0}]})
  const cell=async(code,warehouse_id)=>(await req(201,'POST','/api/storage/locations',{kind:'bin',name:code,code,warehouse_id,parent_uid:null})).data.location
  const x=await cell('A1',w.id),y=await cell('B1',w2.id)
  for(const [bin,q] of [[x,10],[y,5]])await req(201,'POST','/api/storage/commands',{request_id:randomUUID(),kind:'place',variant_id,quantity_minor:q,to_uid:bin.uid,to_revision:0})
  const buyer=(await req(200,'POST','/api/contacts',{name:'SECRET CUSTOMER',email:'secret@example.test'})).data
  const job=async()=>(await req(200,'POST','/api/jobs',{contact_id:buyer.id,title:'SECRET DESIGN',notes:'SECRET CUSTOMER NOTE'})).data
  const demand=async(j,quantity_minor)=>(await req(201,'POST','/api/production-demands/job/'+j.id,{request_id:randomUUID(),variant_id,quantity_minor,source:'from_stock',purpose:'SECRET DEMAND PURPOSE'})).data.demand
  const d=await demand(await job(),5),d2=await demand(await job(),8)
  const hu=(await req(201,'POST','/api/handling-commands',{request_id:randomUUID(),kind:'create',reason:'Synthetic',demand_uid:d.uid,warehouse_id:w.id})).data.units[0]
  await req(201,'POST','/api/handling-commands',{request_id:randomUUID(),kind:'pack',reason:'Synthetic',unit_id:hu.id,revision:1,quantity_minor:4})
  const reservation=(await req(201,'POST','/api/picking/tasks',{request_id:randomUUID(),demand_uid:d2.uid,warehouse_id:w.id,assigned_id:f.worker.id,requested_minor:8,allow_partial:false,reason:'Synthetic reserve',lines:[{location_uid:x.uid,quantity_minor:8,stock_revision:1}]})).data.task
  const report=async(quantity_minor,demand_uid=null,warehouse_id=w.id)=>(await req(201,'POST',legacy,{request_id:randomUUID(),warehouse_id,variant_id,quantity_minor,reason:'SECRET DEFECT NOTE',...(demand_uid?{demand_uid}:{})},f.worker.cookie)).data.report
  const cellReport=await report(2),badCell=await report(3),unitReport=await report(2,d.uid),looseReport=await report(3),otherWarehouse=await report(1,null,w2.id)
  const path=r=>base+'/'+r.uid
  const protectedTables=['inventory_positions','inventory_documents','inventory_movements','jobs','estimates','invoices','payments','production_demands','quarantine_replacements','quarantine_scrap_links','picking_tasks','picking_commands','picking_line_results']
  const movementTables=['storage_events','handling_events','quarantine_commands','quarantine_receipts','quarantine_custom_accept_proofs']
  const take=tables=>Object.fromEntries(tables.map(t=>[t,f.db.prepare('SELECT * FROM '+t).all()]))
  const protectedBefore=take(protectedTables),before=take(movementTables)
  const list=(await req(200,'GET',base+'?status=reported',undefined,a.cookie)).data
  assert.equal(list.total,5);assert(!JSON.stringify(list).includes('SECRET'))
  assert.equal((await req(200,'GET',base,undefined,foreignUser.cookie)).data.total,0)
  assert.equal((await req(200,'GET',path(otherWarehouse),undefined,a.cookie)).data.report.warehouse_id,w2.id)
  await req(404,'GET',path(cellReport),undefined,foreignUser.cookie)
  const detail=await req(200,'GET',path(cellReport),undefined,viewer.cookie)
  assert.match(detail.headers.get('cache-control'),/no-store/)
  const row=detail.data.report
  assert.deepEqual(Object.keys(row).sort(),['uid','display_code','warehouse_id','warehouse','sku','item_name','unit','precision','job_number','status','reported_minor','quarantined_minor','released_minor','scrapped_minor','revision','created_at','source_kind','can_accept'].sort())
  assert.equal(row.can_accept,false);assert.equal(row.quarantined_minor,0)
  assert(!JSON.stringify(row).includes('SECRET'))
  await req(403,'GET',path(cellReport)+'/sources',undefined,viewer.cookie)
  const sources=(await req(200,'GET',path(cellReport)+'/sources',undefined,a.cookie)).data
  assert.equal(sources.position.unassigned_minor,16);assert.equal(sources.position.reserved_minor,8)
  assert.deepEqual(sources.cells.map(c=>[c.uid,c.quantity_minor,c.available_minor]),[[x.uid,10,2]])
  assert.equal(sources.units.length,0)
  const accept=(r,source_kind,source_revision,extra={})=>({request_id:randomUUID(),revision:r.revision,quantity_minor:r.reported_minor,reason:'Physical acceptance',source_kind,source_revision,physical_confirmed:true,...extra})
  const body=accept(cellReport,'cell',1,{source_uid:x.uid})
  await req(403,'POST',path(cellReport)+'/accept',body,viewer.cookie)
  await req(403,'POST',legacy,{},a.cookie);await req(403,'POST',legacy+'/'+cellReport.uid+'/commands',body,a.cookie)
  await req(403,'POST',legacy+'/'+cellReport.uid+'/replacements',{quantity_minor:2},a.cookie)
  await req(403,'POST',base,{},a.cookie)
  for(const extra of [{kind:'scrap'},{position_revision:1},{quantity_minor:1},{physical_confirmed:false}])await req(extra.quantity_minor===1?409:400,'POST',path(cellReport)+'/accept',{...body,...extra},a.cookie)
  await req(409,'POST',path(badCell)+'/accept',accept(badCell,'cell',1,{source_uid:x.uid}),a.cookie)
  await req(409,'POST',path(cellReport)+'/accept',{...body,source_uid:y.uid},a.cookie)
  await req(409,'POST',path(cellReport)+'/accept',{...body,source_revision:999},a.cookie)
  await req(403,'POST',path(cellReport)+'/accept',body,a.cookie,{'Sec-Fetch-Site':'cross-site'})
  assert.deepEqual(take(movementTables),before)
  f.db.exec("CREATE TRIGGER fixture_abort_defect_proof BEFORE INSERT ON quarantine_custom_accept_proofs BEGIN SELECT RAISE(ABORT,'acceptance fixture rollback'); END;")
  await req(500,'POST',path(cellReport)+'/accept',body,a.cookie)
  assert.deepEqual(take(movementTables),before)
  f.db.exec('DROP TRIGGER fixture_abort_defect_proof')
  const twins=await Promise.all([req([200,201],'POST',path(cellReport)+'/accept',body,a.cookie),req([200,201],'POST',path(cellReport)+'/accept',body,a.cookie)])
  assert.deepEqual(twins.map(r=>r.status).sort(),[200,201])
  const accepted=twins.find(r=>r.status===201).data.report
  assert.deepEqual([accepted.status,accepted.reported_minor,accepted.quarantined_minor,accepted.released_minor,accepted.scrapped_minor,accepted.source_kind],['quarantine',2,2,0,0,'cell'])
  const proof=f.db.prepare('SELECT * FROM quarantine_custom_accept_proofs').get();assert.equal(proof.actor_id,a.id);assert.match(proof.account_uid,/^[a-f0-9-]{36}$/)
  assert.throws(()=>f.db.prepare('UPDATE quarantine_custom_accept_proofs SET account_uid=? WHERE command_id=?').run(randomUUID(),proof.command_id),/immutable/)
  assert.equal(f.db.prepare('SELECT quantity_minor FROM storage_current WHERE location_uid=? AND variant_id=?').get(x.uid,variant_id).quantity_minor,8)
  assert.equal(f.db.prepare('SELECT reserved_minor FROM picking_line_current WHERE task_uid=?').get(reservation.uid).reserved_minor,8)
  assert.deepEqual(take(protectedTables),protectedBefore)
  const looseSources=(await req(200,'GET',path(looseReport)+'/sources',undefined,a.cookie)).data
  assert.equal(looseSources.position.unassigned_minor,16)
  await req(201,'POST',path(looseReport)+'/accept',accept(looseReport,'unassigned',looseSources.position.revision),a.cookie)
  // Same demand/SKU/warehouse container can be isolated only after receipt.
  const loc=async(code)=>(await req(201,'POST','/api/handling-custody/locations',{warehouse_id:w.id,code,name:code+' address',request_id:randomUUID()})).data.location
  const l1=await loc('FLOOR'),l2=await loc('REVIEW'),custody='/api/handling-custody/commands'
  await req(201,'POST',custody,{kind:'place',request_id:randomUUID(),unit_id:hu.id,stock_revision:2,custody_revision:0,to_location_id:l1.id,reason:'Synthetic'})
  const sent=(await req(201,'POST',custody,{kind:'dispatch',request_id:randomUUID(),unit_id:hu.id,stock_revision:2,custody_revision:1,to_location_id:l2.id,receiver_id:f.worker.id,reason:'Synthetic'})).data.transfer
  const blocked=(await req(200,'GET',path(unitReport)+'/sources',undefined,a.cookie)).data
  assert.equal(blocked.units.length,0);assert.equal(blocked.blocked_in_transit_minor,4)
  await req(409,'POST',path(unitReport)+'/accept',accept(unitReport,'handling',2,{source_uid:hu.id,custody_revision:2}),a.cookie)
  await req(201,'POST',custody,{kind:'receive',request_id:randomUUID(),dispatch_id:sent.id,custody_revision:sent.custody_revision,quantity_minor:sent.quantity_minor,reason:'Confirmed receipt'},f.worker.cookie)
  const available=(await req(200,'GET',path(unitReport)+'/sources',undefined,a.cookie)).data
  assert.equal(available.blocked_in_transit_minor,0);assert.equal(available.units.length,1);assert.equal(available.units[0].id,hu.id)
  const u=available.units[0]
  await req(409,'POST',path(unitReport)+'/accept',accept(unitReport,'handling',u.revision,{source_uid:hu.id,custody_revision:1}),a.cookie)
  await req(201,'POST',path(unitReport)+'/accept',accept(unitReport,'handling',u.revision,{source_uid:hu.id,custody_revision:u.custody_revision}),a.cookie)
  assert.equal(f.db.prepare('SELECT quantity_minor FROM handling_current WHERE id=?').get(hu.id).quantity_minor,2)
  assert.equal(f.db.prepare('SELECT quantity_minor FROM inventory_positions WHERE warehouse_id=? AND variant_id=?').get(w.id,variant_id).quantity_minor,30)
  assert.equal(f.db.prepare('SELECT sum(quarantined_minor) n FROM quarantine_current WHERE warehouse_id=?').get(w.id).n,7)
  const final=take(movementTables)
  assert.deepEqual(take(protectedTables),protectedBefore)
  const replay=(await req(200,'POST',path(cellReport)+'/accept',body,a.cookie)).data
  assert(replay.replayed);assert.deepEqual(take(movementTables),final)
  // Revoked acceptance keeps read-only visibility and cannot replay a write.
  await req(200,'PATCH','/api/custom-access/roles/'+role.id,{revision:role.revision,name:role.name,grants:[read]})
  await req(401,'POST',path(cellReport)+'/accept',body,a.cookie)
  const fresh=await login(a.email,password);assert.equal((await req(200,'GET','/api/auth/me',undefined,fresh)).data.draft_scope,undefined)
  await req(403,'POST',path(cellReport)+'/accept',body,fresh);await req(403,'GET',path(badCell)+'/sources',undefined,fresh)
  assert.equal((await req(200,'GET',path(badCell),undefined,fresh)).data.report.can_accept,false)
  assert.deepEqual(take(movementTables),final)
  assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(),[])
 }finally{await f.close()}
})
