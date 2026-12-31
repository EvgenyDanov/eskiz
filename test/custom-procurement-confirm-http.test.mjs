import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'

test('Подтверждение уже размещённой закупки отдельным правом записывает только существующий черновик',{timeout:150000},async()=>{
 const f=await makeStatsFixture({ESKIZ_CUSTOM_ACCESS_PILOT:'1'})
 try{
  const req=async(status,method,path,body,cookie=f.owner,headers={})=>{
   const r=await fetch(f.server.base+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie,...headers},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)})
   const raw=await r.text();let data;try{data=JSON.parse(raw)}catch{data=raw}
   assert.ok([status].flat().includes(r.status),method+' '+path+' '+r.status+' '+raw.slice(0,200));return {status:r.status,data,headers:r.headers}
  }
  const login=async(email,password)=>(await req(200,'POST','/api/auth/login',{email,password},'')).headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
  const password='Synthetic-Procurement-Confirmation-59'
  const roleUser=async(name,grants,owner=f.owner)=>{
   const role=(await req(201,'POST','/api/custom-access/roles',{name,grants},owner)).data.role,email=name+'@example.test'
   const account=(await req(201,'POST','/api/custom-access/accounts',{name,email,password,role_id:role.id,department_codes:[]},owner)).data.account
   return {role,account,email,cookie:await login(email,password)}
  }
  const read={id:'procurement.requests.read',scope:'all'},confirm={id:'procurement.requests.confirm',scope:'all'},create={id:'procurement.requests.create',scope:'all'}
  const a=await roleUser('proc-confirm-a',[read,confirm]),b=await roleUser('proc-confirm-b',[read,confirm]),creator=await roleUser('proc-confirm-creator',[read,create]),viewer=await roleUser('proc-confirm-viewer',[read]),missing=await roleUser('proc-confirm-missing',[confirm])
  const foreignOwner=await login('stats-other-owner@example.test',f.secrets[1]),foreign=await roleUser('proc-confirm-foreign',[read,confirm],foreignOwner)
  const base='/api/custom-workspace/procurement',legacy='/api/procurement/demands',orders='/api/procurement/orders/'
  const path=(d,p)=>base+'/demands/'+d.uid+'/orders/'+p.uid+'/confirm'
  const me=(await req(200,'GET','/api/auth/me',undefined,a.cookie)).data
  assert(me.capabilities.some(g=>g.id===confirm.id));assert(!me.capabilities.some(g=>g.id===create.id));assert.match(me.draft_scope,/^[A-Za-z0-9_-]{43}$/)
  assert(!(await req(200,'GET','/api/auth/me',undefined,missing.cookie)).data.capabilities.some(g=>g.id===confirm.id))
  assert.equal((await req(200,'GET','/api/auth/me',undefined,viewer.cookie)).data.draft_scope,undefined)
  await req(400,'POST','/api/custom-access/roles',{name:'Недоказанный отдел',grants:[{...confirm,scope:'department'}]})
  const variant_id=f.kgVariant.id,w=(await req(201,'POST','/api/inventory/warehouses',{code:'PROC-CONF',name:'Склад закупки'})).data.warehouse
  const contact=async(name)=>(await req(200,'POST','/api/contacts',{name,email:'secret@example.test',notes:'SECRET_NOTE'})).data
  const supplierA=await contact('Поставщик A'),supplierB=await contact('Поставщик B'),client=await contact('SECRET_CLIENT')
  const job=(await req(200,'POST','/api/jobs',{contact_id:client.id,title:'SECRET_ORDER'})).data
  const d=(await req(201,'POST','/api/production-demands/job/'+job.id,{variant_id,quantity_minor:5000,source:'purchased',purpose:'SECRET_PURPOSE',request_id:randomUUID()})).data.demand
  const otherDemand=(await req(201,'POST','/api/production-demands/stock',{variant_id,quantity_minor:2000,source:'purchased',purpose:'Other demand',request_id:randomUUID()})).data.demand
  const choose=async(c)=>{
   const r=(await req(200,'GET','/api/procurement/suppliers?q='+encodeURIComponent(c.name))).data.rows.find(x=>x.contact_id===c.id)
   return {contact_id:r.contact_id,selection_sha256:r.selection_sha256,confirmed:true}
  }
  const draft=async(d,c,quantity_minor)=>(await req(201,'POST',legacy+'/'+d.uid,{request_id:randomUUID(),warehouse_id:w.id,quantity_minor,...(c?{supplier:await choose(c)}:{supplier_reference:'SECRET_LEGACY_ARBITRARY_REFERENCE'})})).data.order
  const p1=await draft(d,supplierA,1000),p2=await draft(d,supplierB,1000),p3=await draft(d,supplierB,1000),manual=await draft(d,null,500),other=await draft(otherDemand,supplierB,1000)
  const review=async(p,user=a,demand=d)=>(await req(200,'GET',path(demand,p),undefined,user.cookie)).data
  const first=await review(p1),initial=await review(p2);assert(initial.can_confirm);assert.match(initial.basis,/^[0-9a-f]{64}$/);assert.equal(initial.revision,1);assert.equal(initial.warehouse_revision,1)
  assert.notEqual((await review(p2,b)).basis,initial.basis)
  assert.equal((await review(manual)).reason_code,'custom_procurement_supplier_stale')
  assert(!JSON.stringify(initial).includes('SECRET'))
  for(const user of [creator,viewer,missing])await req(403,'GET',path(d,p2),undefined,user.cookie)
  await req(404,'GET',path(d,p2),undefined,foreign.cookie);await req(404,'GET',path(d,other),undefined,a.cookie)
  const form=(r,extra={})=>({request_id:randomUUID(),basis:r.basis,revision:r.revision,warehouse_revision:r.warehouse_revision,quantity_minor:r.order.quantity_minor,external_order_reference:'SECRET_EXTERNAL_ORDER_REFERENCE',external_order_already_placed:true,...extra})
  const initialBody=form(initial)
  await req(400,'POST',path(d,p2),{...initialBody,external_order_already_placed:false},a.cookie)
  await req(400,'POST',path(d,p2),{...initialBody,external_order_reference:' '},a.cookie)
  await req(400,'POST',path(d,p2),{...initialBody,amount_minor:10},a.cookie)
  await req(409,'POST',path(d,p2),{...initialBody,quantity_minor:1},a.cookie)
  await req(409,'POST',path(d,p2),initialBody,b.cookie)
  await req(403,'POST',path(d,p2),initialBody,creator.cookie)
  await req(403,'POST',legacy+'/'+d.uid,{},a.cookie)
  await req(403,'POST',orders+p2.uid+'/confirm',{},a.cookie)
  await req(403,'POST',orders+p2.uid+'/receive',{},a.cookie)
  await req(403,'GET',base+'/draft-suppliers',undefined,a.cookie)
  await req(409,'POST',path(d,manual),initialBody,a.cookie)
  // Supplier identity changes: old draft is no longer confirmable.
  await req(200,'PUT','/api/contacts/'+supplierA.id,{name:'Изменённый поставщик A'})
  assert.equal((await review(p1)).reason_code,'custom_procurement_supplier_stale')
  await req(409,'POST',path(d,p1),form(first),a.cookie)
  await req(201,'PUT','/api/inventory/warehouses/'+w.id,{revision:1,name:'Склад закупки 2'})
  await req(409,'POST',path(d,p2),initialBody,a.cookie)
  const warehouseReview=await review(p2)
  assert.equal(warehouseReview.warehouse_revision,2);assert.notEqual(warehouseReview.basis,initial.basis)
  const temp=await draft(d,supplierB,100)
  await req(201,'POST',orders+temp.uid+'/cancel',{request_id:randomUUID(),revision:1,received_minor:0,reference:'Legacy cancelled',confirmed:true})
  const current=await review(p2);assert.notEqual(current.basis,warehouseReview.basis);assert.equal(current.demand.planned_minor,warehouseReview.demand.planned_minor)
  await req(409,'POST',path(d,p2),form(warehouseReview),a.cookie)
  // A real specification-linked draft is no longer confirmable when a new
  // canonical draft version makes its approved source stale.
  const specJob=(await req(201,'POST','/api/jobs/create/structured',{request_id:randomUUID(),contact_id:client.id,title:'SECRET_SPEC',line_sizes:[{catalog_variant_id:f.variant.id,sku:'PRIVATE-STATS-SKU',sizes:{M:3}}]})).data
  const specPath='/api/order-workspace/job/'+specJob.id+'/spec-revisions'
  const capture=async()=>{const p=(await req(200,'GET',specPath)).data;return (await req(200,'POST',specPath,{base_id:p.latest_id,source_hash:p.source_hash,request_id:randomUUID()})).data.revision}
  const v=await capture()
  await req(200,'POST',specPath+'/'+v.id+'/events',{action:'submit',expected_status:'draft',hash:v.hash,request_id:randomUUID()})
  await req(200,'POST',specPath+'/'+v.id+'/events',{action:'approve',expected_status:'submitted',hash:v.hash,request_id:randomUUID(),source:'email',client_name:'SECRET_CLIENT',client_at:new Date().toISOString(),evidence:'SECRET_APPROVAL'})
  const matPath=specPath+'/'+v.id+'/material-demands',mat=(await req(200,'GET',matPath)).data.positions[0]
  const held=(await req(200,'POST',matPath,{request_id:randomUUID(),spec_sha256:v.hash,position_index:mat.position_index,review_sha256:mat.review_sha256,source:'purchased',reason:'Synthetic',verified:true})).data.demand
  const heldOrder=await draft(held,supplierB,3),heldBefore=await review(heldOrder,a,held);assert(heldBefore.can_confirm)
  await req(200,'PUT','/api/jobs/'+specJob.id,{notes:'SECRET_LATER_SPEC'});await capture()
  assert.equal((await review(heldOrder,a,held)).reason_code,'custom_procurement_demand_closed')
  await req(409,'POST',path(held,heldOrder),form(heldBefore),a.cookie)
  const protectedTables=['inventory_positions','inventory_documents','inventory_movements','production_demands','production_demand_events','picking_tasks','production_tasks','production_execution_plans','jobs','estimates','invoices','payments','contacts','purchase_orders','po_lines','email_log','messages','webhook_deliveries','procurement_receipt_evidence','procurement_orders','procurement_counterparties']
  const changeTables=['procurement_events','procurement_custom_confirmation_proofs']
  const take=tables=>Object.fromEntries(tables.map(t=>[t,f.db.prepare('SELECT * FROM '+t).all()]))
  const before=take(protectedTables),beforeEvents=take(changeTables),body=form(await review(p2))
  f.db.exec("CREATE TRIGGER fixture_abort_procurement_confirm BEFORE INSERT ON procurement_custom_confirmation_proofs BEGIN SELECT RAISE(ABORT,'proof fixture rollback'); END;")
  await req(500,'POST',path(d,p2),body,a.cookie)
  assert.deepEqual(take(changeTables),beforeEvents)
  f.db.exec('DROP TRIGGER fixture_abort_procurement_confirm')
  const pair=await Promise.all([req([200,201],'POST',path(d,p2),body,a.cookie),req([200,201],'POST',path(d,p2),body,a.cookie)])
  assert.deepEqual(pair.map(r=>r.status).sort(),[200,201])
  const result=pair[0].data
  assert.equal(result.order.uid,p2.uid);assert.equal(result.order.status,'confirmed');assert.equal(result.order.received_minor,0)
  assert(!JSON.stringify(result).includes('SECRET'))
  assert.deepEqual(take(protectedTables),before)
  assert.equal(f.db.prepare("SELECT count(*) n FROM procurement_events WHERE order_uid=? AND kind='confirmed'").get(p2.uid).n,1)
  const proof=f.db.prepare('SELECT p.*,e.reference FROM procurement_custom_confirmation_proofs p JOIN procurement_events e ON e.id=p.event_id WHERE e.order_uid=?').get(p2.uid)
  assert.equal(proof.actor_id,a.account.id);assert.equal(proof.reference,'SECRET_EXTERNAL_ORDER_REFERENCE')
  assert.throws(()=>f.db.prepare('UPDATE procurement_custom_confirmation_proofs SET account_uid=? WHERE event_id=?').run(randomUUID(),proof.event_id),/immutable/)
  await req(409,'POST',path(d,p2),{...body,external_order_reference:'Different reference'},a.cookie)
  const latest=await review(p3)
  const competing=await Promise.all([req([201,409],'POST',path(d,p3),form(latest),a.cookie),req([201,409],'POST',path(d,p3),form(latest),a.cookie)])
  assert.deepEqual(competing.map(r=>r.status).sort(),[201,409])
  assert.deepEqual(take(protectedTables),before)
  // Owner confirms cancellation; exact historical replay returns current
  // cancelled state and does not create another confirmation.
  await req(201,'POST',orders+p2.uid+'/cancel',{request_id:randomUUID(),revision:2,received_minor:0,reference:'Actual cancellation',confirmed:true})
  const replay=(await req(200,'POST',path(d,p2),body,a.cookie)).data
  assert(replay.replayed);assert.equal(replay.order.status,'cancelled')
  assert.equal(f.db.prepare("SELECT count(*) n FROM procurement_events WHERE order_uid=? AND kind='confirmed'").get(p2.uid).n,1)
  assert.deepEqual(take(protectedTables),before)
  await req(200,'PATCH','/api/custom-access/roles/'+a.role.id,{revision:a.role.revision,name:a.role.name,grants:[read]})
  await req(401,'POST',path(d,p2),body,a.cookie)
  const freshA=await login(a.email,password);await req(403,'POST',path(d,p2),body,freshA);await req(403,'GET',path(d,p2),undefined,freshA)
  assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(),[])
 }finally{await f.close()}
})
