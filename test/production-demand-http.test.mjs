import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync,readFileSync,readdirSync,rmSync,mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { createHttpTestServer } from './helpers/http-test-server.mjs'
import { initProductionDemandSchema } from '../lib/production-demand-schema.mjs'
import { initInventorySchema } from '../lib/inventory-schema.mjs'
import { readDemoEmail } from './helpers/demo-credentials.mjs'

test('demand schema is additive and idempotent',()=>{
 const db=new DatabaseSync(':memory:')
 try{
  db.exec("PRAGMA foreign_keys=ON;CREATE TABLE schema_migrations(name TEXT PRIMARY KEY);CREATE TABLE jobs(id INTEGER PRIMARY KEY,job_number TEXT);INSERT INTO jobs VALUES(1,'J-01')")
  initInventorySchema(db);initProductionDemandSchema(db);initProductionDemandSchema(db)
  assert.equal(db.prepare('SELECT COUNT(*) n FROM production_demands').get().n,0)
  assert.equal(db.prepare('SELECT COUNT(*) n FROM production_demand_events').get().n,0)
  assert.equal(db.prepare('SELECT * FROM jobs').get().job_number,'J-01')
  assert.equal(db.prepare("SELECT COUNT(*) n FROM schema_migrations WHERE name='production-demand-v1'").get().n,1)
 }finally{db.close()}
})

