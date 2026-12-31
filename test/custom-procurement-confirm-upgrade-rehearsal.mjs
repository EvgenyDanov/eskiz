/** Реальное обновление/откат на временной демо-БД.
 * node test/custom-procurement-confirm-upgrade-rehearsal.mjs <локальная предыдущая ревизия>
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
const temp=mkdtempSync(join(tmpdir(),'eskiz-procurement-confirm-rollback-')),candidate=join(temp,'candidate'),oldDemo=join(temp,'old')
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



 const pass='Synthetic-Procurement-Confirmation-Rollback-59'
 const tableExists=()=>db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='procurement_custom_confirmation_proofs'").get()
 const read={id:'procurement.requests.read',scope:'all'},confirm={id:'procurement.requests.confirm',scope:'all'}
 const base='/api/custom-workspace/procurement',legacy='/api/procurement/demands',orders='/api/procurement/orders/'
 await start(oldDemo)
 const owner=await login(email,password)
 const makeRole=async(name,grants)=>(await request(201,'POST','/api/custom-access/roles',{name,grants},owner)).data.role
 const account=async(name,role)=>{
  const email=name+'@example.test',a=(await request(201,'POST','/api/custom-access/accounts',{name,email,password:pass,role_id:role.id,department_codes:[]},owner)).data.account
  return {...a,cookie:await login(email,pass)}
 }
 const reader=await account('rollback-confirm-reader',await makeRole('Старое чтение закупок',[read]))
 const buyer=(await request(200,'POST','/api/contacts',{name:'SECRET_CUSTOMER'},owner)).data
 const supplier=(await request(200,'POST','/api/contacts',{name:'Поставщик повтора',email:'SECRET_SUPPLIER@example.test'},owner)).data
 const item=(await request(201,'POST','/api/inventory/items',{article:'CONF-RB',name:'Synthetic fabric',kind:'raw_material',unit:'kg',precision:3,supply_mode:'mixed'},owner)).data.item
 const v=(await request(201,'POST','/api/inventory/items/'+item.id+'/variants',{sku:'CONF-RB-V',parameters:{}},owner)).data.variant
 const wh=(await request(201,'POST','/api/inventory/warehouses',{code:'CONF-RB',name:'Склад'},owner)).data.warehouse
 const job=(await request(200,'POST','/api/jobs',{contact_id:buyer.id,title:'Synthetic order'},owner)).data
 const d=(await request(201,'POST','/api/production-demands/job/'+job.id,{variant_id:v.id,quantity_minor:5000,source:'purchased',purpose:'Synthetic demand',request_id:randomUUID()},owner)).data.demand
 const choice=(await request(200,'GET','/api/procurement/suppliers?q='+encodeURIComponent(supplier.name),undefined,owner)).data.rows.find(r=>r.contact_id===supplier.id)
 const draft=async()=>(await request(201,'POST',legacy+'/'+d.uid,{request_id:randomUUID(),warehouse_id:wh.id,quantity_minor:1000,supplier:{contact_id:choice.contact_id,selection_sha256:choice.selection_sha256,confirmed:true}},owner)).data.order
 const p1=await draft(),p2=await draft(),p3=await draft()
 const path=p=>base+'/demands/'+d.uid+'/orders/'+p.uid+'/confirm'
 assert(!tableExists());await request(200,'GET',base+'/demands/'+d.uid,undefined,reader.cookie)
 await request(403,'GET',path(p1),undefined,reader.cookie)
 const protectedTables=['inventory_positions','inventory_documents','inventory_movements','production_demands','production_demand_events','picking_tasks','production_tasks','production_execution_plans','jobs','estimates','invoices','payments','contacts','purchase_orders','po_lines','email_log','messages','webhook_deliveries','procurement_receipt_evidence','procurement_orders','procurement_counterparties']
 const take=tables=>Object.fromEntries(tables.map(t=>[t,db.prepare('SELECT * FROM '+t).all()]))
 const protectedBefore=take(protectedTables)
 await server.stop();await start(candidate)
 await request(200,'GET',base+'/demands/'+d.uid,undefined,reader.cookie);assert(tableExists())
 const actor=await account('rollback-procurement-confirm',await makeRole('Подтверждение уже размещённого',[read,confirm]))
 const review=async p=>(await request(200,'GET',path(p),undefined,actor.cookie)).data
 const form=r=>({request_id:randomUUID(),basis:r.basis,revision:r.revision,warehouse_revision:r.warehouse_revision,quantity_minor:r.order.quantity_minor,external_order_reference:'SECRET_EXTERNAL_REFERENCE',external_order_already_placed:true})
 const body=form(await review(p1)),result=(await request(201,'POST',path(p1),body,actor.cookie)).data
 assert.equal(result.order.status,'confirmed')
 const stale2=form(await review(p2)),stale3=form(await review(p3))
 const linkTables=['procurement_events','procurement_custom_confirmation_proofs']
 const beforeRollback=take(linkTables)
 assert.deepEqual(take(protectedTables),protectedBefore)
 await server.stop();await start(oldDemo)
 await request(403,'GET',path(p1),undefined,actor.cookie);await request(403,'POST',path(p2),stale2,actor.cookie)
 await request(403,'POST',orders+p2.uid+'/confirm',{},actor.cookie)
 await request(200,'GET',base+'/demands/'+d.uid,undefined,reader.cookie)
 const oldView=(await request(200,'GET',legacy+'/'+d.uid,undefined,owner)).data
 assert.equal(oldView.orders.find(x=>x.uid===p1.uid).status,'confirmed')
 assert.deepEqual(take(linkTables),beforeRollback)
 // Previous authorized executable can receive into the canonical confirmed
 // purchase; this explicitly changes inventory only due to the actual receipt.
 await request(201,'POST','/api/inventory/documents',{kind:'opening',reason:'Verified opening',request_id:randomUUID(),lines:[{warehouse_id:wh.id,variant_id:v.id,quantity_minor:100,revision:0}]},owner)
 await request(201,'POST',orders+p1.uid+'/receive',{request_id:randomUUID(),revision:2,quantity_minor:500,position_revision:1,reference:'Ordinary partial receipt',confirmed:true},owner)
 await request(201,'POST',orders+p2.uid+'/confirm',{request_id:randomUUID(),revision:1,reference:'Ordinary prior confirmation',confirmed:true},owner)
 const afterRollback=take(linkTables),businessAfter=take(protectedTables)
 assert.deepEqual(afterRollback.procurement_custom_confirmation_proofs,beforeRollback.procurement_custom_confirmation_proofs)
 await server.stop();await start(candidate)
 const replay=(await request(200,'POST',path(p1),body,actor.cookie)).data
 assert(replay.replayed);assert.equal(replay.order.uid,p1.uid);assert.equal(replay.order.status,'partial');assert.equal(replay.order.received_minor,500)
 assert(!JSON.stringify(replay).includes('SECRET'))
 assert.deepEqual(take(linkTables),afterRollback)
 await request(409,'POST',path(p2),stale2,actor.cookie)
 await request(409,'POST',path(p3),stale3,actor.cookie)
 await request(409,'POST',path(p1),{...body,external_order_reference:'Different reference'},actor.cookie)
 const fresh=(await request(201,'POST',path(p3),form(await review(p3)),actor.cookie)).data
 assert.equal(fresh.order.status,'confirmed')
 assert.deepEqual(take(protectedTables),businessAfter)
 assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])
 console.log('PASS actual old→new→old→new: custom confirmation denied on prior binary, ordinary authorized receipt and confirmation work; stable proof retained, exact replay returns partial without duplicate or extra movement, stale review denied, fresh confirmation works.')
}finally{await server.close();db?.close();rmSync(temp,{recursive:true,force:true})}
