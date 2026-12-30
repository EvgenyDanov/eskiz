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

test('procurement schema initializes idempotently without changing legacy jobs and purchasing tables',()=>{
 const db=new DatabaseSync(':memory:')
 try{
  db.exec("PRAGMA foreign_keys=ON;CREATE TABLE schema_migrations(name TEXT PRIMARY KEY);CREATE TABLE jobs(id INTEGER PRIMARY KEY,job_number TEXT,status TEXT);INSERT INTO jobs VALUES(1,'J-OLD','active');CREATE TABLE purchase_orders(id INTEGER PRIMARY KEY,note TEXT);INSERT INTO purchase_orders VALUES(1,'Old PO')")
  initInventorySchema(db);initProductionDemandSchema(db);initProcurementSchema(db);initProcurementSchema(db)
  assert.equal(db.prepare("SELECT count(*) n FROM schema_migrations WHERE name='exact-procurement-v1'").get().n,1)
  assert.equal(db.prepare('SELECT note FROM purchase_orders').get().note,'Old PO')
  assert.equal(db.prepare('SELECT job_number FROM jobs').get().job_number,'J-OLD')
  assert.equal(db.prepare('SELECT count(*) n FROM procurement_current').get().n,0)
 }finally{db.close()}
})
test('exact manual procurement pilot: role/tenant, cap, duplicate retry, partial receipt, reversal, cancellation, rollback and old PO isolation',{timeout:120000},async()=>{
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
  const P='procurement/',D=P+'demands',O=P+'orders/'
  const item=(await ok('inventory/items',{article:'PROC-01',name:'Тестовая ткань',kind:'raw_material',supply_mode:'purchased',unit:'kg',precision:3})).item
  const variant=(await ok('inventory/items/'+item.id+'/variants',{sku:'PROC-SKU',parameters:{Цвет:'Синий'}})).variant
  const warehouse=(await ok('inventory/warehouses',{code:'PROC-WH',name:'Тестовый склад'})).warehouse
  const base={variant_id:variant.id,quantity_minor:5000,source:'purchased',purpose:'Synthetic exact procurement'}
  const d=(await ok('production-demands/job/'+job,{...base,request_id:'fixture-proc-demand'})).demand
  const stock=(await ok('production-demands/stock',{...base,quantity_minor:1000,request_id:'fixture-proc-stock'})).demand
  const notPurchased=(await ok('production-demands/job/'+job,{...base,source:'manufactured',request_id:'fixture-proc-manufactured'})).demand
  assert.deepEqual((await ok(D+'?q=PROC-SKU')).rows.map(x=>x.uid).sort(),[d.uid,stock.uid].sort())
  await denied(403,D,undefined,'GET',staff);await denied(401,D,undefined,'GET',null);await denied(404,D+'/'+d.uid,undefined,'GET',otherCookie)
  await denied(404,D+'/'+notPurchased.uid,undefined,'GET',manager)
  const legacyTables=['purchase_orders','po_lines','invoices','estimates','jobs','production_demand_events','handling_current','storage_current']
  const legacy=()=>JSON.stringify(legacyTables.map(t=>db.prepare('SELECT * FROM '+t).all().map(JSON.stringify).sort()))
  const before=legacy()
  const draft={request_id:'fixture-order-create',warehouse_id:warehouse.id,quantity_minor:3000,supplier_reference:'Synthetic supplier text'}
  await denied(403,D+'/'+d.uid,draft,'POST',staff);await denied(403,D+'/'+d.uid,draft,'POST',manager,{'Sec-Fetch-Site':'cross-site'})
  await denied(409,D+'/'+notPurchased.uid,draft)
  await denied(400,D+'/'+d.uid,{...draft,quantity_minor:1.2});await denied(400,D+'/'+d.uid,{...draft,variant_id:variant.id})
  const [a,b]=await Promise.all([req(D+'/'+d.uid,draft),req(D+'/'+d.uid,draft)])
  assert.deepEqual([a.status,b.status].sort(),[200,201]);const p=a.body.order;assert.equal(p.uid,b.body.order.uid);assert.equal(p.status,'draft')
  assert.equal(p.sku,'PROC-SKU');assert.equal(p.unit,'kg');assert.equal(p.precision,3)
  await denied(409,D+'/'+d.uid,{...draft,quantity_minor:2000})
  const draft2=(await ok(D+'/'+d.uid,{...draft,request_id:'fixture-order-create2',quantity_minor:2000})).order
  await denied(409,D+'/'+d.uid,{...draft,request_id:'fixture-order-over',quantity_minor:1})
  assert.equal((await ok(D+'/'+d.uid)).demand.unplanned_minor,0)
  assert.equal(legacy(),before)
  assert.equal(db.prepare('SELECT count(*) n FROM inventory_documents').get().n,0)
  const confirm={request_id:'fixture-order-confirm',revision:1,confirmed:true,reference:'Supplier confirmed order TEST-01'}
  const receipt={request_id:'fixture-order-receipt',revision:2,confirmed:true,reference:'Delivery note 01',quantity_minor:1000,position_revision:1}
  await denied(409,O+p.uid+'/receive',receipt)
  await denied(400,O+p.uid+'/confirm',{...confirm,confirmed:false})
  await denied(403,O+p.uid+'/confirm',confirm,'POST',staff);await denied(404,O+p.uid+'/confirm',confirm,'POST',otherCookie)
  assert.equal((await ok(O+p.uid+'/confirm',confirm)).order.status,'confirmed')
  assert.equal((await ok(O+p.uid+'/confirm',confirm)).replayed,true)
  await denied(409,O+p.uid+'/confirm',{...confirm,reference:'Different order'})
  await denied(409,O+p.uid+'/receive',receipt)
  const invOpening=(await ok('inventory/documents',{kind:'opening',request_id:'fixture-proc-opening',reason:'Verified pre-receipt baseline',lines:[{warehouse_id:warehouse.id,variant_id:variant.id,quantity_minor:1000,revision:0}]})).document
  const pos=()=>ok('inventory/position?warehouse_id='+warehouse.id+'&variant_id='+variant.id)
  await denied(409,O+p.uid+'/receive',{...receipt,quantity_minor:3001})
  await denied(409,O+p.uid+'/receive',{...receipt,position_revision:0})
  const rs=await Promise.all([req(O+p.uid+'/receive',receipt),req(O+p.uid+'/receive',receipt)])
  assert.deepEqual(rs.map(r=>r.status).sort(),[200,201]);assert.equal(rs[0].body.inventory_document_id,rs[1].body.inventory_document_id)
  assert.equal(rs[0].body.order.received_minor,1000);assert.equal(rs[0].body.order.status,'partial');assert.equal((await pos()).quantity_minor,2000)
  const needs=(await ok('inventory/replenishment?q=PROC-SKU&warehouse_id='+warehouse.id)).rows[0]
  const needsPos=needs.positions.find(p=>p.warehouse_id===warehouse.id)
  assert.deepEqual([needsPos.confirmed_inbound_minor,needsPos.draft_minor,needsPos.physical_minor,needsPos.unassigned_minor,needsPos.available_minor],[2000,2000,2000,2000,0])
  assert.equal(needs.available_minor,0)
  await denied(409,O+p.uid+'/receive',{...receipt,quantity_minor:500})
  const firstDoc=await ok('inventory/documents/'+rs[0].body.inventory_document_id);assert.equal(firstDoc.document.kind,'receipt');assert.equal(firstDoc.document.lines[0].delta_minor,1000)
  // Supplier evidence is a reviewed declaration for one immutable physical receipt.
  const event=rs[0].body.order.history.find(e=>e.inventory_document_id===rs[0].body.inventory_document_id)
  const evidencePath=O+p.uid+'/receipts/'+event.id+'/evidence'
  const exact={action:'record',expected_revision:0,request_id:'receipt-evidence-first',document_reference:'Invoice A / line 1',document_date:new Date().toISOString().slice(0,10),currency:'RUB',amount_minor:12345,reason:'Reviewed amount attributable to this receipt',verified:true}
  const beforeEvidenceStock=JSON.stringify(db.prepare('SELECT * FROM inventory_positions').all()),beforeEvidenceLegacy=legacy()
  await denied(401,evidencePath,undefined,'GET',null);await denied(403,evidencePath,undefined,'GET',staff)
  await denied(403,evidencePath,exact,'POST',staff);await denied(404,evidencePath,exact,'POST',otherCookie)
  await denied(404,O+draft2.uid+'/receipts/'+event.id+'/evidence')
  await denied(400,evidencePath,{...exact,verified:false});await denied(400,evidencePath,{...exact,currency:'ZZZ'});await denied(400,evidencePath,{...exact,document_date:'2026-02-31'});await denied(400,evidencePath,{...exact,amount_minor:12.5})
  const duplicate=await Promise.all([req(evidencePath,exact),req(evidencePath,exact)])
  assert.deepEqual(duplicate.map(x=>x.status).sort(),[200,201]);assert.equal(duplicate[0].body.evidence.amount_minor,12345)
  await denied(409,evidencePath,{...exact,request_id:'different-evidence-request'})
  await denied(409,evidencePath,{...exact,amount_minor:12346})
  const corrected=(await ok(evidencePath,{...exact,action:'correct',expected_revision:1,request_id:'receipt-evidence-correct',currency:'JPY',amount_minor:50,reason:'Correct document currency and amount'}))
  assert.equal(corrected.evidence.precision,0);assert.equal(corrected.history.length,2);assert.equal(corrected.history[1].amount_minor,12345)
  assert.equal((await ok(D+'/'+d.uid)).orders.find(o=>o.uid===p.uid).history.find(e=>e.id===event.id).evidence.currency,'JPY')
  assert.throws(()=>db.prepare('UPDATE procurement_receipt_evidence SET amount_minor=1 WHERE receipt_event_id=?').run(event.id),/immutable/)
  assert.throws(()=>db.prepare('DELETE FROM procurement_receipt_evidence WHERE receipt_event_id=?').run(event.id),/immutable/)
  assert.equal(JSON.stringify(db.prepare('SELECT * FROM inventory_positions').all()),beforeEvidenceStock);assert.equal(legacy(),beforeEvidenceLegacy)
  // Fail after canonical inventory write, inside the outer transaction.
  db.exec("CREATE TRIGGER fixture_receipt_fault BEFORE INSERT ON procurement_events WHEN NEW.reference='fixture-fault' BEGIN SELECT RAISE(ABORT,'Synthetic receipt event rollback'); END;")
  const secondReceipt={...receipt,request_id:'fixture-order-receipt2',revision:3,quantity_minor:2000,position_revision:2,reference:'Delivery note 02'}
  await denied(500,O+p.uid+'/receive',{...secondReceipt,request_id:'fixture-fault-request',reference:'fixture-fault'})
  assert.equal((await pos()).quantity_minor,2000);assert.equal(db.prepare('SELECT count(*) n FROM inventory_documents').get().n,2)
  db.exec('DROP TRIGGER fixture_receipt_fault')
  const complete=await ok(O+p.uid+'/receive',secondReceipt);assert.equal(complete.order.status,'received');assert.equal(complete.order.remaining_minor,0);assert.equal((await pos()).quantity_minor,4000)
  const event2=complete.order.history.find(e=>e.inventory_document_id===complete.inventory_document_id)
  const ep2=O+p.uid+'/receipts/'+event2.id+'/evidence'
  const secondEvidence={...exact,request_id:'receipt-evidence-second',currency:'CHF',amount_minor:22200,document_reference:'Invoice B / exact receipt'}
  assert.equal((await ok(ep2,secondEvidence)).evidence.amount_minor,22200)
  const reverse=await ok('inventory/documents/'+complete.inventory_document_id+'/reverse',{request_id:'fixture-order-reverse',reason:'Verified incorrect receipt',lines:[{warehouse_id:warehouse.id,variant_id:variant.id,revision:3}]})
  const detail=await ok(D+'/'+d.uid),updated=detail.orders.find(x=>x.uid===p.uid)
  assert.equal(updated.received_minor,1000);assert.equal(updated.remaining_minor,2000);assert.equal(updated.status,'partial')
  assert.equal(updated.history.find(e=>e.inventory_document_id===complete.inventory_document_id).reversed_by,reverse.document.id)
  const reversedEvidence=await ok(ep2);assert.equal(reversedEvidence.receipt.reversed_by,reverse.document.id);assert.equal(reversedEvidence.can_record,false)
  assert.equal(reversedEvidence.evidence.amount_minor,22200)
  await denied(409,ep2,{...secondEvidence,request_id:'receipt-evidence-reversed',expected_revision:1,action:'correct'})
  const voided=await ok(ep2,{action:'void',expected_revision:1,verified:true,reason:'Inventory receipt reversed',request_id:'receipt-evidence-void'})
  assert.equal(voided.evidence.action,'void');assert.equal(voided.evidence.amount_minor,null);assert.equal(voided.history[1].amount_minor,22200)
  assert.equal((await ok(evidencePath)).evidence.amount_minor,50)
  await server.stop();await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
  const retry=await ok(ep2,secondEvidence);assert.equal(retry.replayed,true);assert.equal(retry.evidence.action,'void')
  assert.equal((await ok(evidencePath)).history.length,2)


  assert.equal(detail.demand.unplanned_minor,0)
  assert.equal((await pos()).quantity_minor,2000)
  const cancel={request_id:'fixture-proc-cancel',revision:4,received_minor:1000,reference:'Cancel unreceived balance only',confirmed:true}
  await denied(409,O+p.uid+'/cancel',{...cancel,received_minor:3000})
  assert.equal((await ok(O+p.uid+'/cancel',cancel)).order.status,'cancelled')
  assert.equal((await ok(O+p.uid+'/cancel',cancel)).replayed,true)
  assert.equal((await ok(D+'/'+d.uid)).demand.unplanned_minor,2000)
  const replacement=(await ok(D+'/'+d.uid,{...draft,request_id:'fixture-proc-replacement',quantity_minor:2000})).order
  await ok(O+replacement.uid+'/confirm',{...confirm,request_id:'fixture-proc-confirm-repl'})
  const stockOrder=(await ok(D+'/'+stock.uid,{...draft,request_id:'fixture-proc-stock-order',quantity_minor:1000})).order
  await ok(O+stockOrder.uid+'/confirm',{...confirm,request_id:'fixture-proc-stock-confirm'})
  assert.equal((await ok(O+stockOrder.uid+'/receive',{...receipt,request_id:'fixture-proc-stock-receipt',position_revision:4})).order.status,'received')
  assert.equal((await pos()).quantity_minor,3000)
  assert.equal(legacy(),before,'no legacy orders, accounting, production or allocations changed')
  await ok('production-demands/'+d.uid+'/cancel',{request_id:'fixture-proc-cancel-demand',revision:1,reason:'Demand no longer needed'})
  await denied(409,O+replacement.uid+'/receive',{...receipt,request_id:'fixture-inactive-receipt',position_revision:5})
  await denied(409,D+'/'+d.uid,{...draft,request_id:'fixture-inactive-draft',quantity_minor:1})
  assert.equal((await ok(D+'/'+d.uid)).demand.can_create,false)
  await ok(O+replacement.uid+'/cancel',{...cancel,revision:2,received_minor:0,request_id:'fixture-replace-cancel'})
  assert.equal((await ok(D+'/'+d.uid)).orders.find(x=>x.uid===replacement.uid).status,'cancelled')
  assert.throws(()=>db.prepare('UPDATE procurement_orders SET quantity_minor=1 WHERE uid=?').run(p.uid),/immutable/)
  assert.throws(()=>db.prepare('DELETE FROM procurement_events WHERE order_uid=?').run(p.uid),/immutable/)
  assert.equal(db.prepare('SELECT count(*) n FROM procurement_events WHERE inventory_document_id IS NOT NULL').get().n,3)
  assert.equal(db.prepare("SELECT count(*) n FROM inventory_documents WHERE kind='receipt'").get().n,3)
 }finally{db?.close();control?.close();await server.close();rmSync(temp,{recursive:true,force:true})}
})
