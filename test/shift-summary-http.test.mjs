import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {mkdtempSync,readFileSync,readdirSync,mkdirSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {spawnSync} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {initShiftSummarySchema} from '../lib/shift-summary-schema.mjs'
test('shift summary schema repeatable and isolated',()=>{const db=new DatabaseSync(':memory:');try{db.exec('CREATE TABLE schema_migrations(name TEXT PRIMARY KEY)');initShiftSummarySchema(db);initShiftSummarySchema(db);assert.equal(db.prepare('SELECT count(*) n FROM shift_summary_events').get().n,0)}finally{db.close()}})
test('personal submitted summaries, reviewed corrections and own task references are tenant-bound and independent',{timeout:120000},async()=>{
 const temp=mkdtempSync(join(tmpdir(),'eskiz-shift-summary-')),dest=join(temp,'instance'),server=await createHttpTestServer();let db,control
 try{
  const build=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:90000});assert.equal(build.status,0,build.stderr)
  const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000';control=new DatabaseSync(join(dest,'data/control.db'));db=new DatabaseSync(join(dest,'data/tenants',readdirSync(join(dest,'data/tenants'))[0],'eskiz.db'));db.exec('PRAGMA foreign_keys=ON;PRAGMA busy_timeout=5000;UPDATE automations SET enabled=0')
  const member=control.prepare('SELECT * FROM members LIMIT 1').get(),token=(tenant,role,name)=>{
   const id=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(tenant,name,name+'@example.test',member.password_hash,role,'active').lastInsertRowid),key='fixture-shift-'+name
   control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(key,tenant,id,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19));return {id,cookie:'psc_session='+key}
  }
  const staff=token(member.tenant_id,'staff','shift-staff'),staff2=token(member.tenant_id,'staff','shift-other-staff'),manager=token(member.tenant_id,'manager','shift-manager')
  const tenant2=Number(control.prepare('INSERT INTO tenants(slug,shop_name,owner_email,password_hash,embed_key) VALUES(?,?,?,?,?)').run('shift-other','Other fixture','shift-other@example.test',member.password_hash,'shift-other-key').lastInsertRowid),other=token(tenant2,'owner','other-owner')
  mkdirSync(join(dest,'data/tenants/shift-other'));db.prepare('VACUUM INTO ?').run(join(dest,'data/tenants/shift-other/eskiz.db'))
  const start=()=>server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']});await start()
  const base='/api/production/shift-summaries',req=async(path=base,body,who=staff,extra={})=>{const r=await fetch(server.base+path,{method:body===undefined?'GET':'POST',headers:{...(who?{Cookie:who.cookie}:{}),...(body===undefined?{}:{'Content-Type':'application/json'}),...extra},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)});return {status:r.status,body:await r.json(),headers:r.headers}}
  const ok=async(...args)=>{const r=await req(...args);assert([200,201].includes(r.status),JSON.stringify(r.body));return r.body}
  const deny=async(status,...args)=>{const r=await req(...args);assert.equal(r.status,status,JSON.stringify(r.body));return r.body}
  const opts=await ok(base+'/options');assert.equal(opts.actor_id,staff.id);assert.equal(opts.not_timesheet,true);assert.equal(opts.can_manage,false)
  await deny(401,base,undefined,null);await deny(403,base+'?scope=team',undefined,staff)
  await deny(403,base+'/options',undefined,staff,{Authorization:'Bearer invalid'})
  await ok('/api/production/departments',{code:'SHIFT-SEW',name:'Sewing fixture'},manager)
  const options=await ok(base+'/options');assert(options.departments.some(d=>d.id==='registry:SHIFT-SEW'))
  // Use real reviewed stock replenishment route/task, not a forged task reference.
  const item=(await ok('/api/inventory/items',{article:'SHIFT-ITEM',name:'Fixture',kind:'product',unit:'piece',precision:0},manager)).item
  const variant=(await ok('/api/inventory/items/'+item.id+'/variants',{sku:'SHIFT-ITEM-M',parameters:{}},manager)).variant
  const demand=(await ok('/api/production-demands/stock',{request_id:randomUUID(),variant_id:variant.id,quantity_minor:5,source:'manufactured',purpose:'Fixture activity'},manager)).demand
  await ok('/api/production/route-rules',{expected_revision:0,request_id:randomUUID(),reason:'Fixture',operations:[{id:'cut',title:'Cut fixture',department_id:'sewing',quantity:'line',requires:[]}]},manager)
  const routeUrl='/api/production-demands/'+demand.uid+'/execution',inputs={ruleset_revision:1,facts:{}}
  const preview=await ok(routeUrl+'/preview',inputs,manager);let execution=(await ok(routeUrl,{...inputs,review_sha256:preview.review_sha256,verified_release:true,release_note:'Fixture',request_id:randomUUID()},manager)).execution
  const task=execution.tasks[0],act=async(action,who,extra={})=>{const t=execution.tasks[0];execution=(await ok(routeUrl+'/tasks/'+t.task_id,{request_id:randomUUID(),revision:t.revision,action,...extra},who)).execution}
  await act('assign',manager,{assigned_id:staff.id});assert((await ok(base+'/options')).task_refs.some(t=>t.task_id===task.task_id));assert(!(await ok(base+'/options',undefined,staff2)).task_refs.some(t=>t.task_id===task.task_id))
  await act('start',staff);await act('finish',staff,{quantity_minor:1});await act('assign',manager,{assigned_id:staff2.id})
  assert((await ok(base+'/options')).task_refs.some(t=>t.task_id===task.task_id),'Own closed session remains eligible after reassignment')
  const untouched=()=>JSON.stringify(['jobs','invoices','payments','estimates','inventory_documents','inventory_positions','production_execution_plans','production_execution_tasks','production_execution_events'].map(t=>db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all())),before=untouched()
  const input={request_id:randomUUID(),report_date:options.today,minutes:480,department_id:'registry:SHIFT-SEW',notes:'Personal work notes',task_ids:[task.task_id]}
  await deny(400,base,{...input,minutes:0});await deny(400,base,{...input,department_id:'guessed'});await deny(400,base,{...input,task_ids:[999999]});await deny(400,base,{...input,employee_id:staff2.id});await deny(400,base,{...input,report_date:'2999-01-01'});await deny(403,base,input,staff,{'Sec-Fetch-Site':'cross-site'})
  const [a,b]=await Promise.all([req(base,input),req(base,input)]);assert.deepEqual([a.status,b.status].sort(),[200,201]);const report=a.body.report;assert.equal(report.uid,b.body.report.uid);assert.equal(report.employee_id,staff.id);assert.equal(report.minutes,480);assert.equal(report.task_refs[0].task_id,task.task_id)
  const path=base+'/'+report.uid,events=path+'/events';await deny(409,base,{...input,request_id:randomUUID()});await deny(409,base,{...input,minutes:500})
  assert.equal((await ok(base)).items.length,1);assert.equal((await ok(base,undefined,staff2)).items.length,0);assert.equal((await ok(base+'?scope=team',undefined,manager)).items.length,1);assert.equal((await ok(base+'?scope=team',undefined,other)).items.length,0)
  await deny(404,path,undefined,staff2);await deny(404,path,undefined,other)
  const review={request_id:randomUUID(),action:'reviewed',expected_revision:1,reason:'Reviewed self-reported summary only'}
  await deny(403,events,review,staff);assert.equal((await ok(events,review,manager)).report.status,'reviewed');assert.equal((await ok(events,review,manager)).replayed,true)
  const correction={request_id:randomUUID(),action:'corrected',expected_revision:2,reason:'Corrected stated duration',minutes:465,department_id:input.department_id,notes:'Revised work notes',task_ids:[task.task_id]}
  await deny(404,events,correction,staff2);const corrected=await ok(events,correction,staff);assert.equal(corrected.report.status,'submitted');assert.equal(corrected.report.minutes,465);assert.equal(corrected.history.length,3);assert.equal(corrected.history.at(-1).snapshot.minutes,480)
  await deny(409,events,{...correction,request_id:randomUUID()},staff)
  const requestCorrection={request_id:randomUUID(),action:'correction_requested',expected_revision:3,reason:'Clarify work notes'};assert.equal((await ok(events,requestCorrection,manager)).report.status,'correction_requested')
  const managerCorrection={...correction,request_id:randomUUID(),expected_revision:4,reason:'Manager correction with employee',minutes:450};const final=await ok(events,managerCorrection,manager);assert.equal(final.report.employee_id,staff.id);assert.equal(final.history[0].actor_id,manager.id);assert.equal(final.report.minutes,450)
  assert.equal(untouched(),before,'Shift reports create no stock, route facts, payroll or financial changes');assert.throws(()=>db.prepare('UPDATE shift_summary_events SET reason=?').run('tamper'),/immutable/);assert.throws(()=>db.exec('DELETE FROM shift_summaries'),/immutable/)
  await server.stop();await start();assert.equal((await ok(path)).report.minutes,450);assert.equal((await ok(events,managerCorrection,manager)).replayed,true)
 }finally{db?.close();control?.close();await server.close();rmSync(temp,{recursive:true,force:true})}
})
