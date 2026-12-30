import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync,readFileSync,readdirSync,rmSync,mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { createHttpTestServer } from './helpers/http-test-server.mjs'
import { readDemoEmail } from './helpers/demo-credentials.mjs'
import { initInventorySchema } from '../lib/inventory-schema.mjs'
import { initProductionDemandSchema } from '../lib/production-demand-schema.mjs'
import { initStorageSchema } from '../lib/storage-schema.mjs'
import { initPickingSchema } from '../lib/picking-schema.mjs'
import { initQuarantineSchema } from '../lib/quarantine-schema.mjs'
import { initHandlingCustodySchema } from '../lib/handling-custody-schema.mjs'
import { initProductionExecutionSchema } from '../lib/production-execution-schema.mjs'
import { initReplacementSchema } from '../lib/replacement-schema.mjs'
import { initHandlingSchema } from '../lib/handling-schema.mjs'

test('replacement schema additive and repeatable',()=>{
 const db=new DatabaseSync(':memory:')
 try{
  db.exec('PRAGMA foreign_keys=ON;CREATE TABLE schema_migrations(name TEXT PRIMARY KEY);CREATE TABLE jobs(id INTEGER PRIMARY KEY,status TEXT);INSERT INTO jobs VALUES(1,\'active\')')
  initInventorySchema(db);initProductionDemandSchema(db);initProductionExecutionSchema(db)
  const before=db.prepare('SELECT * FROM jobs').all()
  initHandlingSchema(db);initHandlingCustodySchema(db);initStorageSchema(db);initPickingSchema(db);initQuarantineSchema(db);initReplacementSchema(db);initReplacementSchema(db)
  assert.deepEqual(db.prepare('SELECT * FROM jobs').all(),before)
  assert.equal(db.prepare('SELECT count(*) n FROM quarantine_replacements').get().n,0)
  assert.equal(db.prepare('SELECT count(*) n FROM inventory_positions').get().n,0)
 }finally{db.close()}
})

