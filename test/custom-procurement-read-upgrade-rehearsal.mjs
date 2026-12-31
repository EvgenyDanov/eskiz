/** Реальное обновление/откат на временной демо-БД.
 * node test/custom-procurement-read-upgrade-rehearsal.mjs <локальная предыдущая ревизия>
 * Только синтетическая организация, без рабочих данных и внешних подключений.
 */
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtempSync,readFileSync,readdirSync,rmSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {spawnSync} from 'node:child_process'
import {DatabaseSync} from 'node:sqlite'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {readDemoEmail} from './helpers/demo-credentials.mjs'

const old=resolve(process.argv[2]||'.');assert.notEqual(old,process.cwd())
const temp=mkdtempSync(join(tmpdir(),'eskiz-procurement-read-rollback-')),candidate=join(temp,'candidate'),oldDemo=join(temp,'previous')
const server=await createHttpTestServer();let db
try{
 for(const [cwd,dest] of [[process.cwd(),candidate],[old,oldDemo]]){
  const r=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd,encoding:'utf8',timeout:120000});assert.equal(r.status,0,r.stderr)
 }
 const env=JSON.parse(readFileSync(join(oldDemo,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000';env.ESKIZ_CUSTOM_ACCESS_PILOT='1'
 const slug=readdirSync(join(oldDemo,'data/tenants'))[0]
 db=new DatabaseSync(join(oldDemo,'data/tenants',slug,'eskiz.db'));db.exec('PRAGMA busy_timeout=5000;PRAGMA foreign_keys=ON')
 const start=dir=>server.start({cwd:dir,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
 const request=async(status,method,path,body,cookie='')=>{
  const r=await fetch(server.base+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)})
  assert.ok([status].flat().includes(r.status),method+' '+path+' '+r.status)
  const raw=await r.text();let data;try{data=JSON.parse(raw)}catch{data=raw}
  return {data,headers:r.headers}
 }
 const login=async(email,password)=>(await request(200,'POST','/api/auth/login',{email,password})).headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
 const email=readDemoEmail(oldDemo),password=readFileSync(join(oldDemo,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)[1].trim()
 const base='/api/custom-workspace/procurement/demands',legacy='/api/procurement/demands',orders='/api/procurement/orders/'
 await start(oldDemo)
 const owner=await login(email,password)
 const post=async(path,body,status=201)=>(await request(status,'POST',path,body,owner)).data
 const item=(await post('/api/inventory/items',{article:'PROC-ROLLBACK',name:'Тестовая ткань',kind:'raw_material',unit:'kg',precision:3,supply_mode:'mixed'})).item
 const v=(await post('/api/inventory/items/'+item.id+'/variants',{sku:'PROC-ROLLBACK-SKU',parameters:{}})).variant
 const w=(await post('/api/inventory/warehouses',{code:'PROC-ROLLBACK',name:'Тестовый склад'})).warehouse
 const buyer=await post('/api/contacts',{name:'SECRET_CUSTOMER_NAME',email:'SECRET_BUYER@example.test'},200)
 const job=await post('/api/jobs',{contact_id:buyer.id,title:'SECRET_ORDER_TITLE',notes:'SECRET_ORDER_NOTES'},200)
 const d=(await post('/api/production-demands/job/'+job.id,{variant_id:v.id,quantity_minor:5000,source:'purchased',purpose:'SECRET_PURPOSE',request_id:randomUUID()})).demand
 const supplier=await post('/api/contacts',{name:'Поставщик ткани',company:'SECRET_COMPANY',email:'SECRET_SUPPLIER@example.test',phone:'+12345678',notes:'SECRET_SUPPLIER_NOTE'},200)
 const selected=(await request(200,'GET','/api/procurement/suppliers?q='+encodeURIComponent('Поставщик ткани'),undefined,owner)).data.rows.find(r=>r.contact_id===supplier.id)
 assert(selected)
 const order=(await post(legacy+'/'+d.uid,{request_id:randomUUID(),warehouse_id:w.id,quantity_minor:3000,supplier:{contact_id:selected.contact_id,selection_sha256:selected.selection_sha256,confirmed:true}})).order
 const draft=(await post(legacy+'/'+d.uid,{request_id:randomUUID(),warehouse_id:w.id,quantity_minor:2000,supplier_reference:'SECRET_LEGACY_SUPPLIER'})).order
 await post(orders+order.uid+'/confirm',{request_id:randomUUID(),revision:order.revision,reference:'SECRET_CONFIRMATION',confirmed:true})
 await post('/api/inventory/documents',{kind:'opening',reason:'SECRET_OPENING',request_id:randomUUID(),lines:[{warehouse_id:w.id,variant_id:v.id,quantity_minor:1000,revision:0}]})
 const receive=(revision,quantity_minor,position_revision)=>({request_id:randomUUID(),revision,quantity_minor,position_revision,reference:'SECRET_RECEIPT_REFERENCE',confirmed:true})
 const first=await post(orders+order.uid+'/receive',receive(2,1000,1));assert.equal(first.order.status,'partial');assert.equal(first.order.received_minor,1000)
 const firstEvent=first.order.history.find(e=>e.inventory_document_id===first.inventory_document_id);assert(firstEvent)
 await post(orders+order.uid+'/receipts/'+firstEvent.id+'/evidence',{action:'record',expected_revision:0,request_id:randomUUID(),document_reference:'SECRET_INVOICE_REFERENCE',document_date:new Date().toISOString().slice(0,10),currency:'RUB',amount_minor:987654,reason:'SECRET_RECEIPT_COST',verified:true})
 const stableTables=['jobs','estimates','invoices','payments','purchase_orders','po_lines','contacts','production_demands','production_demand_events','procurement_counterparties','procurement_receipt_evidence','handling_current','storage_current']
 const businessTables=[...stableTables,'procurement_orders','procurement_events','inventory_documents','inventory_movements','inventory_positions']
 const take=tables=>Object.fromEntries(tables.map(t=>[t,db.prepare('SELECT * FROM '+t).all()]))
 const initial=take(businessTables),stable=take(stableTables)
 await server.stop();await start(candidate)
 assert.deepEqual(take(businessTables),initial)
 const accessRole=(await post('/api/custom-access/roles',{name:'Просмотр закупок',grants:[{id:'procurement.requests.read',scope:'all'}]})).role
 const pass='Synthetic-Procurement-Rollback-59'
 const account=(await post('/api/custom-access/accounts',{name:'Закупщик',email:'procurement-reader@example.test',password:pass,role_id:accessRole.id,department_codes:[]})).account
 const reader=await login(account.email,pass)
 const path=base+'/'+d.uid,receiptsPath=path+'/orders/'+order.uid+'/receipts'
 const read=async()=>{
  const result={
   list:(await request(200,'GET',base+'?q=PROC-ROLLBACK-SKU',undefined,reader)).data,
   detail:(await request(200,'GET',path,undefined,reader)).data,
   receipts:(await request(200,'GET',receiptsPath,undefined,reader)).data,
  }
  assert(!/SECRET|987654|reference|evidence|actor_id|client_name|customer_name|contact_id|document_id|currency|price|amount_minor/.test(JSON.stringify(result)))
  return result
 }
 const partial=await read(),pOrder=partial.detail.orders.find(p=>p.uid===order.uid),pDraft=partial.detail.orders.find(p=>p.uid===draft.uid)
 assert.deepEqual(partial.list.rows.map(r=>r.uid),[d.uid]);assert.deepEqual(partial.list.rows[0],partial.detail.demand)
 assert.deepEqual([partial.detail.demand.quantity_minor,partial.detail.demand.planned_minor,partial.detail.demand.received_minor,partial.detail.demand.awaiting_minor,partial.detail.demand.draft_minor,partial.detail.demand.unplanned_minor],[5000,5000,1000,2000,2000,0])
 assert.equal(partial.detail.demand.unit,'kg');assert.equal(partial.detail.demand.precision,3)
 assert.deepEqual([pOrder.status,pOrder.received_minor,pOrder.remaining_minor,pOrder.supplier_name,pOrder.receipt_count],['partial',1000,2000,'Поставщик ткани',1]);assert.equal(pDraft.supplier_name,null)
 assert.deepEqual(partial.receipts.rows.map(r=>[r.quantity_minor,r.status]),[[1000,'received']]);assert.deepEqual(take(businessTables),initial,'Чтение закупок не меняет рабочие данные')
 await server.stop();await start(oldDemo)
 await request(403,'GET',path,undefined,reader)
 assert.deepEqual(take(businessTables),initial,'Откат старой версии не меняет данные')
 const second=await post(orders+order.uid+'/receive',receive(first.order.revision,2000,2));assert.equal(second.order.status,'received');assert.equal(second.order.received_minor,3000)
 await post('/api/inventory/documents/'+second.inventory_document_id+'/reverse',{request_id:randomUUID(),reason:'SECRET_REVERSE_NOTE',lines:[{warehouse_id:w.id,variant_id:v.id,revision:3}]})
 const legacyPartial=(await request(200,'GET',legacy+'/'+d.uid,undefined,owner)).data.orders.find(p=>p.uid===order.uid)
 assert.equal(legacyPartial.status,'partial');assert.equal(legacyPartial.received_minor,1000)
 const cancelled=await post(orders+order.uid+'/cancel',{request_id:randomUUID(),revision:legacyPartial.revision,received_minor:1000,reference:'SECRET_CANCELLATION',confirmed:true})
 assert.equal(cancelled.order.status,'cancelled');assert.equal(cancelled.order.received_minor,1000)
 const actual=take(businessTables);assert.deepEqual(take(stableTables),stable)
 assert.equal(db.prepare('SELECT quantity_minor FROM inventory_positions WHERE warehouse_id=? AND variant_id=?').get(w.id,v.id).quantity_minor,2000)
 await server.stop();await start(candidate)
 assert.deepEqual(take(businessTables),actual,'Повторное обновление сохраняет фактические поступления')
 const current=await read(),pCurrent=current.detail.orders.find(p=>p.uid===order.uid)
 assert.deepEqual(current.list.rows[0],current.detail.demand)
 assert.deepEqual([current.detail.demand.planned_minor,current.detail.demand.received_minor,current.detail.demand.awaiting_minor,current.detail.demand.draft_minor,current.detail.demand.unplanned_minor],[3000,1000,0,2000,2000])
 assert.deepEqual([pCurrent.status,pCurrent.received_minor,pCurrent.remaining_minor,pCurrent.cancelled_minor,pCurrent.supplier_name,pCurrent.receipt_count],['cancelled',1000,0,2000,'Поставщик ткани',2])
 assert.equal(current.receipts.total,2);assert.deepEqual(current.receipts.rows.map(r=>[r.quantity_minor,r.status]),[[2000,'reversed'],[1000,'received']])
 assert.deepEqual(await read(),current);assert.deepEqual(take(businessTables),actual,'Повторное чтение не изменяет связанный складской и финансовый учёт')
 assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])
 console.log('PASS actual old→new→old→new: existing partial procurement receipt, scoped read without private data/writes, old legacy receive/reversal/cancel, re-upgraded net quantities and receipt history preserved')
}finally{await server.close();db?.close();rmSync(temp,{recursive:true,force:true})}
