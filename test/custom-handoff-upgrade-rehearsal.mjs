/** Реальное обновление/откат на временной демо-БД.
 * node test/custom-handoff-upgrade-rehearsal.mjs <локальная предыдущая ревизия>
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
const temp=mkdtempSync(join(tmpdir(),'eskiz-handoff-rollback-')),candidate=join(temp,'candidate'),oldDemo=join(temp,'old')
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
 const pass='Synthetic-Handoff-Rollback-59'
 const tableExists=()=>db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='handling_custom_recipient_proofs'").get()
 const base='/api/custom-workspace/my-handoffs',ownerBase='/api/custom-access/handling-handoffs',legacy='/api/handling-custody/commands'
 await start(oldDemo)
 const owner=await login(email,password)
 const makeRole=async(name,grants)=>(await request(201,'POST','/api/custom-access/roles',{name,grants},owner)).data.role
 const account=async(name,role)=>{
  const email=name+'@example.test',a=(await request(201,'POST','/api/custom-access/accounts',{name,email,password:pass,role_id:role.id,department_codes:[]},owner)).data.account
  return {...a,cookie:await login(email,pass)}
 }
 const reader=await account('rollback-handoff-reader',await makeRole('Предыдущее право',[{id:'warehouse.picking.read',scope:'all'}]))
 const item=(await request(201,'POST','/api/inventory/items',{article:'HANDOFF-ROLLBACK',name:'Synthetic shirt',kind:'product',unit:'piece',precision:0,supply_mode:'mixed'},owner)).data.item
 const v=(await request(201,'POST','/api/inventory/items/'+item.id+'/variants',{sku:'HANDOFF-ROLLBACK-M',parameters:{size:'M'}},owner)).data.variant
 const w=(await request(201,'POST','/api/inventory/warehouses',{code:'HANDOFF-ROLLBACK',name:'Склад'},owner)).data.warehouse
 const loc=async(code)=>(await request(201,'POST','/api/handling-custody/locations',{warehouse_id:w.id,code,name:code+' address',request_id:randomUUID()},owner)).data.location
 const x=await loc('CUT'),y=await loc('PRINT')
 await request(201,'POST','/api/inventory/documents',{kind:'opening',reason:'Synthetic',request_id:randomUUID(),lines:[{warehouse_id:w.id,variant_id:v.id,quantity_minor:30,revision:0}]},owner)
 const buyer=(await request(200,'POST','/api/contacts',{name:'Synthetic customer',phone:'+12345678'},owner)).data
 const createUnit=async()=>{
  const job=(await request(200,'POST','/api/jobs',{contact_id:buyer.id,title:'Synthetic order'},owner)).data
  const d=(await request(201,'POST','/api/production-demands/job/'+job.id,{request_id:randomUUID(),variant_id:v.id,quantity_minor:5,source:'from_stock',purpose:'Synthetic demand'},owner)).data.demand
  const u=(await request(201,'POST','/api/handling-commands',{request_id:randomUUID(),kind:'create',reason:'Synthetic',demand_uid:d.uid,warehouse_id:w.id},owner)).data.units[0]
  await request(201,'POST','/api/handling-commands',{request_id:randomUUID(),kind:'pack',reason:'Synthetic',unit_id:u.id,revision:1,quantity_minor:5},owner)
  await request(201,'POST',legacy,{kind:'place',request_id:randomUUID(),unit_id:u.id,stock_revision:2,custody_revision:0,to_location_id:x.id,reason:'Synthetic initial position'},owner)
  return u.id
 }
 const u=await createUnit(),u2=await createUnit()
 assert(!tableExists());await request(200,'GET','/api/custom-workspace/picking/tasks',undefined,reader.cookie)
 const protectedTables=['inventory_positions','inventory_documents','inventory_movements','handling_events','handling_commands','handling_units','jobs','estimates','invoices','payments','production_demands','sales_order_responsibility','order_code_identities','contacts','activities','email_log','messages','webhook_deliveries','purchase_orders']
 const movementTables=['handling_custody_events','handling_custom_recipient_proofs']
 const take=tables=>Object.fromEntries(tables.map(t=>[t,db.prepare('SELECT * FROM '+t).all()]))
 const protectedBefore=take(protectedTables)
 await server.stop();await start(candidate)
 await request(200,'GET','/api/custom-workspace/picking/tasks',undefined,reader.cookie);assert(tableExists())
 assert.deepEqual(take(protectedTables),protectedBefore)
 const read={id:'handling.handoffs.read',scope:'own'},receive={id:'handling.handoffs.receive',scope:'own'}
 const a=await account('rollback-handoff-a',await makeRole('Получатель A',[read,receive])),b=await account('rollback-handoff-b',await makeRole('Получатель B',[read,receive]))
 const send=(unit_id,receiver_id,extra={})=>({request_id:randomUUID(),unit_id,stock_revision:2,custody_revision:1,to_location_id:y.id,receiver_id,reason:'Physical transfer',physical_confirmed:true,...extra})
 const firstSend=send(u,a.id)
 const first=(await request(201,'POST',ownerBase+'/dispatch',firstSend,owner)).data.transfer
 const pending=(await request(201,'POST',ownerBase+'/dispatch',send(u2,b.id),owner)).data.transfer
 const accept=t=>({request_id:randomUUID(),stock_revision:t.stock_revision,custody_revision:t.custody_revision,quantity_minor:t.quantity_minor,reason:'Physical receipt',physical_confirmed:true})
 const firstInput=accept(first),secondInput=accept(pending)
 const done=(await request(201,'POST',base+'/'+first.id+'/receive',firstInput,a.cookie)).data.transfer
 assert.equal(done.status,'received')
 const beforeRollback=take(movementTables)
 assert.deepEqual(take(protectedTables),protectedBefore)
 await server.stop();await start(oldDemo)
 // Unknown custom grants fail closed on actual previous executable, including
 // the older numeric receiver API. Prior supported role continues normally.
 await request(403,'GET',base+'/'+pending.id,undefined,b.cookie)
 await request(403,'POST',base+'/'+pending.id+'/receive',secondInput,b.cookie)
 await request(403,'GET','/api/handling-custody/transfers/'+pending.id,undefined,b.cookie)
 await request(403,'POST',legacy,{kind:'receive',dispatch_id:pending.id,custody_revision:pending.custody_revision,quantity_minor:pending.quantity_minor,reason:'Not authorized',request_id:randomUUID()},b.cookie)
 await request(200,'GET','/api/custom-workspace/picking/tasks',undefined,reader.cookie)
 const prior=(await request(200,'GET','/api/handling-custody/transfers/'+pending.id,undefined,owner)).data.transfer
 assert.equal(prior.status,'in_transit')
 await request(403,'POST',legacy,{kind:'receive',dispatch_id:pending.id,custody_revision:pending.custody_revision,quantity_minor:pending.quantity_minor,reason:'Owner not receiver',request_id:randomUUID()},owner)
 assert.deepEqual(take(movementTables),beforeRollback)
 const returned=(await request(201,'POST',legacy,{kind:'return',dispatch_id:pending.id,custody_revision:pending.custody_revision,quantity_minor:pending.quantity_minor,reason:'Physical return',request_id:randomUUID()},owner)).data.transfer
 assert.equal(returned.status,'returned')
 assert.equal(db.prepare('SELECT location_id FROM handling_custody_current WHERE unit_id=?').get(u2).location_id,x.id)
 const afterRollback=take(movementTables)
 assert.deepEqual(afterRollback.handling_custom_recipient_proofs,beforeRollback.handling_custom_recipient_proofs)
 assert.deepEqual(take(protectedTables),protectedBefore)
 await server.stop();await start(candidate)
 const replay=(await request(200,'POST',base+'/'+first.id+'/receive',firstInput,a.cookie)).data
 assert(replay.replayed);assert.equal(replay.transfer.status,'received')
 const ownerReplay=(await request(200,'POST',ownerBase+'/dispatch',firstSend,owner)).data
 assert(ownerReplay.replayed);assert.equal(ownerReplay.transfer.id,first.id)
 assert.deepEqual(take(movementTables),afterRollback,'replay must not duplicate any event or proof')
 const denied=(await request(409,'POST',base+'/'+pending.id+'/receive',secondInput,b.cookie)).data
 assert.equal(denied.code,'custody_stale')
 assert.equal((await request(200,'GET',base+'/'+pending.id,undefined,b.cookie)).data.transfer.status,'returned')
 const newDispatch=(await request(201,'POST',ownerBase+'/dispatch',send(u2,a.id,{custody_revision:3}),owner)).data.transfer
 await request(404,'GET',base+'/'+newDispatch.id,undefined,b.cookie)
 assert.equal((await request(200,'GET',base+'/for-unit/'+u2,undefined,b.cookie)).data.transfer.id,pending.id)
 const received=(await request(201,'POST',base+'/'+newDispatch.id+'/receive',accept(newDispatch),a.cookie)).data.transfer
 assert.equal(received.status,'received')
 assert.equal(db.prepare('SELECT location_id FROM handling_custody_current WHERE unit_id=?').get(u2).location_id,y.id)
 assert.deepEqual(take(protectedTables),protectedBefore)
 assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])
 console.log('PASS actual old→new→old→new: custom receipt denied on rollback, legacy owner exact return works, proof/receipt replay unchanged, stale return receipt rejected, fresh explicit dispatch and exact receipt succeeds, stock ledger unchanged.')
}finally{await server.close();db?.close();rmSync(temp,{recursive:true,force:true})}