test('linked replacement demand is exact, idempotent and fenced against double fulfillment',{timeout:120000},async()=>{
 const temp=mkdtempSync(join(tmpdir(),'eskiz-handling-http-')),dest=join(temp,'demo'),server=await createHttpTestServer();let db,control
 try{
  const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:90000});assert.equal(built.status,0,built.stderr)
  const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000'
  control=new DatabaseSync(join(dest,'data/control.db'));control.exec('PRAGMA busy_timeout=5000')
  const slug=readdirSync(join(dest,'data/tenants'))[0];db=new DatabaseSync(join(dest,'data/tenants',slug,'eskiz.db'));db.exec('PRAGMA busy_timeout=5000;PRAGMA foreign_keys=ON')
  const member=control.prepare('SELECT * FROM members LIMIT 1').get()
  const token=(tenant,role,name)=>{const memberId=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(tenant,name,name+'@example.test',member.password_hash,role,'active').lastInsertRowid);const key='hu-fixture-'+name;control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(key,tenant,memberId,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19));return 'psc_session='+key}
  const staff=token(member.tenant_id,'staff','hu-staff'),staff2=token(member.tenant_id,'staff','hu-staff2'),manager=token(member.tenant_id,'manager','hu-manager')
  const memberId=name=>control.prepare('SELECT id FROM members WHERE name=?').get(name).id
  const staffId=memberId('hu-staff'),staff2Id=memberId('hu-staff2')
  const second=Number(control.prepare('INSERT INTO tenants(slug,shop_name,owner_email,password_hash,embed_key) VALUES(?,?,?,?,?)').run('hu-other','Other fixture','hu-other@example.test',member.password_hash,'hu-other-key').lastInsertRowid)
  const otherCookie=token(second,'owner','other-hu-owner');mkdirSync(join(dest,'data/tenants/hu-other'))
  db.prepare('VACUUM INTO ?').run(join(dest,'data/tenants/hu-other/eskiz.db'))
  const start=()=>server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']});await start()
  const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password:readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/Password: (.+)/)[1]})});assert.equal(login.status,200)
  const owner=login.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ')
  const req=async(path,body,method=body===undefined?'GET':'POST',cookie=owner)=>{const r=await fetch(server.base+'/api'+path,{method,headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)});return {status:r.status,headers:r.headers,body:await r.json()}}
  const ok=async(...args)=>{const r=await req(...args);assert([200,201].includes(r.status),JSON.stringify(r.body));return r.body}
  const denied=async(status,...args)=>{const r=await req(...args);assert.equal(r.status,status,JSON.stringify(r.body));return r.body}
  const item=(await ok('/inventory/items',{article:'REPL-1',name:'Blank cotton tee',kind:'product',unit:'piece',precision:0})).item
  const v=(await ok('/inventory/items/'+item.id+'/variants',{sku:'REPL-M',parameters:{size:'M'}})).variant
  const w=(await ok('/inventory/warehouses',{code:'REPL-W',name:'Warehouse'})).warehouse
  const cell=(await ok('/storage/locations',{kind:'bin',name:'A01',code:'A01',warehouse_id:w.id,parent_uid:null})).location
  let serial=0;const key=()=> 'replacement-fixture-'+(++serial)
  await ok('/inventory/documents',{request_id:key(),kind:'opening',reason:'Fixture',lines:[{warehouse_id:w.id,variant_id:v.id,quantity_minor:40,revision:0}]})
  await ok('/storage/commands',{request_id:key(),kind:'place',variant_id:v.id,quantity_minor:10,to_uid:cell.uid,to_revision:0})
  const job=number=>Number(db.prepare("INSERT INTO jobs(job_number,title,status,stage) VALUES(?,?,'active','new')").run(number,'SECRET CUSTOMER DESIGN').lastInsertRowid)
  const j1=job('REPL-J1'),j2=job('REPL-J2')
  const demand=async(j,quantity_minor,source='from_stock')=>(await ok('/production-demands/job/'+j,{request_id:key(),variant_id:v.id,quantity_minor,source,purpose:'SECRET ORIGINAL PURPOSE'})).demand
  const d1=await demand(j1,10),d2=await demand(j2,5)
  const huCreate=async(d)=>(await ok('/handling-commands',{request_id:key(),kind:'create',reason:'Test',demand_uid:d.uid,warehouse_id:w.id})).units[0]
  const pack=(u,q)=>({request_id:key(),kind:'pack',reason:'Test',unit_id:u.id,revision:u.revision,quantity_minor:q})
  let h1=(await ok('/handling-commands',pack(await huCreate(d1),8))).units[0]
  let h2=(await ok('/handling-commands',pack(await huCreate(d2),5))).units[0]
  const report=async(q,d)=>(await ok('/quarantine/reports',{request_id:key(),warehouse_id:w.id,variant_id:v.id,quantity_minor:q,reason:'Flaw',demand_uid:d.uid},'POST',staff)).report
  const qpath=r=>'/quarantine/reports/'+r.uid
  const reppath=r=>qpath(r)+'/replacements'
  const acceptance=async(r,hu)=>(await ok(qpath(r)+'/commands',{request_id:key(),kind:'accept',revision:r.revision,reason:'Confirmed defect',source_kind:'handling',source_uid:hu.id,source_revision:hu.revision,custody_revision:0},'POST',manager)).report
  const body=(quantity_minor,source='from_stock')=>({request_id:key(),quantity_minor,source,reason:'Replacement confirmed'})
  const create=(r,b,cookie=manager)=>ok(reppath(r),b,'POST',cookie)
  let r=await report(4,d1)
  await denied(401,reppath(r),undefined,'GET',null);await denied(403,reppath(r),body(1),'POST',staff);await denied(404,reppath(r),undefined,'GET',staff2);await denied(404,reppath(r),undefined,'GET',otherCookie)
  assert.equal((await ok(reppath(r))).reason_code,'quarantine_not_accepted')
  await denied(409,reppath(r),body(1),'POST',manager)
  r=await acceptance(r,h1)
  let s=await ok(reppath(r));assert.equal(s.eligible,true);assert.equal(s.job_id,j1);assert.deepEqual([s.confirmed_minor,s.replaced_minor,s.remaining_minor,s.available_minor,s.original_requested_minor,s.original_in_handling_minor,s.original_reserved_minor,s.original_linked_minor],[4,0,4,4,10,4,0,0])
  const generic=await report(1,d1)
  await ok(qpath(generic)+'/commands',{request_id:key(),kind:'accept',revision:1,reason:'Unassigned',source_kind:'unassigned',source_revision:1},'POST',manager)
  assert.equal((await ok(reppath(generic))).reason_code,'replacement_source');await denied(409,reppath(generic),body(1),'POST',manager)
  const originalBefore=JSON.stringify(db.prepare('SELECT * FROM production_demands WHERE id=?').get(d1.id))
  const physical=()=>JSON.stringify(['inventory_positions','inventory_documents','inventory_movements','handling_events','storage_events','quarantine_commands','invoices','payments','production_execution_plans'].map(t=>db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()))
  const before=physical()
  const b1=body(2)
  const [a,b]=await Promise.all([create(r,b1),create(r,b1)])
  assert.notEqual(a.replayed,b.replayed);assert.equal(a.replacement.uid,b.replacement.uid)
  const child=a.replacement
  assert.deepEqual([a.summary.replaced_minor,a.summary.remaining_minor,a.summary.available_minor,a.summary.original_linked_minor],[2,2,2,2])
  assert.equal(child.job_id,j1);assert.equal(child.quantity_minor,2);assert.equal(child.source,'from_stock')
  const own=await ok(reppath(r),undefined,'GET',staff)
  assert.equal(own.can_manage,false);assert.equal(own.available_minor,null);assert.equal(own.reason_code,'replacement_manager_only')
  assert.equal(own.rows[0].reason,undefined);assert.equal(own.rows[0].actor,undefined);assert.equal(own.original_requested_minor,undefined)
  await denied(409,reppath(r),{...b1,quantity_minor:1},'POST',manager)
  await denied(409,reppath(r),{...b1,source:'purchased'},'POST',manager)
  const outcomes=await Promise.all([req(reppath(r),body(2,'manufactured'),'POST',manager),req(reppath(r),body(2,'purchased'),'POST',manager)])
  assert.deepEqual(outcomes.map(o=>o.status).sort(),[201,409])
  const secondChild=outcomes.find(o=>o.status===201).body.replacement
  s=await ok(reppath(r));assert.equal(s.remaining_minor,0);assert.equal(s.reason_code,'replacement_limit')
  assert.equal(physical(),before,'Replacement demand creation must not move inventory, release production or change finances')
  assert.equal(JSON.stringify(db.prepare('SELECT * FROM production_demands WHERE id=?').get(d1.id)),originalBefore,'Original demand not rewritten')
  const newDemands=(await ok('/production-demands/job/'+j1)).rows
  const old=newDemands.find(d=>d.uid===d1.uid),newChild=newDemands.find(d=>d.uid===child.uid)
  assert.equal(old.quantity_minor,10);assert.equal(old.replacement_linked_minor,4);assert.equal(old.effective_quantity_minor,6)
  assert.equal(newChild.replacement_original_demand_uid,d1.uid);assert.equal(newChild.replacement_report_uid,r.uid);assert.equal(newChild.variant_id,d1.variant_id);assert.equal(newChild.unit,d1.unit)
  const desired=await ok('/storage/pick-preview?demand_uid='+d1.uid);assert.equal(desired.replacement_linked_minor,4);assert.equal(desired.requested_minor,10);assert.equal(desired.in_handling_minor,4);assert.equal(desired.assigned_minor,2)
  const reserve=(d,quantity_minor,stock_revision=1)=>({request_id:key(),demand_uid:d.uid,warehouse_id:w.id,assigned_id:staffId,requested_minor:quantity_minor,allow_partial:false,reason:'Reserve',lines:[{location_uid:cell.uid,quantity_minor,stock_revision}]})
  const originalTask=(await ok('/picking/tasks',reserve(d1,2))).task
  await denied(409,'/picking/tasks',reserve(d1,1))
  h1=(await ok('/handling-units/'+h1.id)).unit
  await denied(409,'/handling-commands',pack(h1,1)) // H=4, R=2, linked=4: D exhausted.
  assert.equal((await ok('/storage/pick-preview?demand_uid='+d1.uid)).assigned_minor,0)
  // Direct SQL cannot evade original demand earmark.
  db.exec('BEGIN IMMEDIATE')
  try{
   const cid=Number(db.prepare("INSERT INTO handling_commands(request_id,fingerprint,kind,actor,reason,created_at) VALUES('direct-replacement-pack',?,'pack','Fixture','Rollback','2026-01-01')").run('a'.repeat(64)).lastInsertRowid)
   assert.throws(()=>db.prepare("INSERT INTO handling_events(unit_id,revision,command_id,quantity_minor,state) VALUES(?,?,?,5,'open')").run(h1.id,h1.revision+1,cid),/linked replacements/i)
   assert.throws(()=>db.prepare("INSERT INTO picking_tasks(uid,demand_id,warehouse_id,variant_id,requested_minor,created_at) VALUES('12345678-1234-4123-8123-123456789012',?,?,?,1,'2026-01-01')").run(d1.id,w.id,v.id),/linked replacements/i)
  }finally{db.exec('ROLLBACK')}
  // A separate linked child can reserve exactly its demand, but nested replacement is not
  // automatically generated if the replacement itself is defective.
  const childTask=(await ok('/picking/tasks',reserve(child,2))).task
  const cl=childTask.lines[0]
  const picked=(await ok('/picking/tasks/'+childTask.uid+'/commands',{request_id:key(),kind:'pick',revision:childTask.revision,line_uid:cl.uid,line_revision:cl.revision,stock_revision:cl.stock_revision,quantity_minor:2,reason:'Replacement packed'},'POST',staff)).task
  const childUnit=(await ok('/handling-units/'+picked.lines[0].unit_id)).unit,childDefect=await acceptance(await report(1,child),childUnit)
  assert.equal((await ok(reppath(childDefect))).reason_code,'replacement_chain');await denied(409,reppath(childDefect),body(1),'POST',manager)
  // Cancelled child is not silently removed from cumulative linked qty.
  await ok('/production-demands/'+child.uid+'/cancel',{request_id:key(),revision:1,reason:'Review cancelled replacement'})
  s=await ok(reppath(r));assert.equal(s.rows.find(x=>x.uid===child.uid).status,'cancelled');assert.equal(s.replaced_minor,4);assert.equal(s.reason_code,'replacement_limit')
  // An original that was already independently refilled cannot generate an extra demand.
  const r2=await acceptance(await report(2,d2),h2)
  h2=(await ok('/handling-units/'+h2.id)).unit
  await ok('/handling-commands',pack(h2,2))
  assert.equal((await ok(reppath(r2))).reason_code,'replacement_headroom')
  await denied(409,reppath(r2),body(1),'POST',manager)
  // Close/cancel the original: no new replacements, no continued child allocation; existing
  // stock reserves may still be explicitly released and HU contents reviewed.
  await ok('/production-demands/'+d1.uid+'/cancel',{request_id:key(),revision:1,reason:'Original cancelled'})
  assert.equal((await ok(reppath(r))).reason_code,'replacement_original_inactive')
  const list=(await ok('/production-demands/job/'+j1)).rows
  assert.equal(list.find(x=>x.uid===secondChild.uid).replacement_source_open,false)
  await denied(409,'/handling-commands',{request_id:key(),kind:'create',reason:'Should hold',demand_uid:secondChild.uid,warehouse_id:w.id})
  assert.equal((await ok('/picking/tasks/'+originalTask.uid)).task.source_open,false)
  await ok('/picking/tasks/'+originalTask.uid+'/commands',{request_id:key(),kind:'release',revision:originalTask.revision,reason:'Cancelled original'})
  await denied(409,reppath(r),body(1),'POST',manager)
  // A reserved replacement is also held when its *original* demand is canceled, even though
  // the child itself and its job remain open. Manager can free that reservation.
  const j3=job('REPL-J3'),d3=await demand(j3,4)
  const h3=(await ok('/handling-commands',pack(await huCreate(d3),4))).units[0]
  const defect3=await acceptance(await report(2,d3),h3)
  const child3=(await create(defect3,body(2))).replacement
  const currentCell=(await ok('/storage/locations/'+cell.uid)).stock[0]
  const childTask3=(await ok('/picking/tasks',reserve(child3,2,currentCell.revision))).task
  await ok('/production-demands/'+d3.uid+'/cancel',{request_id:key(),revision:1,reason:'Original canceled'})
  assert.equal((await ok('/picking/tasks/'+childTask3.uid)).task.source_open,false)
  const line3=childTask3.lines[0]
  await denied(409,'/picking/tasks/'+childTask3.uid+'/commands',{request_id:key(),kind:'pick',revision:childTask3.revision,line_uid:line3.uid,line_revision:line3.revision,stock_revision:line3.stock_revision,quantity_minor:1,reason:'Blocked'},'POST',staff)
  assert.equal((await ok('/picking/tasks/'+childTask3.uid+'/commands',{request_id:key(),kind:'release',revision:childTask3.revision,reason:'Source canceled'})).task.released_minor,2)
  const stock=(await ok('/production-demands/stock',{request_id:key(),variant_id:v.id,quantity_minor:1,source:'manufactured',purpose:'Replenishment'})).demand
  const stockHU=(await ok('/handling-commands',pack(await huCreate(stock),1))).units[0]
  const stockDefect=await acceptance(await report(1,stock),stockHU)
  assert.equal((await ok(reppath(stockDefect))).reason_code,'replacement_source')
  await denied(409,reppath(stockDefect),body(1),'POST',manager)
  // The new procurement workflow must honour the same source hold as picking and give
  // a clear inactive state to the UI, not offer an action guaranteed to be refused.
  const j4=job('REPL-J4'),d4=await demand(j4,2)
  const h4=(await ok('/handling-commands',pack(await huCreate(d4),2))).units[0]
  const defect4=await acceptance(await report(1,d4),h4)
  const child4=(await create(defect4,body(1,'purchased'))).replacement
  const procurementPath='/procurement/demands/'+child4.uid
  const purchase=(await ok(procurementPath,{request_id:key(),warehouse_id:w.id,quantity_minor:1,supplier_reference:'Synthetic supplier'})).order
  await ok('/procurement/orders/'+purchase.uid+'/confirm',{request_id:key(),revision:1,reference:'External confirmation fixture',confirmed:true})
  await ok('/production-demands/'+d4.uid+'/cancel',{request_id:key(),revision:1,reason:'Original canceled'})
  const purchaseState=(await ok(procurementPath)).demand
  assert.equal(purchaseState.demand_status,'inactive');assert.equal(purchaseState.can_create,false)
  const physicalBeforeBlocked=physical()
  const stock4=await ok('/inventory/position?warehouse_id='+w.id+'&variant_id='+v.id)
  await denied(409,'/procurement/orders/'+purchase.uid+'/receive',{request_id:key(),revision:2,reference:'Blocked receipt',confirmed:true,quantity_minor:1,position_revision:stock4.revision})
  assert.equal(physical(),physicalBeforeBlocked)
  await ok('/procurement/orders/'+purchase.uid+'/cancel',{request_id:key(),revision:2,reference:'Cancelled remaining',confirmed:true,received_minor:0})
  await server.stop();await start()
  const replay=(await create(r,b1));assert.equal(replay.replayed,true);assert.equal(replay.replacement.uid,child.uid)
  assert.equal(db.prepare('SELECT count(*) n FROM quarantine_replacements').get().n,4)
  assert.throws(()=>db.prepare('DELETE FROM quarantine_replacements WHERE replacement_demand_id=?').run(newChild.id),/immutable/)
 }finally{db?.close();control?.close();await server.close();rmSync(temp,{recursive:true,force:true,maxRetries:10,retryDelay:200})}
})
