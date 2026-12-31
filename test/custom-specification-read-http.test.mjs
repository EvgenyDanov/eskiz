import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'

test('Доступ к сохранённым версиям ТЗ пересекает право на конкретный заказ; только безопасные исторические позиции',{timeout:150000},async()=>{
 const f=await makeStatsFixture({ESKIZ_CUSTOM_ACCESS_PILOT:'1'})
 try{
  const request=async(status,method,path,body,cookie=f.owner)=>{
   const r=await fetch(f.server.base+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)})
   const raw=await r.text();let data;try{data=JSON.parse(raw)}catch{data=raw}
   assert.equal(r.status,status,method+' '+path+' '+r.status+' '+raw.slice(0,200));return {data,headers:r.headers}
  }
  const login=async(email,password)=>(await request(200,'POST','/api/auth/login',{email,password},'')).headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
  const password='Synthetic-Scoped-Specification-27'
  const roleUser=async(name,grants,depts=[],owner=f.owner)=>{
   const role=(await request(201,'POST','/api/custom-access/roles',{name,grants},owner)).data.role,email=name+'@example.test'
   const account=(await request(201,'POST','/api/custom-access/accounts',{name,email,password,role_id:role.id,department_codes:depts},owner)).data.account
   return {role,account,email,cookie:await login(email,password)}
  }
  await f.expect(201,'/production/departments',{code:'SPEC-A',name:'Продажи A'})
  await f.expect(201,'/production/departments',{code:'SPEC-B',name:'Продажи B'})
  const read=scope=>({id:'sales.orders.read',scope}),spec=scope=>({id:'sales.specifications.read',scope})
  const own=await roleUser('spec-own',[read('own'),spec('all')],['SPEC-A'])
  const dep=await roleUser('spec-dep',[read('all'),spec('department')],['SPEC-A'])
  const narrow=await roleUser('spec-narrow',[read('department'),spec('own')],['SPEC-A'])
  const all=await roleUser('spec-all',[read('all'),spec('all')])
  const noOrders=await roleUser('spec-no-orders',[spec('all')]),noSpec=await roleUser('spec-no-grant',[read('all')])
  const foreignOwner=await login('stats-other-owner@example.test',f.secrets[1]),foreign=await roleUser('spec-foreign',[read('all'),spec('all')],[],foreignOwner)
  const contact=(await request(200,'POST','/api/contacts',{name:'SECRET_CLIENT_NAME',email:'SECRET_CLIENT@example.test'})).data
  const structured=async()=> (await request(201,'POST','/api/jobs/create/structured',{request_id:randomUUID(),contact_id:contact.id,title:'SECRET_TITLE',notes:'SECRET_NOTES',
   line_sizes:[{catalog_variant_id:f.variant.id,sku:f.variant.sku||'PRIVATE-STATS-SKU',sizes:{M:3,L:2},decoration:'DTF'}]})).data
  const a=await structured(),b=await structured(),c=await structured(),empty=await structured()
  const uid=j=>f.db.prepare('SELECT order_uid FROM sales_order_identities WHERE job_id=?').get(j.id).order_uid
  const assign=async(j,member_id,department_code,revision=0)=>request(200,'PATCH','/api/custom-access/orders/'+uid(j)+'/responsibility',{revision,member_id,department_code})
  await assign(a,own.account.id,'SPEC-A');await assign(b,narrow.account.id,'SPEC-A');await assign(c,null,'SPEC-B');await assign(empty,own.account.id,'SPEC-A')
  const legacy=j=>'/api/order-workspace/job/'+j.id+'/spec-revisions',base=j=>'/api/custom-workspace/orders/'+uid(j)+'/specifications'
  const capture=async(j)=>{
   const preview=(await request(200,'GET',legacy(j))).data
   return (await request(200,'POST',legacy(j),{base_id:preview.latest_id,source_hash:preview.source_hash,request_id:randomUUID(),note:'SECRET_CAPTURE_NOTE'})).data.revision
  }
  const decide=async(j,v,action)=>{
   const path=legacy(j)+'/'+v.id+'/events'
   await request(200,'POST',path,{action:'submit',expected_status:'draft',hash:v.hash,request_id:randomUUID()})
   return (await request(200,'POST',path,{action,expected_status:'submitted',hash:v.hash,request_id:randomUUID(),source:'email',client_name:'SECRET_CLIENT_NAME',client_at:new Date().toISOString(),evidence:'SECRET_CLIENT_EVIDENCE'})).data
  }
  const first=await capture(a);await decide(a,first,'approve')
  await capture(b);await capture(c)
  // Ordinary old editor can still modify the live order without altering an
  // immutable saved snapshot. Capture another version through the real API.
  const source=f.db.prepare('SELECT line_sizes FROM jobs WHERE id=?').get(a.id)
  const lines=JSON.parse(source.line_sizes)
  // Fixture simulates legacy/custom labels and embedded text without exposing
  // them through the scoped projection. Capture itself is the canonical API.
  lines[0].sizes={M:4,SECRET_LABEL:1};lines[0].detail='SECRET_LINE_DETAIL'
  lines.push({description:'SECRET_DESCRIPTION',sku:'SECRET_UNBOUND_SKU',sizes:{L:2},detail:'SECRET_DETAIL'})
  f.db.prepare('UPDATE jobs SET line_sizes=?,notes=? WHERE id=?').run(JSON.stringify(lines),'SECRET_CHANGED_NOTE',a.id)
  const second=await capture(a);await decide(a,second,'reject')
  await request(200,'PUT','/api/jobs/'+a.id,{notes:'SECRET_ONLY_NEW_NOTE'})
  const third=await capture(a);assert.equal(third.number,3)
  const protectedTables=['jobs','estimates','invoices','payments','contacts','production_demands','production_tasks','production_execution_plans','inventory_positions','spec_revision_scopes','spec_revisions','spec_revision_events']
  const take=()=>Object.fromEntries(protectedTables.map(t=>[t,f.db.prepare('SELECT * FROM '+t).all()]))
  const before=take()
  const summary=async(j,user=own)=>(await request(200,'GET',base(j),undefined,user.cookie)).data
  const detail=async(j,n,user=own)=>(await request(200,'GET',base(j)+'/'+n,undefined,user.cookie)).data
  const list=await summary(a);assert.deepEqual(list.rows.map(r=>[r.number,r.status,r.parent_number]),[[3,'draft',2],[2,'rejected',1],[1,'recorded',null]])
  assert.equal(list.latest_number,3);assert.equal(list.last_recorded_number,1)
  assert.equal((await summary(empty)).total,0)
  assert.equal((await summary(b,dep)).total,1);assert.equal((await summary(b,narrow)).total,1);assert.equal((await summary(c,all)).total,1)
  for(const [j,user] of [[b,own],[c,dep],[a,narrow],[a,foreign]]){
   await request(404,'GET',base(j),undefined,user.cookie);await request(404,'GET',base(j)+'/1',undefined,user.cookie)
  }
  for(const user of [noOrders,noSpec])await request(403,'GET',base(a),undefined,user.cookie)
  assert(!(await request(200,'GET','/api/auth/me',undefined,noOrders.cookie)).data.capabilities.some(g=>g.id===spec('all').id))
  const old=await detail(a,1),next=await detail(a,2),hiddenOnly=await detail(a,3)
  assert.deepEqual(hiddenOnly.comparison.changes,[]);assert(hiddenOnly.comparison.visible_only)
  assert.deepEqual(old.revision.positions,[{position:1,sku:'PRIVATE-STATS-SKU',quantity:5,sizes:{L:2,M:3},identity_verified:true,size_grid_incomplete:false}])
  assert.equal(next.revision.positions[0].quantity,5);assert.deepEqual(next.revision.positions[0].sizes,{M:4});assert(next.revision.positions[0].size_grid_incomplete)
  assert.equal(next.revision.positions[1].sku,null);assert(!next.revision.positions[1].identity_verified)
  assert.equal(next.comparison.parent_number,1);assert(next.comparison.visible_only);assert.equal(next.comparison.changes[0].field,'positions')
  for(const payload of [list,old,next,hiddenOnly])assert(!/SECRET|client_name|customer_name|actor_id|evidence|commercial|attachments|snapshot|hash/.test(JSON.stringify(payload)))
  assert.match((await request(200,'GET',base(a)+'/1',undefined,own.cookie)).headers.get('cache-control'),/no-store/)
  await request(404,'GET',base(a)+'/4',undefined,own.cookie)
  await request(400,'GET',base(a)+'?q=SECRET',undefined,own.cookie)
  await request(403,'POST',base(a),{},own.cookie)
  await request(403,'GET',legacy(a),undefined,own.cookie)
  await request(403,'GET',legacy(a)+'/'+first.id,undefined,own.cookie)
  await request(403,'POST',legacy(a)+'/'+first.id+'/events',{},own.cookie)
  assert.deepEqual(take(),before,'history reads have no business or version writes')
  await assign(a,null,'SPEC-B',1)
  await request(404,'GET',base(a)+'/1',undefined,own.cookie)
  await request(404,'GET',base(a)+'/1',undefined,dep.cookie)
  await request(200,'GET',base(a)+'/1',undefined,all.cookie)
  await request(200,'PATCH','/api/custom-access/roles/'+all.role.id,{revision:all.role.revision,name:all.role.name,grants:[read('all')]})
  await request(401,'GET',base(a)+'/1',undefined,all.cookie)
  await request(403,'GET',base(a)+'/1',undefined,await login(all.email,password))
  assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(),[])
 }finally{await f.close()}
})
