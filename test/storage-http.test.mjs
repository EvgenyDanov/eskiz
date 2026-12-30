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
import { initHandlingSchema } from '../lib/handling-schema.mjs'

test('storage schema additive and repeatable on an existing inventory database',()=>{
 const db=new DatabaseSync(':memory:')
 try{
  db.exec('PRAGMA foreign_keys=ON;CREATE TABLE schema_migrations(name TEXT PRIMARY KEY);CREATE TABLE jobs(id INTEGER PRIMARY KEY,status TEXT);INSERT INTO jobs VALUES(1,\'active\')')
  initInventorySchema(db);initProductionDemandSchema(db)
  const before=db.prepare('SELECT * FROM jobs').all()
  initHandlingSchema(db);initStorageSchema(db);initStorageSchema(db)
  assert.deepEqual(db.prepare('SELECT * FROM jobs').all(),before)
  assert.equal(db.prepare('SELECT count(*) n FROM storage_current').get().n,0)
  assert.equal(db.prepare('SELECT count(*) n FROM inventory_positions').get().n,0)
 }finally{db.close()}
})

test('storage API: cell hierarchy, idempotency, exact picking and combined immutable physical floor',{timeout:120000},async()=>{
 const temp=mkdtempSync(join(tmpdir(),'eskiz-handling-http-')),dest=join(temp,'demo'),server=await createHttpTestServer();let db,control
 try{
  const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:90000});assert.equal(built.status,0,built.stderr)
  const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000'
  control=new DatabaseSync(join(dest,'data/control.db'));control.exec('PRAGMA busy_timeout=5000')
  const slug=readdirSync(join(dest,'data/tenants'))[0];db=new DatabaseSync(join(dest,'data/tenants',slug,'eskiz.db'));db.exec('PRAGMA busy_timeout=5000;PRAGMA foreign_keys=ON')
  const member=control.prepare('SELECT * FROM members LIMIT 1').get()
  const token=(tenant,role,name)=>{const memberId=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(tenant,name,name+'@example.test',member.password_hash,role,'active').lastInsertRowid);const key='hu-fixture-'+name;control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(key,tenant,memberId,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19));return 'psc_session='+key}
  const staff=token(member.tenant_id,'staff','hu-staff'),manager=token(member.tenant_id,'manager','hu-manager')
  const second=Number(control.prepare('INSERT INTO tenants(slug,shop_name,owner_email,password_hash,embed_key) VALUES(?,?,?,?,?)').run('hu-other','Other fixture','hu-other@example.test',member.password_hash,'hu-other-key').lastInsertRowid)
  const otherCookie=token(second,'owner','other-hu-owner');mkdirSync(join(dest,'data/tenants/hu-other'))
  db.prepare('VACUUM INTO ?').run(join(dest,'data/tenants/hu-other/eskiz.db'))
  const start=()=>server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']});await start()
  const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password:readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/Password: (.+)/)[1]})});assert.equal(login.status,200)
  const owner=login.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ')
  const req=async(path,body,method=body===undefined?'GET':'POST',cookie=owner)=>{const r=await fetch(server.base+'/api'+path,{method,headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)});return {status:r.status,headers:r.headers,body:await r.json()}}
  const ok=async(...args)=>{const r=await req(...args);assert([200,201].includes(r.status),JSON.stringify(r.body));return r.body}
  const denied=async(status,...args)=>{const r=await req(...args);assert.equal(r.status,status,JSON.stringify(r.body));return r.body}
  // The extended catalogue is the same stock identity, not a second registry.
  const item=(await ok('/catalog/items',{article:'BIN-A',name:'Cotton',kind:'product',unit:'kg',precision:3,catalog_article:'BIN-ARTICLE',supplier:'PRIVATE-SUPPLIER',prices:{currency:'RUB',sale_minor:99999}})).item
  const v=(await ok('/catalog/items/'+item.id+'/variants',{sku:'BIN-SKU',parameters:{},barcodes:[{type:'EAN13',code:'0000000012348'}]})).variant
  const secondVariant=(await ok('/catalog/items/'+item.id+'/variants',{sku:'SKU-0000000012348',parameters:{Color:'Red'}})).variant
  const lookup=async(path,cookie=staff)=>ok('/storage/lookup'+path,undefined,'GET',cookie)
  let result=await lookup('?q=0000000012348&page_size=1')
  assert.equal(result.exact_barcode,true);assert.equal(result.total,1);assert.equal(result.rows[0].variant_id,v.id)
  assert.equal((await lookup('?q=BIN-ARTICLE&page_size=1')).total,2)
  assert.equal((await lookup('?q=Cotton&page_size=1&page=2')).rows.length,1)
  await denied(401,'/storage/lookup?q=Cotton',undefined,'GET',null)
  await denied(400,'/storage/lookup?q=Cotton&page_size=101')
  await denied(404,'/storage/lookup/'+v.id,undefined,'GET',otherCookie)
  assert.equal((await lookup('?q=0000000012348',otherCookie)).total,0)
  const noBins=await lookup('/'+secondVariant.id);assert.equal(noBins.bins.total,0);assert.equal(noBins.warehouses.total,0)
  assert.equal(noBins.reserved,false)
  assert(!JSON.stringify(result).includes('PRIVATE-SUPPLIER'));assert(!JSON.stringify(result).includes('sale_minor'))
  const search=await ok('/inventory/catalog?q=0000000012348')
  assert.equal(search.items.find(i=>i.id===item.id).variants[0].id,v.id)
  const w=(await ok('/inventory/warehouses',{code:'W',name:'Warehouse one'})).warehouse
  const w2=(await ok('/inventory/warehouses',{code:'Z',name:'Warehouse two'})).warehouse
  const loc=(kind,code,parent_uid=null,warehouse_id=w.id)=>({kind,name:code,code,parent_uid,warehouse_id})
  const make=async(...args)=>(await ok('/storage/locations',loc(...args))).location
  await denied(401,'/storage/locations',undefined,'GET',null);await denied(403,'/storage/locations',loc('bin','A'),'POST',staff)
  const zone=await make('zone','A'),rack=await make('rack','R',zone.uid),a=await make('bin','01',rack.uid),b=await make('bin','02',rack.uid),other=await make('bin','B',null,w2.id)
  assert.equal(a.path,'W / A / R / 01')
  const renamed=(await ok('/storage/locations/'+zone.uid,{revision:1,name:'Renamed zone'},'PUT')).location;assert.equal(renamed.name,'Renamed zone');assert.equal(renamed.path,zone.path);assert.equal(renamed.revision,2);await denied(409,'/storage/locations/'+zone.uid,{revision:1,name:'Stale'},'PUT')
  await denied(409,'/storage/locations',loc('bin','01',rack.uid));await denied(409,'/storage/locations',loc('bin','bad',a.uid));await denied(409,'/storage/locations',loc('bin','bad',rack.uid,w2.id))
  assert.equal((await ok('/storage/locations',undefined,'GET',staff)).can_manage,false);assert.equal((await ok('/storage/locations',undefined,'GET',otherCookie)).locations.length,0)
  await denied(404,'/storage/locations/'+a.uid,undefined,'GET',otherCookie)
  const qr=await fetch(server.base+a.qr_url,{headers:{Cookie:staff}});assert.equal(qr.status,200);assert.match(await qr.text(),/W \/ A \/ R \/ 01/)
  const q=(kind,quantity_minor,extra={})=>({request_id:'bin-test-'+(++serial),kind,quantity_minor,variant_id:v.id,...extra});let serial=0
  const place=(qty,to=a,rev=0)=>q('place',qty,{to_uid:to.uid,to_revision:rev})
  const remove=(qty,from=a,rev=1)=>q('remove',qty,{from_uid:from.uid,from_revision:rev})
  const move=(qty,from=a,to=b,fr=1,tr=0)=>q('move',qty,{from_uid:from.uid,to_uid:to.uid,from_revision:fr,to_revision:tr})
  const cmd='/storage/commands',detail=uid=>ok('/storage/locations/'+uid)
  const stock=async(uid=a.uid)=>(await detail(uid)).stock
  const pos=()=>ok('/inventory/position?warehouse_id='+w.id+'&variant_id='+v.id)
  const line=(warehouse_id,quantity_minor,revision)=>({warehouse_id,variant_id:v.id,quantity_minor,revision})
  const doc=(kind,lines)=>({kind,reason:'Test',request_id:'bin-doc-'+(++serial),lines})
  await denied(409,cmd,place(1));await ok('/inventory/documents',doc('opening',[line(w.id,1000,0),line(w2.id,0,0)]))
  const receipt=await ok('/inventory/documents',doc('receipt',[line(w.id,300,1)]))
  const reqA=place(800);await denied(403,cmd,reqA,'POST',staff)
  const [x,y]=await Promise.all([ok(cmd,reqA),ok(cmd,reqA)]);assert.equal(x.command.id,y.command.id);assert.notEqual(x.replayed,y.replayed)
  await denied(409,cmd,{...reqA,quantity_minor:801});await denied(409,cmd,place(1));await denied(409,cmd,place(501,b))
  await denied(409,cmd,move(100,a,other))
  const moved=await ok(cmd,move(300));assert.equal(moved.command.events.length,2)
  await denied(409,cmd,move(100));assert.equal((await stock())[0].quantity_minor,500);assert.equal((await stock(b.uid))[0].quantity_minor,300)
  assert.equal((await pos()).quantity_minor,1300);assert.equal((await pos()).cell_allocated_minor,800);assert.equal((await pos()).unassigned_minor,500)
  await denied(409,'/storage/locations/'+a.uid,{revision:1,archived:true},'PUT');await denied(409,'/storage/locations/'+rack.uid,{revision:1,archived:true},'PUT')
  const job=Number(db.prepare("INSERT INTO jobs(job_number,title,status,stage) VALUES('J-BINS','Bins fixture','active','new')").run().lastInsertRowid)
  const demand=(await ok('/production-demands/job/'+job,{request_id:'bin-demand-example',variant_id:v.id,quantity_minor:1400,source:'from_stock',purpose:'Test from stock'})).demand
  const preview=()=>ok('/storage/pick-preview?demand_uid='+demand.uid,undefined,'GET',staff)
  let p=await preview();assert.equal(p.demand.purpose,undefined);assert.equal(p.demand.created_by,undefined);assert.deepEqual(p.lines.map(l=>[l.location.uid,l.quantity_minor]),[[a.uid,500],[b.uid,300]]);assert.deepEqual([p.requested_minor,p.assigned_minor,p.remaining_minor,p.unassigned_stock_minor,p.shortage_minor,p.reserved],[1400,800,600,500,100,false])
  const h=(await ok('/handling-commands',{request_id:'bin-handling-create',kind:'create',reason:'Test',demand_uid:demand.uid,warehouse_id:w.id})).units[0]
  const pack=qty=>({request_id:'bin-handling-'+(++serial),kind:'pack',reason:'Test',unit_id:h.id,revision:1,quantity_minor:qty})
  await denied(409,'/handling-commands',pack(501));await ok('/handling-commands',pack(300))
  assert.equal((await pos()).unassigned_minor,200);
  const reverse=await lookup('/'+v.id+'?page_size=1&warehouse_page_size=1')
  assert.equal(reverse.bins.total,2);assert.equal(reverse.warehouses.total,2);assert.equal(reverse.bins.rows[0].quantity_minor,500)
  assert.deepEqual(reverse.warehouses.rows.map(r=>[r.physical_minor,r.cell_minor,r.handling_minor,r.unassigned_minor]),[[1300,800,300,200]])
  const page2=await lookup('/'+v.id+'?page_size=1&page=2&warehouse_page_size=1&warehouse_page=2',owner)
  assert.equal(page2.bins.rows[0].quantity_minor,300);assert.equal(page2.warehouses.rows[0].physical_minor,0)
  assert(!JSON.stringify(reverse).includes('PRIVATE-SUPPLIER'));assert(!JSON.stringify(reverse).includes('sale_minor'));
  await denied(409,cmd,place(201,a,2))
  p=await preview();assert.deepEqual([p.in_handling_minor,p.assigned_minor,p.remaining_minor,p.unassigned_stock_minor,p.shortage_minor],[300,800,300,200,100])
  await denied(409,'/inventory/documents',doc('issue',[line(w.id,201,2)]))
  await denied(409,'/inventory/documents',doc('stocktake',[line(w.id,1099,2)]))
  await denied(409,'/inventory/documents',doc('transfer',[{from_warehouse_id:w.id,to_warehouse_id:w2.id,variant_id:v.id,quantity_minor:201,from_revision:2,to_revision:1}]))
  await denied(409,'/inventory/documents/'+receipt.document.id+'/reverse',{request_id:'bin-reverse',reason:'Test',lines:[{warehouse_id:w.id,variant_id:v.id,revision:2}]})
  db.exec('BEGIN IMMEDIATE')
  try{
   const fakeDoc=Number(db.prepare("INSERT INTO inventory_documents(kind,request_id,fingerprint,actor,reason,created_at) VALUES('issue','storage-direct-db-test','x','Fixture','Rollback','2026-01-01')").run().lastInsertRowid)
   db.prepare("INSERT INTO inventory_movements(document_id,seq,warehouse_id,variant_id,delta_minor,quantity_after_minor,revision_after,sku,item_name,warehouse,unit,precision) VALUES(?,0,?,?, -201,1099,3,'BIN-SKU','Cotton','Warehouse one','kg',3)").run(fakeDoc,w.id,v.id)
   assert.throws(()=>db.prepare('UPDATE inventory_positions SET quantity_minor=1099,revision=3,last_document_id=? WHERE warehouse_id=? AND variant_id=?').run(fakeDoc,w.id,v.id),/allocated/i)
   const cid=Number(db.prepare("INSERT INTO handling_commands(request_id,fingerprint,kind,actor,reason,created_at) VALUES('bin-direct-pack',?,'pack','Fixture','Rollback','2026-01-01')").run('a'.repeat(64)).lastInsertRowid)
   assert.throws(()=>db.prepare("INSERT INTO handling_events(unit_id,revision,command_id,quantity_minor,state) VALUES(?,3,?,501,'open')").run(h.id,cid),/unassigned/)
   const sid=Number(db.prepare("INSERT INTO storage_commands(request_id,fingerprint,kind,warehouse_id,variant_id,quantity_minor,actor,reason,created_at) VALUES('bin-direct-place',?,'place',?,?,201,'Fixture','Rollback','2026-01-01')").run('a'.repeat(64),w.id,v.id).lastInsertRowid)
   assert.throws(()=>db.prepare("INSERT INTO storage_events(location_uid,variant_id,revision,command_id,quantity_minor,delta_minor) VALUES(?,?,3,?,701,201)").run(a.uid,v.id,sid),/exceeds recorded stock/)
  }finally{db.exec('ROLLBACK')}
  await denied(409,cmd,remove(501,a,2));await ok(cmd,remove(500,a,2));await ok('/storage/locations/'+a.uid,{revision:1,archived:true},'PUT')
  assert.equal((await detail(a.uid)).location.archived,true);assert.equal((await detail(a.uid)).history_total,3);assert.equal((await stock())[0].quantity_minor,0);await denied(409,cmd,place(1,a,3))
  assert.equal((await pos()).quantity_minor,1300);assert.equal((await pos()).cell_allocated_minor,300)
  await denied(409,'/storage/locations/'+rack.uid,{revision:1,archived:true},'PUT')
  await ok('/inventory/documents',doc('issue',[line(w.id,700,2)]));assert.equal((await pos()).quantity_minor,600)
  const before=db.prepare('SELECT count(*) n FROM storage_events').get().n
  await server.stop();await start();assert.equal((await ok(cmd,reqA)).replayed,true);assert.equal(db.prepare('SELECT count(*) n FROM storage_events').get().n,before)
  await ok('/production-demands/'+demand.uid+'/cancel',{request_id:'bin-cancel-demand',reason:'Test',revision:1});await denied(409,'/storage/pick-preview?demand_uid='+demand.uid)
  await ok('/inventory/documents',doc('receipt',[line(w2.id,250,1)]));await ok(cmd,place(125,other))
  const cross=await lookup('/'+v.id)
  assert.deepEqual(cross.bins.rows.map(x=>[x.warehouse_id,x.quantity_minor]),[[w.id,300],[w2.id,125]])
  assert.deepEqual(cross.warehouses.rows.map(x=>[x.warehouse_id,x.physical_minor,x.cell_minor,x.unassigned_minor]),[[w.id,600,300,0],[w2.id,250,125,125]])
  assert.throws(()=>db.prepare('UPDATE storage_locations SET code=? WHERE uid=?').run('changed',a.uid),/immutable/)
 }finally{db?.close();control?.close();await server.close();rmSync(temp,{recursive:true,force:true,maxRetries:10,retryDelay:200})}
})
