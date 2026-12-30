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
import { initHandlingSchema } from '../lib/handling-schema.mjs'

test('picking reservation schema additive and repeatable',()=>{
 const db=new DatabaseSync(':memory:')
 try{
  db.exec('PRAGMA foreign_keys=ON;CREATE TABLE schema_migrations(name TEXT PRIMARY KEY);CREATE TABLE jobs(id INTEGER PRIMARY KEY,status TEXT);INSERT INTO jobs VALUES(1,\'active\')')
  initInventorySchema(db);initProductionDemandSchema(db)
  const before=db.prepare('SELECT * FROM jobs').all()
  initHandlingSchema(db);initStorageSchema(db);initPickingSchema(db);initPickingSchema(db)
  assert.deepEqual(db.prepare('SELECT * FROM jobs').all(),before)
  assert.equal(db.prepare('SELECT count(*) n FROM picking_current').get().n,0)
  assert.equal(db.prepare('SELECT count(*) n FROM inventory_positions').get().n,0)
 }finally{db.close()}
})

test('assigned picking reserves exact demand, prevents competing allocations, and atomically packs',{timeout:120000},async()=>{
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
  const item=(await ok('/inventory/items',{article:'PICK-01',name:'Blank tee',kind:'product',unit:'piece',precision:0})).item
  const v=(await ok('/inventory/items/'+item.id+'/variants',{sku:'PICK-M',parameters:{size:'M'}})).variant
  const w=(await ok('/inventory/warehouses',{code:'PICK-W',name:'Warehouse'})).warehouse
  const w2=(await ok('/inventory/warehouses',{code:'PICK-W2',name:'Warehouse two'})).warehouse
  const cell=async(code,warehouse_id=w.id)=>(await ok('/storage/locations',{kind:'bin',name:code,code,warehouse_id,parent_uid:null})).location
  const a=await cell('A'),b=await cell('B'),c=await cell('C',w2.id)
  let serial=0;const key=()=> 'pick-fixture-'+(++serial)
  const pos=(warehouse=w.id)=>ok('/inventory/position?warehouse_id='+warehouse+'&variant_id='+v.id)
  const line=(warehouse_id,quantity_minor,revision)=>({warehouse_id,variant_id:v.id,quantity_minor,revision})
  const doc=(kind,lines)=>({kind,reason:'Test',request_id:key(),lines})
  await ok('/inventory/documents',doc('opening',[line(w.id,20,0),line(w2.id,5,0)]))
  const place=(to,quantity_minor,to_revision=0)=>ok('/storage/commands',{request_id:key(),kind:'place',variant_id:v.id,quantity_minor,to_uid:to.uid,to_revision})
  await place(a,10);await place(b,5);await place(c,5)
  const job=number=>Number(db.prepare("INSERT INTO jobs(job_number,title,status,stage) VALUES(?,?,'active','new')").run(number,'PRIVATE CUSTOMER DESIGN').lastInsertRowid)
  const j1=job('PICK-J1'),j2=job('PICK-J2'),j3=job('PICK-J3')
  const demand=async(j,quantity_minor,source='from_stock')=>(await ok('/production-demands/job/'+j,{request_id:key(),variant_id:v.id,quantity_minor,source,purpose:'PRIVATE CUSTOMER NOTE'})).demand
  const d1=await demand(j1,10),d2=await demand(j2,9),d3=await demand(j3,3),made=await demand(j3,3,'manufactured')
  const huCreate=async(d,warehouse_id=w.id)=>(await ok('/handling-commands',{request_id:key(),kind:'create',reason:'Test',demand_uid:d.uid,warehouse_id})).units[0]
  const pack=(u,q)=>({request_id:key(),kind:'pack',reason:'Test',unit_id:u.id,revision:u.revision,quantity_minor:q})
  const hu=await huCreate(d1);let baseUnit=(await ok('/handling-commands',pack(hu,2))).units[0]
  const wrongUnit=await huCreate(d2),otherWarehouseUnit=await huCreate(d1,w2.id)
  const preview=(d,wId=null)=>ok('/storage/pick-preview?demand_uid='+d.uid+(wId?'&warehouse_id='+wId:''))
  const reservation=(d,requested,lines,assigned_id=staffId,allow_partial=false,warehouse_id=w.id)=>({request_id:key(),demand_uid:d.uid,warehouse_id,assigned_id,requested_minor:requested,allow_partial,reason:'Confirmed pick',lines:lines.map(([location_uid,quantity_minor,stock_revision])=>({location_uid,quantity_minor,stock_revision}))})
  const endpoint='/picking/tasks',request1=reservation(d1,8,[[a.uid,6,1],[b.uid,2,1]])
  await denied(401,endpoint,undefined,'GET',null);await denied(403,endpoint,request1,'POST',staff);await denied(403,'/picking/members',undefined,'GET',staff)
  assert((await ok('/picking/members')).members.some(m=>m.id===staffId))
  await denied(400,endpoint,{...request1,assigned_id:999999});await denied(409,endpoint,reservation(d1,2,[[c.uid,2,1]]))
  await denied(409,endpoint,reservation(made,1,[[a.uid,1,1]]))
  await denied(400,endpoint,reservation(d1,8,[[a.uid,5,1]]))
  const beforeDocs=db.prepare('SELECT count(*) n FROM inventory_documents').get().n
  const [r1,r2]=await Promise.all([ok(endpoint,request1),ok(endpoint,request1)])
  assert.equal(r1.task.uid,r2.task.uid);assert.notEqual(r1.replayed,r2.replayed);let t1=r1.task
  assert.deepEqual([t1.requested_minor,t1.reserved_minor,t1.picked_minor,t1.shortage_minor,t1.released_minor,t1.status],[8,8,0,0,0,'open'])
  assert(!JSON.stringify(t1).includes('PRIVATE CUSTOMER'))
  await denied(409,endpoint,{...request1,reason:'Changed'});await denied(409,endpoint,reservation(d1,1,[[a.uid,1,1]]))
  const local=(await preview(d2,w.id));assert.equal(local.warehouse_id,w.id);assert.equal(local.assigned_minor,7);assert.equal(local.remaining_minor,2);assert.equal(local.unassigned_stock_minor,3)
  assert.deepEqual(local.lines.map(x=>[x.location.uid,x.quantity_minor,x.available_minor]),[[a.uid,4,4],[b.uid,3,3]])
  assert.equal((await preview(d1)).reserved_minor,8);assert.equal((await preview(d1)).assigned_minor,0);assert.equal((await preview(d2)).assigned_minor,9)
  const allFree=await ok('/storage/pick-preview?demand_uid='+d3.uid+'&warehouse_id='+w.id+'&include_all=1');assert.deepEqual(allFree.lines.map(l=>[l.quantity_minor,l.available_minor]),[[3,4],[0,3]])
  await denied(400,'/storage/pick-preview?demand_uid='+d3.uid+'&include_all=1')
  const aDetail=await ok('/storage/locations/'+a.uid);assert.deepEqual([aDetail.stock[0].quantity_minor,aDetail.stock[0].reserved_minor,aDetail.stock[0].available_minor],[10,6,4])
  const reverse=await ok('/storage/lookup/'+v.id)
  assert.deepEqual(reverse.bins.rows.filter(x=>x.warehouse_id===w.id).map(x=>[x.quantity_minor,x.reserved_minor,x.available_minor]),[[10,6,4],[5,2,3]])
  assert.equal(reverse.warehouses.rows.find(r=>r.warehouse_id===w.id).reserved_minor,8)
  const position=await ok('/inventory/position?warehouse_id='+w.id+'&variant_id='+v.id)
  assert.equal(position.reserved_minor,8)
  assert.equal(position.unassigned_minor,3)

  // The aggregate addresses competing demands once, unlike independent per-demand previews.
  const plan='/inventory/replenishment?q=PICK-M'
  await denied(401,plan,undefined,'GET',null);await denied(403,plan,undefined,'GET',staff)
  assert.equal((await ok(plan,undefined,'GET',otherCookie)).total,0)
  const planRow=(await ok(plan)).rows[0]
  assert.deepEqual([planRow.stock_requested_minor,planRow.stock_in_handling_minor,planRow.stock_reserved_minor,planRow.stock_remaining_minor,planRow.available_minor,planRow.addressed_gap_minor,planRow.unassigned_minor,planRow.manufactured_requested_minor],[22,2,8,12,12,0,3,3])
  const localPlan=(await ok(plan+'&warehouse_id='+w.id)).rows[0]
  assert.deepEqual([localPlan.stock_remaining_minor,localPlan.available_minor,localPlan.addressed_gap_minor],[12,7,5])
  const unknownW=(await ok('/inventory/warehouses',{code:'PICK-UNKNOWN',name:'Not counted'})).warehouse
  const unknownPlan=(await ok(plan+'&warehouse_id='+unknownW.id)).rows[0]
  assert.equal(unknownPlan.unknown_warehouses,1);assert.equal(unknownPlan.positions.find(p=>p.warehouse_id===unknownW.id).available_minor,null)
  assert.equal(unknownPlan.addressed_gap_minor,12)
  await denied(404,plan+'&warehouse_id=999999')
  assert.equal(db.prepare('SELECT count(*) n FROM inventory_documents').get().n,beforeDocs)
  assert(!JSON.stringify(planRow).includes('PRIVATE CUSTOMER'))

  await denied(409,'/storage/commands',{request_id:key(),kind:'remove',variant_id:v.id,quantity_minor:5,from_uid:a.uid,from_revision:1})
  await denied(409,'/storage/commands',{request_id:key(),kind:'move',variant_id:v.id,quantity_minor:5,from_uid:a.uid,from_revision:1,to_uid:b.uid,to_revision:1})
  await denied(409,'/handling-commands',pack(baseUnit,1)) // Demand H+R=10, though 3 physically free.
  const split=(await ok('/handling-commands',{request_id:key(),kind:'split',reason:'Test',unit_id:baseUnit.id,revision:baseUnit.revision,quantity_minor:1})).units
  const child=split.find(u=>u.id!==baseUnit.id),source=split.find(u=>u.id===baseUnit.id)
  baseUnit=(await ok('/handling-commands',{request_id:key(),kind:'merge',reason:'Test',unit_id:child.id,revision:child.revision,target_id:source.id,target_revision:source.revision})).units.find(u=>u.id===source.id)
  assert.equal(baseUnit.quantity_minor,2)
  const secondRequest=reservation(d2,9,[[a.uid,4,1],[b.uid,3,1]],staff2Id,true)
  const competing=reservation(d3,3,[[a.uid,3,1]],staff2Id)
  // Two simultaneous requests cannot allocate the same cell capacity.
  const responses=await Promise.all([req(endpoint,secondRequest),req(endpoint,competing)])
  assert.deepEqual(responses.map(x=>x.status).sort(),[201,409])
  let t2
  if(responses[0].status===201)t2=responses[0].body.task
  else{
   const t3=responses[1].body.task;await ok(endpoint+'/'+t3.uid+'/commands',{request_id:key(),kind:'release',revision:1,reason:'Test rollback of competing task'})
   t2=(await ok(endpoint,secondRequest)).task
  }
  assert.equal(t2.shortage_minor,2);assert.equal(t2.reserved_minor,7)
  const lists=await ok(endpoint,undefined,'GET',staff);assert.deepEqual(lists.rows.map(x=>x.uid),[t1.uid]);assert(!Object.hasOwn(lists.rows[0],'lines'))
  await denied(404,endpoint+'/'+t1.uid,undefined,'GET',staff2);await denied(404,endpoint+'/'+t1.uid,undefined,'GET',otherCookie)
  const url=endpoint+'/'+t1.uid,commands=url+'/commands'
  let details=(await ok(url,undefined,'GET',staff)).task
  assert.equal(details.can_pick,true);assert.equal((await ok(url,undefined,'GET',manager)).task.can_pick,false)
  const available=(await ok(url+'/units',undefined,'GET',staff)).units
  assert.deepEqual(available.map(x=>x.id),[baseUnit.id]);assert(!available.some(x=>x.id===wrongUnit.id||x.id===otherWarehouseUnit.id))
  const aLine=details.lines.find(l=>l.location_uid===a.uid),bLine=details.lines.find(l=>l.location_uid===b.uid)
  const pick=(l,quantity_minor,revision=details.revision,unit=null)=>({request_id:key(),kind:'pick',revision,line_uid:l.uid,line_revision:l.revision,stock_revision:l.stock_revision,quantity_minor,reason:'Observed pick',...(unit?{unit_id:unit.id,unit_revision:unit.revision,custody_revision:0}:{})})
  await denied(403,commands,pick(aLine,1),'POST',manager);await denied(404,commands,pick(aLine,1),'POST',staff2)
  await denied(409,commands,pick(aLine,7),'POST',staff)
  await denied(409,commands,pick(aLine,1,1,wrongUnit),'POST',staff)
  await denied(409,commands,pick(aLine,1,1,otherWarehouseUnit),'POST',staff)
  await denied(409,commands,{...pick(aLine,1),stock_revision:999},'POST',staff)
  const invariant=()=>{
   const p=db.prepare("SELECT p.quantity_minor P,(SELECT coalesce(sum(s.quantity_minor),0) FROM storage_current s WHERE s.warehouse_id=p.warehouse_id AND s.variant_id=p.variant_id) C,(SELECT coalesce(sum(h.quantity_minor),0) FROM handling_current h WHERE h.warehouse_id=p.warehouse_id AND h.variant_id=p.variant_id) H FROM inventory_positions p").all()
   assert(p.every(x=>x.C+x.H<=x.P))
   const cells=db.prepare("SELECT c.quantity_minor C,(SELECT coalesce(sum(r.reserved_minor),0) FROM picking_line_current r WHERE r.location_uid=c.location_uid AND r.variant_id=c.variant_id) R FROM storage_current c").all()
   assert(cells.every(x=>x.R<=x.C&&x.R>=0))
   const demands=db.prepare("SELECT d.quantity_minor D,(SELECT coalesce(sum(h.quantity_minor),0) FROM handling_current h WHERE h.demand_id=d.id) H,(SELECT coalesce(sum(r.reserved_minor),0) FROM picking_line_current r WHERE r.demand_id=d.id) R FROM production_demands d").all()
   assert(demands.every(x=>x.H+x.R<=x.D))
  }
  invariant()
  // SQL guards also reject bypassing app floors.
  db.exec('BEGIN IMMEDIATE')
  try{
   const sid=Number(db.prepare("INSERT INTO storage_commands(request_id,fingerprint,kind,warehouse_id,variant_id,quantity_minor,actor,reason,created_at) VALUES('direct-reserved-cell',?,'remove',?,?,1,'Fixture','Rollback','2026-01-01')").run('a'.repeat(64),w.id,v.id).lastInsertRowid)
   assert.throws(()=>db.prepare('INSERT INTO storage_events(location_uid,variant_id,revision,command_id,quantity_minor,delta_minor) VALUES(?,?,2,?,9,-1)').run(a.uid,v.id,sid),/reserved/i)
   const cid=Number(db.prepare("INSERT INTO handling_commands(request_id,fingerprint,kind,actor,reason,created_at) VALUES('direct-reserved-demand',?,'pack','Fixture','Rollback','2026-01-01')").run('a'.repeat(64)).lastInsertRowid)
   assert.throws(()=>db.prepare("INSERT INTO handling_events(unit_id,revision,command_id,quantity_minor,state) VALUES(?,?,?,3,'open')").run(baseUnit.id,baseUnit.revision+1,cid),/reserved/i)
  }finally{db.exec('ROLLBACK')}
  // Simulate a failure after reservation is closed and storage has been removed. The outer
  // transaction must roll all effects back (including a freshly created unit/command).
  const snapshot=()=>JSON.stringify(['picking_commands','picking_line_results','picking_receipts','picking_materializations','storage_events','handling_events','handling_units'].map(table=>db.prepare('SELECT * FROM '+table+' ORDER BY rowid').all()))
  const before=snapshot()
  db.exec("CREATE TRIGGER test_fail_pack BEFORE INSERT ON handling_events WHEN NEW.quantity_minor>0 BEGIN SELECT RAISE(ABORT,'Injected packing failure'); END")
  const attempted=pick(aLine,4)
  try{await denied(500,commands,attempted,'POST',staff)}finally{db.exec('DROP TRIGGER test_fail_pack')}
  assert.equal(snapshot(),before);invariant()
  const pickA=pick(aLine,4,1,baseUnit)
  const results=await Promise.all([ok(commands,pickA,'POST',staff),ok(commands,pickA,'POST',staff)])
  assert.deepEqual(results.map(x=>x.replayed).sort(),[false,true])
  details=results[0].task
  assert.deepEqual([details.revision,details.reserved_minor,details.picked_minor,details.shortage_minor],[2,2,4,2])
  assert.equal(details.lines.find(l=>l.uid===aLine.uid).unit_id,baseUnit.id);assert.equal((await ok('/handling-units/'+baseUnit.id)).unit.quantity_minor,6)
  assert.equal((await ok('/storage/locations/'+a.uid)).stock[0].quantity_minor,6)
  assert.equal((await pos()).quantity_minor,20)
  await denied(409,commands,{...pickA,quantity_minor:3},'POST',staff)
  await denied(409,commands,pick(bLine,2,1),'POST',staff)
  invariant()
  const finalLine=details.lines.find(l=>l.uid===bLine.uid)
  const zero=(await ok(commands,pick(finalLine,0,2),'POST',staff)).task
  assert.equal(zero.status,'closed');assert.equal(zero.shortage_minor,4);assert.equal(zero.picked_minor,4);assert.equal(zero.reserved_minor,0)
  invariant()
  // Transfer by manager cannot go below active reservation, even when physical P is unchanged.
  await denied(409,'/storage/commands',{request_id:key(),kind:'remove',variant_id:v.id,quantity_minor:3,from_uid:a.uid,from_revision:2})
  const t2url=endpoint+'/'+t2.uid,t2commands=t2url+'/commands'
  await denied(403,t2commands,{request_id:key(),kind:'release',revision:t2.revision,reason:'Unauthorized'},'POST',staff2)
  t2=(await ok(t2commands,{request_id:key(),kind:'reassign',revision:t2.revision,assigned_id:staffId,reason:'Shift change'})).task
  await denied(404,t2url,undefined,'GET',staff2)
  const newLine=t2.lines.find(l=>l.location_uid===a.uid)
  // New container for real pick, without a prior unit id.
  const actual=(await ok(t2commands,pick(newLine,2,t2.revision),'POST',staff)).task
  assert.equal(actual.picked_minor,2);const packedLine=actual.lines.find(l=>l.uid===newLine.uid);assert(packedLine.unit_code.startsWith('PICK-J2-'))
  assert.equal((await ok('/handling-units/'+packedLine.unit_id)).unit.quantity_minor,2)
  invariant()
  await ok('/production-demands/'+d2.uid+'/cancel',{request_id:key(),revision:1,reason:'Cancelled'})
  const cancelled=(await ok(t2url)).task;assert.equal(cancelled.source_open,false)
  const leftover=cancelled.lines.find(l=>l.reserved_minor>0)
  await denied(409,t2commands,pick(leftover,1,cancelled.revision),'POST',staff)
  const release={request_id:key(),kind:'release',revision:cancelled.revision,reason:'Cancelled source'}
  const closed=(await ok(t2commands,release)).task;assert.equal(closed.status,'closed');assert.equal(closed.reserved_minor,0);assert.equal(closed.released_minor,3)
  assert.equal(closed.picked_minor,2);assert.equal(closed.shortage_minor,4)
  assert.equal(db.prepare('SELECT count(*) n FROM inventory_documents').get().n,beforeDocs)
  const ds=(await ok(endpoint,reservation(d3,3,[[c.uid,3,1]],staff2Id,false,w2.id))).task
  const dsUrl=endpoint+'/'+ds.uid
  db.prepare('DELETE FROM jobs WHERE id=?').run(j3)
  const detached=(await ok(dsUrl)).task;assert.equal(detached.source_open,false);assert.equal(detached.reserved_minor,3)
  await denied(409,dsUrl+'/commands',{request_id:key(),kind:'reassign',revision:detached.revision,assigned_id:staffId,reason:'Detached'},'POST',manager)
  await denied(409,dsUrl+'/commands',pick(detached.lines[0],1,detached.revision),'POST',staff2)
  assert.equal((await ok(dsUrl+'/commands',{request_id:key(),kind:'release',revision:detached.revision,reason:'Detached order'})).task.released_minor,3)
  invariant()
  await server.stop();await start()
  const replay=(await ok(t2commands,release));assert.equal(replay.replayed,true);assert.equal(replay.task.revision,closed.revision)
  assert.equal((await ok(commands,pickA,'POST',staff)).replayed,true)
  invariant()
  assert.throws(()=>db.prepare('DELETE FROM picking_lines WHERE uid=?').run(aLine.uid),/immutable/)
 }finally{db?.close();control?.close();await server.close();rmSync(temp,{recursive:true,force:true,maxRetries:10,retryDelay:200})}
})
