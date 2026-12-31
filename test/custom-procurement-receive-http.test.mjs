import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'

test('Приёмка закупки отдельным правом приходует только фактически подтверждённое количество в точный склад без размещения',{timeout:150000},async()=>{
 const f=await makeStatsFixture({ESKIZ_CUSTOM_ACCESS_PILOT:'1'})
 try{
  const req=async(status,method,path,body,cookie=f.owner,headers={})=>{
   const r=await fetch(f.server.base+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie,...headers},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)})
   const raw=await r.text();let data;try{data=JSON.parse(raw)}catch{data=raw}
   assert.ok([status].flat().includes(r.status),method+' '+path+' '+r.status+' '+raw.slice(0,200));return {status:r.status,data,headers:r.headers}
  }
  const login=async(email,password)=>(await req(200,'POST','/api/auth/login',{email,password},'')).headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
  const password='Synthetic-Procurement-Receipt-59'
  const roleUser=async(name,grants,owner=f.owner)=>{
   const role=(await req(201,'POST','/api/custom-access/roles',{name,grants},owner)).data.role,email=name+'@example.test'
   const account=(await req(201,'POST','/api/custom-access/accounts',{name,email,password,role_id:role.id,department_codes:[]},owner)).data.account
   return {role,account,email,cookie:await login(email,password)}
  }
  const read={id:'procurement.requests.read',scope:'all'},receive={id:'procurement.requests.receive',scope:'all'},confirm={id:'procurement.requests.confirm',scope:'all'}
  const a=await roleUser('proc-receive-a',[read,receive]),b=await roleUser('proc-receive-b',[read,receive]),confirmer=await roleUser('proc-receive-confirmer',[read,confirm]),viewer=await roleUser('proc-receive-viewer',[read]),missing=await roleUser('proc-receive-missing',[receive])
  const foreignOwner=await login('stats-other-owner@example.test',f.secrets[1]),foreign=await roleUser('proc-receive-foreign',[read,receive],foreignOwner)
  const base='/api/custom-workspace/procurement',legacy='/api/procurement/demands',orders='/api/procurement/orders/'
  const path=(d,p)=>base+'/demands/'+d.uid+'/orders/'+p.uid+'/receive'
  const me=(await req(200,'GET','/api/auth/me',undefined,a.cookie)).data
  assert(me.capabilities.some(g=>g.id===receive.id));assert(!me.capabilities.some(g=>g.id===confirm.id));assert.match(me.draft_scope,/^[A-Za-z0-9_-]{43}$/)
  assert(!(await req(200,'GET','/api/auth/me',undefined,missing.cookie)).data.capabilities.some(g=>g.id===receive.id))
  assert.equal((await req(200,'GET','/api/auth/me',undefined,viewer.cookie)).data.draft_scope,undefined)
  await req(400,'POST','/api/custom-access/roles',{name:'Недоказанный отдел',grants:[{...receive,scope:'department'}]})
  const variant_id=f.kgVariant.id,w=(await req(201,'POST','/api/inventory/warehouses',{code:'PROC-RECV',name:'Склад закупки'})).data.warehouse
  const w2=(await req(201,'POST','/api/inventory/warehouses',{code:'PROC-RECV-OTHER',name:'Другой склад'})).data.warehouse
  const contact=async(name)=>(await req(200,'POST','/api/contacts',{name,email:'secret@example.test',notes:'SECRET_NOTE'})).data
  const supplierA=await contact('Поставщик A'),supplierB=await contact('Поставщик B'),client=await contact('SECRET_CLIENT')
  const job=(await req(200,'POST','/api/jobs',{contact_id:client.id,title:'SECRET_ORDER'})).data
  const d=(await req(201,'POST','/api/production-demands/job/'+job.id,{variant_id,quantity_minor:10000,source:'purchased',purpose:'SECRET_PURPOSE',request_id:randomUUID()})).data.demand
  const otherDemand=(await req(201,'POST','/api/production-demands/stock',{variant_id,quantity_minor:2000,source:'purchased',purpose:'Other demand',request_id:randomUUID()})).data.demand
  const choose=async(c)=>{
   const r=(await req(200,'GET','/api/procurement/suppliers?q='+encodeURIComponent(c.name))).data.rows.find(x=>x.contact_id===c.id)
   return {contact_id:r.contact_id,selection_sha256:r.selection_sha256,confirmed:true}
  }
  const draft=async(d,c,quantity_minor)=>(await req(201,'POST',legacy+'/'+d.uid,{request_id:randomUUID(),warehouse_id:w.id,quantity_minor,...(c?{supplier:await choose(c)}:{supplier_reference:'SECRET_LEGACY_ARBITRARY_REFERENCE'})})).data.order
  const confirmOrder=async p=>(await req(201,'POST',orders+p.uid+'/confirm',{request_id:randomUUID(),revision:1,reference:'SECRET_EXTERNAL_REFERENCE',confirmed:true})).data.order
  const p1=await confirmOrder(await draft(d,supplierB,3000)),changed=await confirmOrder(await draft(d,supplierA,1000)),p2=await draft(d,supplierB,1000),manual=await confirmOrder(await draft(d,null,500)),other=await confirmOrder(await draft(otherDemand,supplierB,1000))
  const review=async(p,user=a,demand=d)=>(await req(200,'GET',path(demand,p),undefined,user.cookie)).data
  const closed=await review(p2);assert.equal(closed.reason_code,'custom_procurement_receipt_not_open')
  const opening=await review(p1);assert.equal(opening.reason_code,'custom_procurement_receipt_opening');assert.equal(opening.position_known,false);assert.equal(opening.position_revision,null)
  assert.equal((await review(manual)).reason_code,'custom_procurement_supplier_stale')
  for(const user of [confirmer,viewer,missing])await req(403,'GET',path(d,p1),undefined,user.cookie)
  await req(404,'GET',path(d,p1),undefined,foreign.cookie);await req(404,'GET',path(d,other),undefined,a.cookie)
  const open=(variant_id,quantity_minor)=>req(201,'POST','/api/inventory/documents',{kind:'opening',reason:'Verified opening',request_id:randomUUID(),lines:[{warehouse_id:w.id,variant_id,quantity_minor,revision:0}]})
  await open(variant_id,1000)
  const initial=await review(p1);assert(initial.can_receive);assert(initial.position_known);assert.equal(initial.position_revision,1);assert.equal(initial.order.remaining_minor,3000);assert.equal(initial.demand.precision,3)
  assert.notEqual((await review(p1,b)).basis,initial.basis)
  assert(!JSON.stringify(initial).includes('SECRET'))
  const form=(r,quantity_minor=1000,extra={})=>({request_id:randomUUID(),basis:r.basis,revision:r.revision,warehouse_id:r.order.warehouse_id,warehouse_revision:r.warehouse_revision,position_revision:r.position_revision,
   sku:r.demand.sku,unit:r.demand.unit,precision:r.demand.precision,quantity_minor,receipt_reference:'SECRET_DELIVERY_NOTE',physical_receipt_confirmed:true,...extra})
  const body=form(initial)
  await req(400,'POST',path(d,p1),{...body,physical_receipt_confirmed:false},a.cookie)
  await req(400,'POST',path(d,p1),{...body,receipt_reference:' '},a.cookie)
  await req(400,'POST',path(d,p1),{...body,amount_minor:10},a.cookie)
  await req(400,'POST',path(d,p1),{...body,quantity_minor:0},a.cookie)
  await req(409,'POST',path(d,p1),{...body,quantity_minor:3001},a.cookie)
  for(const diff of [{warehouse_id:w2.id},{sku:'OTHER'},{unit:'piece'},{precision:0}])await req(409,'POST',path(d,p1),{...body,...diff},a.cookie)
  await req(409,'POST',path(d,p1),body,b.cookie)
  await req(403,'POST',path(d,p1),body,confirmer.cookie)
  await req(403,'POST',orders+p1.uid+'/receive',{},a.cookie)
  await req(403,'POST',orders+p2.uid+'/confirm',{},a.cookie)
  await req(403,'POST','/api/inventory/documents',{},a.cookie)
  await req(409,'POST',path(d,manual),body,a.cookie)
  const staleSupplier=await review(changed)
  await req(200,'PUT','/api/contacts/'+supplierA.id,{name:'Изменённый поставщик A'})
  assert.equal((await review(changed)).reason_code,'custom_procurement_supplier_stale')
  await req(409,'POST',path(d,changed),form(staleSupplier),a.cookie)
  // Exact warehouse revision changes even with the same physical identity.
  await req(201,'PUT','/api/inventory/warehouses/'+w.id,{revision:1,name:'Склад закупки 2'})
  await req(409,'POST',path(d,p1),body,a.cookie)
  const afterWarehouse=await review(p1);assert.equal(afterWarehouse.warehouse_revision,2)
  // A verified stocktake with no quantity change still changes position rev.
  await req(201,'POST','/api/inventory/documents',{kind:'stocktake',reason:'Verified same count',request_id:randomUUID(),lines:[{warehouse_id:w.id,variant_id,quantity_minor:1000,revision:1}]})
  const afterStock=await review(p1);assert.equal(afterStock.position_revision,2)
  await req(409,'POST',path(d,p1),form(afterWarehouse),a.cookie)
  assert.notEqual(afterStock.basis,afterWarehouse.basis)
  const temp=await draft(d,supplierB,100)
  await req(201,'POST',orders+temp.uid+'/cancel',{request_id:randomUUID(),revision:1,received_minor:0,reference:'Legacy cancelled',confirmed:true})
  const current=await review(p1);assert.notEqual(current.basis,afterStock.basis);assert.equal(current.demand.planned_minor,afterStock.demand.planned_minor)
  await req(409,'POST',path(d,p1),form(afterStock),a.cookie)
  // Current specification hold is checked even when an actual legacy
  // confirmation and verified opening already exist.
  const specJob=(await req(201,'POST','/api/jobs/create/structured',{request_id:randomUUID(),contact_id:client.id,title:'SECRET_SPEC',line_sizes:[{catalog_variant_id:f.variant.id,sku:'PRIVATE-STATS-SKU',sizes:{M:3}}]})).data
  const specPath='/api/order-workspace/job/'+specJob.id+'/spec-revisions'
  const capture=async()=>{const p=(await req(200,'GET',specPath)).data;return (await req(200,'POST',specPath,{base_id:p.latest_id,source_hash:p.source_hash,request_id:randomUUID()})).data.revision}
  const v=await capture()
  await req(200,'POST',specPath+'/'+v.id+'/events',{action:'submit',expected_status:'draft',hash:v.hash,request_id:randomUUID()})
  await req(200,'POST',specPath+'/'+v.id+'/events',{action:'approve',expected_status:'submitted',hash:v.hash,request_id:randomUUID(),source:'email',client_name:'SECRET_CLIENT',client_at:new Date().toISOString(),evidence:'SECRET_APPROVAL'})
  const matPath=specPath+'/'+v.id+'/material-demands',mat=(await req(200,'GET',matPath)).data.positions[0]
  const held=(await req(200,'POST',matPath,{request_id:randomUUID(),spec_sha256:v.hash,position_index:mat.position_index,review_sha256:mat.review_sha256,source:'purchased',reason:'Synthetic',verified:true})).data.demand
  const heldP=await confirmOrder(await draft(held,supplierB,3))
  await open(f.variant.id,0)
  const heldBefore=await review(heldP,a,held);assert(heldBefore.can_receive)
  await req(200,'PUT','/api/jobs/'+specJob.id,{notes:'SECRET_LATER_SPEC'});await capture()
  assert.equal((await review(heldP,a,held)).reason_code,'custom_procurement_demand_closed')
  await req(409,'POST',path(held,heldP),form(heldBefore,1),a.cookie)
  const protectedTables=['production_demands','production_demand_events','picking_tasks','picking_commands','picking_lines','storage_current','handling_current','production_tasks','production_execution_plans','jobs','estimates','invoices','payments','contacts','purchase_orders','po_lines','email_log','messages','webhook_deliveries','procurement_receipt_evidence','procurement_orders','procurement_counterparties']
  const changes=['inventory_positions','inventory_documents','inventory_movements','procurement_events','procurement_custom_receipt_proofs']
  const take=tables=>Object.fromEntries(tables.map(t=>[t,f.db.prepare('SELECT * FROM '+t).all()]))
  const position=()=>f.db.prepare('SELECT quantity_minor,revision,last_document_id FROM inventory_positions WHERE warehouse_id=? AND variant_id=?').get(w.id,variant_id)
  const before=take(protectedTables),beforeChanges=take(changes),valid=form(await review(p1))
  assert.equal(position().quantity_minor,1000)
  f.db.exec("CREATE TRIGGER fixture_abort_procurement_receipt BEFORE INSERT ON procurement_custom_receipt_proofs BEGIN SELECT RAISE(ABORT,'proof fixture rollback'); END;")
  await req(500,'POST',path(d,p1),valid,a.cookie)
  assert.deepEqual(take(changes),beforeChanges)
  f.db.exec('DROP TRIGGER fixture_abort_procurement_receipt')
  const pair=await Promise.all([req([200,201],'POST',path(d,p1),valid,a.cookie),req([200,201],'POST',path(d,p1),valid,a.cookie)])
  assert.deepEqual(pair.map(r=>r.status).sort(),[200,201])
  const result=pair[0].data
  assert.equal(result.order.uid,p1.uid);assert.equal(result.order.status,'partial');assert.equal(result.order.received_minor,1000)
  assert.equal(result.receipt.quantity_minor,1000);assert.equal(result.receipt.status,'received')
  assert(!JSON.stringify(result).includes('SECRET'))
  assert.equal(position().quantity_minor,2000);assert.equal(position().revision,3)
  assert.equal(take(changes).inventory_documents.length,beforeChanges.inventory_documents.length+1)
  assert.equal(take(changes).inventory_movements.length,beforeChanges.inventory_movements.length+1)
  assert.deepEqual(take(protectedTables),before)
  assert.equal(f.db.prepare("SELECT count(*) n FROM procurement_custom_receipt_proofs").get().n,1)
  const proof=f.db.prepare('SELECT p.*,e.reference,e.inventory_document_id FROM procurement_custom_receipt_proofs p JOIN procurement_events e ON e.id=p.event_id').get()
  assert.equal(proof.actor_id,a.account.id);assert.equal(proof.position_revision_before,2);assert.equal(proof.reference,'SECRET_DELIVERY_NOTE')
  assert.throws(()=>f.db.prepare('UPDATE procurement_custom_receipt_proofs SET account_uid=? WHERE event_id=?').run(randomUUID(),proof.event_id),/immutable/)
  await req(409,'POST',path(d,p1),{...valid,quantity_minor:999},a.cookie)
  const next=await review(p1);assert.equal(next.order.remaining_minor,2000)
  const b1=form(next,2000),b2=form(next,2000)
  const competing=await Promise.all([req([201,409],'POST',path(d,p1),b1,a.cookie),req([201,409],'POST',path(d,p1),b2,a.cookie)])
  assert.deepEqual(competing.map(r=>r.status).sort(),[201,409])
  const full=competing.find(r=>r.status===201).data;assert.equal(full.order.status,'received');assert.equal(position().quantity_minor,4000);assert.equal(position().revision,4)
  assert.equal((await review(p1)).reason_code,'custom_procurement_receipt_not_open')
  const latestDoc=position().last_document_id
  await req(403,'POST','/api/inventory/documents/'+latestDoc+'/reverse',{},a.cookie)
  // Only an independently authorized actual reversal changes physical stock;
  // the exact receipt replay must report that reversal, not add the stock again.
  await req(201,'POST','/api/inventory/documents/'+latestDoc+'/reverse',{request_id:randomUUID(),reason:'Actual wrong receipt',lines:[{warehouse_id:w.id,variant_id,revision:4}]})
  const afterReverse=take(changes)
  const replay=(await req(200,'POST',path(d,p1),competing[0].status===201?b1:b2,a.cookie)).data
  assert(replay.replayed);assert.equal(replay.receipt.status,'reversed');assert.equal(replay.order.status,'partial');assert.equal(replay.order.received_minor,1000)
  assert.deepEqual(take(changes),afterReverse);assert.equal(position().quantity_minor,2000)
  assert.deepEqual(take(protectedTables),before)
  await req(200,'PUT','/api/contacts/'+supplierB.id,{name:'Изменённый поставщик B'})
  assert.equal((await review(p1)).reason_code,'custom_procurement_supplier_stale')
  const originalReplay=(await req(200,'POST',path(d,p1),valid,a.cookie)).data;assert(originalReplay.replayed);assert.equal(originalReplay.receipt.status,'received')
  assert.deepEqual(take(changes),afterReverse)
  await req(200,'PATCH','/api/custom-access/roles/'+a.role.id,{revision:a.role.revision,name:a.role.name,grants:[read]})
  await req(401,'POST',path(d,p1),valid,a.cookie)
  const freshA=await login(a.email,password);await req(403,'POST',path(d,p1),valid,freshA);await req(403,'GET',path(d,p1),undefined,freshA)
  assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(),[])
 }finally{await f.close()}
})
