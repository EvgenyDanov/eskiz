import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {dirname,join} from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'

test('Сравнение роли использует тот же серверный проектор, что рабочее место, без записи и переноса прав',{timeout:150000},async()=>{
 const f=await makeStatsFixture(),dataDir=dirname(dirname(dirname(f.db.prepare('PRAGMA database_list').all().find(r=>r.name==='main').file))),control=new DatabaseSync(join(dataDir,'control.db')),usage=new DatabaseSync(join(dataDir,'usage.db'))
 try{
  const path='/api/custom-access/staff-assessment/',options=id=>path+id+'/role-options',preview=id=>path+id+'/role-preview'
  const req=async(status,method,url,body,cookie=f.owner,headers={})=>{
   const r=await fetch(f.server.base+url,{method,headers:{'Content-Type':'application/json',Cookie:cookie,...headers},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)})
   const raw=await r.text();assert.ok([status].flat().includes(r.status),method+' '+url+' '+r.status+' '+raw.slice(0,200));let data;try{data=JSON.parse(raw)}catch{data=raw}return {data,headers:r.headers}
  }
  const login=async(email,password)=>(await req(200,'POST','/api/auth/login',{email,password},'')).headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
  const target=f.worker.id,foreign=await login('stats-other-owner@example.test',f.secrets[1]),pass='Synthetic-Comparison-Password-58'
  const dept=async(code,route_department_id)=>(await req(201,'POST','/api/production/departments',{code,name:'Department '+code,...(route_department_id?{route_department_id}:{})})).data.department
  const sales=await dept('SALE'),route=await dept('SEW','sewing'),unused=await dept('UNUSED')
  const grants=Object.entries({
   'sales.orders.read':'department','sales.contacts.read':'department','sales.orders.create':'own','sales.orders.edit':'department',
   'sales.specifications.read':'department','sales.specifications.preview':'department','sales.contacts.channels.edit':'department',
   'production.tasks.read':'department','production.tasks.specification.read':'own','production.tasks.artwork.read':'own','procurement.requests.receive':'all','finance.invoice_proposals.prepare':'own',
   'warehouse.cells.read':'all','finance.invoices.read':'all','warehouse.defects.report':'own'
  }).map(([id,scope])=>({id,scope}))
  let role=(await req(201,'POST','/api/custom-access/roles',{name:'SECRET_TARGET_LABEL',grants})).data.role
  role=(await req(200,'PATCH','/api/custom-access/roles/'+role.id+'/workspace',{revision:0,role_revision:role.revision,order:role.workspace_layout.order,hidden:['warehouse.cells.read'],start:'sales.orders.read'})).data.role
  const otherRole=(await req(201,'POST','/api/custom-access/roles',{name:'Foreign role',grants:[]},foreign)).data.role
  const archived=(await req(201,'POST','/api/custom-access/roles',{name:'Archived',grants:[]})).data.role
  await req(200,'PATCH','/api/custom-access/roles/'+archived.id,{revision:archived.revision,archived:true})
  const noGrants=(await req(201,'POST','/api/custom-access/roles',{name:'No grants',grants:[]})).data.role
  const query=(r,depts=[])=>new URLSearchParams({role_id:r.id,role_revision:String(r.revision),layout_revision:String(r.workspace_layout.revision),department_selection:depts.map(d=>d.code+'@'+d.revision).join(',')}).toString()
  const read=async(r,depts=[])=>{
   const {data,headers}=await req(200,'GET',preview(target)+'?'+query(r,depts))
   assert.equal(headers.get('cache-control'),'private, no-store');assert.equal(data.mode,'read_only_role_comparison')
   assert.equal(data.migration_available,false);assert.equal(data.assessment_complete,false);assert.equal(data.maintenance_required,true)
   assert.deepEqual(data.previous,{role:'staff',legacy_matrix_known:false})
   assert.deepEqual(data.member,{id:target,role:'staff',status:'active'})
   assert.equal(data.target.role_id,r.id);assert.equal(data.target.role_revision,r.revision);assert.equal(data.target.layout_revision,r.workspace_layout.revision)
   assert.equal(data.target.configured_grants.length,data.target.effective_grants.length+data.target.suppressed_grants.length)
   return data.target
  }
  const {data:opts,headers}=await req(200,'GET',options(target))
  assert.equal(headers.get('cache-control'),'private, no-store');assert.equal(opts.mode,'read_only_role_options')
  assert.deepEqual(opts.member,{id:target,role:'staff',status:'active'})
  assert(!JSON.stringify(opts).includes('stats-worker@example.test'));assert(!JSON.stringify(opts).includes('password'))
  assert(opts.roles.some(r=>r.id===role.id&&r.layout_revision===role.workspace_layout.revision));assert(!opts.roles.some(r=>r.id===otherRole.id||r.id===archived.id))
  assert.deepEqual(opts.departments.filter(d=>[sales.code,route.code].includes(d.code)).map(({code,route_mapped})=>({code,route_mapped})),[{code:'SALE',route_mapped:false},{code:'SEW',route_mapped:true}])
  for(const cookie of [f.worker.cookie,f.manager.cookie]){
   await req(403,'GET',options(target),undefined,cookie);await req(403,'GET',preview(target)+'?'+query(role),undefined,cookie)
  }
  await req(404,'GET',options(target),undefined,foreign);await req(404,'GET',preview(target)+'?'+query(otherRole),undefined,foreign)
  await req(404,'GET',preview(target)+'?'+query(otherRole));await req(404,'GET',preview(target)+'?'+query(archived))
  const member=control.prepare('SELECT * FROM members WHERE id=?').get(target),owner=control.prepare("SELECT id FROM members WHERE tenant_id=? AND role='owner'").get(member.tenant_id)
  const support='SECRET-support-'+randomUUID()
  control.prepare("INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,datetime('now','+1 hour'))").run(support,member.tenant_id,owner.id)
  usage.prepare('INSERT INTO sessions VALUES(?,?)').run(createHash('sha256').update(support).digest('hex'),'support')
  await req(403,'GET',options(target),undefined,'psc_session='+support);await req(403,'GET',preview(target)+'?'+query(role),undefined,'psc_session='+support)
  await req(409,'GET',options(f.manager.id));await req(409,'GET',preview(owner.id)+'?'+query(role))
  await req([401,403],'GET',options(target),undefined,'')
  await req(403,'GET',options(target),undefined,f.owner,{'Sec-Fetch-Site':'cross-site'})
  await req(403,'GET',preview(target)+'?'+query(role),undefined,f.owner,{'Sec-Fetch-Site':'same-site'})
  await req([401,403],'GET',preview(target)+'?'+query(role),undefined,f.owner,{'Authorization':'Bearer fake'})
  await req([403,404,405],'POST',preview(target),{role_id:role.id})
  await req(400,'GET',options(target)+'?role_id='+role.id)
  for(const q of ['',query(role)+'&tenant_id=1',query(role)+'&role_id='+role.id,query(role,[sales,sales]),query(role,[{code:'__proto__',revision:1}]),query(role,Array.from({length:51},(_,i)=>({code:'A'+i,revision:1})))])
   await req(400,'GET',preview(target)+(q?'?'+q:''))
  await req(409,'GET',preview(target)+'?'+query(role,[{...sales,revision:999}]))
  await req(409,'GET',preview(target)+'?'+query({...role,revision:999}))
  await req(409,'GET',preview(target)+'?'+query({...role,workspace_layout:{revision:999}}))
  const ctrls=['members','sessions','password_resets','agent_keys','custom_access_accounts','custom_access_roles','custom_access_events','custom_access_layouts']
  const work=['jobs','production_execution_events','production_tasks','department_registry','sales_order_responsibility','sales_contact_responsibility','inventory_documents','inventory_positions','invoices','payments']
  const take=(db,names)=>Object.fromEntries(names.map(name=>[name,db.prepare('SELECT * FROM '+name+' ORDER BY rowid').all()]))
  const before=take(control,ctrls),beforeWork=take(f.db,work)
  const none=await read(role),unmapped=await read(role,[sales]),mapped=await read(role,[route,sales]),profile=await read(noGrants)
  const effective=p=>p.effective_grants.map(g=>g.id),reason=(p,id)=>p.suppressed_grants.find(g=>g.id===id)?.reason
  assert.deepEqual(new Set(effective(none)),new Set(['warehouse.cells.read','finance.invoices.read']))
  assert.equal(reason(none,'production.tasks.read'),'route_department_required');assert.equal(reason(none,'sales.orders.read'),'department_required')
  assert.equal(reason(none,'procurement.requests.receive'),'prerequisite_missing');assert.equal(reason(none,'finance.invoice_proposals.prepare'),'prerequisite_missing');assert.equal(reason(none,'production.tasks.artwork.read'),'prerequisite_missing')
  assert(effective(unmapped).includes('finance.invoice_proposals.prepare'));assert(effective(unmapped).includes('sales.orders.read'));assert(effective(unmapped).includes('sales.specifications.preview'));assert(!effective(unmapped).includes('production.tasks.read'))
  assert.equal(reason(unmapped,'sales.orders.create'),'prerequisite_missing')
  assert.equal(reason(unmapped,'sales.contacts.channels.edit'),'prerequisite_missing')
  assert(effective(mapped).includes('production.tasks.read'));assert.equal(reason(mapped,'production.tasks.specification.read'),'prerequisite_missing');assert.equal(reason(mapped,'production.tasks.artwork.read'),'prerequisite_missing')
  assert.deepEqual(mapped.workspace_layout.hidden,['warehouse.cells.read']);assert.equal(mapped.workspace_layout.start,'sales.orders.read')
  assert.equal(none.workspace_layout.start,'finance.invoices.read')
  assert.deepEqual(profile.effective_grants,[]);assert.equal(profile.workspace_layout.start,'profile')
  assert.deepEqual(take(control,ctrls),before);assert.deepEqual(take(f.db,work),beforeWork)
  // Compare to an actual newly created restricted synthetic account with the same configuration.
  const a=(await req(201,'POST','/api/custom-access/accounts',{name:'Comparison control',email:'comparison-control@example.test',password:pass,role_id:role.id,department_codes:[route.code,sales.code]})).data.account
  const c=await login('comparison-control@example.test',pass),me=(await req(200,'GET','/api/auth/me',undefined,c)).data
  assert.deepEqual(me.capabilities,mapped.effective_grants);assert.deepEqual(me.workspace_layout,mapped.workspace_layout)
  await req(403,'GET',options(target),undefined,c);await req(403,'GET',preview(target)+'?'+query(role),undefined,c)
  const artRole=(await req(201,'POST','/api/custom-access/roles',{name:'Exact own production and prices',grants:['production.tasks.work','production.tasks.specification.read','production.tasks.artwork.read','finance.invoice_proposals.prepare','sales.orders.read'].map(id=>({id,scope:'own'}))})).data.role
  const complete=await read(artRole)
  assert.deepEqual(new Set(effective(complete)),new Set(['production.tasks.work','production.tasks.specification.read','production.tasks.artwork.read','finance.invoice_proposals.prepare','sales.orders.read']))
  const artAccount=(await req(201,'POST','/api/custom-access/accounts',{name:'Complete comparison',email:'art-comparison@example.test',password:pass,role_id:artRole.id,department_codes:[]})).data.account
  const artMe=(await req(200,'GET','/api/auth/me',undefined,await login('art-comparison@example.test',pass))).data
  assert.deepEqual(artMe.capabilities,complete.effective_grants);assert.deepEqual(artMe.workspace_layout,complete.workspace_layout)

  // Changed department/layout/role and staff status invalidate the earlier snapshot.
  await req(200,'PATCH','/api/custom-access/roles/'+role.id+'/workspace',{revision:role.workspace_layout.revision,role_revision:role.revision,order:role.workspace_layout.order,hidden:[],start:'sales.orders.read'})
  await req(409,'GET',preview(target)+'?'+query(role,[sales]))
  role=(await req(200,'GET','/api/custom-access')).data.roles.find(r=>r.id===role.id)
  await req(200,'PUT','/api/production/departments/'+unused.code,{revision:unused.revision,archived:true})
  await req(409,'GET',preview(target)+'?'+query(role,[unused]))
  await req(200,'PUT','/api/production/departments/'+sales.code,{revision:sales.revision,name:'Renamed'})
  await req(409,'GET',preview(target)+'?'+query(role,[sales]))
  await req(200,'PATCH','/api/custom-access/roles/'+role.id,{revision:role.revision,name:'New role label',grants})
  await req(409,'GET',preview(target)+'?'+query(role,[route]))
  await req(200,'PATCH','/api/members/'+target,{status:'disabled'})
  await req(409,'GET',options(target));await req(409,'GET',preview(target)+'?'+query(role))
 }finally{usage.close();control.close();await f.close()}
})
