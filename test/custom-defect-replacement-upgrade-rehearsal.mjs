/** Реальное обновление/откат на временной демо-БД.
 * node test/custom-defect-replacement-upgrade-rehearsal.mjs <локальная предыдущая ревизия>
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
const temp=mkdtempSync(join(tmpdir(),'eskiz-replacement-rollback-')),candidate=join(temp,'candidate'),oldDemo=join(temp,'old')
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
 const pass='Synthetic-Replacement-Rollback-59'
 const tableExists=()=>db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='quarantine_custom_replacement_proofs'").get()
 const base='/api/custom-workspace/defects/reports',legacy='/api/quarantine/reports'
 await start(oldDemo)
 const owner=await login(email,password)
 const makeRole=async(name,grants)=>(await request(201,'POST','/api/custom-access/roles',{name,grants},owner)).data.role
 const account=async(name,role)=>{
  const email=name+'@example.test',a=(await request(201,'POST','/api/custom-access/accounts',{name,email,password:pass,role_id:role.id,department_codes:[]},owner)).data.account
  return {...a,cookie:await login(email,pass)}
 }
 const reader=await account('rollback-replacement-reader',await makeRole('Предыдущее право',[{id:'warehouse.defects.read',scope:'all'}]))
 const item=(await request(201,'POST','/api/inventory/items',{article:'REPL-ROLLBACK',name:'Synthetic shirt',kind:'product',unit:'piece',precision:0,supply_mode:'mixed'},owner)).data.item
 const v=(await request(201,'POST','/api/inventory/items/'+item.id+'/variants',{sku:'REPL-ROLLBACK-M',parameters:{size:'M'}},owner)).data.variant
 const w=(await request(201,'POST','/api/inventory/warehouses',{code:'REPL-ROLLBACK',name:'Склад'},owner)).data.warehouse
 await request(201,'POST','/api/inventory/documents',{kind:'opening',reason:'Synthetic',request_id:randomUUID(),lines:[{warehouse_id:w.id,variant_id:v.id,quantity_minor:30,revision:0}]},owner)
 const buyer=(await request(200,'POST','/api/contacts',{name:'Synthetic customer',phone:'+12345678'},owner)).data
 const makeReport=async()=>{
  const job=(await request(200,'POST','/api/jobs',{contact_id:buyer.id,title:'Synthetic order'},owner)).data
  const d=(await request(201,'POST','/api/production-demands/job/'+job.id,{request_id:randomUUID(),variant_id:v.id,quantity_minor:10,source:'from_stock',purpose:'Synthetic demand'},owner)).data.demand
  const unit=(await request(201,'POST','/api/handling-commands',{request_id:randomUUID(),kind:'create',reason:'Synthetic',demand_uid:d.uid,warehouse_id:w.id},owner)).data.units[0]
  const packed=(await request(201,'POST','/api/handling-commands',{request_id:randomUUID(),kind:'pack',reason:'Synthetic',unit_id:unit.id,revision:1,quantity_minor:8},owner)).data.units[0]
  const r=(await request(201,'POST',legacy,{request_id:randomUUID(),warehouse_id:w.id,variant_id:v.id,quantity_minor:4,reason:'Synthetic defect',demand_uid:d.uid},owner)).data.report
  const confirmed=(await request(201,'POST',legacy+'/'+r.uid+'/commands',{kind:'accept',request_id:randomUUID(),revision:r.revision,reason:'Physical acceptance',source_kind:'handling',source_uid:packed.id,source_revision:packed.revision,custody_revision:0},owner)).data.report
  return {r:confirmed,d,job}
 }
 const first=await makeReport(),second=await makeReport()
 assert(!tableExists());await request(200,'GET',base+'/'+first.r.uid,undefined,reader.cookie)
 const protectedTables=['inventory_positions','inventory_documents','inventory_movements','handling_events','handling_commands','handling_units','jobs','estimates','invoices','payments','sales_order_responsibility','order_code_identities','contacts','activities','email_log','messages','webhook_deliveries','purchase_orders','procurement_orders','production_execution_plans','picking_tasks']
 const linkageTables=['production_demands','production_demand_events','quarantine_replacements','quarantine_custom_replacement_proofs']
 const take=tables=>Object.fromEntries(tables.map(t=>[t,db.prepare('SELECT * FROM '+t).all()]))
 const protectedBefore=take(protectedTables)
 const originalRows=db.prepare('SELECT * FROM production_demands WHERE id IN (?,?) ORDER BY id').all(first.d.id,second.d.id)
 await server.stop();await start(candidate)
 await request(200,'GET',base+'/'+first.r.uid,undefined,reader.cookie);assert(tableExists())
 const actor=await account('rollback-replacement-requester',await makeRole('Запрос замены',[{id:'warehouse.defects.read',scope:'all'},{id:'warehouse.defects.replacement.request',scope:'all'}]))
 const path=o=>base+'/'+o.r.uid+'/replacements'
 const review=async o=>(await request(200,'GET',path(o),undefined,actor.cookie)).data
 const submit=(s,quantity_minor=1,source='from_stock')=>({request_id:randomUUID(),report_revision:s.report_revision,original_demand_uid:s.original_demand_uid,basis:s.basis,quantity_minor,source,reason:'Physical defect replacement',confirmed:true})
 const initial=await review(first),originalSecond=await review(second)
 assert.equal(initial.available_minor,4)
 const input=submit(initial,1,'from_stock')
 const created=(await request(201,'POST',path(first),input,actor.cookie)).data.replacement
 const beforeRollback=take(linkageTables)
 assert.deepEqual(take(protectedTables),protectedBefore)
 await server.stop();await start(oldDemo)
 // Unknown custom grant does not acquire legacy manager rank. Existing role
 // with only supported read grant remains usable.
 await request(403,'GET',path(first),undefined,actor.cookie)
 await request(403,'POST',path(second),submit(originalSecond),actor.cookie)
 await request(403,'POST',legacy+'/'+first.r.uid+'/replacements',{request_id:randomUUID(),quantity_minor:1,source:'from_stock',reason:'Forbidden'},actor.cookie)
 await request(200,'GET',base+'/'+first.r.uid,undefined,reader.cookie)
 const oldView=(await request(200,'GET',legacy+'/'+first.r.uid+'/replacements',undefined,owner)).data
 assert.equal(oldView.rows[0].uid,created.uid);assert.equal(oldView.available_minor,3)
 assert.deepEqual(take(linkageTables),beforeRollback)
 // Previous program still respects canonical link limits and can explicitly
 // create another demand without changing existing linked rows or stock.
 const legacyChild=(await request(201,'POST',legacy+'/'+first.r.uid+'/replacements',{request_id:randomUUID(),quantity_minor:2,source:'manufactured',reason:'Legacy confirmed request'},owner)).data.replacement
 await request(409,'POST',legacy+'/'+first.r.uid+'/replacements',{request_id:randomUUID(),quantity_minor:2,source:'purchased',reason:'Would over-allocate'},owner)
 await request(201,'POST','/api/production-demands/'+created.uid+'/cancel',{request_id:randomUUID(),revision:1,reason:'Synthetic cancelled replacement'},owner)
 // An explicit legacy disposition can return fit items; new scoped requests
 // after upgrade must not treat historically accepted quantity as isolated.
 await request(201,'POST',legacy+'/'+first.r.uid+'/commands',{kind:'release',revision:first.r.revision,quantity_minor:2,reason:'Fit again',request_id:randomUUID()},owner)
 const afterRollback=take(linkageTables)
 assert.deepEqual(afterRollback.quarantine_custom_replacement_proofs,beforeRollback.quarantine_custom_replacement_proofs)
 assert.deepEqual(take(protectedTables),protectedBefore)
 await server.stop();await start(candidate)
 const replay=(await request(200,'POST',path(first),input,actor.cookie)).data
 assert(replay.replayed);assert.equal(replay.replacement.uid,created.uid);assert.equal(replay.replacement.status,'cancelled')
 assert.deepEqual(replay.summary.rows.map(x=>x.uid),[created.uid,legacyChild.uid])
 assert.deepEqual([replay.summary.replaced_minor,replay.summary.quarantined_minor,replay.summary.isolated_remaining_minor,replay.summary.available_minor],[3,2,0,0])
 assert.equal(replay.summary.reason_code,'custom_replacement_not_isolated')
 assert.deepEqual(take(linkageTables),afterRollback,'replay must not duplicate demand/events/link/proof')
 await request(409,'POST',path(first),submit(replay.summary),actor.cookie)
 const current=await review(second)
 assert.equal(current.available_minor,4)
 const fresh=(await request(201,'POST',path(second),submit(current,2,'purchased'),actor.cookie)).data.replacement
 assert.equal(fresh.quantity_minor,2);assert.equal(fresh.source,'purchased')
 assert.equal(db.prepare('SELECT job_id FROM production_demands WHERE uid=?').get(fresh.uid).job_id,second.job.id)
 assert.deepEqual(db.prepare('SELECT * FROM production_demands WHERE id IN (?,?) ORDER BY id').all(first.d.id,second.d.id),originalRows)
 assert.deepEqual(take(protectedTables),protectedBefore)
 assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])
 console.log('PASS actual old→new→old→new: custom replacement denied on rollback, canonical legacy link/limits retained, cancelled child counted, returned Q blocks new scoped request, exact replay not duplicating, fresh replacement demand only, physical stock/finance unchanged.')
}finally{await server.close();db?.close();rmSync(temp,{recursive:true,force:true})}
