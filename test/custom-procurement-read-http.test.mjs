import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'

test('Закупщик видит потребности, подтверждённые закупки и фактические поступления без финансов и складских операций',{timeout:150000},async()=>{
 const f=await makeStatsFixture({ESKIZ_CUSTOM_ACCESS_PILOT:'1'})
 try{
  const req=async(status,method,path,body,cookie=f.owner,headers={})=>{
   const r=await fetch(f.server.base+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie,...headers},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)})
   const raw=await r.text();let data;try{data=JSON.parse(raw)}catch{data=raw}
   assert.equal(r.status,status,method+' '+path+' '+r.status+' '+raw.slice(0,200));return {data,headers:r.headers}
  }
  const login=async(email,password)=>(await req(200,'POST','/api/auth/login',{email,password},'')).headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
  const password='Synthetic-Procurement-Read-59'
  const roleUser=async(name,grants,owner=f.owner)=>{
   const role=(await req(201,'POST','/api/custom-access/roles',{name,grants},owner)).data.role,email=name+'@example.test'
   const account=(await req(201,'POST','/api/custom-access/accounts',{name,email,password,role_id:role.id,department_codes:[]},owner)).data.account
   return {role,account,email,cookie:await login(email,password)}
  }
  const grant={id:'procurement.requests.read',scope:'all'},reader=await roleUser('proc-reader',[grant]),other=await roleUser('no-proc-reader',[{id:'warehouse.cells.read',scope:'all'}])
  const foreignOwner=await login('stats-other-owner@example.test',f.secrets[1]),foreign=await roleUser('foreign-proc-reader',[grant],foreignOwner)
  const base='/api/custom-workspace/procurement/demands',legacy='/api/procurement/demands',orders='/api/procurement/orders/'
  await req(400,'POST','/api/custom-access/roles',{name:'Недоказанный отдел',grants:[{...grant,scope:'department'}]})
  await req(400,'POST','/api/custom-access/roles',{name:'Недоказанные свои',grants:[{...grant,scope:'own'}]})
  await req(403,'GET',base,undefined,other.cookie);await req(403,'GET',base,undefined,f.manager.cookie)
  const me=(await req(200,'GET','/api/auth/me',undefined,reader.cookie)).data
  assert(me.capabilities.some(g=>g.id===grant.id));assert.equal(me.draft_scope,undefined)
  const variant_id=f.kgVariant.id,warehouse=(await req(201,'POST','/api/inventory/warehouses',{code:'PROC-SCOPE',name:'Склад закупки'})).data.warehouse
  const buyer=(await req(200,'POST','/api/contacts',{name:'SECRET_CLIENT_NAME',email:'SECRET_CLIENT@example.test'})).data
  const job=(await req(200,'POST','/api/jobs',{contact_id:buyer.id,title:'SECRET_ORDER_TITLE',notes:'SECRET_ORDER_NOTES'})).data
  const demandInput={variant_id,quantity_minor:5000,source:'purchased',purpose:'SECRET_PURPOSE'}
  const demand=(await req(201,'POST','/api/production-demands/job/'+job.id,{...demandInput,request_id:randomUUID()})).data.demand
  const stock=(await req(201,'POST','/api/production-demands/stock',{...demandInput,quantity_minor:1000,request_id:randomUUID()})).data.demand
  const unrelated=(await req(201,'POST','/api/production-demands/job/'+job.id,{...demandInput,source:'manufactured',request_id:randomUUID()})).data.demand
  const supplier=(await req(200,'POST','/api/contacts',{name:'Поставщик А',company:'SECRET_COMPANY',email:'SECRET_SUPPLIER@example.test',phone:'+12345678',notes:'SECRET_SUPPLIER_NOTE'})).data
  const candidate=(await req(200,'GET','/api/procurement/suppliers?q='+encodeURIComponent('Поставщик А'))).data.rows.find(r=>r.contact_id===supplier.id)
  assert(candidate)
  const create={request_id:randomUUID(),warehouse_id:warehouse.id,quantity_minor:3000,supplier:{contact_id:candidate.contact_id,selection_sha256:candidate.selection_sha256,confirmed:true}}
  const p1=(await req(201,'POST',legacy+'/'+demand.uid,create)).data.order
  const p2=(await req(201,'POST',legacy+'/'+demand.uid,{request_id:randomUUID(),warehouse_id:warehouse.id,quantity_minor:2000,supplier_reference:'SECRET_LEGACY_SUPPLIER_REFERENCE'})).data.order
  const stockP=(await req(201,'POST',legacy+'/'+stock.uid,{request_id:randomUUID(),warehouse_id:warehouse.id,quantity_minor:1000,supplier_reference:'SECRET_OTHER_REFERENCE'})).data.order
  const detail=async()=> (await req(200,'GET',base+'/'+demand.uid,undefined,reader.cookie)).data
  const entry=(detail,uid)=>detail.orders.find(p=>p.uid===uid)
  const receiptPath=(d,p)=>base+'/'+d.uid+'/orders/'+p.uid+'/receipts'
  let view=await detail()
  assert.deepEqual([view.demand.quantity_minor,view.demand.planned_minor,view.demand.received_minor,view.demand.draft_minor,view.demand.awaiting_minor,view.demand.unplanned_minor],[5000,5000,0,5000,0,0])
  assert.equal(view.demand.unit,'kg');assert.equal(view.demand.precision,3);assert.equal(view.demand.job_number,job.job_number)
  assert.equal(entry(view,p1.uid).supplier_name,'Поставщик А');assert(entry(view,p1.uid).supplier_linked)
  assert.equal(entry(view,p2.uid).supplier_name,null);assert(!entry(view,p2.uid).supplier_linked)
  assert.equal(entry(view,p1.uid).status,'draft');assert.equal(entry(view,p1.uid).receipt_count,0)
  assert.equal((await req(200,'GET',receiptPath(demand,p1),undefined,reader.cookie)).data.total,0)
  const confirm={request_id:randomUUID(),revision:1,reference:'SECRET_CONFIRMATION',confirmed:true}
  await req(201,'POST',orders+p1.uid+'/confirm',confirm)
  await req(201,'POST','/api/inventory/documents',{kind:'opening',reason:'SECRET_OPENING',request_id:randomUUID(),lines:[{warehouse_id:warehouse.id,variant_id,quantity_minor:1000,revision:0}]})
  const receive=(revision,quantity_minor,position_revision)=>({request_id:randomUUID(),revision,quantity_minor,position_revision,reference:'SECRET_RECEIPT_REFERENCE',confirmed:true})
  const r1=(await req(201,'POST',orders+p1.uid+'/receive',receive(2,1000,1))).data
  const r2=(await req(201,'POST',orders+p1.uid+'/receive',receive(3,2000,2))).data
  const event=r1.order.history.find(e=>e.inventory_document_id===r1.inventory_document_id)
  await req(201,'POST',orders+p1.uid+'/receipts/'+event.id+'/evidence',{action:'record',expected_revision:0,request_id:randomUUID(),document_reference:'SECRET_INVOICE_REFERENCE',document_date:new Date().toISOString().slice(0,10),currency:'RUB',amount_minor:987654,reason:'SECRET_EXPENSE_NOTE',verified:true})
  view=await detail();assert.equal(entry(view,p1.uid).status,'received');assert.equal(view.demand.received_minor,3000)
  await req(201,'POST','/api/inventory/documents/'+r2.inventory_document_id+'/reverse',{request_id:randomUUID(),reason:'SECRET_REVERSE_NOTE',lines:[{warehouse_id:warehouse.id,variant_id,revision:3}]})
  view=await detail();assert.equal(entry(view,p1.uid).status,'partial');assert.equal(view.demand.received_minor,1000);assert.equal(view.demand.awaiting_minor,2000)
  const receipts=(await req(200,'GET',receiptPath(demand,p1),undefined,reader.cookie)).data
  assert.equal(receipts.total,2);assert.deepEqual(receipts.rows.map(r=>[r.revision,r.quantity_minor,r.status]),[[4,2000,'reversed'],[3,1000,'received']])
  assert.equal((await req(200,'GET',receiptPath(demand,p1)+'?page=2',undefined,reader.cookie)).data.rows.length,0)
  await req(201,'POST',orders+p1.uid+'/cancel',{request_id:randomUUID(),revision:4,received_minor:1000,reference:'SECRET_CANCELLATION',confirmed:true})
  view=await detail()
  assert.deepEqual([view.demand.planned_minor,view.demand.received_minor,view.demand.awaiting_minor,view.demand.draft_minor,view.demand.unplanned_minor],[3000,1000,0,2000,2000])
  const cancelled=entry(view,p1.uid);assert.deepEqual([cancelled.status,cancelled.remaining_minor,cancelled.cancelled_minor,cancelled.receipt_count],['cancelled',0,2000,2])
  // A changed supplier does not rewrite the saved display name.
  await req(200,'PUT','/api/contacts/'+supplier.id,{name:'SECRET_CHANGED_SUPPLIER'})
  assert.equal(entry(await detail(),p1.uid).supplier_name,'Поставщик А')
  // An actual canonical specification-linked purchase becomes held after a
  // new immutable version; the linked order is retained in the directory.
  const specJob=(await req(201,'POST','/api/jobs/create/structured',{request_id:randomUUID(),contact_id:buyer.id,title:'SECRET_SPEC_JOB',line_sizes:[{catalog_variant_id:f.variant.id,sku:'PRIVATE-STATS-SKU',sizes:{M:3}}]})).data
  const specPath='/api/order-workspace/job/'+specJob.id+'/spec-revisions'
  const capture=async()=>{const p=(await req(200,'GET',specPath)).data;return (await req(200,'POST',specPath,{base_id:p.latest_id,source_hash:p.source_hash,request_id:randomUUID()})).data.revision}
  const v=await capture()
  await req(200,'POST',specPath+'/'+v.id+'/events',{action:'submit',expected_status:'draft',hash:v.hash,request_id:randomUUID()})
  await req(200,'POST',specPath+'/'+v.id+'/events',{action:'approve',expected_status:'submitted',hash:v.hash,request_id:randomUUID(),source:'email',client_name:'SECRET_CLIENT_NAME',client_at:new Date().toISOString(),evidence:'SECRET_APPROVAL'})
  const matPath=specPath+'/'+v.id+'/material-demands',mat=(await req(200,'GET',matPath)).data.positions[0]
  assert(mat.eligible)
  const held=(await req(200,'POST',matPath,{request_id:randomUUID(),spec_sha256:v.hash,position_index:mat.position_index,review_sha256:mat.review_sha256,source:'purchased',reason:'SECRET_SPEC_DEMAND',verified:true})).data.demand
  await req(201,'POST',legacy+'/'+held.uid,{warehouse_id:warehouse.id,quantity_minor:3,supplier_reference:'SECRET_HELD_SUPPLIER',request_id:randomUUID()})
  assert.equal((await req(200,'GET',base+'/'+held.uid,undefined,reader.cookie)).data.demand.source_held,false)
  await req(200,'PUT','/api/jobs/'+specJob.id,{notes:'SECRET_CHANGED_SPEC'});await capture()
  const heldView=(await req(200,'GET',base+'/'+held.uid,undefined,reader.cookie)).data
  assert(heldView.demand.source_held);assert.equal(heldView.demand.demand_status,'inactive');assert.equal(heldView.orders.length,1)
  const protectedTables=['inventory_positions','inventory_documents','inventory_movements','procurement_orders','procurement_events','procurement_receipt_evidence','procurement_counterparties','production_demands','production_demand_events','jobs','invoices','estimates','payments','purchase_orders','po_lines','contacts']
  const take=()=>Object.fromEntries(protectedTables.map(t=>[t,f.db.prepare('SELECT * FROM '+t).all()]))
  const before=take()
  const list=(await req(200,'GET',base+'?q=PRIVATE-STATS-KG',undefined,reader.cookie)).data
  assert.deepEqual(new Set(list.rows.map(r=>r.uid)),new Set([demand.uid,stock.uid]))
  assert.equal((await req(200,'GET',base+'?q='+view.demand.number,undefined,reader.cookie)).data.total,1)
  assert.equal((await req(200,'GET',base+'?q=SECRET_PURPOSE',undefined,reader.cookie)).data.total,0)
  for(const payload of [list,view,receipts,heldView])assert(!/SECRET|987654|reference|evidence|actor_id|client_name|customer_name|contact_id|document_id|currency|price|amount_minor/.test(JSON.stringify(payload)))
  assert.equal((await req(200,'GET',base,undefined,foreign.cookie)).data.total,0)
  await req(404,'GET',base+'/'+demand.uid,undefined,foreign.cookie)
  await req(404,'GET',receiptPath(demand,p1),undefined,foreign.cookie)
  await req(404,'GET',base+'/'+unrelated.uid,undefined,reader.cookie)
  await req(404,'GET',receiptPath(demand,stockP),undefined,reader.cookie)
  await req(400,'GET',base+'?page=1&page=2',undefined,reader.cookie)
  await req(400,'GET',receiptPath(demand,p1)+'?q=x',undefined,reader.cookie)
  for(const p of [legacy,legacy+'/'+demand.uid,'/api/procurement/suppliers?q=x',orders+p1.uid+'/receipts/'+event.id+'/evidence','/api/inventory/positions','/api/contacts'])await req(403,'GET',p,undefined,reader.cookie)
  for(const p of [base+'/'+demand.uid,receiptPath(demand,p1),legacy+'/'+demand.uid,orders+p2.uid+'/confirm',orders+p2.uid+'/receive',orders+p2.uid+'/cancel'])await req(403,'POST',p,{},reader.cookie)
  assert.match((await req(200,'GET',base,undefined,reader.cookie)).headers.get('cache-control'),/no-store/)
  await req(403,'GET',base,undefined,reader.cookie,{Authorization:'Bearer fake'})
  assert.deepEqual(take(),before,'Scoped reading does not mutate any business data')
  await req(200,'PATCH','/api/custom-access/roles/'+reader.role.id,{revision:reader.role.revision,name:reader.role.name,grants:[]})
  await req(401,'GET',base,undefined,reader.cookie)
  await req(403,'GET',base,undefined,await login(reader.email,password))
  assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(),[])
 }finally{await f.close()}
})
