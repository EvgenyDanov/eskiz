import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync,readFileSync,readdirSync,rmSync,mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { createHttpTestServer } from './helpers/http-test-server.mjs'
import { initInventorySchema } from '../lib/inventory-schema.mjs'
import { readDemoEmail } from './helpers/demo-credentials.mjs'

test('inventory migration is additive, repeatable and never invents stock',()=>{
 const db=new DatabaseSync(':memory:');try{db.exec('PRAGMA foreign_keys=ON;CREATE TABLE schema_migrations(name TEXT PRIMARY KEY);CREATE TABLE garments(id INTEGER PRIMARY KEY,stock INTEGER);INSERT INTO garments VALUES(1,99);CREATE TABLE po_lines(id INTEGER PRIMARY KEY,qty_received INTEGER);INSERT INTO po_lines VALUES(1,50)');initInventorySchema(db);initInventorySchema(db);assert.equal(db.prepare('SELECT stock FROM garments').get().stock,99);assert.equal(db.prepare('SELECT qty_received FROM po_lines').get().qty_received,50);assert.equal(db.prepare('SELECT COUNT(*) n FROM inventory_positions').get().n,0);assert.equal(db.prepare('SELECT COUNT(*) n FROM inventory_documents').get().n,0);assert.equal(db.prepare("SELECT COUNT(*) n FROM schema_migrations WHERE name='inventory-slice1-v1'").get().n,1)}finally{db.close()}
})
test('actual inventory HTTP isolates tenants, enforces quantity/revision, posts exactly once, and reconciles the immutable ledger',{timeout:120000},async()=>{
 const temp=mkdtempSync(join(tmpdir(),'eskiz-inventory-http-')),dest=join(temp,'demo'),server=await createHttpTestServer();let db,control,other
 try {
  const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:90000});assert.equal(built.status,0,built.stderr)
  const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000'
  control=new DatabaseSync(join(dest,'data/control.db'));control.exec('PRAGMA busy_timeout=5000')
  const slug=readdirSync(join(dest,'data/tenants'))[0];db=new DatabaseSync(join(dest,'data/tenants',slug,'eskiz.db'));db.exec('PRAGMA busy_timeout=5000;PRAGMA foreign_keys=ON')
  const member=control.prepare('SELECT * FROM members LIMIT 1').get()
  const token=(tenant,role,name)=>{const memberId=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(tenant,name,name+'@example.test',member.password_hash,role,'active').lastInsertRowid);const key='inventory-fixture-'+name;control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(key,tenant,memberId,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19));return 'psc_session='+key}
  const staff=token(member.tenant_id,'staff','inventory-staff'),manager=token(member.tenant_id,'manager','inventory-manager')
  const second=Number(control.prepare('INSERT INTO tenants(slug,shop_name,owner_email,password_hash,embed_key) VALUES(?,?,?,?,?)').run('inventory-other','Other fixture','inventory-other@example.test',member.password_hash,'inventory-other-key').lastInsertRowid)
  const otherCookie=token(second,'owner','inventory-other-owner');mkdirSync(join(dest,'data/tenants/inventory-other'))
  // This disposable copy represents an older tenant before inventory migration;
  // its newly introduced dependent photo table must not exist yet.
  const otherPath=join(dest,'data/tenants/inventory-other/eskiz.db');db.prepare('VACUUM INTO ?').run(otherPath);other=new DatabaseSync(otherPath);other.exec(`PRAGMA foreign_keys=ON;DROP TABLE catalog_photos;DELETE FROM schema_migrations WHERE name='catalog-photos-v1';DROP TABLE inventory_movements;DROP TABLE inventory_positions;DROP TABLE inventory_documents;DROP TABLE inventory_variants;DROP TABLE inventory_items;DROP TABLE inventory_warehouses;DELETE FROM schema_migrations WHERE name='inventory-slice1-v1'`);other.close();other=null
  const start=()=>server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']});await start()
  const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password:readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/Password: (.+)/)[1]})});assert.equal(login.status,200)
  const owner=login.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ')
  const req=async(path,body,method=body===undefined?'GET':'POST',cookie=owner)=>{const r=await fetch(server.base+'/api/inventory'+path,{method,headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)});return {status:r.status,headers:r.headers,body:await r.json()}}
  const ok=async(...args)=>{const r=await req(...args);assert([200,201].includes(r.status),JSON.stringify(r.body));return r.body}
  const denied=async(status,...args)=>{const r=await req(...args);assert.equal(r.status,status,JSON.stringify(r.body));return r.body}
  const oldTables=['jobs','estimates','invoices','garments','purchase_orders','po_lines','production_tasks','production_counts','activities']
  const legacy=()=>JSON.stringify(oldTables.map(t=>db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()))
  const legacyBefore=legacy()
  assert.deepEqual((await ok('/catalog')).items,[]);assert.deepEqual((await ok('/positions')).rows,[]);assert.deepEqual((await ok('/catalog',undefined,'GET',otherCookie)).items,[])
  await denied(401,'/catalog',undefined,'GET',null)
  const itemBody={article:'METAL-01',name:'Металлическая заготовка',kind:'raw_material',supply_mode:'purchased',unit:'kg',precision:3}
  await denied(403,'/items',itemBody,'POST',staff);await denied(400,'/items',{...itemBody,unit:'piece',precision:2})
  const item=(await ok('/items',itemBody,'POST',manager)).item;assert.equal(item.id,1)
  await denied(409,'/items',{...itemBody,article:'metal-01'});const search=await ok('/catalog?q='+encodeURIComponent('МЕТАЛЛИЧЕСКАЯ'));assert.equal(search.items[0].id,item.id)
  const changed=(await ok('/items/'+item.id,{revision:1,name:'Металлическая деталь',supply_mode:'mixed'},'PUT')).item;assert.equal(changed.revision,2);await denied(409,'/items/'+item.id,{revision:1,name:'Stale'},'PUT');await denied(400,'/items/'+item.id,{revision:2,unit:'g'},'PUT')
  const variant=(await ok('/items/'+item.id+'/variants',{sku:'METAL-A',parameters:{'Сплав':'6061','Толщина':'4 мм'}})).variant
  await denied(409,'/items/'+item.id+'/variants',{sku:'METAL-B',parameters:{'толщина':'4 ММ','сплав':'6061'}})
  await denied(400,'/items/'+item.id+'/variants',{sku:'METAL-B',parameters:{'Размер':12}})
  const secondVariant=(await ok('/items/'+item.id+'/variants',{sku:'METAL-B',parameters:{'Сплав':'6063'}})).variant
  const a=(await ok('/warehouses',{code:'MAIN',name:'Main'})).warehouse,b=(await ok('/warehouses',{code:'SECOND',name:'Second'})).warehouse
  const pos=(w=a.id,v=variant.id,cookie=owner)=>ok('/position?warehouse_id='+w+'&variant_id='+v,undefined,'GET',cookie)
  const line=(w,v,q,revision)=>({warehouse_id:w,variant_id:v,quantity_minor:q,revision})
  let serial=0;const envelope=(kind,lines,reason='Fixture',key='inv-fixture-'+(++serial))=>({request_id:key,kind,reason,lines})
  const p=await pos();assert.equal(p.known,false);assert.equal(p.quantity_minor,null);assert.equal(p.revision,0)
  await denied(409,'/documents',envelope('receipt',[line(a.id,variant.id,100,0)]));await denied(400,'/documents',envelope('opening',[line(a.id,variant.id,1.5,0)]));await denied(403,'/documents',envelope('opening',[line(a.id,variant.id,0,0)]),'POST',staff)
  const openBody=envelope('opening',[line(a.id,variant.id,1000,0),line(b.id,variant.id,0,0),line(a.id,secondVariant.id,50,0)]);const open=await ok('/documents',openBody);assert.equal(open.document.lines.length,3);assert.equal((await pos(b.id)).quantity_minor,0);assert.equal((await pos(b.id)).known,true)
  await denied(409,'/documents',envelope('opening',[line(a.id,variant.id,0,0)]));await denied(409,'/documents',envelope('issue',[line(a.id,variant.id,2000,1)]))
  await denied(409,'/documents',envelope('issue',[line(a.id,variant.id,5,1),line(a.id,secondVariant.id,51,1)]));assert.equal((await pos()).quantity_minor,1000);assert.equal((await pos(a.id,secondVariant.id)).quantity_minor,50)
  await denied(400,'/documents',envelope('issue',[line(a.id,variant.id,5,1),line(a.id,variant.id,5,1)]));await denied(400,'/documents',envelope('receipt',[line(a.id,variant.id,1e12+1,1)]))
  const rBody=envelope('receipt',[line(a.id,variant.id,250,1)]);const [r1,r2]=await Promise.all([ok('/documents',rBody),ok('/documents',rBody)]);assert.equal(r1.document.id,r2.document.id);assert.notEqual(r1.replayed,r2.replayed);assert.equal((await pos()).quantity_minor,1250)
  await denied(409,'/documents',{...rBody,reason:'Different'});await denied(409,'/documents',rBody,'POST',manager)
  const [i1,i2]=await Promise.all([req('/documents',envelope('issue',[line(a.id,variant.id,800,2)])),req('/documents',envelope('issue',[line(a.id,variant.id,800,2)]))]);assert.deepEqual([i1.status,i2.status].sort(),[201,409]);assert.equal((await pos()).quantity_minor,450)
  const transfer=envelope('transfer',[{from_warehouse_id:a.id,to_warehouse_id:b.id,variant_id:variant.id,quantity_minor:150,from_revision:3,to_revision:1}]);const tr=await ok('/documents',transfer);assert.equal(tr.document.lines.reduce((a,l)=>a+l.delta_minor,0),0);assert.equal(tr.document.lines.find(l=>l.warehouse_id===a.id).counterparty_warehouse_id,b.id);assert.equal(tr.document.lines.find(l=>l.warehouse_id===b.id).counterparty_warehouse_id,a.id);assert.equal((await pos()).quantity_minor,300);assert.equal((await pos(b.id)).quantity_minor,150)
  await denied(409,'/documents/'+r1.document.id+'/reverse',{request_id:'inv-reverse-old',reason:'Too late',lines:[{warehouse_id:a.id,variant_id:variant.id,revision:4}]})
  const reversal={request_id:'inv-reverse-transfer',reason:'Correct transfer',lines:[{warehouse_id:a.id,variant_id:variant.id,revision:4},{warehouse_id:b.id,variant_id:variant.id,revision:2}]};const rr=await ok('/documents/'+tr.document.id+'/reverse',reversal);assert.equal(rr.document.reversal_of,tr.document.id);assert.equal((await pos()).quantity_minor,450);assert.equal((await pos(b.id)).quantity_minor,0);assert.equal((await ok('/documents/'+tr.document.id)).document.reversed_by,rr.document.id)
  await denied(409,'/documents/'+tr.document.id+'/reverse',{...reversal,request_id:'inv-reverse-again',lines:[{warehouse_id:a.id,variant_id:variant.id,revision:5},{warehouse_id:b.id,variant_id:variant.id,revision:3}]})
  await denied(409,'/documents/'+open.document.id+'/reverse',{request_id:'inv-reverse-opening',reason:'No',lines:[{warehouse_id:a.id,variant_id:variant.id,revision:5}]})
  const count=await ok('/documents',envelope('stocktake',[line(a.id,variant.id,0,5),line(a.id,secondVariant.id,0,1)]));assert.equal(count.document.lines[0].delta_minor,-450);assert.equal((await pos()).quantity_minor,0)
  await denied(409,'/items/'+item.id,{revision:2,archived:true},'PUT');const va=(await ok('/variants/'+variant.id,{revision:1,archived:true},'PUT')).variant;assert.equal(va.archived,true);await denied(409,'/documents',envelope('receipt',[line(a.id,variant.id,1,6)]));await ok('/variants/'+secondVariant.id,{revision:1,archived:true},'PUT');await ok('/items/'+item.id,{revision:2,archived:true},'PUT');await denied(409,'/variants/'+variant.id,{revision:2,archived:false},'PUT')
  const otherItem=(await ok('/items',itemBody,'POST',otherCookie)).item;assert.equal(otherItem.id,item.id);const otherVariant=(await ok('/items/'+otherItem.id+'/variants',{sku:'METAL-A',parameters:{}},'POST',otherCookie)).variant;assert.equal(otherVariant.id,variant.id);const otherWarehouse=(await ok('/warehouses',{code:'MAIN',name:'Other Main'},'POST',otherCookie)).warehouse;assert.equal(otherWarehouse.id,a.id);assert.equal((await pos(otherWarehouse.id,otherVariant.id,otherCookie)).known,false)
  await ok('/documents',envelope('opening',[line(otherWarehouse.id,otherVariant.id,7,0)],'Other opening',openBody.request_id),'POST',otherCookie);assert.equal((await pos(otherWarehouse.id,otherVariant.id,otherCookie)).quantity_minor,7);assert.equal((await pos()).quantity_minor,0)
  const zeroWarehouse=(await ok('/warehouses',{code:'ZERO',name:'Zero verified'})).warehouse;await ok('/items/'+item.id,{revision:3,archived:false},'PUT');await ok('/variants/'+variant.id,{revision:2,archived:false},'PUT');const zero=await ok('/documents',envelope('opening',[line(zeroWarehouse.id,variant.id,0,0)]));await denied(409,'/documents/'+zero.document.id+'/reverse',{request_id:'inv-reverse-zero-opening',reason:'No',lines:[{warehouse_id:zeroWarehouse.id,variant_id:variant.id,revision:1}]});const zp=await pos(zeroWarehouse.id);assert.equal(zp.known,true);assert.equal(zp.quantity_minor,0);assert.equal(zp.revision,1);await denied(409,'/documents',envelope('opening',[line(zeroWarehouse.id,variant.id,9,0)]));await denied(400,'/catalog?page_size=51');const staffList=await ok('/catalog',undefined,'GET',staff);assert.equal(staffList.can_manage,false);const journal=await ok('/journal?warehouse_id='+a.id+'&variant_id='+variant.id+'&page_size=2',undefined,'GET',staff);assert.equal(journal.rows.length,2);assert(journal.total>=5);assert(!JSON.stringify(journal).includes('fingerprint'));assert(!JSON.stringify(journal).includes('request_id'))
  const docCount=db.prepare('SELECT COUNT(*) n FROM inventory_documents').get().n;await server.stop();await start();const replay=await ok('/documents',rBody);assert.equal(replay.document.id,r1.document.id);assert.equal(replay.replayed,true);assert.equal(db.prepare('SELECT COUNT(*) n FROM inventory_documents').get().n,docCount)
  const balances=db.prepare('SELECT p.warehouse_id,p.variant_id,p.quantity_minor,COALESCE(SUM(m.delta_minor),0) sum,COUNT(m.id) count,p.revision FROM inventory_positions p LEFT JOIN inventory_movements m ON m.warehouse_id=p.warehouse_id AND m.variant_id=p.variant_id GROUP BY p.warehouse_id,p.variant_id').all();for(const line of balances){assert.equal(line.quantity_minor,line.sum);assert.equal(line.revision,line.count)}
  assert.throws(()=>db.prepare('UPDATE inventory_documents SET reason=? WHERE id=?').run('Tamper',open.document.id),/immutable/);assert.throws(()=>db.prepare('DELETE FROM inventory_movements WHERE document_id=?').run(open.document.id),/immutable/)
  assert.throws(()=>db.prepare('UPDATE inventory_positions SET quantity_minor=1 WHERE warehouse_id=? AND variant_id=?').run(a.id,variant.id),/ledger movement/);assert.throws(()=>db.prepare('DELETE FROM inventory_positions WHERE warehouse_id=? AND variant_id=?').run(a.id,variant.id),/history cannot be deleted/);assert.equal(legacy(),legacyBefore,'No legacy product/stock feed/PO/production mutation')
 }finally{other?.close();db?.close();control?.close();await server.close();rmSync(temp,{recursive:true,force:true,maxRetries:10,retryDelay:200})}
})
