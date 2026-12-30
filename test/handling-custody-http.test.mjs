import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync,readFileSync,readdirSync,rmSync,mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { createHttpTestServer } from './helpers/http-test-server.mjs'
import { readDemoEmail } from './helpers/demo-credentials.mjs'

test('custody migration is additive and existing units stay unlocated',async()=>{
 const {initInventorySchema}=await import('../lib/inventory-schema.mjs')
 const {initProductionDemandSchema}=await import('../lib/production-demand-schema.mjs')
 const {initHandlingSchema}=await import('../lib/handling-schema.mjs')
 const {initHandlingCustodySchema}=await import('../lib/handling-custody-schema.mjs')
 const db=new DatabaseSync(':memory:')
 try{
  db.exec("PRAGMA foreign_keys=ON;CREATE TABLE schema_migrations(name TEXT PRIMARY KEY);CREATE TABLE jobs(id INTEGER PRIMARY KEY,status TEXT);INSERT INTO jobs VALUES(1,'active')")
  initInventorySchema(db);initProductionDemandSchema(db);initHandlingSchema(db)
  db.exec(`INSERT INTO inventory_items(id,article,article_key,name,name_key,kind,supply_mode,unit,precision,created_at) VALUES(1,'A','a','A','a','product','purchased','piece',0,'date');
    INSERT INTO inventory_variants(id,item_id,sku,sku_key,parameters,parameter_key,created_at) VALUES(1,1,'SKU','sku','{}','[]','date');
    INSERT INTO inventory_warehouses(id,code,code_key,name,created_at) VALUES(1,'W','w','W','date');
    INSERT INTO production_demands(id,uid,kind,variant_id,sku,item_name,unit,precision,quantity_minor,source,purpose,created_at) VALUES(1,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','stock_replenishment',1,'SKU','A','piece',0,10,'purchased','test','date');
    INSERT INTO handling_units(id,demand_id,warehouse_id,variant_id,prefix,prefix_key,serial,display_code,code_key,sku,item_name,unit,precision,created_at) VALUES('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',1,1,1,'PD','pd',1,'PD-1','pd-1','SKU','A','piece',0,'date');
    INSERT INTO handling_commands(id,request_id,fingerprint,kind,actor,reason,created_at) VALUES(1,'fixture-old-command','${'a'.repeat(64)}','create','test','test','date');
    INSERT INTO handling_events(unit_id,revision,command_id,quantity_minor,state) VALUES('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',1,1,0,'open');`)
  const before=db.prepare('SELECT * FROM handling_current').all()
  initHandlingCustodySchema(db);initHandlingCustodySchema(db)
  assert.deepEqual(db.prepare('SELECT * FROM handling_current').all(),before)
  assert.equal(db.prepare('SELECT count(*) n FROM handling_custody_current').get().n,0)
  assert.equal(db.prepare('SELECT count(*) n FROM handling_locations').get().n,0)
 }finally{db.close()}
})

