import test from 'node:test'
import assert from 'node:assert/strict'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'

test('Отдельное право каналов связи: пересечение областей, штатное хранение, CAS и отзыв',{timeout:150000},async()=>{
 const f=await makeStatsFixture({ESKIZ_CUSTOM_ACCESS_PILOT:'1'})
 try{
  const req=async(status,method,path,body,cookie=f.owner,headers={})=>{
   const r=await fetch(f.server.base+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie,...headers},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)})
   const raw=await r.text();assert.ok([status].flat().includes(r.status),method+' '+path+' '+r.status+' '+raw.slice(0,200));return {status:r.status,data:JSON.parse(raw),headers:r.headers}
  }
  const login=async(email,password)=>(await req(200,'POST','/api/auth/login',{email,password},'')).headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
  const password='Synthetic-Contact-Channels-58'
  const read=(scope)=>({id:'sales.contacts.read',scope}),channels=(scope)=>({id:'sales.contacts.channels.read',scope}),edit=(scope)=>({id:'sales.contacts.channels.edit',scope})
  const makeRole=async(name,grants,owner=f.owner)=>(await req(201,'POST','/api/custom-access/roles',{name,grants},owner)).data.role
  const account=async(name,role,department_codes=[],owner=f.owner)=>{
   const email=name+'@example.test';const {account:a}=(await req(201,'POST','/api/custom-access/accounts',{name,email,password,role_id:role.id,department_codes},owner)).data
   return {...a,cookie:await login(email,password)}
  }
  for(const code of ['SALES','OTHER'])await f.expect(201,'/production/departments',{code,name:code})
  const ownRole=await makeRole('Own intersection',[read('own'),channels('all'),edit('department')])
  const a=await account('channel-own',ownRole,['SALES'])
  const dept=await account('channel-dept',await makeRole('Dept intersection',[read('all'),channels('department'),edit('all')]),['SALES'])
  const all=await account('channel-all',await makeRole('All',[read('all'),channels('all'),edit('all')]))
  const viewer=await account('channel-viewer',await makeRole('Viewer',[read('all'),channels('all')]))
  const missing=await account('channel-missing',await makeRole('Missing prerequisite',[read('all'),edit('all')]))
  const foreign=await login('stats-other-owner@example.test',f.secrets[1])
  const foreignUser=await account('channel-foreign',await makeRole('Foreign all',[read('all'),channels('all'),edit('all')],foreign),[],foreign)
  const base='/api/custom-workspace/contacts/'
  const profile={type:'telegram',label:'',identifier:'@synthetic',url:'https://t.me/synthetic',primary:true}
  const create=async(name,member_id,department_code)=>{
   const c=(await req(200,'POST','/api/contacts',{name,email:'start@example.test',phone:'+12345678',notes:'private note',tax_exempt:true,tax_exempt_id:'hidden',billing_address:'private legal'})).data
   const uid=f.db.prepare('SELECT contact_uid FROM sales_contact_identities WHERE contact_id=?').get(c.id).contact_uid
   if(member_id!==null||department_code!==null)await req(200,'PATCH','/api/custom-access/contacts/'+uid+'/responsibility',{revision:0,member_id,department_code})
   return {id:c.id,uid,path:base+uid+'/channels'}
  }
  const target=await create('Target',a.id,'SALES'),ownNoDept=await create('Individual owner',a.id,null),otherSales=await create('Other sales',null,'SALES'),other=await create('Other dept',null,'OTHER')
  const legacy='/api/contacts/'+target.id+'/channels'
  const old=(await req(200,'GET',legacy)).data
  await req(200,'PUT',legacy,{revision:old.revision,profiles:[profile]})
  const first=(await req(200,'GET',target.path,undefined,a.cookie)).data
  assert.deepEqual(Object.keys(first).sort(),['can_edit','contact_uid','email','phone','profiles','revision'])
  assert.deepEqual(first.profiles,[profile]);assert(first.can_edit)
  assert.equal((await req(200,'GET',ownNoDept.path,undefined,a.cookie)).data.can_edit,false)
  assert.equal((await req(200,'GET',otherSales.path,undefined,dept.cookie)).data.can_edit,true)
  assert.equal((await req(200,'GET',target.path,undefined,viewer.cookie)).data.can_edit,false)
  await req(404,'GET',otherSales.path,undefined,a.cookie);await req(404,'GET',other.path,undefined,dept.cookie);await req(404,'GET',target.path,undefined,foreignUser.cookie)
  await req(403,'GET',target.path,undefined,missing.cookie)
  assert(!(await req(200,'GET','/api/auth/me',undefined,missing.cookie)).data.capabilities.some(g=>g.id===edit('all').id))
  const change={revision:first.revision,email:'  updated@example.test  ',phone:'+7 (999) 555-1234',profiles:[{...profile,primary:false},{type:'vk',label:'',identifier:'@example',url:'https://vk.com/example',primary:true}]}
  await req(403,'PUT',target.path,change,viewer.cookie);await req(404,'PUT',ownNoDept.path,change,a.cookie)
  await req(403,'GET',legacy,undefined,a.cookie);await req(403,'PUT',target.path,change,a.cookie,{'Sec-Fetch-Site':'cross-site'})
  for(const b of [{...change,email:'one@example.test,two@example.test'},{...change,phone:'123,456'},{...change,profiles:[{...profile,url:'https://example.test/'}]},{...change,billing_email:'forbidden@example.test'}])await req(400,'PUT',target.path,b,a.cookie)
  const tables=['jobs','estimates','invoices','payments','inventory_documents','inventory_positions','inventory_movements','email_log','messages','campaigns','webhook_deliveries','contact_counterparty_details','loyalty_members','loyalty_transactions'].filter(t=>f.db.prepare("SELECT 1 FROM sqlite_master WHERE name=? AND type='table'").get(t))
  const snapshot=()=>Object.fromEntries(tables.map(t=>[t,f.db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()]))
  const protectedBefore=snapshot(),rawBefore=f.db.prepare('SELECT * FROM contacts WHERE id=?').get(target.id)
  const [x,y]=await Promise.all([req([200,409],'PUT',target.path,change,a.cookie),req([200,409],'PUT',target.path,{...change,email:'other@example.test'},dept.cookie)])
  assert.deepEqual([x.status,y.status].sort(),[200,409]);const saved=(x.status===200?x:y).data
  assert.equal(saved.phone,change.phone);assert.deepEqual(saved.profiles,change.profiles);assert.notEqual(saved.revision,first.revision)
  assert.deepEqual(snapshot(),protectedBefore)
  const rawAfter=f.db.prepare('SELECT * FROM contacts WHERE id=?').get(target.id)
  for(const k of Object.keys(rawBefore))if(!['email','phone','updated_at'].includes(k))assert.equal(rawAfter[k],rawBefore[k],k)
  assert.equal((await req(200,'GET',legacy)).data.revision,saved.revision)
  assert(f.db.prepare("SELECT 1 FROM activities WHERE contact_id=? AND description LIKE 'Каналы связи изменены сотрудником %'").get(target.id))
  await req(409,'PUT',target.path,change,all.cookie)
  // Ordinary contact editor invalidates the combined revision, even if it never writes social.
  await req(200,'PUT','/api/contacts/'+target.id,{email:'legacy@example.test'})
  const current=(await req(200,'GET',target.path,undefined,all.cookie)).data
  assert.notEqual(current.revision,saved.revision);assert.equal(current.email,'legacy@example.test')
  await req(409,'PUT',target.path,{...change,revision:saved.revision},all.cookie)
  const unchanged={revision:current.revision,email:current.email,phone:current.phone,profiles:current.profiles}
  assert.equal((await req(200,'PUT',target.path,unchanged,all.cookie)).data.revision,current.revision)
  // Actual write failure after social mutation rolls both updates back.
  f.db.exec("CREATE TRIGGER fixture_abort_address BEFORE UPDATE OF email ON contacts WHEN NEW.email='rollback@example.test' BEGIN SELECT RAISE(ABORT,'rollback fixture'); END;")
  await req(500,'PUT',target.path,{...unchanged,email:'rollback@example.test',profiles:[]},all.cookie)
  assert.deepEqual((await req(200,'GET',target.path,undefined,all.cookie)).data,current)
  f.db.exec('DROP TRIGGER fixture_abort_address')
  await req(200,'PATCH','/api/custom-access/roles/'+ownRole.id,{revision:ownRole.revision,name:ownRole.name,grants:[read('own')]})
  await req(401,'GET',target.path,undefined,a.cookie)
  const fresh=await login(a.email,password);await req(403,'GET',target.path,undefined,fresh)
  assert.deepEqual(snapshot(),protectedBefore)
 }finally{await f.close()}
})
