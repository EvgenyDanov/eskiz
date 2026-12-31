import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'

test('Закупщик создаёт лишь внутренний черновик по актуальной потребности и ранее подтверждённому поставщику',{timeout:150000},async()=>{
 const f=await makeStatsFixture({ESKIZ_CUSTOM_ACCESS_PILOT:'1'})
 try{
  const req=async(status,method,path,body,cookie=f.owner,headers={})=>{
   const r=await fetch(f.server.base+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie,...headers},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)})
   const raw=await r.text();let data;try{data=JSON.parse(raw)}catch{data=raw}
   assert.ok([status].flat().includes(r.status),method+' '+path+' '+r.status+' '+raw.slice(0,200));return {status:r.status,data,headers:r.headers}
  }
  const login=async(email,password)=>(await req(200,'POST','/api/auth/login',{email,password},'')).headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
  const password='Synthetic-Procurement-Draft-59'
  const roleUser=async(name,grants,owner=f.owner)=>{
   const role=(await req(201,'POST','/api/custom-access/roles',{name,grants},owner)).data.role,email=name+'@example.test'
   const account=(await req(201,'POST','/api/custom-access/accounts',{name,email,password,role_id:role.id,department_codes:[]},owner)).data.account
   return {role,account,email,cookie:await login(email,password)}
  }
  const read={id:'procurement.requests.read',scope:'all'},create={id:'procurement.requests.create',scope:'all'}
  const a=await roleUser('proc-create-a',[read,create]),b=await roleUser('proc-create-b',[read,create]),viewer=await roleUser('proc-create-viewer',[read]),missing=await roleUser('proc-create-missing',[create])
  const foreignOwner=await login('stats-other-owner@example.test',f.secrets[1]),foreign=await roleUser('proc-create-foreign',[read,create],foreignOwner)
  const base='/api/custom-workspace/procurement',legacy='/api/procurement/demands',orders='/api/procurement/orders/'
  const suppliers=base+'/draft-suppliers',warehouses=base+'/draft-warehouses',path=d=>base+'/demands/'+d.uid+'/draft'
  for(const user of [viewer,missing])await req(403,'GET',suppliers,undefined,user.cookie)
  assert(!(await req(200,'GET','/api/auth/me',undefined,missing.cookie)).data.capabilities.some(g=>g.id===create.id))
  const me=(await req(200,'GET','/api/auth/me',undefined,a.cookie)).data
  assert(me.capabilities.some(g=>g.id===create.id));assert.match(me.draft_scope,/^[A-Za-z0-9_-]{43}$/)
  assert.equal((await req(200,'GET','/api/auth/me',undefined,viewer.cookie)).data.draft_scope,undefined)
  await req(400,'POST','/api/custom-access/roles',{name:'Недоказанный отдел',grants:[{...create,scope:'department'}]})
  const variant_id=f.kgVariant.id,w=(await req(201,'POST','/api/inventory/warehouses',{code:'PROC-DRAFT',name:'Склад закупки'})).data.warehouse
  const contact=async(name)=>(await req(200,'POST','/api/contacts',{name,company:'Компания '+name,email:'secret@example.test',phone:'+12345678',notes:'SECRET_NOTE'})).data
  const supplierA=await contact('Поставщик A'),supplierB=await contact('Поставщик B'),client=await contact('SECRET_CLIENT')
  const job=(await req(200,'POST','/api/jobs',{contact_id:client.id,title:'SECRET_ORDER'})).data
  const d=(await req(201,'POST','/api/production-demands/job/'+job.id,{variant_id,quantity_minor:5000,source:'purchased',purpose:'SECRET_PURPOSE',request_id:randomUUID()})).data.demand
  const otherDemand=(await req(201,'POST','/api/production-demands/stock',{variant_id,quantity_minor:3000,source:'purchased',purpose:'Seed purchase supplier',request_id:randomUUID()})).data.demand
  const notPurchased=(await req(201,'POST','/api/production-demands/job/'+job.id,{variant_id,quantity_minor:2000,source:'manufactured',purpose:'Synthetic',request_id:randomUUID()})).data.demand
  const choose=async(c)=>{
   const r=(await req(200,'GET','/api/procurement/suppliers?q='+encodeURIComponent(c.name))).data.rows.find(x=>x.contact_id===c.id)
   return {contact_id:r.contact_id,selection_sha256:r.selection_sha256,confirmed:true}
  }
  const seed=async(c)=>(await req(201,'POST',legacy+'/'+otherDemand.uid,{request_id:randomUUID(),warehouse_id:w.id,quantity_minor:500,supplier:await choose(c)})).data.order
  assert.equal((await req(200,'GET',suppliers,undefined,a.cookie)).data.total,0)
  const seedA=await seed(supplierA),seedB=await seed(supplierB)
  const list=async(user=a,q='')=>(await req(200,'GET',suppliers+q,undefined,user.cookie)).data
  const candidates=await list()
  assert(candidates.previously_reviewed_only);assert.equal(candidates.total,2)
  assert.deepEqual(new Set(candidates.rows.map(r=>r.supplier_key)),new Set([seedA.uid,seedB.uid]))
  const candidateA=candidates.rows.find(r=>r.supplier_key===seedA.uid),candidateB=candidates.rows.find(r=>r.supplier_key===seedB.uid)
  assert.deepEqual(Object.keys(candidateB).sort(),['supplier_key','name','company','selection_sha256'].sort())
  assert(!JSON.stringify(candidates).includes('SECRET'));assert(!JSON.stringify(candidates).includes('secret@example.test'))
  assert.equal((await list(a,'?q=SECRET_CLIENT')).total,0);assert.equal((await list(foreign)).total,0)
  const review=async(user=a,x=d)=>(await req(200,'GET',path(x),undefined,user.cookie)).data
  const wh=async()=>(await req(200,'GET',warehouses+'?q='+encodeURIComponent('СКЛАД'),undefined,a.cookie)).data.rows.find(r=>r.id===w.id)
  const initial=await review();assert(initial.can_create);assert.match(initial.basis,/^[0-9a-f]{64}$/);assert(initial.previously_reviewed_supplier_only)
  assert.notEqual((await review(b)).basis,initial.basis)
  const selectedW=await wh();assert(selectedW);assert.equal(selectedW.revision,1)
  await req(404,'GET',path(notPurchased),undefined,a.cookie);await req(404,'GET',path(d),undefined,foreign.cookie)
  const form=(s,wh,candidate,quantity_minor=1000,extra={})=>({request_id:randomUUID(),basis:s.basis,warehouse_id:wh.id,warehouse_revision:wh.revision,supplier:{supplier_key:candidate.supplier_key,selection_sha256:candidate.selection_sha256,confirmed:true},quantity_minor,draft_confirmed:true,...extra})
  const staleWh=form(initial,selectedW,candidateB)
  await req(201,'PUT','/api/inventory/warehouses/'+w.id,{revision:1,name:'Склад закупки 2'})
  await req(409,'POST',path(d),staleWh,a.cookie)
  const currentW=await wh();assert.equal(currentW.revision,2)
  // Supplier changed, even though its contact ID is unchanged: no longer a
  // selectable previously confirmed identity and the old token is rejected.
  await req(200,'PUT','/api/contacts/'+supplierA.id,{name:'Изменённый поставщик A'})
  assert.equal((await list()).total,1)
  await req(409,'POST',path(d),form(initial,currentW,candidateA),a.cookie)
  const body=form(initial,currentW,candidateB)
  await req(403,'POST',path(d),body,viewer.cookie);await req(403,'POST',path(d),body,missing.cookie)
  await req(404,'POST',path(d),body,foreign.cookie)
  await req(409,'POST',path(d),body,b.cookie)
  await req(409,'POST',path(d),form(await review(b),currentW,candidateB),b.cookie)
  await req(400,'POST',path(d),{...body,amount_minor:123},a.cookie)
  await req(400,'POST',path(d),{...body,draft_confirmed:false},a.cookie)
  await req(409,'POST',path(d),{...body,quantity_minor:5001},a.cookie)
  await req(409,'POST',path(d),{...body,supplier:{supplier_key:randomUUID(),selection_sha256:candidateB.selection_sha256,confirmed:true}},a.cookie)
  await req(403,'POST',legacy+'/'+d.uid,{request_id:randomUUID(),warehouse_id:w.id,quantity_minor:1,supplier_reference:'Not allowed'},a.cookie)
  await req(403,'POST',orders+seedB.uid+'/confirm',{},a.cookie)
  // Net coverage restored after a legacy draft/cancellation is still a changed
  // review. No silent reuse of the earlier basis.
  const legacyDraft=(await req(201,'POST',legacy+'/'+d.uid,{request_id:randomUUID(),warehouse_id:w.id,quantity_minor:100,supplier_reference:'SECRET_LEGACY_TEXT'})).data.order
  await req(201,'POST',orders+legacyDraft.uid+'/cancel',{request_id:randomUUID(),reference:'Legacy cancelled',revision:1,received_minor:0,confirmed:true})
  const current=await review();assert.equal(current.demand.unplanned_minor,initial.demand.unplanned_minor);assert.notEqual(current.basis,initial.basis)
  await req(409,'POST',path(d),body,a.cookie)
  const cancelledDemand=(await req(201,'POST','/api/production-demands/stock',{variant_id,quantity_minor:500,source:'purchased',purpose:'Synthetic cancellation',request_id:randomUUID()})).data.demand
  await req(201,'POST','/api/production-demands/'+cancelledDemand.uid+'/cancel',{request_id:randomUUID(),revision:1,reason:'Cancelled'})
  const closed=await review(a,cancelledDemand);assert(!closed.can_create);assert.equal(closed.reason_code,'custom_procurement_demand_closed')
  await req(409,'POST',path(cancelledDemand),form(current,currentW,candidateB),a.cookie)
  const protectedTables=['inventory_positions','inventory_documents','inventory_movements','production_demands','production_demand_events','picking_tasks','production_tasks','production_execution_plans','jobs','estimates','invoices','payments','contacts','purchase_orders','po_lines','email_log','messages','webhook_deliveries','procurement_receipt_evidence']
  const changes=['procurement_orders','procurement_events','procurement_counterparties','procurement_custom_draft_proofs']
  const take=tables=>Object.fromEntries(tables.map(t=>[t,f.db.prepare('SELECT * FROM '+t).all()]))
  const before=take(protectedTables),beforeDraft=take(changes),valid=form(current,currentW,candidateB)
  f.db.exec("CREATE TRIGGER fixture_abort_procurement_draft BEFORE INSERT ON procurement_custom_draft_proofs BEGIN SELECT RAISE(ABORT,'proof fixture rollback'); END;")
  await req(500,'POST',path(d),valid,a.cookie)
  assert.deepEqual(take(changes),beforeDraft)
  f.db.exec('DROP TRIGGER fixture_abort_procurement_draft')
  const pair=await Promise.all([req([200,201],'POST',path(d),valid,a.cookie),req([200,201],'POST',path(d),valid,a.cookie)])
  assert.deepEqual(pair.map(r=>r.status).sort(),[200,201])
  const order=pair[0].data.order
  assert.equal(order.status,'draft');assert.equal(order.received_minor,0);assert.equal(order.supplier_name,'Поставщик B')
  assert.equal(pair[1].data.order.uid,order.uid)
  assert.deepEqual(take(protectedTables),before)
  assert.equal(f.db.prepare('SELECT count(*) n FROM procurement_custom_draft_proofs').get().n,1)
  await req(409,'POST',path(d),{...valid,quantity_minor:900},a.cookie)
  const proof=f.db.prepare('SELECT * FROM procurement_custom_draft_proofs WHERE order_uid=?').get(order.uid)
  assert.equal(proof.actor_id,a.account.id);assert.equal(proof.supplier_basis_order_uid,seedB.uid)
  assert.throws(()=>f.db.prepare('UPDATE procurement_custom_draft_proofs SET account_uid=? WHERE order_uid=?').run(randomUUID(),order.uid),/immutable/)
  const remaining=await review()
  const competing=await Promise.all([req([201,409],'POST',path(d),form(remaining,currentW,candidateB,2000),a.cookie),req([201,409],'POST',path(d),form(remaining,currentW,candidateB,2000),a.cookie)])
  assert.deepEqual(competing.map(r=>r.status).sort(),[201,409])
  assert.deepEqual(take(protectedTables),before)
  await req(403,'POST',orders+order.uid+'/confirm',{},a.cookie)
  await req(403,'POST',orders+order.uid+'/receive',{},a.cookie)
  // Normal authorized owner can confirm a saved internal draft explicitly.
  await req(201,'POST',orders+order.uid+'/confirm',{request_id:randomUUID(),revision:1,reference:'Owner confirmed',confirmed:true})
  const replay=(await req(200,'POST',path(d),valid,a.cookie)).data
  assert(replay.replayed);assert.equal(replay.order.status,'confirmed')
  assert.deepEqual(take(protectedTables),before)
  await req(200,'PATCH','/api/custom-access/roles/'+a.role.id,{revision:a.role.revision,name:a.role.name,grants:[read]})
  await req(401,'POST',path(d),valid,a.cookie)
  const freshA=await login(a.email,password);await req(403,'POST',path(d),valid,freshA);await req(403,'GET',suppliers,undefined,freshA)
  assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(),[])
 }finally{await f.close()}
})
