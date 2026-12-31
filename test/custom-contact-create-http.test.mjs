import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'

test('custom contact creation is own-only, atomic and idempotent and can feed own order creation',{timeout:150000},async()=>{
 const f=await makeStatsFixture({ESKIZ_CUSTOM_ACCESS_PILOT:'1'})
 try{
  const request=async(status,method,path,body,cookie=f.owner,headers={})=>{
   const r=await fetch(f.server.base+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie,...headers},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)});const raw=await r.text();let data;try{data=JSON.parse(raw)}catch{data=raw}
   assert.ok([status].flat().includes(r.status),method+' '+path+' '+raw.slice(0,200));return {status:r.status,data,headers:r.headers}
  }
  const login=async(email,password)=>(await request(200,'POST','/api/auth/login',{email,password},'')).headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
  const password='Synthetic-Contact-Create-58',base='/api/custom-workspace/contacts',orders='/api/custom-workspace/orders'
  const createGrant={id:'sales.contacts.create',scope:'own'},read=scope=>({id:'sales.contacts.read',scope})
  const makeRole=async(name,grants,owner=f.owner)=>(await request(201,'POST','/api/custom-access/roles',{name,grants},owner)).data.role
  const ownRole=await makeRole('Создание своих контрагентов',[createGrant,read('own'),{id:'sales.orders.read',scope:'own'},{id:'sales.orders.create',scope:'own'}])
  const allRole=await makeRole('Создание и просмотр всех',[createGrant,read('all')])
  const readRole=await makeRole('Чтение',[read('own')]),noReadRole=await makeRole('Неполное право',[createGrant])
  const deptRole=await makeRole('Только отдел',[createGrant,read('department')])
  await f.expect(201,'/production/departments',{code:'SALES',name:'Продажи'})
  const account=async(name,role,department_codes=[],owner=f.owner)=>{
   const email=name+'@example.test';const {account:a}=(await request(201,'POST','/api/custom-access/accounts',{name,email,password,role_id:role.id,department_codes},owner)).data
   return {...a,cookie:await login(email,password)}
  }
  const a=await account('contact-creator',ownRole),b=await account('contact-other',allRole),viewer=await account('contact-viewer',readRole),none=await account('contact-none',noReadRole),dept=await account('contact-dept',deptRole,['SALES'])
  const foreign=await login('stats-other-owner@example.test',f.secrets[1]),foreignRole=await makeRole('Foreign create',[createGrant,read('own')],foreign),foreignUser=await account('contact-foreign',foreignRole,[],foreign)
  const me=(await request(200,'GET','/api/auth/me',undefined,a.cookie)).data
  assert(me.capabilities.some(g=>g.id===createGrant.id));assert.match(me.draft_scope,/^[A-Za-z0-9_-]{43}$/)
  const bm=(await request(200,'GET','/api/auth/me',undefined,b.cookie)).data
  assert.match(bm.draft_scope,/^[A-Za-z0-9_-]{43}$/);assert.notEqual(bm.draft_scope,me.draft_scope)
  for(const u of [viewer,none,dept]){
   const m=(await request(200,'GET','/api/auth/me',undefined,u.cookie)).data
   assert(!m.capabilities.some(g=>g.id===createGrant.id));assert.equal(m.draft_scope,undefined)
   await request(403,'POST',base,{request_id:randomUUID(),name:'Forbidden'},u.cookie)
  }
  const existing=(await request(200,'POST','/api/contacts',{name:'Private existing client',email:'synthetic@example.test',phone:'+12345',company:'Other'})).data
  const oldUid=f.db.prepare('SELECT contact_uid FROM sales_contact_identities WHERE contact_id=?').get(existing.id).contact_uid
  await request(200,'PATCH','/api/custom-access/contacts/'+oldUid+'/responsibility',{revision:0,member_id:b.id,department_code:null})
  await request(404,'GET',base+'/'+oldUid,undefined,a.cookie)
  assert.equal((await request(200,'GET',base,undefined,a.cookie)).data.total,0)
  const protectedTables=['jobs','estimates','invoices','payments','inventory_documents','inventory_positions','inventory_movements','email_log','messages','campaigns','webhook_deliveries','contact_counterparty_details','loyalty_members','loyalty_transactions'].filter(t=>f.db.prepare("SELECT 1 FROM sqlite_master WHERE name=? AND type='table'").get(t))
  const snapshot=()=>Object.fromEntries(protectedTables.map(t=>[t,f.db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()]))
  const before=snapshot(),oldRow=f.db.prepare('SELECT * FROM contacts WHERE id=?').get(existing.id)
  const counts=()=>Object.fromEntries(['contacts','sales_contact_identities','sales_contact_responsibility','sales_contact_responsibility_events','custom_sales_contact_creations','activities'].map(t=>[t,f.db.prepare('SELECT count(*) n FROM '+t).get().n]))
  const body={request_id:randomUUID(),name:'  Новый контрагент  ',company:'Компания'}
  for(const bad of [{...body,name:''},{...body,name:'<img>'},{...body,company:42},{...body,phone:'123'},{...body,email:'x@example.test'},{...body,social:'link'},{...body,tax_exempt:true},{...body,contact_uid:oldUid},{...body,payment_term:'net_45'},{...body,draft_scope:me.draft_scope}])await request(400,'POST',base,bad,a.cookie)
  await request(403,'POST','/api/contacts',body,a.cookie)
  await request(403,'POST',base+'/',body,a.cookie)
  await request(403,'POST',base,body,a.cookie,{'Sec-Fetch-Site':'cross-site'})
  const pre=counts(),twins=await Promise.all([request([200,201],'POST',base,body,a.cookie),request([200,201],'POST',base,body,a.cookie)])
  assert.deepEqual(twins.map(r=>r.status).sort(),[200,201])
  const contact=twins[0].data.contact;assert.deepEqual(contact,twins[1].data.contact);assert.deepEqual(Object.keys(contact).sort(),['company','contact_uid','name'])
  assert.equal(contact.name,'Новый контрагент');assert.equal(contact.company,'Компания')
  const after=counts();for(const t of Object.keys(pre))assert.equal(after[t],pre[t]+1,t)
  const row=f.db.prepare('SELECT c.* FROM contacts c JOIN sales_contact_identities i ON i.contact_id=c.id WHERE i.contact_uid=?').get(contact.contact_uid)
  assert.equal(row.email,'');assert.equal(row.phone,'');assert.equal(row.payment_term,'net_15');assert.equal(row.tax_exempt,0);assert.equal(row.billing_mode,'buyer')
  const responsibility=f.db.prepare('SELECT * FROM sales_contact_responsibility WHERE contact_uid=?').get(contact.contact_uid)
  assert.deepEqual([responsibility.member_id,responsibility.actor_id,responsibility.revision,responsibility.department_code],[a.id,a.id,1,null])
  assert.match(responsibility.member_uid,/^[a-f0-9-]{36}$/)
  assert.equal(f.db.prepare('SELECT profiles FROM contact_channels WHERE contact_id=?').get(row.id).profiles,'[]')
  assert.deepEqual(f.db.prepare('SELECT * FROM contacts WHERE id=?').get(existing.id),oldRow);assert.deepEqual(snapshot(),before)
  assert.deepEqual((await request(200,'GET',base+'/'+contact.contact_uid,undefined,a.cookie)).data.contact,contact)
  assert.equal((await request(200,'GET',base,undefined,a.cookie)).data.total,1)
  await request(404,'GET',base+'/'+contact.contact_uid,undefined,foreignUser.cookie)
  await request(409,'POST',base,body,b.cookie);await request(409,'POST',base,{...body,company:'Changed'},a.cookie)
  const abroad=(await request(201,'POST',base,body,foreignUser.cookie)).data.contact
  assert.notEqual(abroad.contact_uid,contact.contact_uid);await request(404,'GET',base+'/'+abroad.contact_uid,undefined,a.cookie)
  const abortBody={request_id:randomUUID(),name:'Rollback fixture'},preAbort=counts()
  f.db.exec("CREATE TRIGGER fixture_abort_contact_receipt BEFORE INSERT ON custom_sales_contact_creations WHEN NEW.request_id='"+abortBody.request_id+"' BEGIN SELECT RAISE(ABORT,'synthetic receipt rollback'); END;")
  await request(500,'POST',base,abortBody,a.cookie);assert.deepEqual(counts(),preAbort)
  f.db.exec('DROP TRIGGER fixture_abort_contact_receipt')
  const abortContact=(await request(201,'POST',base,abortBody,a.cookie)).data.contact
  const abortId=f.db.prepare('SELECT contact_id FROM sales_contact_identities WHERE contact_uid=?').get(abortContact.contact_uid).contact_id
  await request(200,'DELETE','/api/contacts/'+abortId)
  assert(f.db.prepare('SELECT 1 FROM custom_sales_contact_creations WHERE request_id=?').get(abortBody.request_id))
  await request(409,'POST',base,abortBody,a.cookie)
  const otherBody={request_id:randomUUID(),name:'Created with read all'}
  const otherContact=(await request(201,'POST',base,otherBody,b.cookie)).data.contact
  await request(200,'PATCH','/api/custom-access/contacts/'+otherContact.contact_uid+'/responsibility',{revision:1,member_id:a.id,department_code:null})
  await request(200,'GET',base+'/'+otherContact.contact_uid,undefined,b.cookie);await request(409,'POST',base,otherBody,b.cookie)
  const orderBody={request_id:randomUUID(),contact_uid:contact.contact_uid,title:'Own new order',line_sizes:[{catalog_variant_id:f.variant.id,sku:'PRIVATE-STATS-SKU',sizes:{M:4},decoration:'DTF'}]}
  const order=(await request(201,'POST',orders,orderBody,a.cookie)).data.order
  assert(order.order_uid);assert(f.db.prepare('SELECT 1 FROM jobs WHERE contact_id=? AND title=?').get(row.id,'Own new order'))
  await request(404,'POST',orders,{...orderBody,request_id:randomUUID(),contact_uid:oldUid},a.cookie)
  const race={request_id:randomUUID(),name:'Race fixture'}
  const [written,changed]=await Promise.all([request([201,401,403],'POST',base,race,a.cookie),request(200,'PATCH','/api/custom-access/roles/'+ownRole.id,{revision:ownRole.revision,name:ownRole.name,grants:ownRole.grants.filter(g=>g.id!==createGrant.id)})])
  assert.equal(f.db.prepare('SELECT count(*) n FROM custom_sales_contact_creations WHERE request_id=?').get(race.request_id).n,written.status===201?1:0)
  assert(!changed.data.role.grants.some(g=>g.id===createGrant.id))
  await request(401,'POST',base,race,a.cookie)
  const fresh=await login(a.email,password);await request(403,'POST',base,race,fresh)
  assert.equal((await request(200,'GET','/api/auth/me',undefined,fresh)).data.draft_scope,me.draft_scope)
 }finally{await f.close()}
})