test('production demand entrypoint: explicit job and stock scope, immutable history, no side effects, tenant/role and exact retry',{timeout:120000},async()=>{
 const temp=mkdtempSync(join(tmpdir(),'eskiz-demand-')),dest=join(temp,'demo'),server=await createHttpTestServer()
 let db,control,other
 try{
  const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:90000});assert.equal(built.status,0,built.stderr)
  const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000'
  control=new DatabaseSync(join(dest,'data/control.db'));control.exec('PRAGMA busy_timeout=5000')
  const slug=readdirSync(join(dest,'data/tenants'))[0];db=new DatabaseSync(join(dest,'data/tenants',slug,'eskiz.db'));db.exec('PRAGMA busy_timeout=5000;PRAGMA foreign_keys=ON')
  const member=control.prepare('SELECT * FROM members LIMIT 1').get()
  const token=(tenant,role,name)=>{const memberId=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(tenant,name,name+'@example.test',member.password_hash,role,'active').lastInsertRowid);const key='demand-fixture-'+name;control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(key,tenant,memberId,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19));return 'psc_session='+key}
  const staff=token(member.tenant_id,'staff','demand-staff'),manager=token(member.tenant_id,'manager','demand-manager')
  const second=Number(control.prepare('INSERT INTO tenants(slug,shop_name,owner_email,password_hash,embed_key) VALUES(?,?,?,?,?)').run('demand-other','Other fixture','demand-other@example.test',member.password_hash,'demand-other-key').lastInsertRowid)
  const otherCookie=token(second,'owner','demand-other-owner');mkdirSync(join(dest,'data/tenants/demand-other'))
  const otherPath=join(dest,'data/tenants/demand-other/eskiz.db')
  const job=Number(db.prepare("INSERT INTO jobs(job_number,title,status,stage) VALUES('J-DEMAND','Demand fixture','active','new')").run().lastInsertRowid)
  const done=Number(db.prepare("INSERT INTO jobs(job_number,title,status,stage) VALUES('J-DONE','Finished fixture','complete','complete')").run().lastInsertRowid)
  db.prepare('VACUUM INTO ?').run(otherPath)
  other=new DatabaseSync(otherPath);other.exec("PRAGMA foreign_keys=ON;DROP TABLE production_demand_events;DROP TABLE production_demands;DELETE FROM schema_migrations WHERE name='production-demand-v1'")
  other.close();other=null
  const start=()=>server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']});await start()
  const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password:readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/Password: (.+)/)[1]})});assert.equal(login.status,200)
  const owner=login.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ')
  const req=async(path,body,method=body===undefined?'GET':'POST',cookie=owner,headers={})=>{const r=await fetch(server.base+'/api/'+path,{method,headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{}),...headers},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)});return {status:r.status,headers:r.headers,body:await r.json()}}
  const ok=async(...args)=>{const r=await req(...args);assert([200,201].includes(r.status),JSON.stringify(r.body));return r.body}
  const denied=async(status,...args)=>{const r=await req(...args);assert.equal(r.status,status,JSON.stringify(r.body));return r.body}
  const P='production-demands/',jp=P+'job/'+job
  assert.deepEqual((await ok(jp)).rows,[]);assert.deepEqual((await ok(P+'stock')).rows,[]);assert.deepEqual((await ok(jp,undefined,'GET',otherCookie)).rows,[])
  await denied(401,jp,undefined,'GET',null);await denied(403,P+'stock',undefined,'GET',staff)
  const itemBody={article:'METAL-01',name:'Металлическая заготовка',kind:'raw_material',supply_mode:'mixed',unit:'kg',precision:3}
  const item=(await ok('inventory/items',itemBody)).item
  const variant=(await ok('inventory/items/'+item.id+'/variants',{sku:'METAL-A',parameters:{'Сплав':'6061'}})).variant
  const archived=(await ok('inventory/items/'+item.id+'/variants',{sku:'METAL-B',parameters:{'Сплав':'6063'}})).variant
  await ok('inventory/variants/'+archived.id,{revision:1,archived:true},'PUT')
  const otherItem=(await ok('inventory/items',{...itemBody,article:'OTHER-01'},'POST',otherCookie)).item
  const otherVariant=(await ok('inventory/items/'+otherItem.id+'/variants',{sku:'OTHER-A',parameters:{}},'POST',otherCookie)).variant
  assert.equal(variant.id,otherVariant.id)
  const oldTables=['jobs','estimates','invoices','garments','purchase_orders','po_lines','production_tasks','production_counts','activities','inventory_positions','inventory_documents','inventory_movements','inventory_items','inventory_variants']
  const legacy=()=>JSON.stringify(oldTables.map(t=>db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()))
  const before=legacy()
  const body={request_id:'fixture-demand-001',variant_id:variant.id,quantity_minor:1234,source:'manufactured',purpose:'Спецзаготовка для заказа'}
  await denied(403,jp,body,'POST',staff);await denied(401,jp,body,'POST',null);await denied(403,jp,body,'POST',owner,{'Sec-Fetch-Site':'cross-site'})
  await denied(400,jp,{...body,quantity_minor:0});await denied(400,jp,{...body,quantity_minor:1.5});await denied(400,jp,{...body,quantity_minor:1e12+1})
  await denied(400,jp,{...body,source:'unknown'});await denied(400,jp,{...body,spec_version:7})
  await denied(404,jp,{...body,variant_id:999999});await denied(409,jp,{...body,variant_id:archived.id})
  await denied(409,P+'job/'+done,body);await denied(404,P+'job/999999',body)
  await denied(400,P+'stock',{...body,source:'from_stock'})
  const concurrent=await Promise.all([req(jp,body,'POST',manager),req(jp,body,'POST',manager)])
  assert.deepEqual(concurrent.map(r=>r.status).sort(),[200,201]);const d=concurrent[0].body.demand
  assert.equal(concurrent[1].body.demand.uid,d.uid);assert.equal(d.job_id,job);assert.equal(d.job_number,'J-DEMAND')
  assert.equal(d.precision,3);assert.equal(d.unit,'kg');assert.equal(d.quantity_minor,1234);assert.equal(d.status,'open');assert.equal(d.created_by,'demand-manager')
  assert.match(d.uid,/^[0-9a-f-]{36}$/);assert.match(d.number,/^PD-\d{6}$/);assert.match(concurrent[0].headers.get('cache-control'),/no-store/)
  await denied(409,jp,{...body,quantity_minor:2},'POST',manager);await denied(409,jp,body,'POST',owner)
  const source=(await ok(jp,{...body,request_id:'fixture-demand-stock-source',source:'from_stock'})).demand
  const stock=(await ok(P+'stock',{...body,request_id:'fixture-demand-stock',source:'purchased'})).demand
  assert.equal(stock.kind,'stock_replenishment');assert.equal(stock.job_id,null);assert.equal(source.source,'from_stock')
  assert.equal((await ok(P+'stock')).rows.length,1);assert.equal((await ok(jp)).rows.length,2)
  assert.equal((await ok(jp+'?page_size=1')).rows.length,1);assert.equal((await ok(jp+'?page_size=1')).pages,2)
  const staffList=await ok(jp,undefined,'GET',staff);assert.equal(staffList.can_manage,false)
  const otherD=(await ok(jp,body,'POST',otherCookie)).demand;assert.equal(otherD.sku,'OTHER-A');assert.notEqual(otherD.uid,d.uid)
  await denied(404,P+d.uid+'/cancel',{request_id:'fixture-cross-tenant',revision:1,reason:'x'},'POST',otherCookie)
  const cancellation={request_id:'fixture-cancel-001',revision:1,reason:'Изменено требование клиента'}
  await denied(403,P+d.uid+'/cancel',cancellation,'POST',staff)
  const [a,b]=await Promise.all([req(P+d.uid+'/cancel',cancellation,'POST',manager),req(P+d.uid+'/cancel',cancellation,'POST',manager)])
  assert.deepEqual([a.status,b.status].sort(),[200,201]);assert.equal(a.body.demand.status,'cancelled');assert.equal(a.body.demand.revision,2);assert.equal(a.body.demand.cancelled_reason,cancellation.reason)
  await denied(409,P+d.uid+'/cancel',{...cancellation,request_id:'fixture-cancel-002'},'POST',manager)
  await denied(409,P+d.uid+'/cancel',{...cancellation,reason:'Changed'},'POST',manager)
  assert.equal(legacy(),before,'demand records must not change job, invoice, stock or production data')
  assert.throws(()=>db.prepare('UPDATE production_demands SET quantity_minor=1 WHERE uid=?').run(d.uid),/immutable/)
  assert.throws(()=>db.prepare('DELETE FROM production_demands WHERE uid=?').run(d.uid),/immutable/)
  assert.throws(()=>db.prepare("UPDATE production_demand_events SET reason='different' WHERE demand_id=?").run(d.id),/immutable/)
  assert.throws(()=>db.prepare('UPDATE production_demands SET job_id=NULL WHERE uid=?').run(source.uid),/immutable/)
  await server.stop();await start()
  assert.equal((await ok(P+d.uid+'/cancel',cancellation,'POST',manager)).replayed,true)
  // Parent job deletion preserves history and cannot silently attach to reused SQLite IDs.
  db.prepare('DELETE FROM jobs WHERE id=?').run(job)
  const detached=await ok(P+'detached');assert.equal(detached.rows.length,2);assert.equal(detached.rows.find(r=>r.uid===source.uid).status,'detached');assert(detached.rows.every(r=>r.detached&&r.job_id===null&&r.job_number==='J-DEMAND'))
  await denied(404,jp)
  db.prepare("INSERT INTO jobs(id,job_number,title,status,stage) VALUES(?, 'J-REUSED','New fixture','active','new')").run(job)
  assert.equal((await ok(jp)).rows.length,0);await denied(409,jp,body,'POST',manager)
  const fresh=(await ok(jp,{...body,request_id:'new-job-demand'})).demand;assert.equal(fresh.job_number,'J-REUSED');assert.notEqual(fresh.uid,d.uid)
  assert.equal((await ok(P+'detached')).rows.length,2)
 }finally{await server.close();db?.close();control?.close();other?.close();rmSync(temp,{recursive:true,force:true})}
})
