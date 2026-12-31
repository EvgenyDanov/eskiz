import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {createHash,randomUUID} from 'node:crypto'
import {dirname,join} from 'node:path'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'

test('Проверка смены роли только владельцем: реальные назначения, отсутствие изменений и неизвестные результаты',{timeout:150000},async()=>{
 const f=await makeStatsFixture(),dataDir=dirname(dirname(dirname(f.db.prepare('PRAGMA database_list').all().find(r=>r.name==='main').file))),control=new DatabaseSync(join(dataDir,'control.db')),usage=new DatabaseSync(join(dataDir,'usage.db'))
 try{
  const path=id=>'/api/custom-access/staff-assessment/'+id
  const req=async(status,method,url,body,cookie=f.owner,headers={})=>{
   const r=await fetch(f.server.base+url,{method,headers:{'Content-Type':'application/json',Cookie:cookie,...headers},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)})
   const raw=await r.text();assert.ok([status].flat().includes(r.status),method+' '+url+' '+r.status+' '+raw.slice(0,200));let data;try{data=JSON.parse(raw)}catch{data=raw}return {data,headers:r.headers}
  }
  const login=async(email,password)=>(await req(200,'POST','/api/auth/login',{email,password},'')).headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
  const read=async(id=f.worker.id)=>{
   const {data,headers}=await req(200,'GET',path(id));assert.equal(data.mode,'read_only_assessment');assert.equal(data.member.id,id)
   assert.equal(data.migration_available,false);assert.equal(data.assessment_complete,false);assert.equal(data.maintenance_required,true)
   assert.equal(headers.get('cache-control'),'private, no-store');assert(!JSON.stringify(data).includes('SECRET'))
   return {...data,counts:Object.fromEntries(data.checks.map(c=>[c.id,c.count]))}
  }
  const member=control.prepare('SELECT * FROM members WHERE id=?').get(f.worker.id),owner=control.prepare("SELECT id FROM members WHERE tenant_id=? AND role='owner'").get(member.tenant_id)
  const foreign=await login('stats-other-owner@example.test',f.secrets[1])
  await req(404,'GET',path(f.worker.id),undefined,foreign);await req(404,'GET',path(f.foreign.id))
  for(const cookie of [f.worker.cookie,f.manager.cookie])await req(403,'GET',path(f.worker.id),undefined,cookie)
  await req([401,403],'GET',path(f.worker.id),undefined,'')
  await req([401,403],'GET',path(f.worker.id),undefined,f.owner,{'Authorization':'Bearer fake'})
  await req(403,'GET',path(f.worker.id),undefined,f.owner,{'Sec-Fetch-Site':'cross-site'})
  await req(403,'HEAD',path(f.worker.id))
  for(const bad of ['0','01','-1','9007199254740992','1abc',f.worker.id+'?tenant_id=1'])await req(400,'GET',path(bad))
  await req([403,404,405],'POST',path(f.worker.id),{role:'custom'})
  await req([403,404,405],'PATCH',path(f.worker.id),{role:'custom'})
  const support=control.prepare("INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,datetime('now','+1 hour'))")
  const supportToken='SECRET-support-'+randomUUID();support.run(supportToken,member.tenant_id,owner.id)
  usage.prepare('INSERT INTO sessions VALUES(?,?)').run(createHash('sha256').update(supportToken).digest('hex'),'support')
  await req(403,'GET',path(f.worker.id),undefined,'psc_session='+supportToken)
  const pass='Synthetic-Migration-Assessment-2027',role=(await req(201,'POST','/api/custom-access/roles',{name:'Restricted',grants:[]})).data.role
  const cust=(await req(201,'POST','/api/custom-access/accounts',{name:'Restricted',email:'assessment-custom@example.test',password:pass,role_id:role.id,department_codes:[]})).data.account
  const cc=await login('assessment-custom@example.test',pass)
  await req(403,'GET',path(f.worker.id),undefined,cc)
  for(const id of [owner.id,f.manager.id,cust.id]){
   const r=await read(id);assert.equal(r.account_state,'role_not_supported');assert.deepEqual(r.checks,[])
  }
  await req([200,201],'POST','/api/members',{name:'Clean fixture',email:'assessment-clean@example.test',password:pass,role:'staff'})
  const cleanId=control.prepare("SELECT id FROM members WHERE email='assessment-clean@example.test'").get().id
  const clean=await read(cleanId);assert.equal(clean.account_state,'ordinary_active_staff')
  assert.equal(clean.counts.legacy_tasks,0);assert.equal(clean.counts.route_pending,0)

  const buyer=(await req(200,'POST','/api/contacts',{name:'SECRET CUSTOMER'})).data
  const j=(await req(200,'POST','/api/jobs',{contact_id:buyer.id,title:'SECRET DESIGN',assigned_to:'SECRET NAME ONLY'})).data
  const task=f.db.prepare('INSERT INTO production_tasks(job_id,title,department,stage,position,assigned_id,status) VALUES(?,?,?,?,?,?,?)')
  task.run(j.id,'SECRET task','Print','production',1,f.worker.id,'pending')
  task.run(j.id,'SECRET complete','Print','production',2,f.worker.id,'done')
  task.run(j.id,'SECRET skipped','Print','production',3,f.worker.id,'skipped')
  const w=(await req(201,'POST','/api/inventory/warehouses',{code:'MIG-SRC',name:'Source warehouse'})).data.warehouse
  const w2=(await req(201,'POST','/api/inventory/warehouses',{code:'MIG-DEST',name:'Destination warehouse'})).data.warehouse
  const variant_id=f.variant.id,opening=async(warehouse_id,quantity_minor)=>req(201,'POST','/api/inventory/documents',{kind:'opening',reason:'Synthetic',request_id:randomUUID(),lines:[{warehouse_id,variant_id,quantity_minor,revision:0}]})
  await opening(w.id,50);await opening(w2.id,5)
  const cell=(await req(201,'POST','/api/storage/locations',{kind:'bin',name:'Bin',code:'MIG-BIN',warehouse_id:w.id,parent_uid:null})).data.location
  await req(201,'POST','/api/storage/commands',{request_id:randomUUID(),kind:'place',variant_id,quantity_minor:10,to_uid:cell.uid,to_revision:0})
  const d=(await req(201,'POST','/api/production-demands/job/'+j.id,{request_id:randomUUID(),variant_id,quantity_minor:5,source:'from_stock',purpose:'SECRET PURPOSE'})).data.demand
  const p=(await req(201,'POST','/api/picking/tasks',{request_id:randomUUID(),demand_uid:d.uid,warehouse_id:w.id,assigned_id:f.worker.id,requested_minor:5,allow_partial:false,reason:'SECRET',lines:[{location_uid:cell.uid,quantity_minor:5,stock_revision:1}]})).data.task
  const j2=(await req(200,'POST','/api/jobs',{contact_id:buyer.id,title:'SECRET other'})).data
  const d2=(await req(201,'POST','/api/production-demands/job/'+j2.id,{request_id:randomUUID(),variant_id,quantity_minor:5,source:'from_stock',purpose:'SECRET'})).data.demand
  const unit=(await req(201,'POST','/api/handling-commands',{request_id:randomUUID(),kind:'create',reason:'Synthetic',demand_uid:d2.uid,warehouse_id:w.id})).data.units[0]
  await req(201,'POST','/api/handling-commands',{request_id:randomUUID(),kind:'pack',reason:'Synthetic',unit_id:unit.id,revision:1,quantity_minor:5})
  const loc=async(code)=>(await req(201,'POST','/api/handling-custody/locations',{warehouse_id:w.id,code,name:code,request_id:randomUUID()})).data.location,x=await loc('MIG-X'),y=await loc('MIG-Y')
  await req(201,'POST','/api/handling-custody/commands',{kind:'place',request_id:randomUUID(),unit_id:unit.id,stock_revision:2,custody_revision:0,to_location_id:x.id,reason:'Synthetic'})
  const trans=(await req(201,'POST','/api/handling-custody/commands',{kind:'dispatch',request_id:randomUUID(),unit_id:unit.id,stock_revision:2,custody_revision:1,to_location_id:y.id,receiver_id:f.worker.id,reason:'SECRET'})).data.transfer
  const transfer=(await req(201,'POST','/api/warehouse-transfers',{request_id:randomUUID(),from_warehouse_id:w.id,to_warehouse_id:w2.id,variant_id,quantity_minor:3,from_revision:1,to_revision:1,receiver_id:f.worker.id,reason:'SECRET'})).data.transfer
  const dep=(await req(201,'POST','/api/production/departments',{code:'MIG-DEP',name:'Department fixture'})).data.department
  await req(201,'POST','/api/production/departments/MIG-DEP/roster',{request_id:randomUUID(),expected_revision:0,department_revision:dep.revision,member_ids:[f.worker.id],reason:'Synthetic'})
  f.db.prepare('INSERT INTO slack_operator_members(user_id,member_id) VALUES(?,?)').run('SECRET_SLACK_ID',f.worker.id)
  control.prepare("INSERT INTO password_resets(member_id,token_hash,expires_at) VALUES(?,?,datetime('now','-1 day'))").run(f.worker.id,'SECRET_HASH')
  control.prepare("INSERT INTO agent_keys(tenant_id,member_id,name,prefix,token_hash,scopes,created_at,expires_at) VALUES(?,?,?,?,?,'[]',datetime('now'),datetime('now','-1 day'))").run(member.tenant_id,f.worker.id,'SECRET','SECRET_PREFIX','SECRET_KEY')
  const protectedTables=['jobs','production_tasks','production_execution_events','production_execution_plans','picking_commands','handling_custody_events','warehouse_transfer_commands','inventory_positions','inventory_documents','sales_order_responsibility','sales_contact_responsibility','department_roster_revisions','slack_operator_members','invoices','payments']
  const controls=['members','sessions','password_resets','agent_keys','custom_access_accounts','custom_access_roles']
  const take=(db,names)=>Object.fromEntries(names.map(n=>[n,db.prepare('SELECT * FROM '+n+' ORDER BY rowid').all()]))
  const before=take(f.db,protectedTables),beforeCtrl=take(control,controls)
  const wReview=await read(),other=await read(f.other.id)
  assert.equal(wReview.account_state,'ordinary_active_staff');assert.deepEqual(
   [wReview.counts.legacy_tasks,wReview.counts.route_pending,wReview.counts.route_unverified,wReview.counts.picking,wReview.counts.handling_handoffs,wReview.counts.warehouse_transfers,wReview.counts.roster,wReview.counts.slack_links,wReview.counts.resets,wReview.counts.keys],
   [1,0,0,1,1,1,1,1,1,1])
  assert(wReview.counts.sessions>=1);assert(wReview.counts.free_text_orders>=1);assert.equal(other.counts.free_text_orders,wReview.counts.free_text_orders)
  assert.equal(other.counts.route_pending,2);assert.equal(other.counts.picking,0);assert.equal(other.counts.handling_handoffs,0)
  assert.equal(other.counts.warehouse_transfers,0);assert.equal(other.counts.roster,0);assert.equal(other.counts.slack_links,0)
  assert.deepEqual(take(f.db,protectedTables),before);assert.deepEqual(take(control,controls),beforeCtrl)
  // Actual normal-work operations resolve or transfer links; the assessment does not.
  await req(201,'POST','/api/picking/tasks/'+p.uid+'/commands',{kind:'reassign',request_id:randomUUID(),revision:p.revision,assigned_id:f.other.id,reason:'Synthetic reassignment'})
  await req(201,'POST','/api/handling-custody/commands',{kind:'receive',dispatch_id:trans.id,custody_revision:trans.custody_revision,quantity_minor:5,reason:'Synthetic received',request_id:randomUUID()},f.worker.cookie)
  await req(201,'POST','/api/warehouse-transfers/'+transfer.uid+'/commands',{kind:'receive',request_id:randomUUID(),revision:transfer.revision,quantity_minor:3,from_revision:1,to_revision:1,reason:'Synthetic receipt'},f.worker.cookie)
  const next=await read();assert.equal(next.counts.picking,0);assert.equal(next.counts.handling_handoffs,0);assert.equal(next.counts.warehouse_transfers,0)
  assert.equal((await read(f.other.id)).counts.picking,1)
  await req(200,'PATCH','/api/members/'+cleanId,{status:'disabled'})
  assert.equal((await read(cleanId)).account_state,'account_not_active')
  // Deliberately broken event state in the disposable DB. It cannot become a zero count.
  const current=f.db.prepare("SELECT task_id FROM production_execution_events WHERE action='assign' AND assignee_id=? ORDER BY id DESC LIMIT 1").get(f.other.id)
  // A completion by someone other than the assigned employee fits the quantity
  // but must not be used as evidence of completion.
  f.write(current,'start','14:00:00',f.other)
  f.write(current,'finish','14:05:00',f.manager,2000)
  const ambiguous=await read(f.other.id);assert.equal(ambiguous.counts.route_pending,1);assert.equal(ambiguous.counts.route_unverified,1)
  f.write(current,'finish','14:10:00',f.other,1000000000)
  assert((await read(f.other.id)).counts.route_unverified>0)
 }finally{usage.close();control.close();await f.close()}
})