test('two-person custody handoff: same warehouse, exact receipt, immutable manifest, role/tenant isolation, stock lock, retries and return',{timeout:120000},async()=>{
 const temp=mkdtempSync(join(tmpdir(),'eskiz-custody-http-')),dest=join(temp,'demo'),server=await createHttpTestServer();let db,control
 try{
  const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:90000});assert.equal(built.status,0,built.stderr)
  const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000'
  control=new DatabaseSync(join(dest,'data/control.db'));control.exec('PRAGMA busy_timeout=5000')
  const slug=readdirSync(join(dest,'data/tenants'))[0];db=new DatabaseSync(join(dest,'data/tenants',slug,'eskiz.db'));db.exec('PRAGMA busy_timeout=5000;PRAGMA foreign_keys=ON')
  const member=control.prepare('SELECT * FROM members LIMIT 1').get()
  const token=(tenant,role,name)=>{const memberId=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(tenant,name,name+'@example.test',member.password_hash,role,'active').lastInsertRowid);const key='hu-fixture-'+name;control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(key,tenant,memberId,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19));return 'psc_session='+key}
  const staff=token(member.tenant_id,'staff','hu-staff'),manager=token(member.tenant_id,'manager','hu-manager'),otherStaff=token(member.tenant_id,'staff','hu-other-staff')
  const traceStaff=token(member.tenant_id,'staff','hu-trace-staff')
  const traceReceiver=control.prepare("SELECT id FROM members WHERE email='hu-trace-staff@example.test'").get().id
  const receiver_id=control.prepare("SELECT id FROM members WHERE email='hu-staff@example.test'").get().id
  const second=Number(control.prepare('INSERT INTO tenants(slug,shop_name,owner_email,password_hash,embed_key) VALUES(?,?,?,?,?)').run('hu-other','Other fixture','hu-other@example.test',member.password_hash,'hu-other-key').lastInsertRowid)
  const otherCookie=token(second,'owner','other-hu-owner');mkdirSync(join(dest,'data/tenants/hu-other'))
  db.prepare('VACUUM INTO ?').run(join(dest,'data/tenants/hu-other/eskiz.db'))
  const start=()=>server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']});await start()
  const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password:readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/Password: (.+)/)[1]})});assert.equal(login.status,200)
  const owner=login.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ')
  const req=async(path,body,method=body===undefined?'GET':'POST',cookie=owner)=>{const r=await fetch(server.base+'/api'+path,{method,headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)});return {status:r.status,headers:r.headers,body:await r.json()}}
  const ok=async(...args)=>{const r=await req(...args);assert([200,201].includes(r.status),JSON.stringify(r.body));return r.body}
  const denied=async(status,...args)=>{const r=await req(...args);assert.equal(r.status,status,JSON.stringify(r.body));return r.body}
  const item=(await ok('/inventory/items',{article:'HU-A',name:'Cotton',kind:'product',unit:'kg',precision:3})).item
  const v=(await ok('/inventory/items/'+item.id+'/variants',{sku:'HU-SKU',parameters:{}})).variant
  const w=(await ok('/inventory/warehouses',{code:'HU-1',name:'Warehouse one'})).warehouse
  const secondW=(await ok('/inventory/warehouses',{code:'HU-2',name:'Warehouse two'})).warehouse
  let serial=0;const key=()=> 'hu-test-'+(++serial),command=(kind,fields)=>({kind,reason:'Test',request_id:key(),...fields}),post=(kind,fields)=>ok('/handling-commands',command(kind,fields))
  const pos=(warehouse_id=w.id)=>ok('/inventory/position?warehouse_id='+warehouse_id+'&variant_id='+v.id)
  const line=(warehouse_id,quantity_minor,revision)=>({warehouse_id,variant_id:v.id,quantity_minor,revision})
  const doc=(kind,lines)=>({kind,reason:'Test',request_id:key(),lines})
  const demand=(await ok('/production-demands/stock',{request_id:key(),variant_id:v.id,quantity_minor:5000,source:'manufactured',purpose:'Test stock demand'})).demand
  const C='/handling-custody',fields={demand_uid:demand.uid,warehouse_id:w.id}
  const orderId=Number(db.prepare("INSERT INTO jobs(job_number,title,status,stage) VALUES('J-CUSTODY','Custody trace fixture','active','new')").run().lastInsertRowid)
  const orderDemand=(await ok('/production-demands/job/'+orderId,{request_id:key(),variant_id:v.id,quantity_minor:80,source:'from_stock',purpose:'Order custody fixture'})).demand
  const createRequest=command('create',fields)
  await ok('/inventory/documents',doc('opening',[line(w.id,1500,0),line(secondW.id,0,0)]))
  const u=(await ok('/handling-commands',createRequest)).units[0]
  await post('pack',{unit_id:u.id,revision:1,quantity_minor:1200})
  const detail=()=>ok('/handling-units/'+u.id)
  assert.equal((await detail()).unit.custody_revision,0)
  const location=(warehouse_id,code)=>({warehouse_id,code,name:code+' address',request_id:key()})
  const body=location(w.id,'CUT')
  await denied(403,C+'/locations',body,'POST',staff)
  const loc1=(await ok(C+'/locations',body)).location,loc2=(await ok(C+'/locations',location(w.id,'PRINT'))).location,locOther=(await ok(C+'/locations',location(secondW.id,'OTHER'))).location
  assert.equal((await ok(C+'/locations',body)).location.id,loc1.id)
  await denied(409,C+'/locations',{...body,name:'Changed'})
  await denied(409,C+'/locations',location(w.id,'cut'))
  await denied(403,C+'/locations?warehouse_id='+w.id,undefined,'GET',staff)
  await denied(401,C+'/mine',undefined,'GET',null)

  const orderUnit=(await post('create',{demand_uid:orderDemand.uid,warehouse_id:w.id})).units[0]
  await post('pack',{unit_id:orderUnit.id,revision:1,quantity_minor:80})
  const orderPath='/handling-units?job_id='+orderId
  const oc=(kind,fields,cookie=owner)=>ok(C+'/commands',{kind,reason:'Order custody fixture',request_id:key(),...fields},'POST',cookie)
  await oc('place',{unit_id:orderUnit.id,stock_revision:2,custody_revision:0,to_location_id:loc1.id})
  const sent=(await oc('dispatch',{unit_id:orderUnit.id,stock_revision:2,custody_revision:1,to_location_id:loc2.id,receiver_id:traceReceiver})).transfer
  const transit=(await ok(orderPath)).rows
  assert.equal(transit.length,1);assert.equal(transit[0].id,orderUnit.id);assert.equal(transit[0].custody_state,'in_transit');assert.equal(transit[0].quantity_minor,80);assert.equal(transit[0].destination,loc2.name);assert.equal(transit[0].active_transfer_id,sent.id);assert(transit[0].receiver)
  await denied(403,orderPath,undefined,'GET',staff)
  await oc('receive',{dispatch_id:sent.id,custody_revision:sent.custody_revision,quantity_minor:80},traceStaff)
  const arrived=(await ok(orderPath)).rows[0];assert.equal(arrived.custody_state,'at_location');assert.equal(arrived.location_id,loc2.id);assert.equal(arrived.quantity_minor,80);assert.equal(arrived.active_transfer_id,null)
  await post('unpack',{unit_id:orderUnit.id,revision:2,custody_revision:arrived.custody_revision,quantity_minor:80})
  await post('close',{unit_id:orderUnit.id,revision:3,custody_revision:arrived.custody_revision})
  const closed=(await ok(orderPath)).rows[0];assert.equal(closed.state,'closed');assert.equal(closed.quantity_minor,0);assert.equal(closed.location_id,loc2.id)
  const initial={unit_id:u.id,stock_revision:2,custody_revision:0,to_location_id:loc1.id}
  const reqCustody=(kind,fields)=>({kind,reason:'Custody fixture',request_id:key(),...fields})
  const handoff=(kind,fields,cookie=owner)=>ok(C+'/commands',reqCustody(kind,fields),'POST',cookie)
  await denied(409,C+'/commands',reqCustody('place',{...initial,to_location_id:locOther.id}))
  await handoff('place',initial)
  assert.equal((await detail()).unit.location_id,loc1.id)
  await denied(409,'/handling-commands',command('unpack',{unit_id:u.id,revision:2,quantity_minor:1})) // stale, no custody rev
  await denied(409,C+'/commands',reqCustody('place',{...initial,custody_revision:1,to_location_id:loc2.id}))
  const send={unit_id:u.id,stock_revision:2,custody_revision:1,to_location_id:loc2.id,receiver_id}
  await denied(403,C+'/commands',reqCustody('dispatch',send),'POST',staff)
  await denied(409,C+'/commands',reqCustody('dispatch',{...send,to_location_id:locOther.id}))
  await denied(409,C+'/commands',reqCustody('dispatch',{...send,receiver_id:member.id}))
  const stocks=()=>JSON.stringify(db.prepare('SELECT * FROM inventory_positions ORDER BY warehouse_id,variant_id').all())
  const stockBefore=stocks(),docBefore=db.prepare('SELECT count(*) n FROM inventory_documents').get().n
  const sendBody=reqCustody('dispatch',send)
  const [a,b]=await Promise.all([ok(C+'/commands',sendBody),ok(C+'/commands',sendBody)])
  assert.notEqual(a.replayed,b.replayed);assert.equal(a.transfer.id,b.transfer.id)
  const tr=a.transfer;assert.equal(tr.status,'in_transit');assert.equal(tr.quantity_minor,1200)
  assert.equal((await detail()).unit.custody_state,'in_transit');assert.equal((await detail()).unit.location_id,null)
  await denied(409,C+'/commands',reqCustody('dispatch',send))
  await denied(409,C+'/commands',sendBody,'POST',manager)
  for(const kind of ['pack','unpack','split'])await denied(409,'/handling-commands',command(kind,{unit_id:u.id,revision:2,custody_revision:2,quantity_minor:1}))
  await denied(409,'/handling-commands',command('close',{unit_id:u.id,revision:2,custody_revision:2}))
  const unlocated=(await post('create',fields)).units[0]
  await denied(409,'/handling-commands',command('merge',{unit_id:unlocated.id,revision:1,custody_revision:0,target_id:u.id,target_revision:2,target_custody_revision:2}))
  await denied(409,'/inventory/documents',doc('issue',[line(w.id,301,1)]))
  await denied(409,'/inventory/documents',doc('stocktake',[line(w.id,1199,1)]))
  // SQL itself freezes stock events while the immutable dispatch is waiting.
  db.exec('BEGIN IMMEDIATE')
  try{
   const fake=Number(db.prepare("INSERT INTO handling_commands(request_id,fingerprint,kind,actor,reason,created_at) VALUES('custody-db-fake',?,'unpack','Fixture','Rollback','2026-01-01')").run('a'.repeat(64)).lastInsertRowid)
   assert.throws(()=>db.prepare("INSERT INTO handling_events(unit_id,revision,command_id,quantity_minor,state) VALUES(?,3,?,1199,'open')").run(u.id,fake),/transit/i)
  }finally{db.exec('ROLLBACK')}
  assert.equal((await ok(C+'/mine',undefined,'GET',staff)).rows.length,1)
  assert.equal((await ok(C+'/mine',undefined,'GET',otherStaff)).rows.length,0)
  assert.equal((await ok(C+'/for-unit/'+u.id,undefined,'GET',staff)).transfer.id,tr.id)
  await denied(404,C+'/for-unit/'+u.id,undefined,'GET',otherStaff)
  await denied(404,C+'/transfers/'+tr.id,undefined,'GET',otherCookie)
  await denied(403,'/handling-units/'+u.id+'/history',undefined,'GET',staff)
  const confirm={dispatch_id:tr.id,custody_revision:tr.custody_revision,quantity_minor:1200}
  await denied(403,C+'/commands',reqCustody('receive',confirm)) // sender cannot accept
  await denied(404,C+'/commands',reqCustody('receive',confirm),'POST',otherStaff)
  await denied(409,C+'/commands',reqCustody('receive',{...confirm,quantity_minor:1199}),'POST',staff)
  assert.equal((await detail()).unit.custody_state,'in_transit')
  const acceptRequest=reqCustody('receive',confirm)
  const [r1,r2]=await Promise.all([ok(C+'/commands',acceptRequest,'POST',staff),ok(C+'/commands',acceptRequest,'POST',staff)])
  assert.notEqual(r1.replayed,r2.replayed);assert.equal(r1.event.id,r2.event.id)
  assert.equal(r1.transfer.status,'received')
  assert.equal((await detail()).unit.location_id,loc2.id)
  assert.equal((await detail()).unit.custody_revision,3)
  await denied(409,C+'/commands',reqCustody('receive',confirm),'POST',staff)
  await denied(409,C+'/commands',reqCustody('return',confirm))
  await denied(409,'/handling-commands',command('unpack',{unit_id:u.id,revision:2,custody_revision:1,quantity_minor:1})) // pre-transfer stock and old location revision
  await denied(409,'/handling-commands',command('merge',{unit_id:unlocated.id,revision:1,custody_revision:0,target_id:u.id,target_revision:2,target_custody_revision:3}))
  const split=await post('split',{unit_id:u.id,revision:2,custody_revision:3,quantity_minor:200})
  const child=split.units.find(x=>x.id!==u.id)
  const childDetail=(await ok('/handling-units/'+child.id)).unit
  assert.equal(childDetail.location_id,loc2.id);assert.equal(childDetail.custody_revision,1)
  await post('merge',{unit_id:child.id,revision:1,custody_revision:1,target_id:u.id,target_revision:3,target_custody_revision:3})
  const rsend=(await handoff('dispatch',{...send,stock_revision:4,custody_revision:3,to_location_id:loc1.id})).transfer
  const ret={dispatch_id:rsend.id,custody_revision:rsend.custody_revision,quantity_minor:1200}
  await denied(403,C+'/commands',reqCustody('return',ret),'POST',staff)
  await denied(409,C+'/commands',reqCustody('return',{...ret,quantity_minor:1199}))
  const returned=(await handoff('return',ret)).transfer
  assert.equal(returned.status,'returned');assert.equal((await detail()).unit.location_id,loc2.id)
  assert.equal(stocks(),stockBefore);assert.equal(db.prepare('SELECT count(*) n FROM inventory_documents').get().n,docBefore)
  assert.equal((await pos()).allocated_minor,1200);assert.equal((await pos()).unpacked_minor,300)
  assert.equal((await ok(C+'/history/'+u.id)).rows.length,5)
  assert.throws(()=>db.prepare('UPDATE handling_custody_events SET reason=? WHERE id=?').run('tamper',tr.id),/immutable/)
  assert.throws(()=>db.prepare('UPDATE handling_locations SET name=? WHERE id=?').run('tamper',loc1.id),/immutable/)
  await server.stop();await start()
  const replay=await ok(C+'/commands',acceptRequest,'POST',staff);assert.equal(replay.replayed,true);assert.equal(replay.event.id,r1.event.id)
  assert.equal((await detail()).unit.location_id,loc2.id)
  assert.equal((await ok(C+'/mine',undefined,'GET',staff)).rows.length,2)
 }finally{db?.close();control?.close();await server.close();rmSync(temp,{recursive:true,force:true,maxRetries:10,retryDelay:200})}
})
