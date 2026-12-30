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
import { initHandlingSchema } from '../lib/handling-schema.mjs'

test('handling schema additive and repeatable on an existing inventory database',()=>{
 const db=new DatabaseSync(':memory:')
 try{
  db.exec('PRAGMA foreign_keys=ON;CREATE TABLE schema_migrations(name TEXT PRIMARY KEY);CREATE TABLE jobs(id INTEGER PRIMARY KEY,status TEXT);INSERT INTO jobs VALUES(1,\'active\')')
  initInventorySchema(db);initProductionDemandSchema(db)
  const before=db.prepare('SELECT * FROM jobs').all()
  initHandlingSchema(db);initHandlingSchema(db)
  assert.deepEqual(db.prepare('SELECT * FROM jobs').all(),before)
  assert.equal(db.prepare('SELECT count(*) n FROM handling_current').get().n,0)
  assert.equal(db.prepare('SELECT count(*) n FROM inventory_positions').get().n,0)
 }finally{db.close()}
})

test('handling API: same-stock allocation, exact idempotent split/merge, immutable labels, floor across stock changes, role and tenant isolation',{timeout:120000},async()=>{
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
  const item=(await ok('/inventory/items',{article:'HU-A',name:'Cotton',kind:'product',unit:'kg',precision:3})).item
  const v=(await ok('/inventory/items/'+item.id+'/variants',{sku:'HU-SKU',parameters:{}})).variant
  const w=(await ok('/inventory/warehouses',{code:'HU-1',name:'Warehouse one'})).warehouse
  const secondW=(await ok('/inventory/warehouses',{code:'HU-2',name:'Warehouse two'})).warehouse
  let serial=0;const key=()=> 'hu-test-'+(++serial),command=(kind,fields)=>({kind,reason:'Test',request_id:key(),...fields}),post=(kind,fields)=>ok('/handling-commands',command(kind,fields))
  const pos=(warehouse_id=w.id)=>ok('/inventory/position?warehouse_id='+warehouse_id+'&variant_id='+v.id)
  const line=(warehouse_id,quantity_minor,revision)=>({warehouse_id,variant_id:v.id,quantity_minor,revision})
  const doc=(kind,lines)=>({kind,reason:'Test',request_id:key(),lines})
  const demand=(await ok('/production-demands/stock',{request_id:key(),variant_id:v.id,quantity_minor:5000,source:'manufactured',purpose:'Test stock demand'})).demand
  const fields={demand_uid:demand.uid,warehouse_id:w.id}
  await denied(401,'/handling-units',undefined,'GET',null);await denied(403,'/handling-units',undefined,'GET',staff);await denied(403,'/handling-commands',command('create',fields),'POST',staff)
  await denied(409,'/handling-commands',command('create',fields)) // Unknown position cannot be used.
  await ok('/inventory/documents',doc('opening',[line(w.id,1000,0),line(secondW.id,0,0)]))
  const createRequest=command('create',fields)
  const [a,b]=await Promise.all([ok('/handling-commands',createRequest),ok('/handling-commands',createRequest)])
  assert.equal(a.units[0].id,b.units[0].id);assert.notEqual(a.replayed,b.replayed)
  const u=a.units[0];assert.equal(u.display_code,demand.number+'-1');assert.equal(u.quantity_minor,0)
  const detail=()=>ok('/handling-units/'+u.id)
  const label=await fetch(server.base+'/api/handling-units/'+u.id+'/label.svg',{headers:{Cookie:owner}});assert.equal(label.status,200);assert.match(label.headers.get('content-type'),/svg/);assert.match(await label.text(),/Пополнение \/ Stock/)
  assert.equal((await ok('/handling-units/lookup?code='+encodeURIComponent(u.display_code))).unit.id,u.id)
  await denied(404,'/handling-units/'+u.id,undefined,'GET',otherCookie)
  await denied(409,'/handling-commands',createRequest,'POST',manager)
  const receipt=await ok('/inventory/documents',doc('receipt',[line(w.id,500,1)]))
  const pack=await post('pack',{unit_id:u.id,revision:1,quantity_minor:1200});assert.equal(pack.units[0].quantity_minor,1200)
  assert.deepEqual([(await pos()).quantity_minor,(await pos()).allocated_minor,(await pos()).unpacked_minor],[1500,1200,300])
  await denied(409,'/handling-commands',command('pack',{unit_id:u.id,revision:2,quantity_minor:301}))
  await denied(409,'/inventory/documents',doc('issue',[line(w.id,301,2)]))
  // The SQL floor also protects an otherwise ledger-consistent direct position update.
  db.exec('BEGIN IMMEDIATE')
  try{
   const fakeDoc=Number(db.prepare("INSERT INTO inventory_documents(kind,request_id,fingerprint,actor,reason,created_at) VALUES('issue','hu-direct-db-test','x','Fixture','Rollback','2026-01-01')").run().lastInsertRowid)
   db.prepare("INSERT INTO inventory_movements(document_id,seq,warehouse_id,variant_id,delta_minor,quantity_after_minor,revision_after,sku,item_name,warehouse,unit,precision) VALUES(?,0,?,?, -301,1199,3,'HU-SKU','Cotton','Warehouse one','kg',3)").run(fakeDoc,w.id,v.id)
   assert.throws(()=>db.prepare('UPDATE inventory_positions SET quantity_minor=1199,revision=3,last_document_id=? WHERE warehouse_id=? AND variant_id=?').run(fakeDoc,w.id,v.id),/allocated/i)
  }finally{db.exec('ROLLBACK')}

  await denied(409,'/inventory/documents',doc('stocktake',[line(w.id,1199,2)]))
  await denied(409,'/inventory/documents',doc('transfer',[{from_warehouse_id:w.id,to_warehouse_id:secondW.id,variant_id:v.id,quantity_minor:301,from_revision:2,to_revision:1}]))
  await denied(409,'/inventory/documents/'+receipt.document.id+'/reverse',{request_id:key(),reason:'Test',lines:[{warehouse_id:w.id,variant_id:v.id,revision:2}]})
  const splitRequest=command('split',{unit_id:u.id,revision:2,quantity_minor:300})
  const split=await ok('/handling-commands',splitRequest)
  const target=split.units.find(x=>x.id!==u.id);assert.equal(target.display_code,demand.number+'-2')
  assert.equal(target.quantity_minor,300);assert.equal((await detail()).unit.quantity_minor,900)
  assert.equal((await pos()).allocated_minor,1200)
  await denied(409,'/handling-commands',command('unpack',{unit_id:u.id,revision:2,quantity_minor:1}))
  const other=await post('create',{demand_uid:demand.uid,warehouse_id:secondW.id})
  assert.equal(other.units[0].display_code,demand.number+'-3')
  await denied(409,'/handling-commands',command('merge',{unit_id:u.id,revision:3,target_id:other.units[0].id,target_revision:1}))
  await denied(409,'/handling-commands',command('close',{unit_id:u.id,revision:3}))
  const merged=await post('merge',{unit_id:target.id,revision:1,target_id:u.id,target_revision:3})
  assert.equal(merged.units.find(x=>x.id===target.id).state,'closed')
  assert.equal((await detail()).unit.quantity_minor,1200)
  assert.equal((await ok('/handling-units/'+target.id)).unit.state,'closed')
  await denied(409,'/handling-commands',command('pack',{unit_id:target.id,revision:2,quantity_minor:1}))
  // Cancelled demand stays readable and unpackable; no additional stock can be assigned.
  await ok('/production-demands/'+demand.uid+'/cancel',{request_id:key(),revision:1,reason:'Cancelled'})
  await denied(409,'/handling-commands',command('pack',{unit_id:u.id,revision:4,quantity_minor:1}))
  await denied(409,'/handling-commands',command('create',fields))
  const beforeSplit=db.prepare('SELECT count(*) n FROM handling_commands').get().n
  await denied(409,'/handling-commands',command('split',{unit_id:u.id,revision:4,quantity_minor:100}))
  assert.equal((await detail()).unit.quantity_minor,1200)
  assert.equal(db.prepare('SELECT count(*) n FROM handling_commands').get().n,beforeSplit)
  await post('unpack',{unit_id:u.id,revision:4,quantity_minor:1200})
  assert.equal((await pos()).allocated_minor,0)
  await ok('/inventory/documents/'+receipt.document.id+'/reverse',{request_id:key(),reason:'Test',lines:[{warehouse_id:w.id,variant_id:v.id,revision:2}]})
  assert.equal((await pos()).quantity_minor,1000)
  await post('close',{unit_id:u.id,revision:5})
  const history=await ok('/handling-units/'+u.id+'/history');assert.equal(history.rows.length,6);assert.equal(history.unit.state,'closed')
  assert.throws(()=>db.prepare('UPDATE handling_events SET quantity_minor=1 WHERE unit_id=? AND revision=1').run(u.id),/immutable/)
  assert.throws(()=>db.prepare('DELETE FROM handling_commands WHERE id=?').run(split.command.id),/immutable/)
  assert.throws(()=>db.prepare('UPDATE handling_units SET display_code=? WHERE id=?').run('altered',u.id),/immutable/)
  await denied(409,'/inventory/warehouses/'+secondW.id,{revision:1,archived:true},'PUT') // Empty but still open unit.
  await post('close',{unit_id:other.units[0].id,revision:1})
  await ok('/inventory/warehouses/'+secondW.id,{revision:1,archived:true},'PUT')
  // A deleted legacy job cannot retarget an existing physical label or prevent unpacking.
  const job=Number(db.prepare("INSERT INTO jobs(job_number,title,status,stage) VALUES('J-HU','Handling fixture','active','new')").run().lastInsertRowid)
  const jd=(await ok('/production-demands/job/'+job,{request_id:key(),variant_id:v.id,quantity_minor:80,source:'from_stock',purpose:'Job demand'})).demand
  const created=await Promise.all([post('create',{demand_uid:jd.uid,warehouse_id:w.id}),post('create',{demand_uid:jd.uid,warehouse_id:w.id})])
  assert.deepEqual(created.map(r=>r.units[0].display_code).sort(),['J-HU-1','J-HU-2'])
  const ju=created[0].units[0],ju2=created[1].units[0]
  await post('pack',{unit_id:ju.id,revision:1,quantity_minor:80})
  await denied(409,'/handling-commands',command('pack',{unit_id:ju2.id,revision:1,quantity_minor:1}))
  await post('close',{unit_id:ju2.id,revision:1})
  const jobPath='/handling-units?job_id='+job
  await denied(400,'/handling-units?job_id=1e2');await denied(400,'/handling-units?job_id=0');await denied(403,jobPath,undefined,'GET',staff);await denied(401,jobPath,undefined,'GET',null);await denied(404,jobPath,undefined,'GET',otherCookie)
  const snapshot=()=>JSON.stringify(['handling_current','handling_commands','inventory_positions','inventory_documents'].map(t=>db.prepare('SELECT * FROM '+t).all()))
  const before=snapshot(),jobPage=await ok(jobPath+'&page_size=1'),jobPage2=await ok(jobPath+'&page_size=1&page=2')
  assert.equal(jobPage.total,2);assert.equal(jobPage.pages,2)
  assert.deepEqual([...jobPage.rows,...jobPage2.rows].map(x=>[x.id,x.quantity_minor,x.state]).sort(),[[ju.id,80,'open'],[ju2.id,0,'closed']].sort())
  assert([...jobPage.rows,...jobPage2.rows].every(x=>x.job_id===job&&x.demand_kind==='job'&&x.job_number==='J-HU'))
  assert.equal((await ok(jobPath+'&state=closed')).rows[0].id,ju2.id)
  assert.equal((await ok(jobPath+'&demand_uid='+demand.uid)).total,0)
  const jobLabel=await fetch(server.base+'/api/handling-units/'+ju.id+'/label.svg',{headers:{Cookie:owner}})
  assert.match(await jobLabel.text(),/Заказ \/ Order: J-HU/);assert.equal(jobLabel.headers.get('cache-control'),'private, no-store')
  assert.equal(snapshot(),before)
  db.prepare('DELETE FROM jobs WHERE id=?').run(job)
  await denied(404,jobPath)
  db.prepare("INSERT INTO jobs(id,job_number,title,status,stage) VALUES(?,'J-HU','Reused ID fixture','active','new')").run(job)
  assert.equal((await ok(jobPath)).total,0)
  assert.equal((await ok('/handling-units/'+ju.id)).unit.job_id,null)
  assert.equal((await ok('/handling-units/'+ju.id)).unit.demand_uid,jd.uid)
  await denied(409,'/handling-commands',command('pack',{unit_id:ju.id,revision:2,quantity_minor:1}))
  await post('unpack',{unit_id:ju.id,revision:2,quantity_minor:80})
  await post('close',{unit_id:ju.id,revision:3})
  await server.stop();await start()
  const replay=await ok('/handling-commands',splitRequest);assert.equal(replay.replayed,true);assert.equal(replay.units.find(x=>x.id!==u.id).id,target.id)
  assert.equal((await detail()).unit.state,'closed')
  assert.equal(db.prepare('SELECT count(*) n FROM handling_events WHERE unit_id=?').get(u.id).n,6)
 }finally{db?.close();control?.close();await server.close();rmSync(temp,{recursive:true,force:true,maxRetries:10,retryDelay:200})}
})
