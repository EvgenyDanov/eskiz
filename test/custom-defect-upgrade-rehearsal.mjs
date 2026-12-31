/** Реальное обновление/откат на временной демо-БД.
 * node test/custom-defect-upgrade-rehearsal.mjs <локальная предыдущая ревизия>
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
const temp=mkdtempSync(join(tmpdir(),'eskiz-defect-rollback-')),candidate=join(temp,'candidate'),oldDemo=join(temp,'old')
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
 const pass='Synthetic-Defect-Rollback-59'
 const tableExists=()=>db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='quarantine_custom_accept_proofs'").get()
 const base='/api/custom-workspace/defects/reports',legacy='/api/quarantine/reports'
 await start(oldDemo)
 const owner=await login(email,password)
 const makeRole=async(name,grants)=>(await request(201,'POST','/api/custom-access/roles',{name,grants},owner)).data.role
 const account=async(name,role)=>{
  const email=name+'@example.test',a=(await request(201,'POST','/api/custom-access/accounts',{name,email,password:pass,role_id:role.id,department_codes:[]},owner)).data.account
  return {...a,cookie:await login(email,pass)}
 }
 const reader=await account('rollback-defect-pick-reader',await makeRole('Предыдущее право',[{id:'warehouse.picking.read',scope:'all'}]))
 const item=(await request(201,'POST','/api/inventory/items',{article:'DEF-ROLLBACK',name:'Synthetic shirt',kind:'product',unit:'piece',precision:0,supply_mode:'mixed'},owner)).data.item
 const v=(await request(201,'POST','/api/inventory/items/'+item.id+'/variants',{sku:'DEF-ROLLBACK-M',parameters:{size:'M'}},owner)).data.variant
 const w=(await request(201,'POST','/api/inventory/warehouses',{code:'DEF-ROLLBACK',name:'Склад'},owner)).data.warehouse
 const loc=(await request(201,'POST','/api/storage/locations',{kind:'bin',name:'A1',code:'A1',warehouse_id:w.id,parent_uid:null},owner)).data.location
 await request(201,'POST','/api/inventory/documents',{kind:'opening',reason:'Synthetic',request_id:randomUUID(),lines:[{warehouse_id:w.id,variant_id:v.id,quantity_minor:30,revision:0}]},owner)
 await request(201,'POST','/api/storage/commands',{request_id:randomUUID(),kind:'place',variant_id:v.id,quantity_minor:10,to_uid:loc.uid,to_revision:0},owner)
 const report=async(quantity_minor)=>(await request(201,'POST',legacy,{request_id:randomUUID(),warehouse_id:w.id,variant_id:v.id,quantity_minor,reason:'Synthetic flaw'},owner)).data.report
 const r=await report(2),r2=await report(3),r3=await report(1)
 assert(!tableExists())
 await request(200,'GET','/api/custom-workspace/picking/tasks',undefined,reader.cookie)
 const protectedTables=['inventory_positions','inventory_documents','inventory_movements','jobs','estimates','invoices','payments','production_demands','quarantine_replacements','quarantine_scrap_links','handling_events','handling_commands','handling_units','picking_tasks','picking_commands']
 const movementTables=['storage_events','quarantine_commands','quarantine_receipts','quarantine_custom_accept_proofs']
 const take=tables=>Object.fromEntries(tables.map(t=>[t,db.prepare('SELECT * FROM '+t).all()]))
 const protectedBefore=take(protectedTables)
 await server.stop();await start(candidate)
 await request(200,'GET','/api/custom-workspace/picking/tasks',undefined,reader.cookie);assert(tableExists())
 assert.deepEqual(take(protectedTables),protectedBefore)
 const actor=await account('rollback-defect-accept',await makeRole('Приёмка брака',[{id:'warehouse.defects.read',scope:'all'},{id:'warehouse.defects.accept',scope:'all'}]))
 const path=r=>base+'/'+r.uid
 const submit=(r,source_kind,source_revision,extra={})=>({request_id:randomUUID(),revision:r.revision,quantity_minor:r.reported_minor,reason:'Physical acceptance',source_kind,source_revision,physical_confirmed:true,...extra})
 const firstInput=submit(r,'cell',1,{source_uid:loc.uid})
 const accepted=(await request(201,'POST',path(r)+'/accept',firstInput,actor.cookie)).data.report
 assert.equal(accepted.quarantined_minor,2)
 assert.equal(db.prepare('SELECT quantity_minor FROM storage_current WHERE location_uid=? AND variant_id=?').get(loc.uid,v.id).quantity_minor,8)
 const beforeRollback=take(movementTables)
 assert.deepEqual(take(protectedTables),protectedBefore)
 await server.stop();await start(oldDemo)
 // Unknown custom grant is not translated into an older manager role.
 await request(403,'GET',path(r),undefined,actor.cookie)
 await request(403,'POST',path(r2)+'/accept',submit(r2,'unassigned',1),actor.cookie)
 await request(403,'POST',legacy+'/'+r2.uid+'/commands',{kind:'accept',request_id:randomUUID(),revision:1,reason:'Denied',source_kind:'unassigned',source_revision:1},actor.cookie)
 await request(200,'GET','/api/custom-workspace/picking/tasks',undefined,reader.cookie)
 const oldView=(await request(200,'GET',legacy+'/'+r.uid,undefined,owner)).data.report
 assert.equal(oldView.status,'quarantine');assert.equal(oldView.quarantined_minor,2);assert.equal(oldView.source_kind,'cell')
 // Persistent canonical guards still protect confirmed Q when previous binary handles inventory.
 await request(409,'POST','/api/inventory/documents',{kind:'issue',reason:'Would spend locked allocation',request_id:randomUUID(),lines:[{warehouse_id:w.id,variant_id:v.id,quantity_minor:25,revision:1}]},owner)
 assert.deepEqual(take(movementTables),beforeRollback)
 const repair=(await request(201,'POST',legacy+'/'+r.uid+'/commands',{kind:'start_repair',request_id:randomUUID(),revision:accepted.revision,reason:'Explicit legacy repair review'},owner)).data.report
 assert.equal(repair.status,'repair');assert.equal(repair.quarantined_minor,2)
 const other=(await request(201,'POST',legacy+'/'+r2.uid+'/commands',{kind:'accept',request_id:randomUUID(),revision:r2.revision,reason:'Legacy physical reception',source_kind:'unassigned',source_revision:1},owner)).data.report
 assert.equal(other.quarantined_minor,3)
 const afterRollback=take(movementTables)
 assert.deepEqual(afterRollback.quarantine_custom_accept_proofs,beforeRollback.quarantine_custom_accept_proofs)
 assert.deepEqual(afterRollback.storage_events,beforeRollback.storage_events)
 assert.deepEqual(take(protectedTables),protectedBefore)
 await server.stop();await start(candidate)
 const replay=(await request(200,'POST',path(r)+'/accept',firstInput,actor.cookie)).data
 assert(replay.replayed);assert.equal(replay.report.status,'repair');assert.equal(replay.report.quarantined_minor,2)
 assert.deepEqual(take(movementTables),afterRollback,'replay must not duplicate any movement or receipt')
 assert.equal((await request(200,'GET',path(r2),undefined,actor.cookie)).data.report.quarantined_minor,3)
 const denied=await request(409,'POST',path(r2)+'/accept',submit(r2,'unassigned',1),actor.cookie)
 assert.equal(denied.data.code,'quarantine_stale')
 const fresh=(await request(201,'POST',path(r3)+'/accept',submit(r3,'unassigned',1),actor.cookie)).data.report
 assert.equal(fresh.quarantined_minor,1)
 assert.equal(db.prepare('SELECT sum(quarantined_minor) n FROM quarantine_current WHERE warehouse_id=?').get(w.id).n,6)
 assert.equal(db.prepare('SELECT quantity_minor FROM inventory_positions WHERE warehouse_id=? AND variant_id=?').get(w.id,v.id).quantity_minor,30)
 assert.deepEqual(take(protectedTables),protectedBefore)
 assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])
 console.log('PASS actual old→new→old→new: custom acceptance denied on rollback, confirmed Q protects physical stock, legacy explicit repair/accept preserved, exact replay not duplicating, fresh accepted report isolated, P/documents/replacements unchanged.')
}finally{await server.close();db?.close();rmSync(temp,{recursive:true,force:true})}
