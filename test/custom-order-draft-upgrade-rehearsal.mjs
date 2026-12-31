/** Реальное обновление/откат на временной демо-БД.
 * node test/custom-order-draft-upgrade-rehearsal.mjs <локальная предыдущая ревизия>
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
const temp=mkdtempSync(join(tmpdir(),'eskiz-order-draft-rollback-')),candidate=join(temp,'candidate'),oldDemo=join(temp,'old')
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
 const pass='Synthetic-Order-Draft-Rollback-59'
 const row=(table,key,value)=>db.prepare('SELECT * FROM '+table+' WHERE '+key+'=?').get(value)
 const tableExists=()=>db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='custom_sales_order_draft_versions'").get()
 const base='/api/custom-workspace/orders'
 await start(oldDemo)
 const owner=await login(email,password)
 const makeRole=async(name,grants)=>(await request(201,'POST','/api/custom-access/roles',{name,grants},owner)).data.role
 const account=async(name,role)=>{
  const email=name+'@example.test',a=(await request(201,'POST','/api/custom-access/accounts',{name,email,password:pass,role_id:role.id,department_codes:[]},owner)).data.account
  return {...a,cookie:await login(email,pass)}
 }
 const reader=await account('rollback-draft-reader',await makeRole('Старое чтение и создание',[{id:'sales.orders.read',scope:'own'},{id:'sales.orders.create',scope:'own'},{id:'sales.contacts.read',scope:'all'}]))
 const buyer=(await request(200,'POST','/api/contacts',{name:'Synthetic customer',phone:'+12345678',notes:'private buyer'},owner)).data
 const contact_uid=row('sales_contact_identities','contact_id',buyer.id).contact_uid
 const item=(await request(201,'POST','/api/inventory/items',{article:'DRAFT-ROLLBACK',name:'Synthetic shirt',kind:'product',unit:'piece',precision:0,supply_mode:'mixed'},owner)).data.item
 const v=(await request(201,'POST','/api/inventory/items/'+item.id+'/variants',{sku:'DRAFT-ROLLBACK-M',parameters:{size:'M'}},owner)).data.variant
 const create=async title=>{
  const body={request_id:randomUUID(),contact_uid,title,due_date:'2027-01-21',notes:'Исходный комментарий',line_sizes:[{catalog_variant_id:v.id,sku:v.sku,sizes:{M:3},decoration:'DTF'}]}
  const order=(await request(201,'POST',base,body,reader.cookie)).data.order
  const id=row('sales_order_identities','order_uid',order.order_uid).job_id
  return {body,uid:order.order_uid,id,path:base+'/'+order.order_uid+'/draft',original:row('jobs','id',id)}
 }
 const draft=await create('Черновик для редактирования'),spec=await create('Черновик для согласования'),workflow=await create('Черновик для производства')
 assert(!tableExists())
 await request(403,'GET',draft.path,undefined,reader.cookie)
 const protectedTables=['estimates','invoices','payments','inventory_documents','inventory_positions','inventory_movements','order_code_identities','sales_order_responsibility','custom_sales_order_creations','structured_job_create_receipts','contact_channels','contacts','email_log','messages','webhook_deliveries','purchase_orders']
 const take=()=>Object.fromEntries(protectedTables.map(t=>[t,db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()]))
 const protectedBefore=take()
 await server.stop();await start(candidate)
 await request(200,'GET',base+'/'+draft.uid,undefined,reader.cookie)
 assert(tableExists())
 assert.deepEqual(take(),protectedBefore)
 const actor=await account('rollback-draft-editor',await makeRole('Редактор черновиков',[{id:'sales.orders.read',scope:'all'},{id:'sales.orders.edit',scope:'all'}]))
 const first=(await request(200,'GET',draft.path,undefined,actor.cookie)).data
 assert.equal(first.title,draft.body.title)
 await request(403,'GET',draft.path,undefined,reader.cookie)
 const bodyOf=s=>({revision:s.revision,title:s.title,due_date:s.due_date,notes:s.notes})
 const saved=(await request(200,'PUT',draft.path,{...bodyOf(first),title:'Исправлен до отката'},actor.cookie)).data
 assert.notEqual(saved.revision,first.revision)
 const specDraft=(await request(200,'GET',spec.path,undefined,actor.cookie)).data
 const workflowDraft=(await request(200,'GET',workflow.path,undefined,actor.cookie)).data
 assert.deepEqual(take(),protectedBefore)
 await server.stop();await start(oldDemo)
 await request(403,'GET',draft.path,undefined,actor.cookie)
 await request(403,'PUT',draft.path,{...bodyOf(saved),notes:'Запрещенное изменение'},actor.cookie)
 await request(403,'PUT','/api/jobs/'+draft.id,{title:'Запрещено'},actor.cookie)
 await request(200,'GET',base+'/'+draft.uid,undefined,reader.cookie)
 await request(403,'GET',draft.path,undefined,reader.cookie)
 // Genuine prior executable writes normal job headers. The newly persisted
 // trigger still executes without needing new code in the older release.
 await request(200,'PUT','/api/jobs/'+draft.id,{title:'Исправлен прежним редактором',due_date:'2027-01-22',notes:'Комментарий после отката'},owner)
 const persisted=row('custom_sales_order_draft_versions','order_uid',draft.uid)
 assert.notEqual(persisted.revision,saved.revision)
 assert.equal(persisted.permanently_closed,0)
 const specPath='/api/order-workspace/job/'+spec.id+'/spec-revisions'
 const source=(await request(200,'GET',specPath,undefined,owner)).data
 const createdSpec=(await request(200,'POST',specPath,{base_id:source.latest_id,source_hash:source.source_hash,request_id:randomUUID()},owner)).data.revision
 assert(createdSpec)
 const template=db.prepare('SELECT id FROM production_templates WHERE archived=0 LIMIT 1').get().id
 await request(200,'POST','/api/production/jobs/'+workflow.id+'/workflow',{revision:0,template_ids:[template]},owner)
 const workflowRows=db.prepare('SELECT * FROM production_tasks WHERE job_id=? ORDER BY id').all(workflow.id)
 assert(workflowRows.length>0)
 const specRows=db.prepare('SELECT * FROM spec_revisions ORDER BY id').all()
 const workflowParent=row('production_jobs','job_id',workflow.id)
 assert.deepEqual(take(),protectedBefore)
 await server.stop();await start(candidate)
 const stale=await request(409,'PUT',draft.path,{...bodyOf(saved),notes:'Устаревший текст'},actor.cookie);assert.equal(stale.data.code,'custom_order_draft_stale')
 const current=(await request(200,'GET',draft.path,undefined,actor.cookie)).data
 assert.equal(current.revision,persisted.revision);assert.equal(current.title,'Исправлен прежним редактором');assert.equal(current.notes,'Комментарий после отката');assert.equal(current.due_date,'2027-01-22')
 const final=(await request(200,'PUT',draft.path,{...bodyOf(current),notes:'Свежая правка'},actor.cookie)).data
 assert.notEqual(final.revision,current.revision);assert.equal(final.notes,'Свежая правка')
 for(const [o,oldDraft] of [[spec,specDraft],[workflow,workflowDraft]]){
  const deny=await request(409,'GET',o.path,undefined,actor.cookie);assert.deepEqual(deny.data,{code:'custom_order_draft_closed'})
  await request(409,'PUT',o.path,bodyOf(oldDraft),actor.cookie)
 }
 assert.deepEqual(db.prepare('SELECT * FROM spec_revisions ORDER BY id').all(),specRows)
 assert.deepEqual(db.prepare('SELECT * FROM production_tasks WHERE job_id=? ORDER BY id').all(workflow.id),workflowRows)
 assert.deepEqual(row('production_jobs','job_id',workflow.id),workflowParent)
 for(const o of [draft,spec,workflow]){
  const finalJob=row('jobs','id',o.id)
  for(const key of ['line_sizes','sizes','quantities','contact_id','job_number','decoration','garment','invoice_id','estimate_id'])assert.deepEqual(finalJob[key],o.original[key],key)
  const replay=(await request(200,'POST',base,o.body,reader.cookie)).data
  assert(replay.replayed);assert.equal(replay.order.order_uid,o.uid)
 }
 assert.deepEqual(take(),protectedBefore)
 assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])
 console.log('PASS actual old→new→old→new: legacy edit invalidates durable draft revision, old grants denied, stale edit blocked, fresh edit retained, old specification/workflow block later drafts, original lines/receipts and other business rows preserved.')
}finally{await server.close();db?.close();rmSync(temp,{recursive:true,force:true})}
