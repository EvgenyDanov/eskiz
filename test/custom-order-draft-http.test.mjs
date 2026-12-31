import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'

test('Право изменения доказанного черновика заказа не меняет позиции, согласование, производство и финансы',{timeout:150000},async()=>{
 const f=await makeStatsFixture({ESKIZ_CUSTOM_ACCESS_PILOT:'1'})
 try{
  const req=async(status,method,path,body,cookie=f.owner,headers={})=>{
   const r=await fetch(f.server.base+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie,...headers},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)})
   const raw=await r.text();assert.ok([status].flat().includes(r.status),method+' '+path+' '+r.status+' '+raw.slice(0,200));return {status:r.status,data:JSON.parse(raw),headers:r.headers}
  }
  const login=async(email,password)=>(await req(200,'POST','/api/auth/login',{email,password},'')).headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
  const password='Synthetic-Order-Draft-59'
  const read=scope=>({id:'sales.orders.read',scope}),edit=scope=>({id:'sales.orders.edit',scope})
  const makeRole=async(name,grants,owner=f.owner)=>(await req(201,'POST','/api/custom-access/roles',{name,grants},owner)).data.role
  const account=async(name,role,department_codes=[],owner=f.owner)=>{
   const email=name+'@example.test';const {account:a}=(await req(201,'POST','/api/custom-access/accounts',{name,email,password,role_id:role.id,department_codes},owner)).data
   return {...a,cookie:await login(email,password)}
  }
  for(const code of ['DRAFT-A','DRAFT-B'])await f.expect(201,'/production/departments',{code,name:code})
  const ownRole=await makeRole('Создание и исправление своего черновика',[read('own'),edit('all'),{id:'sales.contacts.read',scope:'all'},{id:'sales.orders.create',scope:'own'}])
  const a=await account('draft-creator',ownRole,['DRAFT-A'])
  const dept=await account('draft-dept',await makeRole('Отдел',[read('all'),edit('department')]),['DRAFT-A'])
  const otherDept=await account('draft-other-dept',await makeRole('Другой отдел',[read('department'),edit('all')]),['DRAFT-B'])
  const all=await account('draft-all',await makeRole('Все',[read('all'),edit('all')]))
  const viewer=await account('draft-viewer',await makeRole('Чтение',[read('all')]))
  const missing=await account('draft-missing',await makeRole('Без чтения',[edit('all')]))
  const foreign=await login('stats-other-owner@example.test',f.secrets[1])
  const foreignUser=await account('draft-foreign',await makeRole('Foreign all',[read('all'),edit('all')],foreign),[],foreign)
  const c=(await req(200,'POST','/api/contacts',{name:'Secret client',phone:'+12345678',notes:'private note'})).data
  const contact_uid=f.db.prepare('SELECT contact_uid FROM sales_contact_identities WHERE contact_id=?').get(c.id).contact_uid
  const base='/api/custom-workspace/orders'
  const create=async(title)=>{
   const b={request_id:randomUUID(),contact_uid,title,due_date:'2027-01-10',notes:'Первая заметка',line_sizes:[{catalog_variant_id:f.variant.id,sku:'PRIVATE-STATS-SKU',sizes:{M:3},decoration:'DTF'}]}
   const order=(await req(201,'POST',base,b,a.cookie)).data.order
   const id=f.db.prepare('SELECT job_id FROM sales_order_identities WHERE order_uid=?').get(order.order_uid).job_id
   return {id,uid:order.order_uid,path:base+'/'+order.order_uid+'/draft',body:b}
  }
  const main=await create('Свой черновик'),other=await create('Другой отдел'),workflow=await create('Шаблон'),spec=await create('ТЗ'),demand=await create('Потребность'),stage=await create('История статуса'),finance=await create('Выставленный счет')
  const assign=async(o,department_code)=>req(200,'PATCH','/api/custom-access/orders/'+o.uid+'/responsibility',{revision:1,member_id:department_code==='DRAFT-A'?a.id:null,department_code})
  await assign(main,'DRAFT-A');await assign(other,'DRAFT-B')
  const first=(await req(200,'GET',main.path,undefined,a.cookie)).data
  assert.deepEqual(Object.keys(first).sort(),['due_date','notes','order_uid','revision','title']);assert.equal(first.title,main.body.title)
  assert.equal((await req(200,'GET',base+'/'+main.uid,undefined,viewer.cookie)).data.order.title,'Заказ № '+f.db.prepare('SELECT job_number FROM jobs WHERE id=?').get(main.id).job_number)
  await req(200,'GET',main.path,undefined,dept.cookie)
  await req(404,'GET',other.path,undefined,a.cookie);await req(404,'GET',other.path,undefined,dept.cookie);await req(404,'GET',main.path,undefined,otherDept.cookie)
  await req(200,'GET',other.path,undefined,otherDept.cookie)
  await req(403,'GET',main.path,undefined,viewer.cookie);await req(403,'GET',main.path,undefined,missing.cookie);await req(404,'GET',main.path,undefined,foreignUser.cookie)
  assert(!(await req(200,'GET','/api/auth/me',undefined,missing.cookie)).data.capabilities.some(g=>g.id===edit('all').id))
  const change={revision:first.revision,title:' Исправленный заказ ',due_date:'2027-01-15',notes:'Исправленная заметка'}
  for(const bad of [{...change,title:''},{...change,due_date:'2027-02-31'},{...change,notes:42},{...change,line_sizes:[]},{...change,status:'complete'},{...change,contact_uid},{...change,price:200},{...change,approve:true}])await req(400,'PUT',main.path,bad,a.cookie)
  await req(403,'PUT','/api/jobs/'+main.id,change,a.cookie)
  await req(403,'PUT',main.path,change,viewer.cookie)
  await req(403,'PUT',main.path,change,a.cookie,{'Sec-Fetch-Site':'cross-site'})
  const protectedTables=['estimates','invoices','payments','inventory_documents','inventory_positions','inventory_movements','production_jobs','production_tasks','production_demands','production_execution_plans','spec_revisions','order_code_identities','sales_order_responsibility','custom_sales_order_creations','structured_job_create_receipts','email_log','messages','webhook_deliveries','purchase_orders']
  const take=()=>Object.fromEntries(protectedTables.map(t=>[t,f.db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()]))
  const before=take(),original=f.db.prepare('SELECT * FROM jobs WHERE id=?').get(main.id)
  const otherBefore=f.db.prepare('SELECT * FROM jobs WHERE id=?').get(other.id)
  const pair=await Promise.all([req([200,409],'PUT',main.path,change,a.cookie),req([200,409],'PUT',main.path,{...change,notes:'Параллельное изменение'},dept.cookie)])
  assert.deepEqual(pair.map(r=>r.status).sort(),[200,409])
  const saved=pair.find(r=>r.status===200).data
  assert.equal(saved.title,'Исправленный заказ');assert.notEqual(saved.revision,first.revision)
  assert.deepEqual((await req(200,'GET',main.path,undefined,a.cookie)).data,saved)
  assert.equal((await req(200,'GET',base+'/'+main.uid,undefined,a.cookie)).data.order.due_date,saved.due_date)
  const after=f.db.prepare('SELECT * FROM jobs WHERE id=?').get(main.id)
  for(const k of Object.keys(original))if(!['title','due_date','notes','updated_at'].includes(k))assert.deepEqual(after[k],original[k],k)
  assert.deepEqual(f.db.prepare('SELECT * FROM jobs WHERE id=?').get(other.id),otherBefore)
  assert.deepEqual(take(),before)
  assert(f.db.prepare("SELECT 1 FROM activities WHERE job_id=? AND description LIKE 'Изменён черновик заказа сотрудником %'").get(main.id))
  const bodyOf=s=>({revision:s.revision,title:s.title,due_date:s.due_date,notes:s.notes})
  assert.equal((await req(200,'PUT',main.path,bodyOf(saved),a.cookie)).data.revision,saved.revision)
  // Ordinary legacy header edits also invalidate the draft; no accidental line edits.
  await req(200,'PUT','/api/jobs/'+main.id,{title:'Старый редактор'})
  const current=(await req(200,'GET',main.path,undefined,a.cookie)).data
  assert.notEqual(current.revision,saved.revision)
  await req(409,'PUT',main.path,bodyOf(saved),a.cookie)
  f.db.exec("CREATE TRIGGER fixture_abort_draft_audit BEFORE INSERT ON activities WHEN NEW.description LIKE 'Изменён черновик заказа сотрудником %' BEGIN SELECT RAISE(ABORT,'audit fixture rollback'); END;")
  await req(500,'PUT',main.path,{...bodyOf(current),notes:'Тест отката'},a.cookie)
  assert.deepEqual((await req(200,'GET',main.path,undefined,a.cookie)).data,current)
  f.db.exec('DROP TRIGGER fixture_abort_draft_audit')
  const retried=(await req(200,'POST',base,main.body,a.cookie)).data
  assert.equal(retried.replayed,true);assert.equal(retried.order.order_uid,main.uid)
  // Existing quote/spec or production work, even without launch, closes the editor.
  const path='/api/order-workspace/job/'+spec.id+'/spec-revisions'
  const specSource=(await req(200,'GET',path)).data
  await req(200,'POST',path,{base_id:specSource.latest_id,source_hash:specSource.source_hash,request_id:randomUUID()})
  await req(201,'POST','/api/production-demands/job/'+demand.id,{request_id:randomUUID(),variant_id:f.variant.id,quantity_minor:3,source:'manufactured',purpose:'Synthetic demand'})
  const template=f.db.prepare('SELECT id FROM production_templates WHERE archived=0 LIMIT 1').get().id
  await req(200,'POST','/api/production/jobs/'+workflow.id+'/workflow',{revision:0,template_ids:[template]})
  await req(200,'PATCH','/api/jobs/'+stage.id+'/stage',{stage:'production'})
  await req(200,'PATCH','/api/jobs/'+stage.id+'/stage',{stage:'new'})
  const review=(await req(200,'GET','/api/invoices/new/order/'+finance.id)).data
  const invoice=(await req(201,'POST','/api/invoices',{request_id:randomUUID(),job_id:finance.id,base:review.base,contact_id:c.id,currency:review.currency,tax_mode:'none',tax_rate:0,basis:'Synthetic agreement',due_date:f.today,verified:true,prices:[50]})).data
  await req(409,'GET',finance.path,undefined,a.cookie)
  await req(200,'POST','/api/invoices/'+invoice.id+'/void',{reason:'Fixture void'})
  assert.equal(f.db.prepare('SELECT invoice_id FROM jobs WHERE id=?').get(finance.id).invoice_id,null)
  const blockedBefore=take()
  for(const o of [spec,workflow,demand,stage,finance]){
   const r=await req(409,'GET',o.path,undefined,a.cookie);assert.deepEqual(r.data,{code:'custom_order_draft_closed'})
   await req(409,'PUT',o.path,bodyOf(current),a.cookie)
  }
  assert.deepEqual(take(),blockedBefore)
  const legacy=(await req(200,'POST','/api/jobs',{contact_id:c.id,title:'Private legacy job',notes:'Sensitive raw legacy text'})).data
  const legUid=f.db.prepare('SELECT order_uid FROM sales_order_identities WHERE job_id=?').get(legacy.id).order_uid
  const afterLegacy=take()
  await req(409,'GET',base+'/'+legUid+'/draft',undefined,all.cookie)
  await req(200,'PATCH','/api/custom-access/roles/'+ownRole.id,{revision:ownRole.revision,name:ownRole.name,grants:ownRole.grants.filter(g=>g.id!==edit('all').id)})
  await req(401,'PUT',main.path,bodyOf(current),a.cookie)
  const fresh=await login(a.email,password);await req(403,'GET',main.path,undefined,fresh)
  assert.deepEqual(take(),afterLegacy)
 }finally{await f.close()}
})
