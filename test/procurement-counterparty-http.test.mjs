import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {mkdtempSync,readFileSync,readdirSync,rmSync,mkdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {initInventorySchema} from '../lib/inventory-schema.mjs'
import {initProductionDemandSchema} from '../lib/production-demand-schema.mjs'
import {initProcurementSchema} from '../lib/procurement-schema.mjs'
import {readDemoEmail} from './helpers/demo-credentials.mjs'

test('structured procurement suppliers are exact, tenant-scoped and immutable; contact deletion/reuse cannot relink history',{timeout:120000},async()=>{
 const temp=mkdtempSync(join(tmpdir(),'eskiz-procurement-')),dest=join(temp,'demo'),server=await createHttpTestServer()
 let db,control
 try{
  const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:90000});assert.equal(built.status,0,built.stderr)
  const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000'
  control=new DatabaseSync(join(dest,'data/control.db'));control.exec('PRAGMA busy_timeout=5000')
  const slug=readdirSync(join(dest,'data/tenants'))[0];db=new DatabaseSync(join(dest,'data/tenants',slug,'eskiz.db'));db.exec('PRAGMA busy_timeout=5000;PRAGMA foreign_keys=ON')
  const member=control.prepare('SELECT * FROM members LIMIT 1').get()
  const token=(tenant,role,name)=>{const memberId=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(tenant,name,name+'@example.test',member.password_hash,role,'active').lastInsertRowid);const key='procurement-fixture-'+name;control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(key,tenant,memberId,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19));return 'psc_session='+key}
  const staff=token(member.tenant_id,'staff','procurement-staff'),manager=token(member.tenant_id,'manager','procurement-manager')
  const second=Number(control.prepare('INSERT INTO tenants(slug,shop_name,owner_email,password_hash,embed_key) VALUES(?,?,?,?,?)').run('procurement-other','Other fixture','procurement-other@example.test',member.password_hash,'procurement-other-key').lastInsertRowid)
  const otherCookie=token(second,'owner','procurement-other-owner');mkdirSync(join(dest,'data/tenants/procurement-other'))
  const job=Number(db.prepare("INSERT INTO jobs(job_number,title,status,stage) VALUES('J-PROCUREMENT','Purchase fixture','active','new')").run().lastInsertRowid)
  db.prepare('VACUUM INTO ?').run(join(dest,'data/tenants/procurement-other/eskiz.db'))
  await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
  const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password:readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/Password: (.+)/)[1]})});assert.equal(login.status,200)
  const owner=login.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ')
  const req=async(path,body,method=body===undefined?'GET':'POST',cookie=manager,headers={})=>{const r=await fetch(server.base+'/api/'+path,{method,headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{}),...headers},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)});const raw=await r.text();let result;try{result=JSON.parse(raw)}catch{result=raw};return {status:r.status,headers:r.headers,body:result}}
  const ok=async(...args)=>{const r=await req(...args);assert([200,201].includes(r.status),JSON.stringify(r.body));return r.body}
  const denied=async(status,...args)=>{const r=await req(...args);assert.equal(r.status,status,JSON.stringify(r.body));return r.body}
   // Synthetic contacts only; no external communication.
  const contact=(name,company='')=>Number(db.prepare("INSERT INTO contacts(name,company,email,notes,tags,created_at,updated_at) VALUES(?,?,'private@example.test','SECRET','customer',?,?)").run(name,company,'2026-01-01','2026-01-01').lastInsertRowid)
  const a=contact('Тестовый Поставщик','Компания А'),b=contact('Тестовый Поставщик','Компания Б')
  db.prepare("INSERT INTO contact_counterparty_details(contact_id,inn,kpp,details,imported_at) VALUES(?,?,?,?,?)").run(a,'1234567890','123456789',JSON.stringify({legal_name:'ООО Синтетическая фирма',type:'Юридическое лицо. Россия',bank_account:'SECRET ACCOUNT'}),'2026-01-01')
  const search=async(q,cookie=manager)=>ok('procurement/suppliers?'+new URLSearchParams({q}),undefined,'GET',cookie)
  let found=await search('тестовый поставщик')
  assert.deepEqual(found.rows.map(x=>x.contact_id),[a,b]);assert.equal(found.total,2)
  assert(!JSON.stringify(found).includes('SECRET'));assert(!JSON.stringify(found).includes('private@example.test'))
  assert.equal((await search('1234567890')).rows[0].contact_id,a)
  assert.equal((await search('ооо синтетическая')).rows[0].contact_id,a)
  await denied(403,'procurement/suppliers?q=x',undefined,'GET',staff);await denied(401,'procurement/suppliers?q=x',undefined,'GET',null)
  await denied(400,'procurement/suppliers?q=x&q=y')
  assert.equal((await search('тестовый поставщик',otherCookie)).rows.length,0)
  const paged=await ok('procurement/suppliers?q='+encodeURIComponent('поставщик')+'&page_size=1&page=2')
  assert.equal(paged.total,2);assert.equal(paged.rows[0].contact_id,b)
  const item=(await ok('inventory/items',{article:'LINK-I',name:'Fixture',kind:'product',unit:'piece',precision:0,supply_mode:'purchased'})).item
  const variant=(await ok('inventory/items/'+item.id+'/variants',{sku:'LINK-V',parameters:{}})).variant
  const w=(await ok('inventory/warehouses',{name:'Fixture',code:'LINK-W'})).warehouse
  const demand=(await ok('production-demands/job/'+job,{request_id:'link-supplier-demand',variant_id:variant.id,quantity_minor:30,source:'purchased',purpose:'Synthetic'})).demand
  const P='procurement/demands/'+demand.uid,O='procurement/orders/'
  const choice=r=>({contact_id:r.contact_id,selection_sha256:r.selection_sha256,confirmed:true})
  const base={warehouse_id:w.id,quantity_minor:5,supplier:choice(found.rows[0]),request_id:'link-supplier-request'}
  await denied(400,P,{...base,supplier_reference:'manual'});await denied(400,P,{...base,supplier:{...base.supplier,confirmed:false}})
  await denied(409,P,base,'POST',owner);await denied(409,P,{...base,supplier:{...base.supplier,contact_id:b}})
  await denied(403,P,base,'POST',staff)
  // Change reviewed identity before save: old selection fails closed; no draft created.
  db.prepare('UPDATE contacts SET name=? WHERE id=?').run('Переименованный поставщик',a)
  await denied(409,P,base);assert.equal((await ok(P)).orders.length,0)
  const current=(await search('переименованный')).rows[0]
  const request={...base,supplier:choice(current)}
  const counts=()=>[db.prepare('SELECT count(*) n FROM procurement_orders').get().n,db.prepare('SELECT count(*) n FROM procurement_counterparties').get().n,db.prepare('SELECT count(*) n FROM contacts').get().n]
  const initial=counts()
  db.exec("CREATE TRIGGER supplier_fixture_failure BEFORE INSERT ON procurement_counterparties BEGIN SELECT RAISE(ABORT,'Fixture failure');END")
  await denied(500,P,request);assert.deepEqual(counts(),initial);db.exec('DROP TRIGGER supplier_fixture_failure')
  const saved=(await ok(P,request)).order
  assert.deepEqual(saved.counterparty,{contact_id:a,source_contact_id:a,name:'Переименованный поставщик',company:'Компания А',changed:false,deleted:false})
  assert.equal((await ok(P,request)).replayed,true)
  assert.equal(counts()[2],initial[2], 'no new contact')
  assert.throws(()=>db.prepare('UPDATE procurement_counterparties SET name=? WHERE order_uid=?').run('Changed',saved.uid),/immutable/)
  // An existing draft is blocked if the linked identifying fields change.
  db.prepare('UPDATE contacts SET company=? WHERE id=?').run('Компания Изменена',a)
  const after=(await ok(P)).orders.find(x=>x.uid===saved.uid)
  assert.equal(after.counterparty.changed,true);assert.equal(after.counterparty.company,'Компания А')
  const confirmation={request_id:'link-supplier-confirm',revision:1,reference:'Verified',confirmed:true}
  await denied(409,O+saved.uid+'/confirm',confirmation)
  await ok(O+saved.uid+'/cancel',{request_id:'link-supplier-cancel',revision:1,reference:'Replace draft',confirmed:true,received_minor:0})
  // Existing confirmed commitment survives contact deletion: receipt/cancel
  // record the original counterparty; a reused ID never becomes a live link.
  const originalB=(await search('Компания Б')).rows[0]
  const requestB={...base,request_id:'link-supplier-second',supplier:choice(originalB)}
  const secondOrder=(await ok(P,requestB)).order
  await ok(O+secondOrder.uid+'/confirm',{...confirmation,request_id:'link-supplier-second-confirm'})
  const result=await req('contacts/'+b,undefined,'DELETE');assert.equal(result.status,200,JSON.stringify(result.body))
  const priorGeneration=db.prepare('SELECT contact_generation FROM procurement_counterparties WHERE order_uid=?').get(secondOrder.uid).contact_generation
  db.prepare("INSERT INTO contacts(id,name,company,created_at,updated_at) VALUES(?,?,?,?,?)").run(b,'Тестовый Поставщик','Компания Б','2026-01-01','2026-01-01')
  const newGeneration=db.prepare('SELECT generation FROM procurement_contact_generation WHERE contact_id=?').get(b).generation
  assert.notEqual(newGeneration,priorGeneration)
  const afterDelete=(await ok(P)).orders.find(x=>x.uid===secondOrder.uid)
  assert.equal(afterDelete.counterparty.contact_id,null);assert.equal(afterDelete.counterparty.source_contact_id,b);assert.equal(afterDelete.counterparty.deleted,true)
  assert.equal((await ok(P,requestB)).replayed,true,'exact committed replay survives deletion')
  await denied(409,P,{...requestB,request_id:'link-stale-reused'})
  const newB=(await search('Компания Б')).rows[0]
  assert.notEqual(newB.selection_sha256,originalB.selection_sha256)
  // Current counterparty selection can now explicitly select the newly created identity.
  const fresh=(await ok(P,{...requestB,request_id:'link-fresh-reused',supplier:choice(newB)})).order
  assert.equal(fresh.counterparty.contact_id,b)
  const manual=(await ok(P,{warehouse_id:w.id,quantity_minor:3,request_id:'link-manual',supplier_reference:'Legacy supplier'})).order
  assert.equal(manual.counterparty,null)
  assert.equal(db.prepare('SELECT count(*) n FROM inventory_documents').get().n,0)
  assert.equal(db.prepare('SELECT count(*) n FROM inventory_positions').get().n,0)
  await ok('inventory/documents',{kind:'opening',request_id:'link-opening',reason:'Fixture',lines:[{warehouse_id:w.id,variant_id:variant.id,quantity_minor:0,revision:0}]})
  const received=(await ok(O+secondOrder.uid+'/receive',{request_id:'link-receipt-original',revision:2,reference:'Receipt from original supplier',confirmed:true,quantity_minor:2,position_revision:1})).order
  assert.equal(received.status,'partial');assert.equal(received.counterparty.deleted,true);assert.equal(received.counterparty.name,'Тестовый Поставщик')
  assert.equal(received.position.quantity_minor,2)
  assert.equal(db.prepare('SELECT count(*) n FROM procurement_receipt_evidence').get().n,0)
  assert.equal(db.prepare('SELECT count(*) n FROM invoices WHERE contact_id IN (?,?)').get(a,b).n,0)
  assert.throws(()=>db.prepare('DELETE FROM procurement_counterparties WHERE order_uid=?').run(saved.uid),/immutable/)
 }finally{db?.close();control?.close();await server.close();rmSync(temp,{recursive:true,force:true,maxRetries:10,retryDelay:200})}
})
