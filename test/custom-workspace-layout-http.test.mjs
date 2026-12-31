import test from 'node:test'
import assert from 'node:assert/strict'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'

test('role layout owner CAS, effective capability-only projection, hide without access change and grant pruning',{timeout:150000},async()=>{
 const f=await makeStatsFixture({ESKIZ_CUSTOM_ACCESS_PILOT:'1'})
 try{
  const request=async(status,method,path,body,cookie=f.owner)=>{
   const r=await fetch(f.server.base+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)});const raw=await r.text();let data;try{data=JSON.parse(raw)}catch{data=raw}
   assert.equal(r.status,status,method+' '+path+' '+raw.slice(0,200));return {data,headers:r.headers}
  }
  const login=async(email,password)=>(await request(200,'POST','/api/auth/login',{email,password},'')).headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
  const cells='warehouse.cells.read',dept='production.tasks.read',own='production.tasks.work',password='Synthetic-Layout-Password-58'
  const grants=[{id:cells,scope:'all'},{id:dept,scope:'department'},{id:own,scope:'own'}]
  await f.expect(201,'/production/departments',{code:'SEW',name:'Швейный',route_department_id:'sewing'})
  const role=(await request(201,'POST','/api/custom-access/roles',{name:'Произвольное место',grants})).data.role,rolePath='/api/custom-access/roles/'+role.id,path=rolePath+'/workspace'
  assert.deepEqual(role.workspace_layout,{revision:0,order:[cells,dept,own],hidden:[],start:cells})
  const make=async(n,department_codes)=>{
   const email='layout-'+n+'@example.test'
   const {account}=(await request(201,'POST','/api/custom-access/accounts',{name:'Layout '+n,email,password,role_id:role.id,department_codes})).data
   return {...account,cookie:await login(email,password)}
  }
  const a=await make('one',['SEW']),b=await make('two',[])
  const body={revision:0,role_revision:role.revision,order:[own,dept,cells],hidden:[cells],start:dept}
  await request(403,'PATCH',path,body,f.manager.cookie)
  await request(403,'PATCH',path,body,a.cookie)
  const foreign=await login('stats-other-owner@example.test',f.secrets[1])
  await request(404,'PATCH',path,body,foreign)
  for(const invalid of [{...body,order:[own,dept]},{...body,order:[own,dept,dept]},{...body,order:[own,dept,cells,'https://evil.test']},{...body,hidden:['<script>']},{...body,start:'https://evil.test'},{...body,start:cells},{...body,extra:'HTML'}])await request(400,'PATCH',path,invalid)
  const saved=(await request(200,'PATCH',path,body)).data.role.workspace_layout
  assert.deepEqual(saved,{revision:1,order:body.order,hidden:body.hidden,start:dept})
  await request(409,'PATCH',path,body)
  await request(409,'PATCH',path,{...body,revision:1,role_revision:role.revision+1})
  const me=async(c)=>(await request(200,'GET','/api/auth/me',undefined,c)).data
  const ma=await me(a.cookie),mb=await me(b.cookie)
  assert.deepEqual(ma.workspace_layout,saved)
  assert.deepEqual(mb.workspace_layout,{revision:1,order:[own,cells],hidden:[cells],start:own})
  assert.equal(ma.capabilities.length,3);assert.equal(mb.capabilities.length,2)
  await request(200,'GET','/api/custom-workspace/cells',undefined,a.cookie)
  await request(200,'GET','/api/custom-workspace/cells',undefined,b.cookie)
  await request(403,'GET','/api/custom-workspace/tasks',undefined,b.cookie)
  await request(200,'GET','/api/auth/profile',undefined,a.cookie)
  const admin=(await request(200,'GET','/api/custom-access')).data
  assert.deepEqual(admin.accounts.find(x=>x.id===a.id).workspace_layout,ma.workspace_layout)
  assert.deepEqual(admin.accounts.find(x=>x.id===b.id).workspace_layout,mb.workspace_layout)
  assert.deepEqual(admin.roles.find(x=>x.id===role.id).workspace_layout,saved)
  // Hide all granted business pages: profile fallback remains; authorization unaffected.
  const hidden=(await request(200,'PATCH',path,{revision:1,role_revision:role.revision,order:[cells,own,dept],hidden:[cells,own,dept],start:'profile'})).data.role.workspace_layout
  assert.deepEqual(hidden,{revision:2,order:[cells,own,dept],hidden:[cells,own,dept],start:'profile'})
  assert.deepEqual((await me(a.cookie)).workspace_layout,hidden)
  await request(200,'GET','/api/custom-workspace/my-tasks',undefined,a.cookie)
  await request(200,'GET','/api/auth/profile',undefined,a.cookie)
  // Grant shrink prunes stored hidden/order, and revokes actual permission, not merely visibility.
  const smaller=(await request(200,'PATCH',rolePath,{revision:role.revision,name:role.name,grants:[{id:own,scope:'own'}]})).data.role
  assert.deepEqual(smaller.workspace_layout,{revision:3,order:[own],hidden:[own],start:'profile'})
  assert.equal((await me(a.cookie)).authed,false)
  const newCookie=await login(a.email,password)
  await request(403,'GET','/api/custom-workspace/cells',undefined,newCookie)
  await request(200,'GET','/api/custom-workspace/my-tasks',undefined,newCookie)
  const regrant=(await request(200,'PATCH',rolePath,{revision:smaller.revision,name:role.name,grants:[{id:own,scope:'own'},{id:cells,scope:'all'}]})).data.role
  assert.deepEqual(regrant.workspace_layout,{revision:4,order:[own,cells],hidden:[own],start:'profile'})
  await request(409,'PATCH',path,{revision:3,role_revision:smaller.revision,order:[own],hidden:[own],start:'profile'})
  // Persist across actual restart; preview and employee use same effective projection.
  await f.restart()
  const restored=await login(a.email,password)
  assert.deepEqual((await me(restored)).workspace_layout,regrant.workspace_layout)
  const preview=(await request(200,'GET','/api/custom-access')).data.accounts.find(x=>x.id===a.id)
  assert.deepEqual(preview.workspace_layout,regrant.workspace_layout)
 }finally{await f.close()}
})
