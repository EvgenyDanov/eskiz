import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'

test('custom manager can see only explicitly assigned contacts and create exactly one own structured order without financial or stock effects',{timeout:150000},async()=>{
 const f=await makeStatsFixture({ESKIZ_CUSTOM_ACCESS_PILOT:'1'})
 try{
  const request=async(status,method,path,body,cookie=f.owner)=>{
   const r=await fetch(f.server.base+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)})});const raw=await r.text();let data;try{data=JSON.parse(raw)}catch{data=raw}
   assert.equal(r.status,status,method+' '+path+' '+raw.slice(0,200));return {data,headers:r.headers}
  }
  const login=async(email,password)=>(await request(200,'POST','/api/auth/login',{email,password},'')).headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
  const password='Synthetic-Contact-Role-Password-27'
  const roleUser=async(name,grants,depts=[],owner=f.owner)=>{
   const role=(await request(201,'POST','/api/custom-access/roles',{name,grants},owner)).data.role,email=name+'@example.test'
   const account=(await request(201,'POST','/api/custom-access/accounts',{name,email,password,role_id:role.id,department_codes:depts},owner)).data.account
   return {role,account,email,cookie:await login(email,password)}
  }
  await f.expect(201,'/production/departments',{code:'CONTACT-A',name:'Contact sales A'})
  await f.expect(201,'/production/departments',{code:'CONTACT-B',name:'Contact sales B'})
  const readContact=scope=>({id:'sales.contacts.read',scope}),readOrder=scope=>({id:'sales.orders.read',scope}),createGrant={id:'sales.orders.create',scope:'own'}
  const creator=await roleUser('custom-create-sales',[readContact('own'),readOrder('own'),createGrant],['CONTACT-A'])
  const dept=await roleUser('custom-contacts-dept',[readContact('department')],['CONTACT-A'])
  const otherDept=await roleUser('custom-other-dept',[readContact('department')],['CONTACT-B'])
  const allContacts=await roleUser('custom-contacts-all',[readContact('all')])
  const noContact=await roleUser('custom-no-contact',[readOrder('own'),createGrant])
  const noOrder=await roleUser('custom-no-order',[readContact('all'),createGrant])
  const directory='/api/custom-workspace/contacts',orders='/api/custom-workspace/orders',catalog='/api/custom-workspace/order-catalog',assign=uid=>'/api/custom-access/contacts/'+uid+'/responsibility'
  const oldUid=f.db.prepare('SELECT contact_uid FROM sales_contact_identities ORDER BY contact_id LIMIT 1').get().contact_uid
  const addContact=(name)=>Number(f.db.prepare("INSERT INTO contacts(name,company,email,phone,notes) VALUES(?,'Synthetic company','PRIVATE-CONTACT-EMAIL@example.test','+1234567890','PRIVATE-CONTACT-NOTE')").run(name).lastInsertRowid)
  const ids=[addContact('Buyer A'),addContact('Buyer B'),addContact('Buyer C'),addContact('Buyer D')]
  const uid=ids.map(id=>f.db.prepare('SELECT contact_uid FROM sales_contact_identities WHERE contact_id=?').get(id).contact_uid)
  await request(403,'GET','/api/custom-access/contacts',undefined,f.manager.cookie)
  await request(403,'GET','/api/custom-access/contacts',undefined,creator.cookie)
  await request(403,'GET',directory,undefined,noContact.cookie)
  await request(404,'GET',directory+'/'+oldUid,undefined,creator.cookie)
  await request(200,'GET',directory+'/'+oldUid,undefined,allContacts.cookie)
  assert.equal((await request(200,'GET',directory,undefined,creator.cookie)).data.total,0)
  assert.equal((await request(200,'GET',directory,undefined,dept.cookie)).data.total,0)
  const initial=(await request(200,'GET','/api/custom-access/contacts?q=Buyer A')).data
  assert.equal(initial.total,1);assert.equal(initial.rows[0].responsibility.revision,0)
  await request(403,'PATCH',assign(uid[0]),{revision:0,member_id:creator.account.id,department_code:'CONTACT-A'},creator.cookie)
  await request(409,'PATCH',assign(uid[0]),{revision:0,member_id:noContact.account.id,department_code:null})
  await request(409,'PATCH',assign(uid[0]),{revision:0,member_id:creator.account.id,department_code:'CONTACT-B'})
  await request(409,'PATCH',assign(uid[0]),{revision:0,member_id:null,department_code:'MISSING'})
  await request(200,'PATCH',assign(uid[0]),{revision:0,member_id:creator.account.id,department_code:'CONTACT-A'})
  await request(200,'PATCH',assign(uid[1]),{revision:0,member_id:null,department_code:'CONTACT-A'})
  await request(200,'PATCH',assign(uid[2]),{revision:0,member_id:null,department_code:'CONTACT-B'})
  await request(200,'PATCH',assign(uid[3]),{revision:0,member_id:creator.account.id,department_code:null})
  await request(409,'PATCH',assign(uid[0]),{revision:0,member_id:null,department_code:null})
  const getList=async(cookie,q='')=>(await request(200,'GET',directory+q,undefined,cookie)).data
  assert.deepEqual(new Set((await getList(creator.cookie)).rows.map(r=>r.contact_uid)),new Set([uid[0],uid[3]]))
  assert.deepEqual(new Set((await getList(dept.cookie)).rows.map(r=>r.contact_uid)),new Set(uid.slice(0,2)))
  assert.deepEqual((await getList(otherDept.cookie)).rows.map(r=>r.contact_uid),[uid[2]])
  assert.equal((await getList(creator.cookie,'?q=Buyer B')).total,0)
  assert.equal((await getList(creator.cookie,'?q=PRIVATE-CONTACT-EMAIL')).total,0)
  assert.equal((await getList(creator.cookie,'?page=2')).total,2)
  await request(404,'GET',directory+'/'+uid[1],undefined,creator.cookie)
  const detail=(await request(200,'GET',directory+'/'+uid[0],undefined,creator.cookie)).data.contact
  assert.deepEqual(detail,{contact_uid:uid[0],name:'Buyer A',company:'Synthetic company'})
  assert(!JSON.stringify(await getList(allContacts.cookie)).includes('PRIVATE-CONTACT'))
  await request(403,'GET','/api/contacts/'+ids[0],undefined,creator.cookie)
  // Foreign tenant has the same numeric contact ID but not the same identity.
  const foreignOwner=await login('stats-other-owner@example.test',f.secrets[1])
  const foreign=await roleUser('foreign-contacts',[readContact('all')],[],foreignOwner)
  const foreignContact=(await request(200,'POST','/api/contacts',{name:'FOREIGN-BUYER-HIDDEN'},foreignOwner)).data
  assert.equal(foreignContact.id,ids[0])
  const foreignUid=(await request(200,'GET','/api/custom-access/contacts?q=FOREIGN-BUYER-HIDDEN',undefined,foreignOwner)).data.rows[0].contact_uid
  assert.notEqual(foreignUid,uid[0])
  await request(404,'GET',directory+'/'+uid[0],undefined,foreign.cookie)
  await request(404,'GET',directory+'/'+foreignUid,undefined,allContacts.cookie)
  await request(409,'PATCH',assign(uid[0]),{revision:1,member_id:foreign.account.id,department_code:null})
  assert(!JSON.stringify(await getList(allContacts.cookie)).includes('FOREIGN-BUYER-HIDDEN'))

  const body={request_id:randomUUID(),contact_uid:uid[0],title:'Synthetic custom order',notes:'Private brief input',line_sizes:[{catalog_variant_id:f.variant.id,sku:'PRIVATE-STATS-SKU',sizes:{M:4},decoration:'DTF'}]}
  const allowedMe=(await request(200,'GET','/api/auth/me',undefined,creator.cookie)).data
  assert(allowedMe.capabilities.some(g=>g.id==='sales.orders.create'))
  assert.match(allowedMe.draft_scope,/^[A-Za-z0-9_-]{43}$/)
  const sameAccount=await login(creator.email,password)
  assert.equal((await request(200,'GET','/api/auth/me',undefined,sameAccount)).data.draft_scope,allowedMe.draft_scope)
  const otherCreator=await roleUser('other-draft-scope',[readContact('own'),readOrder('own'),createGrant])
  const otherMarker=(await request(200,'GET','/api/auth/me',undefined,otherCreator.cookie)).data.draft_scope
  assert.match(otherMarker,/^[A-Za-z0-9_-]{43}$/);assert.notEqual(otherMarker,allowedMe.draft_scope)
  assert.equal((await request(200,'GET','/api/auth/me')).data.draft_scope,undefined)
  for(const user of [noContact,noOrder]){
   const me=(await request(200,'GET','/api/auth/me',undefined,user.cookie)).data
   assert(!me.capabilities.some(g=>g.id==='sales.orders.create'));assert.equal(me.draft_scope,undefined)
   await request(403,'GET',catalog+'?q=PRIVATE-STATS-SKU',undefined,user.cookie)
   await request(403,'POST',orders,body,user.cookie)
  }
  await request(403,'GET',catalog+'?q=PRIVATE-STATS-SKU',undefined,allContacts.cookie)
  await request(403,'GET','/api/jobs/create/variants?q=PRIVATE-STATS-SKU',undefined,creator.cookie)
  const choices=(await request(200,'GET',catalog+'?q=PRIVATE-STATS-SKU',undefined,creator.cookie)).data
  const selected=choices.rows.find(r=>r.id===f.variant.id)
  assert(selected);assert.deepEqual(Object.keys(selected).sort(),['id','item_name','sku'])
  await request(404,'POST',orders,{...body,request_id:randomUUID(),contact_uid:uid[1]},creator.cookie)
  await request(404,'POST',orders,{...body,request_id:randomUUID(),contact_uid:foreignUid},creator.cookie)
  const protectedTables=['estimates','invoices','payments','inventory_documents','inventory_movements','production_demands','production_execution_plans','email_log']
  const counts=()=>Object.fromEntries(protectedTables.map(t=>[t,f.db.prepare('SELECT count(*) n FROM '+t).get().n]))
  const before=counts(),jobsBefore=f.db.prepare('SELECT count(*) n FROM jobs').get().n
  for(const patch of [{contact_id:ids[1]},{price:500},{tax_rate:5},{approval:true},{assigned_to:'other'},{invoice_id:1},{stage:'production'},{reserve:true},{ship:true},{shipping_address:'private'}])
    await request(400,'POST',orders,{...body,request_id:randomUUID(),...patch},creator.cookie)
  await request(400,'POST',orders,{...body,request_id:randomUUID(),line_sizes:[{...body.line_sizes[0],unit_price:5}]},creator.cookie)
  await request(409,'POST',orders,{...body,request_id:randomUUID(),line_sizes:[{...body.line_sizes[0],sku:'wrong'}]},creator.cookie)
  const crossSite=await fetch(f.server.base+orders,{method:'POST',headers:{'Content-Type':'application/json',Cookie:creator.cookie,'Sec-Fetch-Site':'cross-site'},body:JSON.stringify(body)})
  assert.equal(crossSite.status,403)
  const issued=(await request(201,'POST',orders,body,creator.cookie)).data
  assert.equal(issued.replayed,false)
  assert.equal(issued.order.title,'Заказ № '+issued.order.job_number)
  assert.equal(issued.order.quantity,4);assert(!JSON.stringify(issued).includes('Private brief')&&!JSON.stringify(issued).includes('PRIVATE-STATS-SKU'))
  assert.deepEqual(counts(),before);assert.equal(f.db.prepare('SELECT count(*) n FROM jobs').get().n,jobsBefore+1)
  const j=f.db.prepare('SELECT j.* FROM jobs j JOIN sales_order_identities i ON i.job_id=j.id WHERE i.order_uid=?').get(issued.order.order_uid)
  assert.equal(j.contact_id,ids[0]);assert.equal(j.invoice_id,null);assert.equal(j.estimate_id,null);assert.equal(j.stage,'new')
  assert.equal(JSON.parse(j.line_sizes)[0].catalog_variant_id,f.variant.id)
  const responsibility=f.db.prepare('SELECT member_id,member_uid FROM sales_order_responsibility WHERE order_uid=?').get(issued.order.order_uid)
  assert.equal(responsibility.member_id,creator.account.id);assert(!JSON.stringify(allowedMe).includes(responsibility.member_uid))
  const code=f.db.prepare('SELECT public_generation FROM order_code_identities WHERE job_id=?').get(j.id)
  assert(code);assert.equal(code.public_generation,null)
  assert.equal((await request(200,'POST',orders,body,creator.cookie)).data.replayed,true)
  assert.equal(f.db.prepare('SELECT count(*) n FROM jobs').get().n,jobsBefore+1)
  await request(409,'POST',orders,{...body,title:'Changed'},creator.cookie)
  await request(409,'POST',orders,{...body,contact_uid:uid[3]},creator.cookie)
  await request(200,'PATCH',assign(uid[0]),{revision:1,member_id:null,department_code:'CONTACT-A'})
  await request(404,'POST',orders,body,creator.cookie)
  await request(200,'PATCH',assign(uid[0]),{revision:2,member_id:creator.account.id,department_code:'CONTACT-A'})
  await request(200,'PATCH','/api/custom-access/orders/'+issued.order.order_uid+'/responsibility',{revision:1,member_id:null,department_code:null})
  await request(404,'POST',orders,body,creator.cookie)
  assert.equal(f.db.prepare('SELECT count(*) n FROM jobs').get().n,jobsBefore+1)
  assert.deepEqual(counts(),before)
  await request(200,'PATCH','/api/custom-access/roles/'+creator.role.id,{revision:creator.role.revision,name:'No create now',grants:[readOrder('own'),readContact('own')]})
  assert.equal((await request(200,'GET','/api/auth/me',undefined,creator.cookie)).data.authed,false)
  const fresh=await login(creator.email,password)
  assert.equal((await request(200,'GET','/api/auth/me',undefined,fresh)).data.draft_scope,undefined)
  await request(403,'POST',orders,{...body,request_id:randomUUID()},fresh)
  await request(403,'GET',catalog+'?q=PRIVATE-STATS-SKU',undefined,fresh)
  // Deletion and ID reuse cannot transfer responsibility for contacts either.
  f.db.prepare('DELETE FROM contacts WHERE id=?').run(ids[2])
  f.db.prepare("INSERT INTO contacts(id,name) VALUES(?,'Replacement buyer')").run(ids[2])
  const replacement=f.db.prepare('SELECT contact_uid FROM sales_contact_identities WHERE contact_id=?').get(ids[2]).contact_uid
  assert.notEqual(replacement,uid[2])
  await request(404,'GET',directory+'/'+replacement,undefined,otherDept.cookie)
  await request(404,'GET',directory+'/'+uid[2],undefined,allContacts.cookie)
  assert.equal(f.db.prepare('SELECT count(*) n FROM sales_contact_responsibility_events WHERE contact_uid=?').get(uid[2]).n,1)
 }finally{await f.close()}
})
