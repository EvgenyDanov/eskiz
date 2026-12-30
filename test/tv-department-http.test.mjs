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

test('department TV is exact, role scoped, tenant-isolated and preserves general wallboard',{timeout:120000},async()=>{
 const temp=mkdtempSync(join(tmpdir(),'eskiz-exec-http-')),dest=join(temp,'demo'),server=await createHttpTestServer();let db,control
 try{
  const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:90000});assert.equal(built.status,0,built.stderr)
  const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000'
  control=new DatabaseSync(join(dest,'data/control.db'));control.exec('PRAGMA busy_timeout=5000')
  const slug=readdirSync(join(dest,'data/tenants'))[0];db=new DatabaseSync(join(dest,'data/tenants',slug,'eskiz.db'));db.exec('PRAGMA busy_timeout=5000;PRAGMA foreign_keys=ON')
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
  const contact=Number(db.prepare('INSERT INTO contacts(name,company) VALUES(?,?)').run('PRIVATE CONTACT','PRIVATE COMPANY').lastInsertRowid)
  const makeJob=(number,lines)=>Number(db.prepare('INSERT INTO jobs(contact_id,job_number,title,status,stage,line_sizes,sizes) VALUES(?,?,?,?,?,?,?)').run(contact,number,'PRIVATE JOB TITLE','active','production',JSON.stringify(lines),'{"M":99}').lastInsertRowid)
  const j=makeJob('TV-LEGACY',[{description:'Private',sizes:{M:5}}])
  const routeJob=makeJob('TV-ROUTE',[{description:'Private article',sku:'TEST-TV-SKU',sizes:{M:5}}])
  const orphan=makeJob('TV-NO-DEPT',[{description:'Unlinked',sizes:{M:5}}])
  db.prepare("UPDATE jobs SET decoration='sewing' WHERE id=?").run(orphan)
  db.prepare('INSERT INTO production_jobs(job_id,timing) VALUES(?,?)').run(j,JSON.stringify({enabled:true,day_basis:'calendar',production_date:'2026-01-03'}))
  const task=(title,department,position,status='pending',timing='{}')=>db.prepare("INSERT INTO production_tasks(job_id,title,department,stage,position,status,timing,completed_at) VALUES(?,?,?,'new',?,?,?,CASE WHEN ?='done' THEN CURRENT_TIMESTAMP END)").run(j,title,department,position,status,timing,status)
  task('OTHER DEPARTMENT','other-dept',0);task('Legacy sewing operation','sewing',1,'pending','{"due_date":"2026-01-03"}');task('Legacy sewing completed','sewing',2,'done')
  const legacyQuery='/tv?department='+encodeURIComponent('legacy:sewing')
  const routeQuery='/tv?department='+encodeURIComponent('route:sewing')
  await expect(401,'/tv/departments',undefined,null);await expect(401,legacyQuery,undefined,null)
  await expect(400,'/tv?department=',undefined,manager.cookie)
  await expect(400,'/tv?department=legacy:sewing&department=legacy:other-dept',undefined,manager.cookie)
  await expect(404,'/tv?department=legacy:not-real',undefined,manager.cookie)
  await expect(404,legacyQuery,undefined,foreign.cookie)
  let opts=await expect(200,'/tv/departments',undefined,worker.cookie);assert(opts.departments.some(d=>d.id==='legacy:sewing'));assert(!opts.departments.some(d=>d.id==='route:sewing'))
  let l=await expect(200,legacyQuery,undefined,worker.cookie);assert.equal(l.stats.active_tasks,1);assert.equal(l.stats.waiting,1);assert.equal(l.stats.completed_week,1)
  assert.equal(l.columns.find(c=>c.key==='waiting').jobs[0].title,'Legacy sewing operation')
  assert.equal(l.columns.find(c=>c.key==='waiting').jobs[0].due_date,'2026-01-03')
  assert.equal(l.money,null);assert.deepEqual(l.recent,[])
  const safe=x=>{const s=JSON.stringify(x);for(const token of ['PRIVATE CONTACT','PRIVATE COMPANY','PRIVATE JOB TITLE','OTHER DEPARTMENT','TV-NO-DEPT','release_note','payment_review','revenue_mtd','invoice','binding','events'])assert(!s.includes(token),token)}
  safe(l)
  const active=await expect(200,'/tv',undefined,manager.cookie);assert(active.money);assert(!Object.hasOwn(active,'mode'));assert(active.columns.some(c=>c.key==='shipping'))
  assert.equal((await expect(200,'/tv',undefined,worker.cookie)).money,null)
  assert.equal((await expect(200,'/tv?money=0',undefined,manager.cookie)).money,null)
  const i=(await expect(201,'/inventory/items',{article:'TEST-TV',name:'Private item description',kind:'product',unit:'piece',precision:0})).item
  const v=(await expect(201,'/inventory/items/'+i.id+'/variants',{sku:'TEST-TV-SKU',parameters:{}})).variant
  const op=(id,title,department_id,requires=[])=>({id,title,department_id,quantity:'line',requires})
  await expect(201,'/production/route-rules',{expected_revision:0,request_id:'tv-rule-v1',reason:'PRIVATE RULE REASON',operations:[
   op('cut','Cut operation','other-route'),op('sew','Route sewing operation','sewing',[{operation_id:'cut',mode:'quantity'}]),op('pack','Route packing hidden','packing',[{operation_id:'sew',mode:'full'}])]})
  opts=await expect(200,'/tv/departments',undefined,worker.cookie)
  assert(opts.departments.some(d=>d.id==='legacy:sewing'));assert(opts.departments.some(d=>d.id==='route:sewing'))
  let r=await expect(200,routeQuery,undefined,manager.cookie);assert.equal(r.stats.active_tasks,0);assert.equal(r.visibility,'department')
  const demand=async(job,key)=> (await expect(201,job?'/production-demands/job/'+job:'/production-demands/stock',{request_id:key,variant_id:v.id,quantity_minor:5,source:'manufactured',purpose:'PRIVATE DEMAND'})).demand
  const stock=await demand(null,'tv-demand-stock'),customer=await demand(routeJob,'tv-demand-client')
  const specPath='/order-workspace/job/'+routeJob+'/spec-revisions',list=await expect(200,specPath)
  let rev=(await expect(200,specPath,{base_id:list.latest_id,source_hash:list.source_hash,request_id:randomUUID()})).revision
  await expect(200,specPath+'/'+rev.id+'/events',{action:'submit',expected_status:'draft',hash:rev.hash,request_id:randomUUID()})
  rev=(await expect(200,specPath+'/'+rev.id+'/events',{action:'approve',expected_status:'submitted',hash:rev.hash,request_id:randomUUID(),source:'email',client_name:'PRIVATE APPROVAL NAME',client_at:new Date().toISOString(),evidence:'PRIVATE APPROVAL'})).revision
  const release=async(d,extra={})=>{
   const base='/production-demands/'+d.uid+'/execution',inputs={ruleset_revision:1,facts:{},...extra}
   const preview=await expect(200,base+'/preview',inputs,manager.cookie)
   return (await expect(201,base,{...inputs,review_sha256:preview.review_sha256,verified_release:true,release_note:'PRIVATE RELEASE',request_id:randomUUID()},manager.cookie)).execution
  }
  const es=await release(stock),ec=await release(customer,{spec_revision_id:rev.id,position_index:0})
  const action=async(d,execution,op,body,cookie,status=201)=>expect(status,'/production-demands/'+d.uid+'/execution/tasks/'+execution.tasks.find(x=>x.operation_id===op).task_id,{...body,request_id:randomUUID()},cookie)
  let a=await action(stock,es,'cut',{action:'assign',assigned_id:worker.id,revision:0},manager.cookie)
  const revision=(output,op)=>output.execution.tasks.find(x=>x.operation_id===op).revision
  let cutRev=revision(a,'cut');a=await action(stock,es,'sew',{action:'assign',assigned_id:worker.id,revision:0},manager.cookie);let sewRev=revision(a,'sew')
  await action(customer,ec,'sew',{action:'assign',assigned_id:other.id,revision:0},manager.cookie)
  r=await expect(200,routeQuery,undefined,manager.cookie);assert.equal(r.stats.active_tasks,2);assert.equal(r.stats.waiting,2);assert.equal(r.money,null);assert(r.columns.flatMap(c=>c.jobs).every(t=>t.title==='Route sewing operation'&&t.pieces===null))
  safe(r);assert(!JSON.stringify(r).includes('PRIVATE RELEASE'));assert(!JSON.stringify(r).includes('PRIVATE APPROVAL'));assert(!JSON.stringify(r).includes('PRIVATE DEMAND'));assert(!JSON.stringify(r).includes('Cut operation'))
  let staffView=await expect(200,routeQuery,undefined,worker.cookie);assert.equal(staffView.stats.active_tasks,1);assert.equal(staffView.visibility,'assigned_execution_tasks');assert(!JSON.stringify(staffView).includes('TV-ROUTE'))
  await expect(404,routeQuery,undefined,foreign.cookie)
  a=await action(stock,es,'cut',{action:'start',revision:cutRev},worker.cookie);cutRev=revision(a,'cut')
  a=await action(stock,es,'cut',{action:'finish',quantity_minor:5,revision:cutRev},worker.cookie)
  staffView=await expect(200,routeQuery,undefined,worker.cookie);assert.equal(staffView.stats.ready,1)
  a=await action(stock,es,'sew',{action:'start',revision:sewRev},worker.cookie);sewRev=revision(a,'sew')
  staffView=await expect(200,routeQuery,undefined,worker.cookie);assert.equal(staffView.stats.running,1)
  a=await action(stock,es,'sew',{action:'finish',quantity_minor:5,revision:sewRev},worker.cookie)
  staffView=await expect(200,routeQuery,undefined,worker.cookie);assert.equal(staffView.stats.active_tasks,0);assert.equal(staffView.stats.completed_week,1)
  db.prepare('UPDATE jobs SET title=? WHERE id=?').run('CHANGED PRIVATE JOB',routeJob)
  r=await expect(200,routeQuery,undefined,manager.cookie);assert.equal(r.stats.active_tasks,1);assert.equal(r.stats.waiting,1);assert.equal(r.columns.find(c=>c.key==='waiting').jobs[0].held,true)
  const audit=()=>JSON.stringify(['jobs','production_tasks','production_execution_events','production_execution_plans','activities','inventory_positions','invoices','payments'].map(t=>db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()))
  const before=audit();await expect(200,routeQuery,undefined,manager.cookie);await expect(200,legacyQuery,undefined,staffView.cookie??worker.cookie);assert.equal(audit(),before)
 }finally{db?.close();control?.close();await server.close();rmSync(temp,{recursive:true,force:true,maxRetries:10,retryDelay:200})}
})
