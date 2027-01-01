import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
test('custom role: server-only owner management, exact scopes, no broad routes, session revocation',{timeout:150000},async()=>{
 process.env.ESKIZ_CUSTOM_ACCESS_PILOT='1'
 const f=await makeStatsFixture({ESKIZ_CUSTOM_ACCESS_PILOT:'1'})
 try{
  const request=async(status,method,path,body,cookie=f.owner)=>{
   const r=await fetch(f.server.base+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)})});const raw=await r.text();let data;try{data=JSON.parse(raw)}catch{data=raw}
   assert.equal(r.status,status,method+' '+path+' '+raw.slice(0,200));return {data,headers:r.headers}
  }
  const login=async(email,password)=>(await request(200,'POST','/api/auth/login',{email,password},'')).headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
  assert.equal((await request(200,'GET','/api/auth/me')).data.custom_access_admin,true)
  await request(403,'GET','/api/custom-access',undefined,f.manager.cookie)
  await request(403,'GET','/api/custom-access',undefined,f.foreign.cookie)
  await f.expect(201,'/production/departments',{code:'SEW',name:'Швейный',route_department_id:'sewing'})
  await f.expect(201,'/production/departments',{code:'PRINT',name:'Печать',route_department_id:'printing'})
  await f.expect(201,'/production/route-rules',{expected_revision:1,request_id:randomUUID(),reason:'Test',operations:[{id:'cut',title:'Печать чужого отдела',department_id:'printing',quantity:'line',requires:[]}]})
  await f.release(f.variant.id,3,2)
  const role=(await request(201,'POST','/api/custom-access/roles',{name:'Швея',grants:[{id:'production.tasks.read',scope:'department'}]})).data.role
  const password='Synthetic-Role-Password-27',email='pilot-role@example.test'
  const account=(await request(201,'POST','/api/custom-access/accounts',{name:'Test custom',email,password,role_id:role.id,department_codes:['SEW']})).data.account
  const foreign=await login('stats-other-owner@example.test',f.secrets[1])
  assert.equal((await request(200,'GET','/api/custom-access',undefined,foreign)).data.roles.length,0)
  await request(404,'PATCH','/api/custom-access/roles/'+role.id,{revision:role.revision,name:'Foreign',grants:[]},foreign)
  await request(404,'POST','/api/custom-access/accounts',{name:'Foreign',email:'foreign-custom@example.test',password,role_id:role.id,department_codes:[]},foreign)
  await request(404,'PATCH','/api/custom-access/accounts/'+account.id,{revision:account.revision,role_id:role.id,department_codes:[],status:'active'},foreign)
  const c=await login(email,password)
  const me=(await request(200,'GET','/api/auth/me',undefined,c)).data
  assert.deepEqual(me.capabilities,[{id:'production.tasks.read',scope:'department'}]);assert(!me.billing&&!me.embed_key)
  assert.equal((await request(302,'GET','/',undefined,c)).headers.get('location'),'/custom-workspace')
  assert.match((await request(200,'GET','/custom-workspace',undefined,c)).data,/id="custom-desk"/)
  const tasks=(await request(200,'GET','/api/custom-workspace/tasks',undefined,c)).data
  assert.equal(tasks.total,2);assert(tasks.rows.every(t=>t.department_code==='SEW'));assert(!JSON.stringify(tasks).includes('Печать чужого отдела'))
  assert(!JSON.stringify(tasks).includes('Private purpose'))
  for(const path of ['/api/contacts','/api/search?q=x','/api/custom-access','/api/custom-workspace/cells','/api/production','/api/members','/api/export/all.json','/api/v1/me','/api/settings','/api/worker/tasks','/uploads/demo.svg','/js/app.js','/api/custom-workspace/tasks/'])await request(403,'GET',path,undefined,c)
  await request(403,'POST','/api/custom-workspace/tasks',{},c)
  await request(403,'PATCH','/api/members/'+account.id,{role:'staff'})
  const result=(await request(200,'GET','/api/members')).data;assert(!result.members.some(m=>m.id===account.id))
  assert.equal((await request(200,'GET','/api/auth/profile',undefined,c)).data.profile.email,email)
  await request(200,'PATCH','/api/auth/profile',{name:'New name'},c)
  const changed=(await request(200,'PATCH','/api/custom-access/roles/'+role.id,{revision:role.revision,name:'Швея',grants:[{id:'warehouse.cells.read',scope:'all'}]})).data.role
  const noSession=await request(200,'GET','/api/auth/me',undefined,c);assert.equal(noSession.data.authed,false)
  const c2=await login(email,password)
  await request(403,'GET','/api/custom-workspace/tasks',undefined,c2)
  const w=(await f.expect(201,'/inventory/warehouses',{code:'W-CUSTOM',name:'Custom warehouse'})).warehouse
  const cell=(await f.expect(201,'/storage/locations',{warehouse_id:w.id,kind:'bin',code:'BIN-CUSTOM',name:'Custom cell'})).location
  assert((await request(200,'GET','/api/custom-workspace/cells',undefined,c2)).data.rows.some(l=>l.uid===cell.uid))
  const detail=(await request(200,'GET','/api/custom-workspace/cells/'+cell.uid,undefined,c2)).data
  assert.equal(detail.location.uid,cell.uid);assert.deepEqual(detail.stock,[]);assert(!detail.history)
  const foreignRole=(await request(201,'POST','/api/custom-access/roles',{name:'Foreign warehouse',grants:[{id:'warehouse.cells.read',scope:'all'}]},foreign)).data.role
  await request(201,'POST','/api/custom-access/accounts',{name:'Foreign',email:'foreign-custom@example.test',password,role_id:foreignRole.id,department_codes:[]},foreign)
  const fc=await login('foreign-custom@example.test',password)
  await request(404,'GET','/api/custom-workspace/cells/'+cell.uid,undefined,fc)
  assert(!(await request(200,'GET','/api/custom-workspace/cells',undefined,fc)).data.rows.some(l=>l.uid===cell.uid))
  await request(400,'POST','/api/custom-access/roles',{name:'Unsupported',grants:[{id:'warehouse.cells.read',scope:'department'}]})
  await request(400,'POST','/api/custom-access/roles',{name:'Unsupported',grants:[{id:'production.tasks.report',scope:'department'}]})
  await request(409,'PATCH','/api/custom-access/roles/'+role.id,{revision:changed.revision,archived:true})
  await request(200,'PATCH','/api/custom-access/accounts/'+account.id,{revision:account.revision,role_id:role.id,department_codes:['SEW'],status:'disabled'})
  assert.equal((await request(200,'GET','/api/auth/me',undefined,c2)).data.authed,false)
 }finally{await f.close();delete process.env.ESKIZ_CUSTOM_ACCESS_PILOT}
})
