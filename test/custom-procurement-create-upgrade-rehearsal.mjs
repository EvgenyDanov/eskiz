/** Реальное обновление/откат на временной демо-БД.
 * node test/custom-procurement-create-upgrade-rehearsal.mjs <локальная предыдущая ревизия>
 * Рабочие данные и сеть внешних сервисов не затрагиваются.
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
const temp=mkdtempSync(join(tmpdir(),'eskiz-procurement-draft-rollback-')),candidate=join(temp,'candidate'),oldDemo=join(temp,'old')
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
  const r=await fetch(server.base+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)});const raw=await r.text();let data;try{data=JSON.parse(raw)}catch{data=raw}
  assert.ok([status].flat().includes(r.status),method+' '+path+' '+r.status+' '+raw.slice(0,200));return {status:r.status,data,headers:r.headers}
 }
 const login=async(email,password)=>(await request(200,'POST','/api/auth/login',{email,password})).headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
 const email=readDemoEmail(oldDemo),password=readFileSync(join(oldDemo,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)[1].trim()


 const pass='Synthetic-Procurement-Draft-Rollback-59'
 const tableExists=()=>db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='procurement_custom_draft_proofs'").get()
 const read={id:'procurement.requests.read',scope:'all'},create={id:'procurement.requests.create',scope:'all'}
 const base='/api/custom-workspace/procurement',legacy='/api/procurement/demands',orders='/api/procurement/orders/'
 await start(oldDemo)
 const owner=await login(email,password)
 const makeRole=async(name,grants)=>(await request(201,'POST','/api/custom-access/roles',{name,grants},owner)).data.role
 const account=async(name,role)=>{
  const email=name+'@example.test',a=(await request(201,'POST','/api/custom-access/accounts',{name,email,password:pass,role_id:role.id,department_codes:[]},owner)).data.account
  return {...a,cookie:await login(email,pass)}
 }
 const reader=await account('rollback-procurement-reader',await makeRole('Старое чтение закупок',[read]))
 const buyer=(await request(200,'POST','/api/contacts',{name:'SECRET_CUSTOMER'},owner)).data
 const supplier=(await request(200,'POST','/api/contacts',{name:'Поставщик повтора',email:'SECRET_SUPPLIER@example.test'},owner)).data
 const item=(await request(201,'POST','/api/inventory/items',{article:'DRAFT-RB',name:'Synthetic fabric',kind:'raw_material',unit:'kg',precision:3,supply_mode:'mixed'},owner)).data.item
 const v=(await request(201,'POST','/api/inventory/items/'+item.id+'/variants',{sku:'DRAFT-RB-V',parameters:{}},owner)).data.variant
 const wh=(await request(201,'POST','/api/inventory/warehouses',{code:'DRAFT-RB',name:'Склад'},owner)).data.warehouse
 const job=(await request(200,'POST','/api/jobs',{contact_id:buyer.id,title:'Synthetic order'},owner)).data
 const d=(await request(201,'POST','/api/production-demands/job/'+job.id,{variant_id:v.id,quantity_minor:5000,source:'purchased',purpose:'Synthetic demand',request_id:randomUUID()},owner)).data.demand
 const seedDemand=(await request(201,'POST','/api/production-demands/stock',{variant_id:v.id,quantity_minor:1000,source:'purchased',purpose:'Synthetic supplier seed',request_id:randomUUID()},owner)).data.demand
 const selectedSupplier=(await request(200,'GET','/api/procurement/suppliers?q='+encodeURIComponent(supplier.name),undefined,owner)).data.rows.find(r=>r.contact_id===supplier.id)
 const seed=(await request(201,'POST',legacy+'/'+seedDemand.uid,{request_id:randomUUID(),warehouse_id:wh.id,quantity_minor:1000,supplier:{contact_id:selectedSupplier.contact_id,selection_sha256:selectedSupplier.selection_sha256,confirmed:true}},owner)).data.order
 const path=base+'/demands/'+d.uid+'/draft'
 assert(!tableExists());await request(200,'GET',base+'/demands/'+d.uid,undefined,reader.cookie)
 await request(403,'GET',path,undefined,reader.cookie)
 const protectedTables=['inventory_positions','inventory_documents','inventory_movements','production_demands','production_demand_events','picking_tasks','production_tasks','production_execution_plans','jobs','estimates','invoices','payments','contacts','purchase_orders','po_lines','email_log','messages','webhook_deliveries','procurement_receipt_evidence']
 const take=tables=>Object.fromEntries(tables.map(t=>[t,db.prepare('SELECT * FROM '+t).all()]))
 const protectedBefore=take(protectedTables)
 await server.stop();await start(candidate)

 await request(200,'GET',base+'/demands/'+d.uid,undefined,reader.cookie);assert(tableExists())
 const actor=await account('rollback-procurement-draft',await makeRole('Создание черновиков',[read,create]))
 const review=(await request(200,'GET',path,undefined,actor.cookie)).data
 const selected=(await request(200,'GET',base+'/draft-suppliers',undefined,actor.cookie)).data.rows.find(r=>r.supplier_key===seed.uid)
 assert(selected)
 const warehouse=(await request(200,'GET',base+'/draft-warehouses',undefined,actor.cookie)).data.rows.find(r=>r.id===wh.id)
 const body={request_id:randomUUID(),basis:review.basis,warehouse_id:warehouse.id,warehouse_revision:warehouse.revision,supplier:{supplier_key:selected.supplier_key,selection_sha256:selected.selection_sha256,confirmed:true},quantity_minor:1000,draft_confirmed:true}
 const created=(await request(201,'POST',path,body,actor.cookie)).data.order
 assert.equal(created.status,'draft')
 const linkedTables=['procurement_orders','procurement_events','procurement_counterparties','procurement_custom_draft_proofs']
 const beforeRollback=take(linkedTables)
 assert.deepEqual(take(protectedTables),protectedBefore)
 await server.stop();await start(oldDemo)
 await request(403,'GET',path,undefined,actor.cookie);await request(403,'POST',path,body,actor.cookie)
 await request(403,'POST',legacy+'/'+d.uid,{},actor.cookie)
 await request(200,'GET',base+'/demands/'+d.uid,undefined,reader.cookie)
 const oldView=(await request(200,'GET',legacy+'/'+d.uid,undefined,owner)).data
 assert.equal(oldView.orders[0].uid,created.uid);assert.equal(oldView.orders[0].status,'draft')
 assert.deepEqual(take(linkedTables),beforeRollback)
 await request(201,'POST',orders+created.uid+'/confirm',{request_id:randomUUID(),revision:1,reference:'Normal prior owner confirmation',confirmed:true},owner)
 const legacyDraft=(await request(201,'POST',legacy+'/'+d.uid,{request_id:randomUUID(),warehouse_id:wh.id,quantity_minor:1000,supplier_reference:'Ordinary prior draft'},owner)).data.order
 const afterRollback=take(linkedTables)
 assert.deepEqual(afterRollback.procurement_custom_draft_proofs,beforeRollback.procurement_custom_draft_proofs)
 assert.deepEqual(take(protectedTables),protectedBefore)
 await server.stop();await start(candidate)
 const replay=(await request(200,'POST',path,body,actor.cookie)).data
 assert(replay.replayed);assert.equal(replay.order.uid,created.uid);assert.equal(replay.order.status,'confirmed')
 assert.equal(replay.summary.demand.planned_minor,2000)
 assert(replay.summary.orders.some(o=>o.uid===legacyDraft.uid))
 assert.deepEqual(take(linkedTables),afterRollback)
 await request(409,'POST',path,{...body,request_id:randomUUID()},actor.cookie)
 await request(409,'POST',path,{...body,quantity_minor:500},actor.cookie)
 const current=(await request(200,'GET',path,undefined,actor.cookie)).data
 const freshChoice=(await request(200,'GET',base+'/draft-suppliers',undefined,actor.cookie)).data.rows[0]
 const fresh=(await request(201,'POST',path,{...body,request_id:randomUUID(),basis:current.basis,supplier:{supplier_key:freshChoice.supplier_key,selection_sha256:freshChoice.selection_sha256,confirmed:true}},actor.cookie)).data.order
 assert.equal(fresh.status,'draft');assert.notEqual(fresh.uid,created.uid)
 assert.deepEqual(take(protectedTables),protectedBefore)
 assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])
 console.log('PASS actual old→new→old→new: custom draft route unavailable on old binary; canonical prior owner confirmation and another draft work; immutable proof survives; exact replay returns confirmed current purchase without duplicate; stale basis denied, fresh draft works, no physical/finance/order writes.')
}finally{await server.close();db?.close();rmSync(temp,{recursive:true,force:true})}
