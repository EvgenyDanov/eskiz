import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {mkdtempSync,readFileSync,readdirSync,rmSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {readDemoEmail} from './helpers/demo-credentials.mjs'

test('one individualized order: exact structured SKU, approved spec, addressed reserve, actual picking, confirmed handoff and independent route progress',{timeout:120000},async()=>{
 const temp=mkdtempSync(join(tmpdir(),'eskiz-cycle-')),dest=join(temp,'demo'),server=await createHttpTestServer();let db,control
 try{
  const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:90000});assert.equal(built.status,0,built.stderr)
  const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000'
  control=new DatabaseSync(join(dest,'data/control.db'));control.exec('PRAGMA busy_timeout=5000')
  const slug=readdirSync(join(dest,'data/tenants'))[0];db=new DatabaseSync(join(dest,'data/tenants',slug,'eskiz.db'));db.exec('PRAGMA busy_timeout=5000;PRAGMA foreign_keys=ON')
  const member=control.prepare('SELECT * FROM members LIMIT 1').get()
  const token=(role,name)=>{const id=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(member.tenant_id,name,name+'@example.test',member.password_hash,role,'active').lastInsertRowid);const key='cycle-'+name;control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(key,member.tenant_id,id,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19));return {id,cookie:'psc_session='+key}}
  const manager=token('manager','cycle-manager'),picker=token('staff','cycle-picker'),worker=token('staff','cycle-worker')
  await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
  const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password:readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/Password: (.+)/)[1]})});assert.equal(login.status,200)
  const owner=login.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ')
  const req=async(path,body,method=body===undefined?'GET':'POST',cookie=manager.cookie)=>{const r=await fetch(server.base+'/api'+path,{method,headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)});return{status:r.status,body:await r.json()}}
  const ok=async(...args)=>{const r=await req(...args);assert([200,201].includes(r.status),JSON.stringify(r.body));return r.body}
  const denied=async(status,...args)=>{const r=await req(...args);assert.equal(r.status,status,JSON.stringify(r.body))}
  const contact=await ok('/contacts',{name:'Synthetic cycle customer'})
  const item=(await ok('/catalog/items',{article:'CYCLE-TEE',name:'Synthetic tee',kind:'product',unit:'piece',precision:0})).item
  const variant=(await ok('/catalog/items/'+item.id+'/variants',{sku:'CYCLE-TEE-M',parameters:{size:'M',color:'white'}})).variant
  const job=await ok('/jobs',{title:'Synthetic cycle order',contact_id:contact.id,quantities:'5 M'})
  const editor=await ok('/jobs/'+job.id+'/line-editor')
  await ok('/jobs/'+job.id,{line_sizes_base:editor.base,line_sizes:[{source_index:editor.rows.length?0:null,description:'Synthetic tee',garment:'Synthetic tee',sizes:{M:5},sku:variant.sku,catalog_variant_id:variant.id,color:'white',decoration:'DTF'}]},'PUT')
  const specPath='/order-workspace/job/'+job.id+'/spec-revisions',list=await ok(specPath)
  let revision=(await ok(specPath,{base_id:list.latest_id,source_hash:list.source_hash,request_id:randomUUID()})).revision
  assert.equal(revision.snapshot.positions[0].catalog_variant_id,variant.id)
  await ok(specPath+'/'+revision.id+'/events',{action:'submit',expected_status:'draft',hash:revision.hash,request_id:randomUUID()})
  revision=(await ok(specPath+'/'+revision.id+'/events',{action:'approve',expected_status:'submitted',hash:revision.hash,request_id:randomUUID(),source:'email',client_name:'Synthetic client',client_at:new Date().toISOString(),evidence:'Fixture approval'})).revision
  const sourcePath=specPath+'/'+revision.id+'/material-demands'
  const candidates=await ok(sourcePath),candidate=candidates.positions[0]
  assert.deepEqual([candidate.eligible,candidate.variant_id,candidate.quantity_minor],[true,variant.id,5])
  const request={request_id:randomUUID(),spec_sha256:revision.hash,position_index:0,review_sha256:candidate.review_sha256,source:'from_stock',reason:'Exact synthetic approved order blank',verified:true}
  const demand=(await ok(sourcePath,request)).demand
  const replay=await ok(sourcePath,request)
  assert.equal(replay.demand.uid,demand.uid);assert(replay.replayed)
  assert.equal(db.prepare('SELECT count(*) n FROM spec_material_demands').get().n,1)
  const warehouse=(await ok('/inventory/warehouses',{code:'CYCLE-W',name:'Synthetic warehouse'})).warehouse
  const cell=(await ok('/storage/locations',{kind:'bin',warehouse_id:warehouse.id,code:'01',name:'Synthetic cell'})).location
  await ok('/inventory/documents',{kind:'opening',request_id:randomUUID(),reason:'Count fixture',lines:[{warehouse_id:warehouse.id,variant_id:variant.id,quantity_minor:6,revision:0}]})
  await ok('/storage/commands',{kind:'place',request_id:randomUUID(),variant_id:variant.id,quantity_minor:6,to_uid:cell.uid,to_revision:0,reason:'Put in cell'})
  const position=()=>ok('/inventory/position?warehouse_id='+warehouse.id+'&variant_id='+variant.id)
  let pick=(await ok('/picking/tasks',{request_id:randomUUID(),demand_uid:demand.uid,warehouse_id:warehouse.id,assigned_id:picker.id,requested_minor:5,allow_partial:false,reason:'Order pick',lines:[{location_uid:cell.uid,quantity_minor:5,stock_revision:1}]})).task
  assert.deepEqual([(await position()).quantity_minor,(await position()).reserved_minor],[6,5])
  const pickPath='/picking/tasks/'+pick.uid,entry=pick.lines[0]
  await denied(403,pickPath+'/commands',{request_id:randomUUID(),kind:'pick',revision:pick.revision,line_uid:entry.uid,line_revision:entry.revision,stock_revision:entry.stock_revision,quantity_minor:5,reason:'Wrong role'},'POST',manager.cookie)
  pick=(await ok(pickPath+'/commands',{request_id:randomUUID(),kind:'pick',revision:pick.revision,line_uid:entry.uid,line_revision:entry.revision,stock_revision:entry.stock_revision,quantity_minor:5,reason:'Observed pick'},'POST',picker.cookie)).task
  const unitId=pick.lines[0].unit_id
  assert(unitId);assert.deepEqual([(await position()).quantity_minor,(await position()).allocated_minor,(await position()).reserved_minor,(await position()).cell_allocated_minor],[6,5,0,1])
  const u=(await ok('/handling-units/'+unitId)).unit
  assert.equal(u.quantity_minor,5)
  const location=async code=>(await ok('/handling-custody/locations',{warehouse_id:warehouse.id,code,name:code+' fixture',request_id:randomUUID()})).location
  const a=await location('PICK'),b=await location('PRINT')
  await ok('/handling-custody/commands',{kind:'place',request_id:randomUUID(),reason:'Put aside',unit_id:unitId,stock_revision:u.revision,custody_revision:0,to_location_id:a.id})
  const dispatched=await ok('/handling-custody/commands',{kind:'dispatch',request_id:randomUUID(),reason:'Hand to production',unit_id:unitId,stock_revision:u.revision,custody_revision:1,to_location_id:b.id,receiver_id:worker.id})
  const tr=dispatched.transfer
  await denied(409,'/handling-custody/commands',{kind:'receive',request_id:randomUUID(),reason:'Mismatch',dispatch_id:tr.id,custody_revision:tr.custody_revision,quantity_minor:4},'POST',worker.cookie)
  await ok('/handling-custody/commands',{kind:'receive',request_id:randomUUID(),reason:'Received actual contents',dispatch_id:tr.id,custody_revision:tr.custody_revision,quantity_minor:5},'POST',worker.cookie)
  assert.equal((await position()).quantity_minor,6)
  assert.equal((await ok('/handling-units/'+unitId)).unit.location_id,b.id)
  // Staff task execution reports good operation output but does not consume stock or approve finance.
  const op=(id,requires=[])=>({id,title:id,department_id:'print',quantity:'line',requires})
  const rules=(await ok('/production/route-rules',{expected_revision:0,request_id:randomUUID(),reason:'Cycle test',operations:[op('cut_print'),op('verify',[{operation_id:'cut_print',mode:'full'}])]}))
  const path='/production-demands/'+demand.uid+'/execution',inputs={ruleset_revision:rules.revision??1,facts:{},spec_revision_id:revision.id,position_index:0}
  const preview=await ok(path+'/preview',inputs)
  const exec=(await ok(path,{...inputs,review_sha256:preview.review_sha256,verified_release:true,release_note:'Reviewed exact approved spec and verified handoff',request_id:randomUUID()})).execution
  const snapshot=()=>JSON.stringify(['inventory_positions','inventory_documents','inventory_movements','handling_events','invoices','payments'].map(t=>db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()))
  const before=snapshot()
  for(const task of exec.tasks){
   const assigned=(await ok(path+'/tasks/'+task.task_id,{request_id:randomUUID(),action:'assign',assigned_id:worker.id,revision:0})).execution.tasks.find(x=>x.task_id===task.task_id)
   const started=(await ok(path+'/tasks/'+task.task_id,{request_id:randomUUID(),action:'start',revision:assigned.revision},'POST',worker.cookie)).execution.tasks.find(x=>x.task_id===task.task_id)
   const done=(await ok(path+'/tasks/'+task.task_id,{request_id:randomUUID(),action:'finish',quantity_minor:5,revision:started.revision},'POST',worker.cookie)).execution.tasks.find(x=>x.task_id===task.task_id)
   assert.equal(done.readiness.status,'complete')
  }
  assert.equal(snapshot(),before)
  assert.equal((await position()).quantity_minor,6);assert.equal((await position()).allocated_minor,5)
  // Tracking is an independent public projection, never a proof of collection or financial details.
  const track=await ok('/jobs/'+job.id+'/order-tracking',{action:'create',generation:0},'POST',owner)
  const uurl=new URL(track.url,server.base),key=new URLSearchParams(uurl.hash.slice(1)).get('k')
  const publicStatus=await fetch(server.base+uurl.pathname+uurl.search,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({k:key})})
  assert.equal(publicStatus.status,200)
  const status=await publicStatus.json();assert.equal(status.number,job.job_number);assert.notEqual(status.stage,'completed');assert(!Object.hasOwn(status,'customer'))
 }finally{db?.close();control?.close();await server.close();rmSync(temp,{recursive:true,force:true})}
})
