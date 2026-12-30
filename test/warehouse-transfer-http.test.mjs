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
import { initWarehouseTransferSchema } from '../lib/warehouse-transfer-schema.mjs'
import { initHandlingSchema } from '../lib/handling-schema.mjs'

test('confirmed warehouse transfer schema additive and repeatable',()=>{
 const db=new DatabaseSync(':memory:')
 try{
  db.exec('PRAGMA foreign_keys=ON;CREATE TABLE schema_migrations(name TEXT PRIMARY KEY);CREATE TABLE jobs(id INTEGER PRIMARY KEY,status TEXT);INSERT INTO jobs VALUES(1,\'active\')')
  initInventorySchema(db);initProductionDemandSchema(db);initProductionExecutionSchema(db)
  const before=db.prepare('SELECT * FROM jobs').all()
  initHandlingSchema(db);initHandlingCustodySchema(db);initStorageSchema(db);initPickingSchema(db);initQuarantineSchema(db);initReplacementSchema(db);initWarehouseTransferSchema(db);initWarehouseTransferSchema(db)
  assert.deepEqual(db.prepare('SELECT * FROM jobs').all(),before)
  assert.equal(db.prepare('SELECT count(*) n FROM warehouse_transfer_current').get().n,0)
  assert.equal(db.prepare('SELECT count(*) n FROM inventory_positions').get().n,0)
 }finally{db.close()}
})

