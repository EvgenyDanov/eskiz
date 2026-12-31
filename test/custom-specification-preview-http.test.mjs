import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'

test('Предпросмотр живых позиций ТЗ не выдаёт полный снимок и не создаёт новую версию',{timeout:150000},async()=>{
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

  const read=scope=>({id:'sales.orders.read',scope}),spec=scope=>({id:'sales.specifications.read',scope}),preview=scope=>({id:'sales.specifications.preview',scope})
  const own=await roleUser('preview-own',[read('own'),spec('all'),preview('all')],['SPEC-A'])
  const dep=await roleUser('preview-dep',[read('all'),spec('department'),preview('all')],['SPEC-A'])
  const exact=await roleUser('preview-exact',[read('all'),spec('all'),preview('own')],['SPEC-A'])
  const all=await roleUser('preview-all',[read('all'),spec('all'),preview('all')])
  const noOrders=await roleUser('preview-no-orders',[spec('all'),preview('all')]),noSpec=await roleUser('preview-no-spec',[read('all'),preview('all')]),noPreview=await roleUser('preview-no-grant',[read('all'),spec('all')])
  const foreignOwner=await login('stats-other-owner@example.test',f.secrets[1]),foreign=await roleUser('preview-foreign',[read('all'),spec('all'),preview('all')],[],foreignOwner)
  const contact=(await request(200,'POST','/api/contacts',{name:'SECRET_CLIENT_NAME',email:'SECRET_CLIENT@example.test'})).data
  const structured=async()=> (await request(201,'POST','/api/jobs/create/structured',{request_id:randomUUID(),contact_id:contact.id,title:'SECRET_TITLE',notes:'SECRET_NOTES',
   line_sizes:[{catalog_variant_id:f.variant.id,sku:f.variant.sku||'PRIVATE-STATS-SKU',sizes:{M:3,L:2},decoration:'DTF'}]})).data
  const a=await structured(),b=await structured(),c=await structured(),empty=await structured()
  const uid=j=>f.db.prepare('SELECT order_uid FROM sales_order_identities WHERE job_id=?').get(j.id).order_uid
  const assign=async(j,member_id,department_code,revision=0)=>request(200,'PATCH','/api/custom-access/orders/'+uid(j)+'/responsibility',{revision,member_id,department_code})
  await assign(a,own.account.id,'SPEC-A');await assign(b,exact.account.id,'SPEC-A');await assign(c,null,'SPEC-B');await assign(empty,own.account.id,'SPEC-A')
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
  const legacyOnly=(await request(200,'POST','/api/jobs',{contact_id:contact.id,title:'SECRET_LEGACY',quantities:'M: 4'})).data
  await assign(legacyOnly,own.account.id,'SPEC-A')
  const path=j=>base(j)+'/preview'
  const show=async(j,user=own)=>(await request(200,'GET',path(j),undefined,user.cookie)).data
  const initial=await show(a)
  assert.equal(initial.baseline.number,1);assert.equal(initial.baseline.status,'recorded')
  assert.deepEqual(initial.comparison.changes,[]);assert(initial.comparison.visible_only)
  assert.equal(initial.projection_complete,false);assert.equal(initial.approval_verified,false);assert.equal(initial.can_capture,false);assert.equal(initial.capture_reason,'custom_spec_capture_requires_full_review')
  const noBaseline=await show(empty);assert.equal(noBaseline.baseline,null);assert.equal(noBaseline.comparison,null);assert(noBaseline.current)
  assert.equal((await show(legacyOnly)).current_reason,'custom_spec_preview_requires_structured')
  assert.equal((await show(b,dep)).baseline.number,1);assert.equal((await show(b,exact)).baseline.number,1);assert.equal((await show(c,all)).baseline.number,1)
  for(const [j,user] of [[b,own],[c,dep],[a,exact],[a,foreign]])await request(404,'GET',path(j),undefined,user.cookie)
  for(const user of [noOrders,noSpec,noPreview])await request(403,'GET',path(a),undefined,user.cookie)
  for(const user of [noOrders,noSpec])assert(!(await request(200,'GET','/api/auth/me',undefined,user.cookie)).data.capabilities.some(g=>g.id===preview('all').id))
  const me=(await request(200,'GET','/api/auth/me',undefined,own.cookie)).data
  assert(me.capabilities.some(g=>g.id===preview('all').id));assert.equal(me.draft_scope,undefined)
  await request(400,'POST','/api/custom-access/roles',{name:'Недоступное сохранение',grants:[{id:'sales.specifications.capture',scope:'all'}]})
  await request(403,'POST',path(a),{},own.cookie)
  await request(403,'POST',base(a),{},own.cookie)
  await request(403,'POST',legacy(a),{},own.cookie)
  await request(400,'GET',path(a)+'?source_hash=SECRET',undefined,own.cookie)
  assert.match((await request(200,'GET',path(a),undefined,own.cookie)).headers.get('cache-control'),/no-store/)
  const protectedTables=['jobs','estimates','invoices','payments','contacts','production_demands','production_tasks','production_execution_plans','inventory_positions','spec_revision_scopes','spec_revisions','spec_revision_events']
  const take=()=>Object.fromEntries(protectedTables.map(t=>[t,f.db.prepare('SELECT * FROM '+t).all()]))
  const history=()=>Object.fromEntries(['spec_revision_scopes','spec_revisions','spec_revision_events'].map(t=>[t,f.db.prepare('SELECT * FROM '+t).all()]))
  const originalHistory=history()
  await request(200,'PUT','/api/jobs/'+a.id,{notes:'SECRET_HIDDEN_CHANGE'})
  const hidden=await show(a);assert.deepEqual(hidden.comparison.changes,[])
  const src=f.db.prepare('SELECT line_sizes FROM jobs WHERE id=?').get(a.id).line_sizes,lines=JSON.parse(src)
  lines[0].sizes={M:6,SECRET_LABEL:1};lines[0].detail='SECRET_LINE_DETAIL'
  lines.push({sku:'SECRET_UNBOUND_SKU',description:'SECRET_DESCRIPTION',sizes:{L:2}})
  f.db.prepare('UPDATE jobs SET line_sizes=? WHERE id=?').run(JSON.stringify(lines),a.id)
  const changedBefore=take(),changed=await show(a)
  assert.deepEqual(changed.current.positions[0],{position:1,sku:'PRIVATE-STATS-SKU',quantity:7,sizes:{M:6},identity_verified:true,size_grid_incomplete:true})
  assert.equal(changed.current.positions[1].sku,null)
  assert.deepEqual(changed.comparison.changes.map(c=>c.field),['positions'])
  assert.equal(changed.comparison.baseline_number,1);assert.equal(changed.baseline.status,'recorded')
  assert.deepEqual(take(),changedBefore);assert.deepEqual(history(),originalHistory)
  for(const result of [initial,noBaseline,hidden,changed])assert(!/SECRET|source_hash|snapshot|attachments|client_name|price|evidence|actor_id|commercial/.test(JSON.stringify(result)))
  f.db.prepare('UPDATE jobs SET line_sizes=? WHERE id=?').run('{broken',a.id)
  assert.equal((await show(a)).current_reason,'custom_spec_preview_invalid')
  assert.deepEqual(history(),originalHistory)
  await assign(a,null,'SPEC-B',1)
  await request(404,'GET',path(a),undefined,own.cookie)
  await request(404,'GET',path(a),undefined,dep.cookie)
  await request(200,'PATCH','/api/custom-access/roles/'+all.role.id,{revision:all.role.revision,name:all.role.name,grants:[read('all'),spec('all')]})
  await request(401,'GET',path(a),undefined,all.cookie)
  await request(403,'GET',path(a),undefined,await login(all.email,password))
  assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(),[])
 }finally{await f.close()}
})
