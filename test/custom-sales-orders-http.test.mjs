import test from 'node:test'
import assert from 'node:assert/strict'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'

test('custom sales orders scoped by explicit owner-managed identity and departments, never by creator or free text',{timeout:150000},async()=>{
 const f=await makeStatsFixture({ESKIZ_CUSTOM_ACCESS_PILOT:'1'})
 try{
  const request=async(status,method,path,body,cookie=f.owner)=>{
   const r=await fetch(f.server.base+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)})});const raw=await r.text();let data;try{data=JSON.parse(raw)}catch{data=raw}
   assert.equal(r.status,status,method+' '+path+' '+raw.slice(0,200));return {data,headers:r.headers}
  }
  const login=async(email,password)=>(await request(200,'POST','/api/auth/login',{email,password},'')).headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
  const password='Synthetic-Order-Role-Password-27'
  const createRole=async(name,scope,dept,owner=f.owner)=>{
   const {role}= (await request(201,'POST','/api/custom-access/roles',{name,grants:scope?[{id:'sales.orders.read',scope}]:[]},owner)).data
   const email=name+'@example.test'
   const {account}=(await request(201,'POST','/api/custom-access/accounts',{name,email,password,role_id:role.id,department_codes:dept},owner)).data
   return {role,account,email,cookie:await login(email,password)}
  }
  await f.expect(201,'/production/departments',{code:'SALES-A',name:'Продажи A'})
  await f.expect(201,'/production/departments',{code:'SALES-B',name:'Продажи B'})
  const own=await createRole('own-sales','own',['SALES-A'])
  const dep=await createRole('department-sales','department',['SALES-A'])
  const other=await createRole('other-sales','department',['SALES-B'])
  const global=await createRole('global-sales','all',[])
  const none=await createRole('without-sales',null,[])
  const old=f.db.prepare('SELECT id FROM jobs ORDER BY id LIMIT 1').get().id
  // Existing work has an identity but was never inferred from an employee or creator.
  const unassigned=f.db.prepare('SELECT order_uid FROM sales_order_identities WHERE job_id=?').get(old).order_uid
  const contact=f.db.prepare('SELECT id FROM contacts LIMIT 1').get().id
  f.db.prepare("UPDATE contacts SET name='PRIVATE-CONTACT',email='private@example.test',phone='+1234567890' WHERE id=?").run(contact)
  const insert=(number,title)=>Number(f.db.prepare("INSERT INTO jobs(contact_id,job_number,title,status,stage,sizes,line_sizes,assigned_to,notes,art_files) VALUES(?,?,?,'active','new','{\"M\":4}','[{\"description\":\"Synthetic garment\",\"sizes\":{\"M\":4},\"unit_price\":99999,\"notes\":\"PRIVATE-FIELD\"}]','own-sales','PRIVATE-NOTE','[\"PRIVATE-FILE\"]')").run(contact,number,title).lastInsertRowid)
  const ids=[insert('SYNTH-ORDER-A','Order A'),insert('SYNTH-ORDER-B','Order B'),insert('SYNTH-ORDER-C','Order C')]
  const uid=ids.map(id=>f.db.prepare('SELECT order_uid FROM sales_order_identities WHERE job_id=?').get(id).order_uid)
  const list='/api/custom-workspace/orders',assign=u=>'/api/custom-access/orders/'+u+'/responsibility'
  await request(403,'GET','/api/custom-access/orders',undefined,f.manager.cookie)
  await request(403,'GET','/api/custom-access/orders',undefined,own.cookie)
  await request(403,'GET',list,undefined,none.cookie)
  assert.equal((await request(200,'GET',list,undefined,own.cookie)).data.total,0)
  assert.equal((await request(200,'GET',list,undefined,dep.cookie)).data.total,0)
  const initial=(await request(200,'GET','/api/custom-access/orders?q=SYNTH-ORDER-A')).data
  assert.equal(initial.total,1);assert.equal(initial.rows[0].responsibility.revision,0)
  const resolved=(await request(200,'GET','/api/custom-access/orders/resolve?job_id='+ids[0]+'&job_number=SYNTH-ORDER-A')).data
  assert.equal(resolved.order_uid,uid[0]);assert.equal(resolved.responsibility.revision,0)
  await request(404,'GET','/api/custom-access/orders/resolve?job_id='+ids[0]+'&job_number=SYNTH-ORDER-B')
  await request(403,'GET','/api/custom-access/orders/resolve?job_id='+ids[0]+'&job_number=SYNTH-ORDER-A',undefined,own.cookie)
  await request(404,'GET',list+'/'+unassigned,undefined,own.cookie)
  await request(200,'GET',list+'/'+unassigned,undefined,global.cookie)
  await request(403,'PATCH',assign(uid[0]),{revision:0,member_id:own.account.id,department_code:'SALES-A'},own.cookie)
  await request(409,'PATCH',assign(uid[0]),{revision:0,member_id:f.manager.id,department_code:'SALES-A'})
  await request(409,'PATCH',assign(uid[0]),{revision:0,member_id:own.account.id,department_code:'SALES-B'})
  await request(409,'PATCH',assign(uid[0]),{revision:0,member_id:own.account.id,department_code:'MISSING'})
  const a=(await request(200,'PATCH',assign(uid[0]),{revision:0,member_id:own.account.id,department_code:'SALES-A'})).data
  assert.equal(a.responsibility.revision,1)
  await request(200,'PATCH',assign(uid[1]),{revision:0,member_id:null,department_code:'SALES-A'})
  await request(200,'PATCH',assign(uid[2]),{revision:0,member_id:null,department_code:'SALES-B'})
  await request(409,'PATCH',assign(uid[0]),{revision:0,member_id:null,department_code:null})
  const getList=async(cookie,q='')=>(await request(200,'GET',list+q,undefined,cookie)).data
  assert.deepEqual((await getList(own.cookie)).rows.map(r=>r.order_uid),[uid[0]])
  assert.deepEqual(new Set((await getList(dep.cookie)).rows.map(r=>r.order_uid)),new Set(uid.slice(0,2)))
  assert.deepEqual((await getList(other.cookie)).rows.map(r=>r.order_uid),[uid[2]])
  assert.deepEqual((await getList(own.cookie,'?q=Order B')).rows,[])
  assert.equal((await getList(own.cookie,'?q=Order B')).total,0)
  assert.equal((await getList(own.cookie,'?page=2')).total,1)
  await request(400,'GET',list+'?page=1&page=2',undefined,own.cookie)
  await request(400,'GET',list+'?q=a&q=b',undefined,own.cookie)
  await request(404,'GET',list+'/'+uid[1],undefined,own.cookie)
  const detail=(await request(200,'GET',list+'/'+uid[0],undefined,own.cookie)).data
  assert.deepEqual(Object.keys(detail.order).sort(),['due_date','job_number','order_uid','quantity','stage','status','title'])
  assert.deepEqual(detail.positions,[{description:'Позиция 1',sizes:{M:4},qty:4}])
  assert(!JSON.stringify(detail).includes('PRIVATE')&&!JSON.stringify(detail).includes('99999')&&!JSON.stringify(detail).includes('Synthetic garment'));assert.equal(detail.order.job_number,null);assert.equal(detail.order.title,'Заказ')
  // Nonstandard size labels and legacy free-text status/date may also carry names.
  f.db.prepare('UPDATE jobs SET sizes=?,line_sizes=?,status=?,stage=?,due_date=? WHERE id=?').run(
    JSON.stringify({M:4,IVAN:2}),JSON.stringify([{description:'PRIVATE-CONTACT',sizes:{M:4,IVAN:2}}]),
    'PRIVATE-STATUS','PRIVATE-STAGE','PRIVATE-DATE',ids[0])
  const malformed=(await request(200,'GET',list+'/'+uid[0],undefined,own.cookie)).data
  assert.deepEqual(malformed.positions,[{description:'Позиция 1',sizes:{M:4},qty:6}])
  assert.equal(malformed.truncated,true);assert.equal(malformed.order.status,null)
  assert.equal(malformed.order.stage,null);assert.equal(malformed.order.due_date,null)
  assert(!JSON.stringify(malformed).includes('IVAN')&&!JSON.stringify(malformed).includes('PRIVATE'))
  f.db.prepare('UPDATE jobs SET status=?,stage=?,due_date=NULL WHERE id=?').run('active','new',ids[0])
  for(const payload of [detail,await getList(own.cookie),await getList(global.cookie)]){const text=JSON.stringify(payload);assert(!/customer_name|contact_id|email|phone|private@example.test|PRIVATE-CONTACT|1234567890/.test(text))}
  for(const path of ['/api/jobs/'+ids[0],'/api/contacts/'+contact,'/api/orders','/api/invoices','/api/order-workspace/job/'+ids[0],'/api/export/all.json'])await request(403,'GET',path,undefined,own.cookie)
  // Real convert route derives the title from the customer's name without any supplied title.
  const estimate=(await request(200,'POST','/api/estimates',{contact_id:contact,items:[]})).data
  const quoted=(await request(200,'GET','/api/estimates/'+estimate.id)).data
  const converted=(await request(200,'POST','/api/estimates/'+estimate.id+'/convert',{commercial_revision:quoted.commercial_revision})).data
  const derived=f.db.prepare('SELECT id,job_number,title FROM jobs WHERE id=?').get(converted.job_id)
  assert(derived.title.includes('PRIVATE-CONTACT'))
  const convertedUid=f.db.prepare('SELECT order_uid FROM sales_order_identities WHERE job_id=?').get(derived.id).order_uid
  await request(200,'PATCH',assign(convertedUid),{revision:0,member_id:own.account.id,department_code:'SALES-A'})
  const safeConverted=(await request(200,'GET',list+'/'+convertedUid,undefined,own.cookie)).data
  assert.equal(safeConverted.order.title,'Заказ № '+derived.job_number)
  assert(!JSON.stringify(safeConverted).includes('PRIVATE-CONTACT'))
  assert.equal((await getList(own.cookie,'?q=PRIVATE-CONTACT')).total,0)
  assert.equal((await getList(global.cookie,'?q=PRIVATE-CONTACT')).total,0)
  assert.equal((await getList(own.cookie,'?q='+derived.job_number)).total,1)
  assert.equal((await request(200,'GET','/api/custom-access/orders?q=PRIVATE-CONTACT')).data.total,1)
  await request(200,'PATCH',assign(convertedUid),{revision:1,member_id:null,department_code:null})
  // SQLite length/substr stop at NUL while instr searches the hidden suffix. Never
  // let a malformed stored number reveal hidden customer text through result count.
  const malformedId=Number(f.db.prepare("INSERT INTO jobs(contact_id,job_number,title,status,stage) VALUES(?,'JOB-1'||char(0)||'SYNTH-PRIVATE-HIDDEN','Legacy malformed','active','new')").run(contact).lastInsertRowid)
  const malformedUid=f.db.prepare('SELECT order_uid FROM sales_order_identities WHERE job_id=?').get(malformedId).order_uid
  await request(200,'PATCH',assign(malformedUid),{revision:0,member_id:own.account.id,department_code:'SALES-A'})
  const hidden=(await request(200,'GET',list+'/'+malformedUid,undefined,own.cookie)).data
  assert.equal(hidden.order.job_number,null);assert.equal(hidden.order.title,'Заказ')
  assert.equal((await getList(own.cookie,'?q=SYNTH-PRIVATE-HIDDEN')).total,0)
  assert.equal((await getList(global.cookie,'?q=SYNTH-PRIVATE-HIDDEN')).total,0)
  assert(!JSON.stringify(await getList(global.cookie)).includes('SYNTH-PRIVATE-HIDDEN'))
  await request(200,'PATCH',assign(malformedUid),{revision:1,member_id:null,department_code:null})
  const foreignOwner=await login('stats-other-owner@example.test',f.secrets[1])
  const foreign=await createRole('foreign-sales','all',[],foreignOwner)
  const foreignJob=(await request(200,'POST','/api/jobs',{contact_id:contact,title:'PRIVATE-FOREIGN-ORDER',quantities:'4 M'},foreignOwner)).data
  assert.equal(foreignJob.id,ids[0],'same numeric ID exists in both shops')
  const foreignIdentity=(await request(200,'GET','/api/custom-access/orders/resolve?job_id='+foreignJob.id+'&job_number='+encodeURIComponent(foreignJob.job_number),undefined,foreignOwner)).data
  assert.notEqual(foreignIdentity.order_uid,uid[0]);await request(404,'GET',list+'/'+foreignIdentity.order_uid,undefined,global.cookie)
  const foreignDetail=(await request(200,'GET',list+'/'+foreignIdentity.order_uid,undefined,foreign.cookie)).data
  assert.equal(foreignDetail.order.title,'Заказ № '+foreignJob.job_number);assert(!JSON.stringify(foreignDetail).includes('PRIVATE-FOREIGN-ORDER'))
  assert(!JSON.stringify(await getList(global.cookie)).includes('PRIVATE-FOREIGN-ORDER'))
  await request(404,'GET',list+'/'+uid[0],undefined,foreign.cookie)
  await request(409,'PATCH',assign(uid[0]),{revision:1,member_id:foreign.account.id,department_code:null})
  const changed=(await request(200,'PATCH',assign(uid[0]),{revision:1,member_id:null,department_code:'SALES-A'})).data
  assert.equal(changed.responsibility.revision,2)
  await request(404,'GET',list+'/'+uid[0],undefined,own.cookie)
  const hist=(await request(200,'GET',assign(uid[0]))).data
  assert.equal(hist.history.length,2);assert.equal(hist.order.order_uid,uid[0]);assert.equal(hist.order.title,'Order A')
  // Owner reassigns previous order, archive department immediately denies access.
  await request(200,'PATCH',assign(uid[0]),{revision:2,member_id:own.account.id,department_code:'SALES-A'})
  f.db.prepare("UPDATE department_registry SET archived=1 WHERE code='SALES-A'").run()
  await request(404,'GET',list+'/'+uid[0],undefined,own.cookie)
  await request(403,'GET',list,undefined,dep.cookie)
  await request(200,'GET',list+'/'+uid[0],undefined,global.cookie)
  f.db.prepare("UPDATE department_registry SET archived=0 WHERE code='SALES-A'").run()
  // Changes of role revoke existing sessions; fresh sessions get only the new capabilities.
  await request(200,'PATCH','/api/custom-access/roles/'+own.role.id,{revision:own.role.revision,name:'Own no access',grants:[]})
  assert.equal((await request(200,'GET','/api/auth/me',undefined,own.cookie)).data.authed,false)
  await request(403,'GET',list,undefined,await login(own.email,password))
  await request(409,'PATCH',assign(uid[0]),{revision:3,member_id:own.account.id,department_code:'SALES-A'})
  const departed=(await request(200,'PATCH','/api/custom-access/accounts/'+dep.account.id,{revision:dep.account.revision,role_id:dep.role.id,department_codes:['SALES-B'],status:'active'})).data.account
  assert.equal((await request(200,'GET','/api/auth/me',undefined,dep.cookie)).data.authed,false)
  const depFresh=await login(dep.email,password)
  assert.deepEqual((await getList(depFresh)).rows.map(r=>r.order_uid),[uid[2]])
  await request(200,'PATCH','/api/custom-access/accounts/'+dep.account.id,{revision:departed.revision,role_id:dep.role.id,department_codes:['SALES-B'],status:'disabled'})
  assert.equal((await request(200,'GET','/api/auth/me',undefined,depFresh)).data.authed,false)
  await request(409,'PATCH',assign(uid[2]),{revision:1,member_id:dep.account.id,department_code:'SALES-B'})
  // Legacy deletion and ID reuse do not attach previous responsibility; audit stays durable.
  f.db.prepare('DELETE FROM jobs WHERE id=?').run(ids[2])
  f.db.prepare("INSERT INTO jobs(id,contact_id,job_number,title,status,stage) VALUES(?,?,?,'Replacement','active','new')").run(ids[2],contact,'SYNTH-REPLACEMENT')
  const replacement=f.db.prepare('SELECT order_uid FROM sales_order_identities WHERE job_id=?').get(ids[2]).order_uid
  assert.notEqual(replacement,uid[2])
  await request(404,'GET',list+'/'+uid[2],undefined,global.cookie)
  await request(404,'GET',list+'/'+replacement,undefined,other.cookie)
  assert.equal(f.db.prepare('SELECT count(*) n FROM sales_order_responsibility_events WHERE order_uid=?').get(uid[2]).n,1)
  assert.equal(f.db.prepare('SELECT count(*) n FROM sales_order_responsibility WHERE order_uid=?').get(uid[2]).n,0)
 }finally{await f.close()}
})
