/** Реальное обновление/откат на временной демо-БД.
 * node test/custom-defect-report-upgrade-rehearsal.mjs <локальная предыдущая ревизия>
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
const temp=mkdtempSync(join(tmpdir(),'eskiz-defect-report-rollback-')),candidate=join(temp,'candidate'),oldDemo=join(temp,'old')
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

 const pass='Synthetic-Defect-Report-Rollback-59'
 const tableExists=()=>db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='quarantine_custom_report_proofs'").get()
 const base='/api/custom-workspace/my-handoffs',legacy='/api/quarantine/reports',custody='/api/handling-custody/commands'
 await start(oldDemo)
 const owner=await login(email,password)
 const makeRole=async(name,grants)=>(await request(201,'POST','/api/custom-access/roles',{name,grants},owner)).data.role
 const account=async(name,role)=>{
  const email=name+'@example.test',a=(await request(201,'POST','/api/custom-access/accounts',{name,email,password:pass,role_id:role.id,department_codes:[]},owner)).data.account
  return {...a,cookie:await login(email,pass)}
 }
 const read={id:'handling.handoffs.read',scope:'own'},receive={id:'handling.handoffs.receive',scope:'own'}
 const priorReader=await account('rollback-report-reader',await makeRole('Предыдущее право',[read,receive]))
 const item=(await request(201,'POST','/api/inventory/items',{article:'REPL-ROLLBACK',name:'Synthetic shirt',kind:'product',unit:'piece',precision:0,supply_mode:'mixed'},owner)).data.item
 const v=(await request(201,'POST','/api/inventory/items/'+item.id+'/variants',{sku:'REPL-ROLLBACK-M',parameters:{size:'M'}},owner)).data.variant
 const w=(await request(201,'POST','/api/inventory/warehouses',{code:'REPL-ROLLBACK',name:'Склад'},owner)).data.warehouse
 await request(201,'POST','/api/inventory/documents',{kind:'opening',reason:'Synthetic',request_id:randomUUID(),lines:[{warehouse_id:w.id,variant_id:v.id,quantity_minor:30,revision:0}]},owner)
 const buyer=(await request(200,'POST','/api/contacts',{name:'Synthetic customer',phone:'+12345678'},owner)).data

 const x=(await request(201,'POST','/api/handling-custody/locations',{warehouse_id:w.id,code:'A',name:'A',request_id:randomUUID()},owner)).data.location
 const y=(await request(201,'POST','/api/handling-custody/locations',{warehouse_id:w.id,code:'B',name:'B',request_id:randomUUID()},owner)).data.location
 const job=(await request(200,'POST','/api/jobs',{contact_id:buyer.id,title:'Synthetic order'},owner)).data
 const d=(await request(201,'POST','/api/production-demands/job/'+job.id,{request_id:randomUUID(),variant_id:v.id,quantity_minor:15,source:'from_stock',purpose:'Synthetic demand'},owner)).data.demand
 const makeUnit=async()=>{
  const unit=(await request(201,'POST','/api/handling-commands',{request_id:randomUUID(),kind:'create',reason:'Synthetic',demand_uid:d.uid,warehouse_id:w.id},owner)).data.units[0]
  await request(201,'POST','/api/handling-commands',{request_id:randomUUID(),kind:'pack',reason:'Synthetic',unit_id:unit.id,revision:1,quantity_minor:5},owner)
  await request(201,'POST',custody,{kind:'place',unit_id:unit.id,stock_revision:2,custody_revision:0,to_location_id:x.id,reason:'Synthetic',request_id:randomUUID()},owner)
  return unit.id
 }
 const u=await makeUnit(),u2=await makeUnit(),u3=await makeUnit()
 const send=async(unit_id,target,extra={})=>(await request(201,'POST','/api/custom-access/handling-handoffs/dispatch',{request_id:randomUUID(),unit_id,stock_revision:2,custody_revision:1,to_location_id:y.id,receiver_id:target.id,reason:'Synthetic',physical_confirmed:true,...extra},owner)).data.transfer
 const receiveUnit=async(t,target)=> (await request(201,'POST',base+'/'+t.id+'/receive',{request_id:randomUUID(),stock_revision:t.stock_revision,custody_revision:t.custody_revision,quantity_minor:5,reason:'Actual receipt',physical_confirmed:true},target.cookie)).data.transfer
 await receiveUnit(await send(u3,priorReader),priorReader)
 assert(!tableExists())
 await server.stop();await start(candidate)
 await request(200,'GET',base,undefined,priorReader.cookie);assert(tableExists())
 const actor=await account('rollback-report-actor',await makeRole('Сообщение о браке',[read,receive,{id:'warehouse.defects.report',scope:'own'}]))
 const t=await receiveUnit(await send(u,actor),actor),t2=await receiveUnit(await send(u2,actor),actor),path=t=>base+'/'+t.id+'/defects'
 const protectedTables=['inventory_positions','inventory_documents','inventory_movements','handling_events','handling_commands','handling_units','jobs','estimates','invoices','payments','production_demands','picking_tasks']
 const take=tables=>Object.fromEntries(tables.map(t=>[t,db.prepare('SELECT * FROM '+t).all()]))
 const protectedBefore=take(protectedTables)
 const body={request_id:randomUUID(),stock_revision:2,custody_revision:3,quantity_minor:2,reason:'Found defect',physical_confirmed:true}
 const first=(await request(201,'POST',path(t),body,actor.cookie)).data.report
 const second=(await request(201,'POST',path(t2),{...body,request_id:randomUUID()},actor.cookie)).data.report
 assert.deepEqual(take(protectedTables),protectedBefore)
 const proofBefore=take(['quarantine_custom_report_proofs'])
 await server.stop();await start(oldDemo)
 await request(403,'GET',path(t),undefined,actor.cookie)
 await request(403,'POST',path(t),body,actor.cookie)
 await request(403,'POST',legacy,{request_id:randomUUID()},actor.cookie)
 await request(200,'GET',base,undefined,priorReader.cookie)
 const cmd=(uid,source_uid,source_revision,custody_revision)=>request([201,409,500],'POST',legacy+'/'+uid+'/commands',{kind:'accept',revision:1,request_id:randomUUID(),reason:'Physical acceptance',source_kind:'handling',source_uid,source_revision,custody_revision},owner)
 const wrong=await cmd(first.uid,u3,2,3);assert.notEqual(wrong.status,201)
 assert.deepEqual(take(protectedTables),protectedBefore)
 await request(201,'POST',legacy+'/'+first.uid+'/commands',{kind:'accept',revision:1,request_id:randomUUID(),reason:'Physical acceptance',source_kind:'handling',source_uid:u,source_revision:2,custody_revision:3},owner)
 // Old runtime changes the second container. Persistent guard denies intake
 // even from this same unit at its new stock revision.
 await request(201,'POST','/api/handling-commands',{kind:'unpack',request_id:randomUUID(),reason:'Physical split',unit_id:u2,revision:2,custody_revision:3,quantity_minor:1},owner)
 const movingBefore=take(protectedTables)
 const changed=await cmd(second.uid,u2,3,3);assert.notEqual(changed.status,201)
 assert.deepEqual(take(protectedTables),movingBefore)
 assert.deepEqual(take(['quarantine_custom_report_proofs']),proofBefore)
 const ordinary=(await request(201,'POST',legacy,{request_id:randomUUID(),warehouse_id:w.id,variant_id:v.id,demand_uid:d.uid,quantity_minor:1,reason:'Ordinary report'},owner)).data.report
 await request(201,'POST',legacy+'/'+ordinary.uid+'/commands',{kind:'accept',revision:1,request_id:randomUUID(),reason:'Ordinary acceptance',source_kind:'handling',source_uid:u3,source_revision:2,custody_revision:3},owner)
 await server.stop();await start(candidate)
 const replay=(await request(200,'POST',path(t),body,actor.cookie)).data
 assert(replay.replayed);assert.equal(replay.report.uid,first.uid);assert.equal(replay.report.status,'quarantine');assert(!replay.summary.can_report)
 await request(409,'POST',path(t2),{...body,request_id:randomUUID()},actor.cookie)
 const before=protectedTables.filter(t=>!['handling_events','handling_commands'].includes(t))
 assert.deepEqual(take(before),Object.fromEntries(before.map(t=>[t,protectedBefore[t]])))
 assert.deepEqual(take(['quarantine_custom_report_proofs']),proofBefore)
 assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])
 console.log('PASS actual old→new→old→new: custom report unavailable on old binary; persistent exact source guard blocks wrong/changed container and rolls back; ordinary legacy intake and exact original intake work; replay and stock/finance intact.')
}finally{await server.close();db?.close();rmSync(temp,{recursive:true,force:true})}
