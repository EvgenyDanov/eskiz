import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {mkdtempSync,readFileSync,readdirSync,rmSync,mkdirSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {readDemoEmail} from './helpers/demo-credentials.mjs'

test('explicit reviewed route release and employee execution do not rewrite legacy orders, payments or inventory',{timeout:120000},async()=>{
 const temp=mkdtempSync(join(tmpdir(),'eskiz-exec-http-')),dest=join(temp,'demo'),server=await createHttpTestServer();let db,control
 try{
  const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:90000});assert.equal(built.status,0,built.stderr)
  const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000'
  control=new DatabaseSync(join(dest,'data/control.db'));control.exec('PRAGMA busy_timeout=5000')
  const slug=readdirSync(join(dest,'data/tenants'))[0];db=new DatabaseSync(join(dest,'data/tenants',slug,'eskiz.db'));db.exec('PRAGMA busy_timeout=5000;PRAGMA foreign_keys=ON')
  // Existing database before this additive module.
  db.exec('DROP TRIGGER production_execution_no_rebound_position;DROP TABLE production_execution_rebindings;DROP TABLE production_execution_events;DROP TABLE production_execution_tasks;DROP TABLE production_execution_plans')
  const member=control.prepare('SELECT * FROM members LIMIT 1').get()
  const token=(tenant,role,name)=>{const id=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(tenant,name,name+'@example.test',member.password_hash,role,'active').lastInsertRowid);const key='exec-test-'+name;control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(key,tenant,id,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19));return {id,cookie:'psc_session='+key}}
  const worker=token(member.tenant_id,'staff','exec-worker'),other=token(member.tenant_id,'staff','exec-other-worker'),manager=token(member.tenant_id,'manager','exec-manager')
  const tenant2=Number(control.prepare('INSERT INTO tenants(slug,shop_name,owner_email,password_hash,embed_key) VALUES(?,?,?,?,?)').run('exec-other','Other fixture','exec-other@example.test',member.password_hash,'exec-other-key').lastInsertRowid)
  const foreign=token(tenant2,'owner','exec-other-owner');mkdirSync(join(dest,'data/tenants/exec-other'))
  db.prepare('VACUUM INTO ?').run(join(dest,'data/tenants/exec-other/eskiz.db'))
  const start=()=>server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']});await start()
  const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password:readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/Password: (.+)/)[1]})});assert.equal(login.status,200)
  const owner=login.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ')
  const req=async(path,body,cookie=owner)=>{const r=await fetch(server.base+'/api'+path,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)});return{status:r.status,headers:r.headers,body:await r.json()}}
  const expect=async(status,...args)=>{const r=await req(...args);assert.equal(r.status,status,JSON.stringify(r.body));return r.body}
  const contact=Number(db.prepare('INSERT INTO contacts(name) VALUES(?)').run('Execution test buyer').lastInsertRowid)
  const makeJob=(number,lines)=>Number(db.prepare('INSERT INTO jobs(contact_id,job_number,title,status,stage,line_sizes,sizes) VALUES(?,?,?,?,?,?,?)').run(contact,number,'Execution fixture','active','production',JSON.stringify(lines),'{}').lastInsertRowid)
  const job=makeJob('EXEC-1',[{description:'Custom tee',sku:'TEST-EXEC-A',sizes:{M:5}},{description:'Hoodie',sizes:{M:2,L:3}}])
  const legacy=makeJob('EXEC-LEGACY',[{description:'Legacy',sizes:{M:5}}])
  db.prepare('INSERT INTO production_jobs(job_id) VALUES(?)').run(legacy)
  db.prepare("INSERT INTO production_tasks(job_id,title,department,stage,position,status) VALUES(?,?,?,?,?,?)").run(legacy,'Legacy task','Sewing','production',1,'pending')
  const item=(await expect(201,'/inventory/items',{article:'TEST-EXEC',name:'Custom shirt',kind:'product',unit:'piece',precision:0,supply_mode:'mixed'})).item
  const variant=(await expect(201,'/inventory/items/'+item.id+'/variants',{sku:'TEST-EXEC-A',parameters:{size:'M'}})).variant
  const makeDemand=async(j,request_id,qty=5)=> (await expect(201,j?'/production-demands/job/'+j:'/production-demands/stock',{request_id,variant_id:variant.id,quantity_minor:qty,source:'manufactured',purpose:'Production fixture'})).demand
  const demand=await makeDemand(job,'exec-demand-001')
  const duplicate=await makeDemand(job,'exec-demand-002')
  const old=await makeDemand(legacy,'exec-demand-legacy')
  const stock=await makeDemand(null,'exec-demand-stock')
  const base=d=>'/production-demands/'+d.uid+'/execution',specPath=j=>'/order-workspace/job/'+j+'/spec-revisions'
  const capture=async j=>{const p=specPath(j),l=await expect(200,p);return (await expect(200,p,{base_id:l.latest_id,source_hash:l.source_hash,request_id:randomUUID()})).revision}
  const approve=async(j,r)=>{
    const p=specPath(j)+'/'+r.id+'/events'
    await expect(200,p,{action:'submit',expected_status:'draft',hash:r.hash,request_id:randomUUID()})
    return (await expect(200,p,{action:'approve',expected_status:'submitted',hash:r.hash,request_id:randomUUID(),source:'email',client_name:'Test client confidential',client_at:new Date().toISOString(),evidence:'PRIVATE APPROVAL'})).revision
  }
  const op=(id,requires=[])=>({id,title:id,department_id:id==='pack'?'packing':'sewing',quantity:'line',requires})
  await expect(201,'/production/departments',{code:'sewing-lab',name:'Швейный цех',route_department_id:'sewing',legacy_department:null})
  await expect(201,'/production/departments',{code:'pack-lab',name:'Архивная упаковка',route_department_id:'packing',legacy_department:null})
  // Archived identity remains immutable; a future historical route may still carry this code.
  const archived=await fetch(server.base+'/api/production/departments/pack-lab',{method:'PUT',headers:{Cookie:manager.cookie,'Content-Type':'application/json'},body:JSON.stringify({revision:1,archived:true})})
  assert.equal(archived.status,200)
  await expect(201,'/production/route-rules',{expected_revision:0,request_id:'exec-rule-v1',reason:'Pilot',operations:[op('cut'),op('sew',[{operation_id:'cut',mode:'quantity'}]),op('pack',[{operation_id:'sew',mode:'full'}])]})
  let rev=await capture(job)
  const inputs={ruleset_revision:1,facts:{},spec_revision_id:rev.id,position_index:0}
  await expect(401,base(demand),undefined,null)
  await expect(403,base(demand)+'/inputs',undefined,worker.cookie)
  await expect(404,base(demand),undefined,worker.cookie)
  await expect(409,base(demand)+'/preview',inputs)
  rev=await approve(job,rev)
  await expect(409,base(old)+'/preview',{...inputs,spec_revision_id:(await approve(legacy,await capture(legacy))).id})
  await expect(409,base(demand)+'/preview',{...inputs,position_index:1},manager.cookie)
  await expect(404,base(demand)+'/preview',inputs,foreign.cookie)
  const plan=await expect(200,base(demand)+'/preview',inputs,manager.cookie)
  assert.equal(plan.plan.spec_sha256,rev.hash);assert.equal(plan.plan.nodes.length,3);assert.equal(plan.binding.position_index,0)
  assert.equal(db.prepare('SELECT count(*) n FROM production_execution_plans').get().n,0)
  const immutable=['jobs','estimates','invoices','payments','production_tasks','production_events','production_jobs','inventory_documents','inventory_positions','production_demands','production_demand_events']
  const business=()=>JSON.stringify(immutable.map(t=>db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()))
  const before=business()
  const release={...inputs,review_sha256:plan.review_sha256,verified_release:true,release_note:'Manager verified product and release',request_id:'release-fixture-001'}
  await expect(403,base(demand),release,worker.cookie)
  await expect(400,base(demand),{...release,verified_release:false},manager.cookie)
  await expect(409,base(demand),{...release,review_sha256:'0'.repeat(64)},manager.cookie)
  const raced=await Promise.all([req(base(demand),release,manager.cookie),req(base(demand),release,manager.cookie)])
  assert.deepEqual(raced.map(r=>r.status).sort(),[200,201]);assert.equal(raced[0].body.execution.uid,raced[1].body.execution.uid)
  await expect(409,base(duplicate)+'/preview',inputs,manager.cookie)
  assert.equal(db.prepare('SELECT count(*) n FROM production_execution_tasks').get().n,3)
  await expect(409,'/production/jobs/'+job+'/tasks',{revision:0,title:'Duplicate legacy',department:'Sewing',stage:'production',gate:'',position:0})
  const e=await expect(200,base(demand),undefined,manager.cookie)
  assert.deepEqual(e.tasks.map(t=>[t.department_id,t.department_name]),[['sewing','Швейный цех'],['sewing','Швейный цех'],['packing',null]])
  const storedBefore=db.prepare('SELECT plan,plan_sha256 FROM production_execution_plans LIMIT 1').get()
  const renamed=await fetch(server.base+'/api/production/departments/sewing-lab',{method:'PUT',headers:{Cookie:manager.cookie,'Content-Type':'application/json'},body:JSON.stringify({revision:1,name:'Швейный отдел'})})
  assert.equal(renamed.status,200)
  assert.deepEqual(db.prepare('SELECT plan,plan_sha256 FROM production_execution_plans LIMIT 1').get(),storedBefore)
  const task=op=>e.tasks.find(t=>t.operation_id===op).task_id
  const change=async(op,body,cookie,status=201)=>expect(status,base(demand)+'/tasks/'+task(op),{request_id:randomUUID(),...body},cookie)
  let a=await change('cut',{action:'assign',assigned_id:worker.id,revision:0},manager.cookie)
  await change('sew',{action:'assign',assigned_id:worker.id,revision:0},manager.cookie)
  await change('pack',{action:'assign',assigned_id:foreign.id,revision:0},manager.cookie,400)
  const mine=await expect(200,'/production/executions/mine',undefined,worker.cookie);assert.equal(mine.rows.length,1)
  assert.equal(mine.page,1);assert.deepEqual(mine.rows[0].tasks.map(t=>t.state),['candidate','blocked'])
  assert.deepEqual(mine.rows[0].tasks.map(t=>t.available_minor),[5,0])
  assert(mine.rows[0].tasks.every(t=>t.department_id==='sewing'&&t.department_name==='Швейный отдел'))
  assert(mine.rows[0].tasks.every(t=>!Object.hasOwn(t,'events')&&!Object.hasOwn(t,'assigned_id')))
  assert(!JSON.stringify(mine).includes('PRIVATE APPROVAL'))
  assert.equal((await expect(200,'/production/executions/mine',undefined,manager.cookie)).rows.length,0)
  assert.equal((await expect(200,'/production/executions/mine',undefined,other.cookie)).rows.length,0)
  assert.equal((await expect(200,'/production/executions/mine',undefined,foreign.cookie)).rows.length,0)
  assert.equal((await expect(200,'/production/executions/mine?page=2',undefined,worker.cookie)).rows.length,0)
  await expect(400,'/production/executions/mine?page=0',undefined,worker.cookie)
  await expect(404,base(demand),undefined,other.cookie)
  await expect(404,base(demand),undefined,foreign.cookie)
  const w=await expect(200,base(demand),undefined,worker.cookie)
  assert.equal(w.tasks.length,2);assert(w.tasks.every(t=>t.department_id==='sewing'&&t.department_name==='Швейный отдел'));assert(!JSON.stringify(w).includes('PRIVATE APPROVAL'));assert(!JSON.stringify(w).includes('release_note'));assert(!Object.hasOwn(w,'members'))
  const revision=(result,op)=>result.execution.tasks.find(t=>t.operation_id===op).revision
  let cutRev=revision(a,'cut'),sewRev=w.tasks.find(t=>t.operation_id==='sew').revision
  await change('cut',{action:'start',revision:cutRev},manager.cookie,403)
  await change('sew',{action:'start',revision:sewRev},worker.cookie,409)
  a=await change('cut',{action:'start',revision:cutRev},worker.cookie);cutRev=revision(a,'cut')
  assert.equal((await expect(200,'/production/executions/mine',undefined,worker.cookie)).rows[0].tasks[0].state,'running')
  await change('cut',{action:'assign',assigned_id:other.id,revision:cutRev},manager.cookie,409)
  const requestId='exec-report-partial-1'
  a=await change('cut',{action:'finish',quantity_minor:3,revision:cutRev,request_id:requestId},worker.cookie)
  await change('cut',{action:'finish',quantity_minor:3,revision:cutRev,request_id:requestId},worker.cookie,200)
  await change('cut',{action:'finish',quantity_minor:4,revision:cutRev,request_id:requestId},worker.cookie,409)
  cutRev=revision(a,'cut')
  a=await change('sew',{action:'start',revision:sewRev},worker.cookie);sewRev=revision(a,'sew')
  await change('sew',{action:'finish',quantity_minor:4,revision:sewRev},worker.cookie,409)
  a=await change('sew',{action:'finish',quantity_minor:3,revision:sewRev},worker.cookie);sewRev=revision(a,'sew')
  assert.equal(a.execution.tasks.find(t=>t.operation_id==='sew').readiness.remaining_minor,2)
  await change('sew',{action:'start',revision:sewRev},worker.cookie,409)
  a=await change('cut',{action:'start',revision:cutRev},worker.cookie);cutRev=revision(a,'cut')
  assert.equal((await expect(200,'/production/executions/mine',undefined,worker.cookie)).rows[0].tasks[0].state,'running')
  assert.equal(business(),before,'Execution does not modify existing order, inventory or legacy production records')
  db.prepare('UPDATE jobs SET title=? WHERE id=?').run('Changed specification',job)
  let held=await expect(200,base(demand),undefined,worker.cookie);assert(held.held_reason)
  const heldQueue=(await expect(200,'/production/executions/mine',undefined,worker.cookie)).rows[0].tasks
  assert.deepEqual(heldQueue.map(t=>t.state),['held','held'])
  assert.deepEqual(heldQueue.map(t=>t.available_minor),[0,0]);assert.equal(heldQueue[0].running,true)
  await change('cut',{action:'finish',quantity_minor:2,revision:cutRev},worker.cookie,409)
  a=await change('cut',{action:'pause',revision:cutRev},manager.cookie)
  assert.equal(a.execution.tasks.find(t=>t.operation_id==='cut').running,false)
  assert.equal(a.execution.tasks.find(t=>t.operation_id==='cut').events.at(-1).actor_id,manager.id)
  assert.equal(a.execution.tasks.find(t=>t.operation_id==='cut').completed_minor,3)
  const stockInputs={ruleset_revision:1,facts:{}}
  const stockPreview=await expect(200,base(stock)+'/preview',stockInputs,manager.cookie)
  const released=await expect(201,base(stock),{...stockInputs,review_sha256:stockPreview.review_sha256,verified_release:true,release_note:'Internal production authorized',request_id:'stock-release-1'},manager.cookie)
  assert.equal(released.execution.spec_revision_id,null)
  const stockAction=async(op,body,cookie,status=201)=>expect(status,base(stock)+'/tasks/'+released.execution.tasks.find(t=>t.operation_id===op).task_id,{...body,request_id:randomUUID()},cookie)
  let stockRevs={}
  for(const op of ['cut','sew','pack']){
    const assigned=await stockAction(op,{action:'assign',assigned_id:worker.id,revision:0},manager.cookie)
    stockRevs[op]=revision(assigned,op)
  }
  await stockAction('pack',{action:'start',revision:stockRevs.pack},worker.cookie,409)
  for(const op of ['cut','sew','pack']){
    const started=await stockAction(op,{action:'start',revision:stockRevs[op]},worker.cookie)
    const done=await stockAction(op,{action:'finish',quantity_minor:5,revision:revision(started,op)},worker.cookie)
    assert.equal(done.execution.tasks.find(t=>t.operation_id===op).readiness.status,'complete')
    const myStock=(await expect(200,'/production/executions/mine',undefined,worker.cookie)).rows.find(d=>d.uid===stock.uid)
    assert.equal(myStock.tasks.find(t=>t.task_id===done.execution.tasks.find(t=>t.operation_id===op).task_id).state,'complete')
    stockRevs[op]=revision(done,op)
  }
  await stockAction('pack',{action:'start',revision:stockRevs.pack},worker.cookie,409)
  // Integrated route -> physically confirmed inventory -> allocation in a QR handling unit.
  // Reports alone cannot mint a warehouse balance; explicit receipt/count remains independent.
  const warehouse=(await expect(201,'/inventory/warehouses',{code:'EXEC-HU',name:'Execution staging'})).warehouse
  const positionPath='/inventory/position?warehouse_id='+warehouse.id+'&variant_id='+variant.id
  assert.equal((await expect(200,positionPath)).known,false)
  const huCreate={kind:'create',request_id:randomUUID(),reason:'Physical container',demand_uid:stock.uid,warehouse_id:warehouse.id}
  await expect(409,'/handling-commands',huCreate)
  const opening={kind:'opening',request_id:randomUUID(),reason:'Verified physical quantity',lines:[{warehouse_id:warehouse.id,variant_id:variant.id,revision:0,quantity_minor:5}]}
  await expect(201,'/inventory/documents',opening)
  const hu=(await expect(201,'/handling-commands',huCreate)).units[0]
  assert.equal(hu.quantity_minor,0)
  const packBody={kind:'pack',request_id:randomUUID(),reason:'Put confirmed pieces inside',unit_id:hu.id,revision:1,quantity_minor:5}
  await expect(201,'/handling-commands',packBody)
  const packed=await expect(200,positionPath);assert.deepEqual([packed.quantity_minor,packed.allocated_minor,packed.unpacked_minor],[5,5,0])
  await expect(409,'/inventory/documents',{kind:'issue',request_id:randomUUID(),reason:'Cannot issue packaged stock as loose',lines:[{warehouse_id:warehouse.id,variant_id:variant.id,revision:1,quantity_minor:1}]})
  await expect(201,'/production-demands/'+stock.uid+'/cancel',{request_id:'execution-stock-cancel',revision:1,reason:'Close source demand'})
  const stockHold=await expect(200,base(stock),undefined,worker.cookie);assert(stockHold.held_reason);assert(stockHold.tasks.every(t=>t.completed_minor===5))
  assert.equal((await expect(200,'/handling-units/'+hu.id)).unit.quantity_minor,5)
  await expect(201,'/handling-commands',{kind:'unpack',request_id:randomUUID(),reason:'Return cancelled demand to loose stock',unit_id:hu.id,revision:2,quantity_minor:5})
  const unpacked=await expect(200,positionPath);assert.deepEqual([unpacked.quantity_minor,unpacked.allocated_minor,unpacked.unpacked_minor],[5,0,5])
  await expect(201,'/handling-commands',{kind:'close',request_id:randomUUID(),reason:'Close empty container',unit_id:hu.id,revision:3})

  assert.equal((await expect(200,base(demand),undefined,worker.cookie)).tasks.find(t=>t.operation_id==='cut').completed_minor,3)
  assert.throws(()=>db.prepare('UPDATE production_execution_plans SET release_note=?').run('Tamper'),/immutable/)
  assert.throws(()=>db.prepare('DELETE FROM production_execution_events').run(),/immutable/)
  await server.stop();await start()
  held=await expect(200,base(demand),undefined,worker.cookie)
  assert.equal(held.tasks.find(t=>t.operation_id==='cut').completed_minor,3)
  assert.equal(held.tasks.find(t=>t.operation_id==='sew').completed_minor,3)
 }finally{db?.close();control?.close();await server.close();rmSync(temp,{recursive:true,force:true,maxRetries:10,retryDelay:200})}
})