test('warehouse dispatch locks actual stock, partial receipts and returns resolve it atomically',{timeout:120000},async()=>{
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
  const item=(await ok('/inventory/items',{article:'TRF-1',name:'Blank tee',kind:'product',unit:'piece',precision:0})).item
  const v=(await ok('/inventory/items/'+item.id+'/variants',{sku:'TRF-M',parameters:{size:'M'}})).variant
  const w=(await ok('/inventory/warehouses',{code:'TRF-A',name:'Source warehouse'})).warehouse
  const w2=(await ok('/inventory/warehouses',{code:'TRF-B',name:'Destination warehouse'})).warehouse
  const unknown=(await ok('/inventory/warehouses',{code:'TRF-C',name:'Unknown warehouse'})).warehouse
  const cell=(await ok('/storage/locations',{kind:'bin',name:'A01',code:'A01',warehouse_id:w.id,parent_uid:null})).location
  let serial=0;const key=()=> 'warehouse-transfer-'+(++serial)
  const pos=(warehouse=w.id,variant=v.id)=>ok('/inventory/position?warehouse_id='+warehouse+'&variant_id='+variant)
  const line=(warehouse_id,quantity_minor,revision,variant_id=v.id)=>({warehouse_id,variant_id,quantity_minor,revision})
  const doc=(kind,lines)=>({kind,reason:'Test',request_id:key(),lines})
  await ok('/inventory/documents',doc('opening',[line(w.id,15,0),line(w2.id,0,0)]))
  const receipt=(await ok('/inventory/documents',doc('receipt',[line(w.id,5,1)]))).document
  const place=(qty,rev=0)=>({request_id:key(),kind:'place',variant_id:v.id,quantity_minor:qty,to_uid:cell.uid,to_revision:rev})
  await ok('/storage/commands',place(6))
  const job=number=>Number(db.prepare("INSERT INTO jobs(job_number,title,status,stage) VALUES(?,?,'active','new')").run(number,'SECRET CUSTOMER DESIGN').lastInsertRowid)
  const d=(await ok('/production-demands/job/'+job('TRF-J1'),{request_id:key(),variant_id:v.id,quantity_minor:12,source:'from_stock',purpose:'Test'})).demand
  const hu=(await ok('/handling-commands',{request_id:key(),kind:'create',reason:'Test',demand_uid:d.uid,warehouse_id:w.id})).units[0]
  const pack=(u,q)=>({request_id:key(),kind:'pack',reason:'Test',unit_id:u.id,revision:u.revision,quantity_minor:q})
  const h=(await ok('/handling-commands',pack(hu,4))).units[0]
  const report=async q=>(await ok('/quarantine/reports',{request_id:key(),warehouse_id:w.id,variant_id:v.id,quantity_minor:q,reason:'Defect'},'POST',staff)).report
  const defect=await report(2)
  await ok('/quarantine/reports/'+defect.uid+'/commands',{request_id:key(),kind:'accept',revision:1,reason:'Confirmed defect',source_kind:'unassigned',source_revision:2},'POST',manager)
  const endpoint='/warehouse-transfers',managerId=memberId('hu-manager')
  const dispatch=(q,extra={})=>({request_id:key(),from_warehouse_id:w.id,to_warehouse_id:w2.id,variant_id:v.id,quantity_minor:q,from_revision:2,to_revision:1,receiver_id:staffId,reason:'Physically dispatched',...extra})
  await denied(401,endpoint,undefined,'GET',null);await denied(403,endpoint,dispatch(1),'POST',staff);await denied(403,endpoint+'/members',undefined,'GET',staff)
  const memberList=await ok(endpoint+'/members',undefined,'GET',manager);assert(memberList.members.some(m=>m.id===staffId));assert.equal(memberList.self_id,managerId)
  await denied(400,endpoint,dispatch(1,{receiver_id:managerId}),'POST',manager)
  await denied(400,endpoint,dispatch(1,{receiver_id:999999}),'POST',manager)
  await denied(409,endpoint,dispatch(1,{to_warehouse_id:unknown.id,to_revision:1}),'POST',manager)
  await denied(409,endpoint,dispatch(1,{from_revision:1}),'POST',manager)
  const p0=await pos();assert.deepEqual([p0.quantity_minor,p0.cell_allocated_minor,p0.allocated_minor,p0.quarantined_minor,p0.unassigned_minor],[20,6,4,2,8])
  const request=dispatch(6)
  const before=JSON.stringify(db.prepare('SELECT * FROM inventory_positions ORDER BY warehouse_id').all())
  const [a,b]=await Promise.all([ok(endpoint,request,'POST',manager),ok(endpoint,request,'POST',manager)])
  assert.notEqual(a.replayed,b.replayed);assert.equal(a.transfer.uid,b.transfer.uid)
  let t=a.transfer
  assert.deepEqual([t.quantity_minor,t.remaining_minor,t.received_minor,t.returned_minor,t.status,t.display_code],[6,6,0,0,'in_transit','TRF-000001'])
  assert.equal(JSON.stringify(db.prepare('SELECT * FROM inventory_positions ORDER BY warehouse_id').all()),before)
  await denied(409,endpoint,{...request,quantity_minor:5},'POST',manager)
  await denied(409,endpoint,dispatch(3),'POST',manager)
  let p=await pos(),dstPos=await pos(w2.id)
  assert.deepEqual([p.quantity_minor,p.outbound_transit_minor,p.unassigned_minor,dstPos.quantity_minor,dstPos.inbound_transit_minor,dstPos.unassigned_minor],[20,6,2,0,6,0])
  assert.equal((await ok('/storage/pick-preview?demand_uid='+d.uid+'&warehouse_id='+w.id)).unassigned_stock_minor,2)
  const plan=(await ok('/inventory/replenishment?q=TRF-M')).rows[0]
  assert.deepEqual([plan.stock_remaining_minor,plan.available_minor,plan.addressed_gap_minor,plan.unassigned_minor],[8,6,2,2])
  const sourcePlan=plan.positions.find(x=>x.warehouse_id===w.id),destPlan=plan.positions.find(x=>x.warehouse_id===w2.id)
  assert.deepEqual([sourcePlan.quarantine_minor,sourcePlan.outbound_minor,sourcePlan.handling_minor,destPlan.inbound_minor,destPlan.available_minor],[2,6,4,6,0])
  assert.equal(plan.positions.find(x=>x.warehouse_id===unknown.id).available_minor,null)
  assert.equal(JSON.stringify(db.prepare('SELECT * FROM inventory_positions ORDER BY warehouse_id').all()),before)
  const url=endpoint+'/'+t.uid,commands=url+'/commands'
  assert.deepEqual((await ok(endpoint,undefined,'GET',staff)).rows.map(x=>x.uid),[t.uid])
  await denied(404,url,undefined,'GET',staff2);await denied(404,url,undefined,'GET',otherCookie)
  assert.equal((await ok(endpoint+'/lookup?code='+t.display_code,undefined,'GET',staff)).transfer.uid,t.uid)
  await denied(404,endpoint+'/lookup?code='+t.display_code,undefined,'GET',staff2)
  const label=await fetch(server.base+'/api'+url+'/label.svg',{headers:{Cookie:staff}});assert.equal(label.status,200);assert.match(await label.text(),/TRF-000001/)
  await denied(409,'/inventory/warehouses/'+w2.id,{revision:1,archived:true},'PUT')
  await denied(409,'/storage/commands',place(3,1))
  await denied(409,'/handling-commands',pack(h,3))
  await denied(409,'/inventory/documents',doc('issue',[line(w.id,3,2)]))
  await denied(409,'/inventory/documents',doc('issue',[line(w2.id,1,1)])) // inbound is not available
  await denied(409,'/inventory/documents',doc('stocktake',[line(w.id,17,2)]))
  await denied(409,'/inventory/documents',doc('transfer',[{from_warehouse_id:w.id,to_warehouse_id:w2.id,variant_id:v.id,quantity_minor:3,from_revision:2,to_revision:1}]))
  await denied(409,'/inventory/documents/'+receipt.id+'/reverse',{request_id:key(),reason:'Not enough free stock',lines:[{warehouse_id:w.id,variant_id:v.id,revision:2}]})
  const pendingDefect=await report(3)
  await denied(409,'/quarantine/reports/'+pendingDefect.uid+'/commands',{request_id:key(),kind:'accept',revision:1,reason:'Locked stock',source_kind:'unassigned',source_revision:2},'POST',manager)
  const invariant=()=>{
   const p=db.prepare("SELECT p.quantity_minor P,(SELECT coalesce(sum(s.quantity_minor),0) FROM storage_current s WHERE s.warehouse_id=p.warehouse_id AND s.variant_id=p.variant_id) C,(SELECT coalesce(sum(h.quantity_minor),0) FROM handling_current h WHERE h.warehouse_id=p.warehouse_id AND h.variant_id=p.variant_id) H,(SELECT coalesce(sum(q.quarantined_minor),0) FROM quarantine_current q WHERE q.warehouse_id=p.warehouse_id AND q.variant_id=p.variant_id) Q,(SELECT coalesce(sum(t.remaining_minor),0) FROM warehouse_transfer_current t WHERE t.from_warehouse_id=p.warehouse_id AND t.variant_id=p.variant_id) T,(SELECT coalesce(sum(t.remaining_minor),0) FROM warehouse_transfer_current t WHERE t.to_warehouse_id=p.warehouse_id AND t.variant_id=p.variant_id) incoming FROM inventory_positions p").all()
   assert(p.every(x=>x.C+x.H+x.Q+x.T<=x.P&&x.P+x.incoming<=1e12))
  }
  invariant()
  db.exec('BEGIN IMMEDIATE')
  try{
   const sid=Number(db.prepare("INSERT INTO storage_commands(request_id,fingerprint,kind,warehouse_id,variant_id,quantity_minor,actor,reason,created_at) VALUES('direct-transfer-cell',?,'place',?,?,3,'Fixture','Rollback','2026-01-01')").run('a'.repeat(64),w.id,v.id).lastInsertRowid)
   assert.throws(()=>db.prepare('INSERT INTO storage_events(location_uid,variant_id,revision,command_id,quantity_minor,delta_minor) VALUES(?,?,2,?,9,3)').run(cell.uid,v.id,sid),/pending warehouse transfers/i)
   const cid=Number(db.prepare("INSERT INTO handling_commands(request_id,fingerprint,kind,actor,reason,created_at) VALUES('direct-transfer-hu',?,'pack','Fixture','Rollback','2026-01-01')").run('a'.repeat(64)).lastInsertRowid)
   assert.throws(()=>db.prepare("INSERT INTO handling_events(unit_id,revision,command_id,quantity_minor,state) VALUES(?,3,?,7,'open')").run(h.id,cid),/pending warehouse transfers/i)
   const did=Number(db.prepare("INSERT INTO inventory_documents(kind,request_id,fingerprint,actor,reason,created_at) VALUES('issue','direct-transfer-issue','x','Fixture','Rollback','2026-01-01')").run().lastInsertRowid)
   db.prepare("INSERT INTO inventory_movements(document_id,seq,warehouse_id,variant_id,delta_minor,quantity_after_minor,revision_after,sku,item_name,warehouse,unit,precision) VALUES(?,0,?,?, -3,17,3,'TRF-M','Blank tee','Source warehouse','piece',0)").run(did,w.id,v.id)
   assert.throws(()=>db.prepare('UPDATE inventory_positions SET quantity_minor=17,revision=3,last_document_id=? WHERE warehouse_id=? AND variant_id=?').run(did,w.id,v.id),/pending warehouse transfers/i)
   const qid=db.prepare('SELECT id FROM quarantine_reports WHERE uid=?').get(pendingDefect.uid).id
   assert.throws(()=>db.prepare("INSERT INTO quarantine_commands(report_id,revision,request_id,fingerprint,kind,status,quantity_minor,quarantined_minor,released_minor,scrapped_minor,source_kind,source_revision,actor_id,actor,reason,created_at) VALUES(?,2,'direct-transfer-quarantine',?,'accept','quarantine',3,3,0,0,'unassigned',2,?,'Fixture','Test','2026-01-01')").run(qid,'a'.repeat(64),managerId),/pending warehouse transfers/i)
   assert.throws(()=>db.prepare('UPDATE inventory_warehouses SET archived=1 WHERE id=?').run(w2.id),/pending/i)
  }finally{db.exec('ROLLBACK')}
  const change=(transfer,kind,extra={})=>({request_id:key(),kind,revision:transfer.revision,reason:'Actual warehouse handoff',...extra})
  const receive=(transfer,q)=>change(transfer,'receive',{quantity_minor:q,from_revision:transfer.from_revision,to_revision:transfer.to_revision})
  await denied(403,commands,receive(t,1),'POST',manager);await denied(404,commands,receive(t,1),'POST',staff2)
  await denied(409,commands,receive(t,7),'POST',staff)
  await denied(409,commands,{...receive(t,1),from_revision:1},'POST',staff)
  await denied(403,commands,change(t,'return',{quantity_minor:1,from_revision:2}),'POST',staff)
  // Failure at destination position update must roll back T release, source stock movement,
  // destination movement/document, and transfer confirmation.
  const snapshot=()=>JSON.stringify(['warehouse_transfer_commands','warehouse_transfer_receipts','warehouse_transfer_materializations','inventory_positions','inventory_documents','inventory_movements'].map(table=>db.prepare('SELECT * FROM '+table+' ORDER BY rowid').all()))
  const snap=snapshot(),partial=receive(t,3)
  db.exec(`CREATE TRIGGER test_fail_transfer BEFORE UPDATE OF quantity_minor ON inventory_positions WHEN NEW.warehouse_id=${w2.id} BEGIN SELECT RAISE(ABORT,'Injected destination failure'); END`)
  try{await denied(500,commands,partial,'POST',staff)}finally{db.exec('DROP TRIGGER test_fail_transfer')}
  assert.equal(snapshot(),snap);invariant()
  const [r1,r2]=await Promise.all([ok(commands,partial,'POST',staff),ok(commands,partial,'POST',staff)])
  assert.notEqual(r1.replayed,r2.replayed);t=r1.transfer
  assert.deepEqual([t.status,t.remaining_minor,t.received_minor,t.returned_minor,t.revision,t.from_revision,t.to_revision],['in_transit',3,3,0,2,3,2])
  p=await pos();dstPos=await pos(w2.id)
  assert.deepEqual([p.quantity_minor,p.outbound_transit_minor,p.unassigned_minor,dstPos.quantity_minor,dstPos.inbound_transit_minor,dstPos.unassigned_minor],[17,3,2,3,3,3])
  const issueId=t.history.find(c=>c.kind==='receive').inventory_document_id
  assert.equal((await ok('/inventory/documents/'+issueId)).document.confirmed_transfer,1)
  await denied(409,'/inventory/documents/'+issueId+'/reverse',{request_id:key(),reason:'Not reversible',lines:[{warehouse_id:w.id,variant_id:v.id,revision:3},{warehouse_id:w2.id,variant_id:v.id,revision:2}]})
  await denied(409,commands,{...partial,quantity_minor:2},'POST',staff)
  invariant()
  const mismatch=change(t,'discrepancy',{reason:'One box missing; verify before return'})
  const beforeMismatch=JSON.stringify(db.prepare('SELECT * FROM inventory_positions ORDER BY warehouse_id').all())
  t=(await ok(commands,mismatch,'POST',staff)).transfer
  assert.equal(t.remaining_minor,3);assert.equal(JSON.stringify(db.prepare('SELECT * FROM inventory_positions ORDER BY warehouse_id').all()),beforeMismatch)
  t=(await ok(commands,change(t,'reassign',{receiver_id:staff2Id}),'POST',manager)).transfer
  await denied(404,url,undefined,'GET',staff);await denied(404,commands,partial,'POST',staff)
  assert.equal((await ok(url,undefined,'GET',staff2)).transfer.can_receive,true)
  const returned=(await ok(commands,change(t,'return',{quantity_minor:1,from_revision:t.from_revision}),'POST',manager)).transfer
  assert.equal(returned.remaining_minor,2);assert.equal(returned.returned_minor,1);assert.equal((await pos()).quantity_minor,17);assert.equal((await pos()).unassigned_minor,3)
  const full=receive(returned,2)
  const final=(await ok(commands,full,'POST',staff2)).transfer
  assert.deepEqual([final.status,final.remaining_minor,final.received_minor,final.returned_minor],['resolved',0,5,1])
  assert.equal((await pos()).quantity_minor,15);assert.equal((await pos()).unassigned_minor,3);assert.equal((await pos(w2.id)).quantity_minor,5);invariant()
  await denied(409,commands,receive(final,1),'POST',staff2)
  // An ordinary already-confirmed physical move remains available and does not become a
  // two-stage transfer accidentally.
  const instant=(await ok('/inventory/documents',doc('transfer',[{from_warehouse_id:w.id,to_warehouse_id:w2.id,variant_id:v.id,quantity_minor:1,from_revision:4,to_revision:3}]))).document
  assert.equal(instant.confirmed_transfer,0);invariant()
  // Capacity: incoming lock is not physical destination stock, but cannot overflow the
  // existing numeric limit through an unrelated receipt.
  const big=(await ok('/inventory/items/'+item.id+'/variants',{sku:'TRF-X',parameters:{size:'X'}})).variant
  await ok('/inventory/documents',doc('opening',[line(w.id,2,0,big.id),line(w2.id,1e12-1,0,big.id)]))
  await denied(409,endpoint,dispatch(2,{variant_id:big.id,from_revision:1,to_revision:1}),'POST',manager)
  const cap=(await ok(endpoint,dispatch(1,{variant_id:big.id,from_revision:1,to_revision:1}),'POST',manager)).transfer
  await denied(409,'/inventory/documents',doc('receipt',[line(w2.id,1,1,big.id)]))
  assert.equal((await pos(w2.id,big.id)).quantity_minor,1e12-1)
  await ok(endpoint+'/'+cap.uid+'/commands',receive(cap,1),'POST',staff)
  assert.equal((await pos(w2.id,big.id)).quantity_minor,1e12);invariant()
  // Different requests competing for the same unassigned source cannot both dispatch.
  const raceVariant=(await ok('/inventory/items/'+item.id+'/variants',{sku:'TRF-R',parameters:{size:'R'}})).variant
  await ok('/inventory/documents',doc('opening',[line(w.id,5,0,raceVariant.id),line(w2.id,0,0,raceVariant.id)]))
  const race=await Promise.all([req(endpoint,dispatch(4,{variant_id:raceVariant.id,from_revision:1,to_revision:1}),'POST',manager),req(endpoint,dispatch(4,{variant_id:raceVariant.id,from_revision:1,to_revision:1}),'POST',manager)])
  assert.deepEqual(race.map(r=>r.status).sort(),[201,409])
  const returnedRace=race.find(r=>r.status===201).body.transfer
  assert.equal((await ok(endpoint+'/'+returnedRace.uid+'/commands',change(returnedRace,'return',{quantity_minor:4,from_revision:1}),'POST',manager)).transfer.status,'returned')
  assert.equal((await pos(w.id,raceVariant.id)).quantity_minor,5);invariant()
  await server.stop();await start()
  assert.equal((await ok(commands,full,'POST',staff2)).replayed,true);assert.equal((await ok(url)).transfer.status,'resolved')
  assert.throws(()=>db.prepare('DELETE FROM warehouse_transfer_tasks WHERE uid=?').run(final.uid),/immutable/)
 }finally{db?.close();control?.close();await server.close();rmSync(temp,{recursive:true,force:true,maxRetries:10,retryDelay:200})}
})
