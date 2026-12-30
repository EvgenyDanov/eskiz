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
import { initHandlingSchema } from '../lib/handling-schema.mjs'

test('quarantine schema additive and repeatable',()=>{
 const db=new DatabaseSync(':memory:')
 try{
  db.exec('PRAGMA foreign_keys=ON;CREATE TABLE schema_migrations(name TEXT PRIMARY KEY);CREATE TABLE jobs(id INTEGER PRIMARY KEY,status TEXT);INSERT INTO jobs VALUES(1,\'active\')')
  initInventorySchema(db);initProductionDemandSchema(db)
  const before=db.prepare('SELECT * FROM jobs').all()
  initHandlingSchema(db);initHandlingCustodySchema(db);initStorageSchema(db);initPickingSchema(db);initQuarantineSchema(db);initQuarantineSchema(db)
  assert.deepEqual(db.prepare('SELECT * FROM jobs').all(),before)
  assert.equal(db.prepare('SELECT count(*) n FROM quarantine_current').get().n,0)
  assert.equal(db.prepare('SELECT count(*) n FROM inventory_positions').get().n,0)
 }finally{db.close()}
})

test('defect reports, confirmed quarantine, repair release, and atomic scrap preserve verified stock',{timeout:120000},async()=>{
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
  const item=(await ok('/inventory/items',{article:'DEF-1',name:'Blank cotton tee',kind:'product',unit:'piece',precision:0})).item
  const v=(await ok('/inventory/items/'+item.id+'/variants',{sku:'DEF-M',parameters:{size:'M'}})).variant
  const w=(await ok('/inventory/warehouses',{code:'DEF-W',name:'Warehouse'})).warehouse
  const w2=(await ok('/inventory/warehouses',{code:'DEF-W2',name:'Other Warehouse'})).warehouse
  const cell=async(code,warehouse_id=w.id)=>(await ok('/storage/locations',{kind:'bin',name:code,code,warehouse_id,parent_uid:null})).location
  const a=await cell('A'),b=await cell('B',w2.id)
  let serial=0;const key=()=> 'defect-fixture-'+(++serial)
  const pos=(warehouse=w.id)=>ok('/inventory/position?warehouse_id='+warehouse+'&variant_id='+v.id)
  const line=(warehouse_id,quantity_minor,revision)=>({warehouse_id,variant_id:v.id,quantity_minor,revision})
  const doc=(kind,lines)=>({kind,reason:'Test',request_id:key(),lines})
  await ok('/inventory/documents',doc('opening',[line(w.id,20,0),line(w2.id,5,0)]))
  const place=(to,quantity_minor,to_revision=0)=>({request_id:key(),kind:'place',variant_id:v.id,quantity_minor,to_uid:to.uid,to_revision})
  await ok('/storage/commands',place(a,10));await ok('/storage/commands',place(b,5))
  const job=number=>Number(db.prepare("INSERT INTO jobs(job_number,title,status,stage) VALUES(?,?,'active','new')").run(number,'SECRET CUSTOMER DESIGN').lastInsertRowid)
  const j1=job('DEF-J1'),j2=job('DEF-J2')
  const demand=async(j,quantity_minor)=>(await ok('/production-demands/job/'+j,{request_id:key(),variant_id:v.id,quantity_minor,source:'from_stock',purpose:'SECRET CUSTOMER NOTE'})).demand
  const d1=await demand(j1,12),d2=await demand(j2,12)
  const huCreate=async(d,warehouse_id=w.id)=>(await ok('/handling-commands',{request_id:key(),kind:'create',reason:'Test',demand_uid:d.uid,warehouse_id})).units[0]
  const pack=(u,q)=>({request_id:key(),kind:'pack',reason:'Test',unit_id:u.id,revision:u.revision,quantity_minor:q})
  const h1=await huCreate(d1),h2=await huCreate(d2)
  let unit=(await ok('/handling-commands',pack(h1,4))).units[0]
  const reserve=(await ok('/picking/tasks',{request_id:key(),demand_uid:d2.uid,warehouse_id:w.id,assigned_id:staff2Id,requested_minor:8,allow_partial:false,reason:'Reserve',lines:[{location_uid:a.uid,quantity_minor:8,stock_revision:1}]})).task
  const endpoint='/quarantine/reports',report=(q,d=null,warehouse_id=w.id)=>({request_id:key(),warehouse_id,variant_id:v.id,quantity_minor:q,reason:'Fabric flaw',...(d?{demand_uid:d.uid}:{})})
  const create=(q,d=null,cookie=staff)=>ok(endpoint,report(q,d),'POST',cookie)
  const read=(uid,cookie=owner)=>ok(endpoint+'/'+uid,undefined,'GET',cookie)
  const change=(r,kind,extra={})=>({request_id:key(),kind,revision:r.revision,reason:'Verified defect handling',...extra})
  const act=(r,kind,extra={})=>ok(endpoint+'/'+r.uid+'/commands',change(r,kind,extra),'POST',manager)
  const source=(r,source_kind,source_revision,source_uid=null,custody_revision=null)=>change(r,'accept',{source_kind,source_revision,...(source_uid?{source_uid}:{}),...(custody_revision!==null?{custody_revision}:{})})
  await denied(401,endpoint,undefined,'GET',null);await denied(400,endpoint,{...report(2),quantity_minor:1.5},'POST',staff)
  const pendingRequest=report(4,d1)
  const [x,y]=await Promise.all([ok(endpoint,pendingRequest,'POST',staff),ok(endpoint,pendingRequest,'POST',staff)])
  assert.equal(x.report.uid,y.report.uid);assert.notEqual(x.replayed,y.replayed)
  let r=x.report;assert.equal(r.status,'reported');assert.equal(r.display_code,'DEF-000001');assert.equal(r.quarantined_minor,0);assert.equal(r.job_number,'DEF-J1')
  assert(!JSON.stringify(r).includes('SECRET CUSTOMER'))
  await denied(409,endpoint,{...pendingRequest,reason:'Changed'},'POST',staff)
  await denied(404,endpoint+'/'+r.uid,undefined,'GET',staff2);await denied(404,endpoint+'/'+r.uid,undefined,'GET',otherCookie)
  assert.deepEqual((await ok(endpoint,undefined,'GET',staff)).rows.map(z=>z.uid),[r.uid])
  assert.equal((await ok(endpoint+'/lookup?code='+r.display_code,undefined,'GET',staff)).report.uid,r.uid)
  await denied(404,endpoint+'/lookup?code='+r.display_code,undefined,'GET',staff2)
  const label=await fetch(server.base+'/api'+endpoint+'/'+r.uid+'/label.svg',{headers:{Cookie:staff}});assert.equal(label.status,200);assert.match(await label.text(),/DEF-000001/)
  const forbiddenLabel=await fetch(server.base+'/api'+endpoint+'/'+r.uid+'/label.svg',{headers:{Cookie:staff2}});assert.equal(forbiddenLabel.status,404)
  await denied(403,endpoint+'/'+r.uid+'/sources',undefined,'GET',staff)
  await denied(403,endpoint+'/'+r.uid+'/commands',source(r,'unassigned',1),'POST',staff)
  let p=await pos();assert.deepEqual([p.quantity_minor,p.cell_allocated_minor,p.allocated_minor,p.quarantined_minor,p.unassigned_minor],[20,10,4,0,6])
  const sources=await ok(endpoint+'/'+r.uid+'/sources');assert.equal(sources.position.unassigned_minor,6);assert.deepEqual(sources.cells.map(c=>[c.uid,c.available_minor]),[[a.uid,2]]);assert.deepEqual(sources.units.map(u=>u.id),[unit.id])
  const competing=(await create(3)).report,accept=source(r,'unassigned',1)
  // Two different accept requests competing for six unassigned units: at most one succeeds.
  const raced=await Promise.all([req(endpoint+'/'+r.uid+'/commands',accept,'POST',manager),req(endpoint+'/'+competing.uid+'/commands',source(competing,'unassigned',1),'POST',manager)])
  assert.deepEqual(raced.map(z=>z.status).sort(),[201,409])
  if(raced[0].status===201)r=raced[0].body.report
  else{
   const accepted=raced[1].body.report;await act(accepted,'release',{quantity_minor:3})
   r=(await ok(endpoint+'/'+r.uid+'/commands',accept,'POST',manager)).report
  }
  assert.equal(r.status,'quarantine');assert.equal(r.quarantined_minor,4);assert.equal(r.source_kind,'unassigned')
  assert.equal((await ok(endpoint+'/'+r.uid+'/commands',accept,'POST',manager)).replayed,true)
  await denied(409,endpoint+'/'+r.uid+'/commands',{...accept,reason:'Different'},'POST',manager)
  p=await pos();assert.deepEqual([p.quantity_minor,p.cell_allocated_minor,p.allocated_minor,p.quarantined_minor,p.unassigned_minor],[20,10,4,4,2])
  await denied(409,'/storage/commands',place(a,3,1))
  await denied(409,'/handling-commands',pack(h2,3))
  await denied(409,'/inventory/documents',doc('issue',[line(w.id,3,1)]))
  await denied(409,'/inventory/documents',doc('stocktake',[line(w.id,17,1)]))
  await denied(409,'/inventory/documents',doc('transfer',[{from_warehouse_id:w.id,to_warehouse_id:w2.id,variant_id:v.id,quantity_minor:3,from_revision:1,to_revision:1}]))
  assert.equal((await ok('/storage/pick-preview?demand_uid='+d1.uid+'&warehouse_id='+w.id)).unassigned_stock_minor,2)
  const qcellBad=(await create(3)).report
  await denied(409,endpoint+'/'+qcellBad.uid+'/commands',source(qcellBad,'cell',1,a.uid),'POST',manager)
  await denied(409,endpoint+'/'+qcellBad.uid+'/commands',source(qcellBad,'cell',1,b.uid),'POST',manager)
  const rejected=(await act(qcellBad,'reject')).report;assert.equal(rejected.status,'rejected');assert.equal(rejected.quarantined_minor,0)
  const qcell=(await create(2)).report
  const snap=()=>JSON.stringify(['quarantine_commands','quarantine_receipts','quarantine_scrap_links','storage_events','handling_events','inventory_documents','inventory_movements','inventory_positions'].map(table=>db.prepare('SELECT * FROM '+table+' ORDER BY rowid').all()))
  const before=snap()
  db.exec("CREATE TRIGGER fail_defect_accept BEFORE INSERT ON quarantine_commands WHEN NEW.kind='accept' BEGIN SELECT RAISE(ABORT,'Injected acceptance failure'); END")
  const cellAccept=source(qcell,'cell',1,a.uid)
  try{await denied(500,endpoint+'/'+qcell.uid+'/commands',cellAccept,'POST',manager)}finally{db.exec('DROP TRIGGER fail_defect_accept')}
  assert.equal(snap(),before)
  const acceptedCell=(await ok(endpoint+'/'+qcell.uid+'/commands',cellAccept,'POST',manager)).report
  assert.equal(acceptedCell.quarantined_minor,2);assert.equal(acceptedCell.source_uid,a.uid);assert.equal((await ok('/storage/locations/'+a.uid)).stock[0].quantity_minor,8)
  assert.equal((await ok('/picking/tasks/'+reserve.uid)).task.reserved_minor,8)
  // Exact demand on HU, custody revision and transit lock. Acceptance is allowed after
  // physical receipt and even when the order was subsequently canceled.
  const qhu=(await create(2,d1)).report
  await denied(409,endpoint+'/'+qhu.uid+'/commands',source(qhu,'handling',1,h2.id,0),'POST',manager)
  await denied(409,endpoint+'/'+qhu.uid+'/commands',source(qhu,'handling',unit.revision,unit.id,1),'POST',manager)
  const C='/handling-custody'
  const loc1=(await ok(C+'/locations',{warehouse_id:w.id,code:'DEF-FLOOR',name:'Floor',request_id:key()})).location
  const loc2=(await ok(C+'/locations',{warehouse_id:w.id,code:'DEF-WH',name:'Warehouse review',request_id:key()})).location
  await ok(C+'/commands',{request_id:key(),kind:'place',reason:'Place',unit_id:unit.id,stock_revision:unit.revision,custody_revision:0,to_location_id:loc1.id})
  const dispatched=(await ok(C+'/commands',{request_id:key(),kind:'dispatch',reason:'Send',unit_id:unit.id,stock_revision:unit.revision,custody_revision:1,to_location_id:loc2.id,receiver_id:staffId})).transfer
  const moving=(await ok('/handling-units/'+unit.id)).unit
  assert.equal(moving.custody_state,'in_transit')
  assert.deepEqual((await ok(endpoint+'/'+qhu.uid+'/sources')).units,[])
  await denied(409,endpoint+'/'+qhu.uid+'/commands',source(qhu,'handling',moving.revision,moving.id,moving.custody_revision),'POST',manager)
  await ok(C+'/commands',{request_id:key(),kind:'receive',reason:'Received',dispatch_id:dispatched.id,quantity_minor:moving.quantity_minor,custody_revision:moving.custody_revision},'POST',staff)
  unit=(await ok('/handling-units/'+unit.id)).unit
  await ok('/production-demands/'+d1.uid+'/cancel',{request_id:key(),revision:1,reason:'Order cancelled'})
  const acceptedHU=(await ok(endpoint+'/'+qhu.uid+'/commands',source(qhu,'handling',unit.revision,unit.id,unit.custody_revision),'POST',manager)).report
  assert.equal(acceptedHU.quarantined_minor,2);assert.equal((await ok('/handling-units/'+unit.id)).unit.quantity_minor,2)
  p=await pos();assert.deepEqual([p.quantity_minor,p.cell_allocated_minor,p.allocated_minor,p.quarantined_minor,p.unassigned_minor],[20,8,2,8,2])
  const invariants=()=>{const p=db.prepare("SELECT p.quantity_minor P,(SELECT coalesce(sum(s.quantity_minor),0) FROM storage_current s WHERE s.warehouse_id=p.warehouse_id AND s.variant_id=p.variant_id) C,(SELECT coalesce(sum(h.quantity_minor),0) FROM handling_current h WHERE h.warehouse_id=p.warehouse_id AND h.variant_id=p.variant_id) H,(SELECT coalesce(sum(q.quarantined_minor),0) FROM quarantine_current q WHERE q.warehouse_id=p.warehouse_id AND q.variant_id=p.variant_id) Q FROM inventory_positions p").all();assert(p.every(x=>x.C+x.H+x.Q<=x.P))}
  invariants()
  // Guards reject direct attempts to spend quarantine without a reviewed disposition.
  db.exec('BEGIN IMMEDIATE')
  try{
   const sid=Number(db.prepare("INSERT INTO storage_commands(request_id,fingerprint,kind,warehouse_id,variant_id,quantity_minor,actor,reason,created_at) VALUES('direct-defect-cell',?,'place',?,?,3,'Fixture','Rollback','2026-01-01')").run('a'.repeat(64),w.id,v.id).lastInsertRowid)
   assert.throws(()=>db.prepare('INSERT INTO storage_events(location_uid,variant_id,revision,command_id,quantity_minor,delta_minor) VALUES(?,?,3,?,11,3)').run(a.uid,v.id,sid),/quarantine/i)
   const cid=Number(db.prepare("INSERT INTO handling_commands(request_id,fingerprint,kind,actor,reason,created_at) VALUES('direct-defect-pack',?,'pack','Fixture','Rollback','2026-01-01')").run('a'.repeat(64)).lastInsertRowid)
   assert.throws(()=>db.prepare("INSERT INTO handling_events(unit_id,revision,command_id,quantity_minor,state) VALUES(?,2,?,3,'open')").run(h2.id,cid),/quarantine/i)
   const did=Number(db.prepare("INSERT INTO inventory_documents(kind,request_id,fingerprint,actor,reason,created_at) VALUES('issue','direct-defect-issue','x','Fixture','Rollback','2026-01-01')").run().lastInsertRowid)
   db.prepare("INSERT INTO inventory_movements(document_id,seq,warehouse_id,variant_id,delta_minor,quantity_after_minor,revision_after,sku,item_name,warehouse,unit,precision) VALUES(?,0,?,?, -3,17,2,'DEF-M','Blank cotton tee','Warehouse','piece',0)").run(did,w.id,v.id)
   assert.throws(()=>db.prepare('UPDATE inventory_positions SET quantity_minor=17,revision=2,last_document_id=? WHERE warehouse_id=? AND variant_id=?').run(did,w.id,v.id),/quarantine/i)
  }finally{db.exec('ROLLBACK')}
  r=(await act(r,'start_repair')).report;assert.equal(r.status,'repair')
  r=(await act(r,'release',{quantity_minor:1})).report;assert.equal(r.quarantined_minor,3);assert.equal(r.released_minor,1)
  assert.equal((await pos()).unassigned_minor,3);assert.equal((await pos()).quantity_minor,20)
  await denied(409,endpoint+'/'+r.uid+'/commands',change(r,'scrap',{quantity_minor:2,position_revision:99}),'POST',manager)
  const scrap=change(r,'scrap',{quantity_minor:2,position_revision:1}),beforeScrap=snap()
  db.exec("CREATE TRIGGER fail_defect_issue BEFORE UPDATE OF quantity_minor ON inventory_positions BEGIN SELECT RAISE(ABORT,'Injected scrap failure'); END")
  try{await denied(500,endpoint+'/'+r.uid+'/commands',scrap,'POST',manager)}finally{db.exec('DROP TRIGGER fail_defect_issue')}
  assert.equal(snap(),beforeScrap)
  const scraps=await Promise.all([ok(endpoint+'/'+r.uid+'/commands',scrap,'POST',manager),ok(endpoint+'/'+r.uid+'/commands',scrap,'POST',manager)])
  assert.notEqual(scraps[0].replayed,scraps[1].replayed);r=scraps[0].report
  assert.deepEqual([r.quarantined_minor,r.scrapped_minor,r.released_minor],[1,2,1])
  p=await pos();assert.deepEqual([p.quantity_minor,p.quarantined_minor,p.unassigned_minor],[18,5,3])
  const issueId=r.history.find(h=>h.kind==='scrap').inventory_document_id
  assert.equal((await ok('/inventory/documents/'+issueId)).document.quarantine_scrap,1)
  assert.throws(()=>db.prepare("INSERT INTO inventory_documents(kind,request_id,fingerprint,actor,reason,created_at,reversal_of) VALUES('reversal','direct-scrap-reversal','x','Fixture','Rollback','2026-01-01',?)").run(issueId),/quarantine scrap/i)
  await denied(409,'/inventory/documents/'+issueId+'/reverse',{request_id:key(),reason:'Not allowed',lines:[{warehouse_id:w.id,variant_id:v.id,revision:2}]})
  invariants()
  const released=(await act(r,'release',{quantity_minor:1})).report;assert.equal(released.status,'closed')
  await act(acceptedHU,'release',{quantity_minor:2});await act(acceptedCell,'release',{quantity_minor:2}) // Q releases independent of demand cancellation.
  assert.equal((await pos()).quarantined_minor,0);invariants()
  await server.stop();await start();assert.equal((await ok(endpoint+'/'+r.uid+'/commands',scrap,'POST',manager)).replayed,true)
  assert.equal((await read(r.uid)).report.status,'closed');invariants()
  assert.throws(()=>db.prepare('DELETE FROM quarantine_reports WHERE uid=?').run(r.uid),/immutable/)
 }finally{db?.close();control?.close();await server.close();rmSync(temp,{recursive:true,force:true,maxRetries:10,retryDelay:200})}
})
