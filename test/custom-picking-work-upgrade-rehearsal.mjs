/** Реальное обновление/откат на временной демо-БД.
 * node test/custom-picking-work-upgrade-rehearsal.mjs <локальная предыдущая ревизия>
 * Рабочие данные, рабочие серверы и сеть внешних сервисов не затрагиваются.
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
const temp=mkdtempSync(join(tmpdir(),'eskiz-picking-work-rollback-')),candidate=join(temp,'candidate'),oldDemo=join(temp,'old')
const server=await createHttpTestServer();let db,control
try{
 for(const [cwd,dest] of [[process.cwd(),candidate],[old,oldDemo]]){
  const r=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd,encoding:'utf8',timeout:120000});assert.equal(r.status,0,r.stderr)
 }
 const env=JSON.parse(readFileSync(join(oldDemo,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000';env.ESKIZ_CUSTOM_ACCESS_PILOT='1'
 const slug=readdirSync(join(oldDemo,'data/tenants'))[0]
 control=new DatabaseSync(join(oldDemo,'data/control.db'));control.exec('PRAGMA busy_timeout=5000')
 db=new DatabaseSync(join(oldDemo,'data/tenants',slug,'eskiz.db'));db.exec('PRAGMA busy_timeout=5000;PRAGMA foreign_keys=ON')
 const start=dir=>server.start({cwd:dir,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
 const request=async(status,method,path,body,cookie='')=>{
  const r=await fetch(server.base+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)});const raw=await r.text();let data;try{data=JSON.parse(raw)}catch{data=raw}
  assert.ok([status].flat().includes(r.status),method+' '+path+' '+r.status+' '+raw.slice(0,200));return {status:r.status,data,headers:r.headers}
 }
 const login=async(email,password)=>(await request(200,'POST','/api/auth/login',{email,password})).headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
 const email=readDemoEmail(oldDemo),password=readFileSync(join(oldDemo,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)[1].trim()
 const pass='Synthetic-Picking-Work-Rollback-59'
 const tableExists=()=>db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='picking_custom_assignment_proofs'").get()
 const base='/api/custom-workspace/my-picking/tasks',manage='/api/custom-access/picking/tasks',legacy='/api/picking/tasks',readonly='/api/custom-workspace/picking/tasks'
 const ownerId=control.prepare("SELECT id FROM members WHERE role='owner' AND email=?").get(email).id
 await start(oldDemo)
 const owner=await login(email,password)
 const makeRole=async(name,grants)=>(await request(201,'POST','/api/custom-access/roles',{name,grants},owner)).data.role
 const account=async(name,role)=>{
  const email=name+'@example.test',a=(await request(201,'POST','/api/custom-access/accounts',{name,email,password:pass,role_id:role.id,department_codes:[]},owner)).data.account
  return {...a,cookie:await login(email,pass)}
 }
 const reader=await account('rollback-picking-reader',await makeRole('Предыдущее право чтения',[{id:'warehouse.picking.read',scope:'all'}]))
 const item=(await request(201,'POST','/api/inventory/items',{article:'PICK-ROLLBACK',name:'Synthetic shirt',kind:'product',unit:'piece',precision:0,supply_mode:'mixed'},owner)).data.item
 const v=(await request(201,'POST','/api/inventory/items/'+item.id+'/variants',{sku:'PICK-ROLLBACK-M',parameters:{size:'M'}},owner)).data.variant
 const w=(await request(201,'POST','/api/inventory/warehouses',{code:'PICK-ROLLBACK',name:'Склад'},owner)).data.warehouse
 const cell=async(code)=>(await request(201,'POST','/api/storage/locations',{kind:'bin',name:code,code,warehouse_id:w.id,parent_uid:null},owner)).data.location
 const x=await cell('A1'),y=await cell('A2'),z=await cell('A3')
 await request(201,'POST','/api/inventory/documents',{kind:'opening',reason:'Synthetic',request_id:randomUUID(),lines:[{warehouse_id:w.id,variant_id:v.id,quantity_minor:30,revision:0}]},owner)
 for(const bin of [x,y,z])await request(201,'POST','/api/storage/commands',{request_id:randomUUID(),kind:'place',variant_id:v.id,quantity_minor:10,to_uid:bin.uid,to_revision:0},owner)
 const buyer=(await request(200,'POST','/api/contacts',{name:'Synthetic customer',phone:'+12345678'},owner)).data
 const job=async()=>(await request(200,'POST','/api/jobs',{contact_id:buyer.id,title:'Synthetic order'},owner)).data
 const reserve=async(j,requested_minor,lines)=>{
  const d=(await request(201,'POST','/api/production-demands/job/'+j.id,{request_id:randomUUID(),variant_id:v.id,quantity_minor:requested_minor,source:'from_stock',purpose:'Synthetic demand'},owner)).data.demand
  return (await request(201,'POST',legacy,{request_id:randomUUID(),demand_uid:d.uid,warehouse_id:w.id,assigned_id:ownerId,requested_minor,allow_partial:false,reason:'Synthetic reservation',lines:lines.map(([location_uid,quantity_minor])=>({location_uid,quantity_minor,stock_revision:1}))},owner)).data.task
 }
 const t=await reserve(await job(),8,[[x.uid,5],[y.uid,3]]),t2=await reserve(await job(),5,[[z.uid,5]])
 assert(!tableExists())
 await request(200,'GET',readonly+'/'+t.uid,undefined,reader.cookie)
 const protectedTables=['inventory_positions','inventory_documents','inventory_movements','jobs','estimates','invoices','payments','production_demands','sales_order_responsibility','order_code_identities','contacts','activities','email_log','messages','webhook_deliveries','purchase_orders']
 const movementTables=['picking_commands','picking_receipts','picking_line_results','picking_materializations','picking_custom_assignment_proofs','storage_events','handling_units','handling_events']
 const take=tables=>Object.fromEntries(tables.map(t=>[t,db.prepare('SELECT * FROM '+t).all()]))
 const protectedBefore=take(protectedTables)
 await server.stop();await start(candidate)
 await request(200,'GET',readonly+'/'+t.uid,undefined,reader.cookie);assert(tableExists())
 assert.deepEqual(take(protectedTables),protectedBefore)
 const actor=await account('rollback-picking-worker',await makeRole('Назначенный кладовщик',[{id:'warehouse.picking.work',scope:'own'}]))
 const path=base+'/'+t.uid,otherPath=base+'/'+t2.uid,assignPath=uid=>manage+'/'+uid+'/assignment'
 const assign=async(task,request_id=randomUUID())=>request(201,'POST',assignPath(task.uid),{revision:task.revision,request_id,member_id:actor.id,reason:'Explicit custom assignment'},owner)
 await assign(t);await assign(t2)
 const assigned=(await request(200,'GET',path,undefined,actor.cookie)).data.task
 const assigned2=(await request(200,'GET',otherPath,undefined,actor.cookie)).data.task
 const command=(task,line,quantity_minor,extra={})=>({request_id:randomUUID(),revision:task.revision,assignment_revision:task.assignment_revision,line_uid:line.uid,line_revision:line.revision,stock_revision:line.stock_revision,quantity_minor,reason:'Confirmed physical pick',physical_confirmed:true,...extra})
 const firstLine=assigned.lines.find(l=>l.location_uid===x.uid),firstInput=command(assigned,firstLine,4,{new_container:true})
 const first=(await request(201,'POST',path+'/commands',firstInput,actor.cookie)).data.task
 assert.equal(first.picked_minor,4);assert.equal(first.reserved_minor,3)
 const units=(await request(200,'GET',path+'/units',undefined,actor.cookie)).data.units
 const unit=units[0];assert.equal(units.length,1);assert.equal(unit.quantity_minor,4)
 const beforeRollback=take(movementTables)
 const secondStale=command(assigned2,assigned2.lines[0],0)
 await server.stop();await start(oldDemo)
 await request(403,'GET',path,undefined,actor.cookie)
 await request(403,'POST',path+'/commands',firstInput,actor.cookie)
 await request(403,'GET',legacy+'/'+t.uid,undefined,actor.cookie)
 await request(200,'GET',readonly+'/'+t.uid,undefined,reader.cookie)
 const oldView=(await request(200,'GET',legacy+'/'+t.uid,undefined,owner)).data.task
 assert.equal(oldView.picked_minor,first.picked_minor);assert.equal(oldView.reserved_minor,first.reserved_minor)
 // Real prior owner can see the task but cannot collect on a custom assignee's behalf.
 const secondLine=oldView.lines.find(l=>l.location_uid===y.uid)
 await request(403,'POST',legacy+'/'+t.uid+'/commands',{kind:'pick',request_id:randomUUID(),revision:oldView.revision,line_uid:secondLine.uid,line_revision:secondLine.revision,stock_revision:secondLine.stock_revision,quantity_minor:3,reason:'Not assigned'},owner)
 assert.deepEqual(take(movementTables),beforeRollback)
 // Prior binary explicitly reassigns the second task to its genuine owner;
 // persistent proof remains immutable but no longer represents current assignment.
 const oldAssigned2=(await request(200,'GET',legacy+'/'+t2.uid,undefined,owner)).data.task
 await request(201,'POST',legacy+'/'+t2.uid+'/commands',{kind:'reassign',request_id:randomUUID(),revision:oldAssigned2.revision,assigned_id:ownerId,reason:'Legacy reassignment'},owner)
 const afterRollback=take(movementTables)
 assert.deepEqual(afterRollback.picking_custom_assignment_proofs,beforeRollback.picking_custom_assignment_proofs)
 for(const name of ['picking_line_results','picking_materializations','storage_events','handling_units','handling_events'])assert.deepEqual(afterRollback[name],beforeRollback[name],name)
 assert.deepEqual(take(protectedTables),protectedBefore)
 await server.stop();await start(candidate)
 const replay=(await request(200,'POST',path+'/commands',firstInput,actor.cookie)).data
 assert(replay.replayed);assert.equal(replay.task.picked_minor,4)
 assert.deepEqual(take(movementTables),afterRollback,'replay must not duplicate any packing, receipt or cell change')
 assert.deepEqual((await request(200,'GET',path+'/units',undefined,actor.cookie)).data.units,[unit])
 await request(404,'GET',otherPath,undefined,actor.cookie)
 await request(404,'POST',otherPath+'/commands',secondStale,actor.cookie)
 const reassigned=(await request(200,'GET',assignPath(t2.uid),undefined,owner)).data
 assert.equal(reassigned.assignment.kind,'legacy')
 await assign(reassigned.task)
 const again=(await request(200,'GET',otherPath,undefined,actor.cookie)).data.task
 assert.notEqual(again.assignment_revision,assigned2.assignment_revision)
 await request(409,'POST',otherPath+'/commands',secondStale,actor.cookie)
 // Continue first task into the exact persisted unit, after explicit user choice.
 const second=(await request(200,'GET',path,undefined,actor.cookie)).data.task
 const final=(await request(201,'POST',path+'/commands',command(second,second.lines.find(l=>l.location_uid===y.uid),3,{unit_id:unit.id,unit_revision:unit.revision,custody_revision:unit.custody_revision}),actor.cookie)).data.task
 assert.deepEqual([final.status,final.picked_minor,final.shortage_minor,final.reserved_minor],['closed',7,1,0])
 assert.equal(db.prepare('SELECT quantity_minor FROM handling_current WHERE id=?').get(unit.id).quantity_minor,7)
 assert.deepEqual(take(protectedTables),protectedBefore)
 assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])
 console.log('PASS actual old→new→old→new: custom picking remains denied on rollback; prior reassignment supersedes proof; original replay preserves container, receipts and ledger; fresh reassignment rejects old revision; continued exact container packing succeeds.')
}finally{await server.close();db?.close();control?.close();rmSync(temp,{recursive:true,force:true})}
