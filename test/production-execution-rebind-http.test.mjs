import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {mkdtempSync,readFileSync,readdirSync,rmSync,mkdirSync,writeFileSync} from 'node:fs'
import {randomUUID,createHash} from 'node:crypto'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {readDemoEmail} from './helpers/demo-credentials.mjs'

test('unchanged exact revision-bound position resumes without new tasks; ambiguous, hidden, shared and legacy changes fail closed',{timeout:120000},async()=>{
 const temp=mkdtempSync(join(tmpdir(),'eskiz-rebind-http-')),dest=join(temp,'demo'),server=await createHttpTestServer();let db,control
 try{
  const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:90000});assert.equal(built.status,0,built.stderr)
  const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000'
  control=new DatabaseSync(join(dest,'data/control.db'));control.exec('PRAGMA busy_timeout=5000')
  const slug=readdirSync(join(dest,'data/tenants'))[0];db=new DatabaseSync(join(dest,'data/tenants',slug,'eskiz.db'));db.exec('PRAGMA busy_timeout=5000;PRAGMA foreign_keys=ON')
  const member=control.prepare('SELECT * FROM members LIMIT 1').get()
  const token=(tenant,role,name)=>{const id=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(tenant,name,name+'@example.test',member.password_hash,role,'active').lastInsertRowid);const key='rebind-test-'+name;control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(key,tenant,id,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19));return {id,cookie:'psc_session='+key}}
  const worker=token(member.tenant_id,'staff','rebind-worker'),manager=token(member.tenant_id,'manager','rebind-manager')
  const tenant2=Number(control.prepare('INSERT INTO tenants(slug,shop_name,owner_email,password_hash,embed_key) VALUES(?,?,?,?,?)').run('rebind-other','Other fixture','rebind-other@example.test',member.password_hash,'rebind-other-key').lastInsertRowid)
  const foreign=token(tenant2,'owner','rebind-other-owner');mkdirSync(join(dest,'data/tenants/rebind-other'))
  db.prepare('VACUUM INTO ?').run(join(dest,'data/tenants/rebind-other/eskiz.db'))
  const start=()=>server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']});await start()
  const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password:readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/Password: (.+)/)[1]})});assert.equal(login.status,200)
  const owner=login.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ')
  const req=async(path,body,cookie=owner,method=body===undefined?'GET':'POST')=>{const r=await fetch(server.base+'/api'+path,{method,headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)});return{status:r.status,headers:r.headers,body:await r.json()}}
  const expect=async(status,...args)=>{const r=await req(...args);assert.equal(r.status,status,JSON.stringify(r.body));return r.body}
  const error=async(code,...args)=>{const r=await req(...args);assert.equal(r.status,409,JSON.stringify(r.body));assert.equal(r.body.code,code);return r.body}
  const contact=Number(db.prepare('INSERT INTO contacts(name) VALUES(?)').run('Revision test buyer').lastInsertRowid)
  const createJob=(number,lines)=>Number(db.prepare('INSERT INTO jobs(contact_id,job_number,title,status,stage,line_sizes,sizes) VALUES(?,?,?,?,?,?,?)').run(contact,number,'Revision fixture','active','production',JSON.stringify(lines),'{}').lastInsertRowid)
  const item=(await expect(201,'/inventory/items',{article:'REBIND-SHIRT',name:'Custom shirt',kind:'product',unit:'piece',precision:0,supply_mode:'mixed'})).item
  const tshirt=(await expect(201,'/inventory/items/'+item.id+'/variants',{sku:'REBIND-SHIRT-A',parameters:{size:'M'}})).variant
  const hoodie=(await expect(201,'/inventory/items/'+item.id+'/variants',{sku:'REBIND-HOODIE-A',parameters:{size:'L'}})).variant
  const makeDemand=async(j,variant,quantity=5)=> (await expect(201,'/production-demands/job/'+j,{request_id:randomUUID(),variant_id:variant.id,quantity_minor:quantity,source:'manufactured',purpose:'Revision fixture'})).demand
  const base=d=>'/production-demands/'+d.uid+'/execution',specPath=j=>'/order-workspace/job/'+j+'/spec-revisions'
  const capture=async j=>{const p=specPath(j),l=await expect(200,p);return (await expect(200,p,{base_id:l.latest_id,source_hash:l.source_hash,request_id:randomUUID()})).revision}
  const approve=async(j,r)=>{
    const p=specPath(j)+'/'+r.id+'/events'
    await expect(200,p,{action:'submit',expected_status:'draft',hash:r.hash,request_id:randomUUID()})
    return (await expect(200,p,{action:'approve',expected_status:'submitted',hash:r.hash,request_id:randomUUID(),source:'email',client_name:'Secret test client',client_at:new Date().toISOString(),evidence:'PRIVATE APPROVAL'})).revision
  }
  const op=(id,requires=[])=>({id,title:id,department_id:'sewing',quantity:'line',requires})
  await expect(201,'/production/route-rules',{expected_revision:0,request_id:'rebind-rule-v1',reason:'Pilot',operations:[op('cut'),op('sew',[{operation_id:'cut',mode:'quantity'}])]})
  const activate=async(d,r,i)=>{
    const inputs={ruleset_revision:1,facts:{},spec_revision_id:r.id,position_index:i}
    const p=await expect(200,base(d)+'/preview',inputs,manager.cookie)
    return (await expect(201,base(d),{...inputs,review_sha256:p.review_sha256,verified_release:true,release_note:'Reviewed original release and payment terms',request_id:randomUUID()},manager.cookie)).execution
  }
  const act=async(d,e,op,b,cookie=worker.cookie,status=201)=>{
    const task=e.tasks.find(t=>t.operation_id===op)
    return (await expect(status,base(d)+'/tasks/'+task.task_id,{request_id:randomUUID(),revision:task.revision,...b},cookie)).execution
  }
  const shirtLine={description:'T-shirt',garment:'T-shirt',sizes:{M:5}},hoodieLine={description:'Hoodie',garment:'Hoodie',sizes:{L:5}}
  const job=createJob('REBIND-MIX',[shirtLine,hoodieLine])
  await expect(200,'/jobs/'+job,{line_sizes:[shirtLine,hoodieLine]},owner,'PUT')
  const sd=await makeDemand(job,tshirt),hd=await makeDemand(job,hoodie)
  const v1=await approve(job,await capture(job));assert.equal(v1.snapshot.schema_version,2);assert.equal(v1.snapshot.raw_position_fingerprints.length,2)
  const st1=await expect(200,specPath(job)+'/'+v1.id,undefined,worker.cookie);assert(!Object.hasOwn(st1.revision.snapshot,'raw_position_fingerprints'));assert(!JSON.stringify(st1.diff).includes('raw_position_fingerprints'))
  let se=await activate(sd,v1,0),he=await activate(hd,v1,1)
  se=await act(sd,se,'cut',{action:'assign',assigned_id:worker.id},manager.cookie)
  se=await act(sd,se,'cut',{action:'start'})
  se=await act(sd,se,'cut',{action:'finish',quantity_minor:3})
  he=await act(hd,he,'cut',{action:'assign',assigned_id:worker.id},manager.cookie)
  he=await act(hd,he,'cut',{action:'start'})
  he=await act(hd,he,'cut',{action:'finish',quantity_minor:1})
  const oldTaskIds=(await expect(200,base(sd),undefined,manager.cookie)).tasks.map(t=>t.task_id),oldPlan=se.plan_sha256
  const nextHoodie={...hoodieLine,sizes:{L:6}}
  await expect(200,'/jobs/'+job,{line_sizes:[nextHoodie,shirtLine]},owner,'PUT')
  assert((await expect(200,base(sd),undefined,worker.cookie)).held_reason)
  await act(sd,se,'cut',{action:'start'},worker.cookie,409)
  const draft=await capture(job)
  await error('execution_spec_stale',base(sd)+'/rebind-preview',undefined,manager.cookie)
  const v2=await approve(job,draft)
  await expect(403,base(sd)+'/rebind-preview',undefined,worker.cookie)
  await expect(404,base(sd)+'/rebind-preview',undefined,foreign.cookie)
  await expect(401,base(sd)+'/rebind-preview',undefined,null)
  await error('execution_rebind_changed',base(hd)+'/rebind-preview',undefined,manager.cookie)
  const preview=await expect(200,base(sd)+'/rebind-preview',undefined,manager.cookie)
  assert.equal(preview.mode,'rebind_preview');assert.deepEqual([preview.review.from.index,preview.review.to.index],[0,1]);assert.equal(preview.review.from.id,v1.id);assert.equal(preview.review.to.id,v2.id)
  assert.equal(preview.review.to.hash,v2.hash);assert.equal(preview.review.raw_position_sha256,v1.snapshot.raw_position_fingerprints[0])
  assert.equal(db.prepare('SELECT count(*) n FROM production_execution_rebindings').get().n,0)
  const immutable=['jobs','estimates','invoices','payments','production_tasks','production_events','production_jobs','inventory_documents','inventory_positions','production_demands','production_demand_events','production_execution_plans','production_execution_tasks','production_execution_events']
  const snapshot=()=>JSON.stringify(immutable.map(t=>db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()))
  const body={review_sha256:preview.review_sha256,verified_rebind:true,reason:'Verified unchanged shirt, new recorded specification and payment terms',request_id:'rebind-a-1'}
  await expect(403,base(sd)+'/rebind',body,worker.cookie)
  await expect(400,base(sd)+'/rebind',{...body,verified_rebind:false},manager.cookie)
  await error('execution_review_changed',base(sd)+'/rebind',{...body,review_sha256:'0'.repeat(64)},manager.cookie)
  // Live source changed between preview and commit: stale exact digest cannot authorize.
  db.prepare('UPDATE jobs SET notes=? WHERE id=?').run('Unreviewed source change',job)
  await error('execution_spec_stale',base(sd)+'/rebind',body,manager.cookie)
  db.prepare("UPDATE jobs SET notes=NULL WHERE id=?").run(job)
  // Fixture's original notes may be empty string, restore exact stored value from the snapshot.
  db.prepare('UPDATE jobs SET notes=? WHERE id=?').run(v2.snapshot.fields.notes,job)
  const before=snapshot()
  const raced=await Promise.all([req(base(sd)+'/rebind',body,manager.cookie),req(base(sd)+'/rebind',body,manager.cookie)])
  assert.deepEqual(raced.map(r=>r.status).sort(),[200,201])
  se=raced[0].body.execution
  assert.equal(se.held_reason,null);assert.equal(se.spec_revision_id,v1.id);assert.equal(se.effective_spec_revision_id,v2.id);assert.equal(se.effective_position_index,1);assert.equal(se.plan_sha256,oldPlan);assert.deepEqual(se.tasks.map(t=>t.task_id),oldTaskIds)
  assert.equal(se.tasks[0].completed_minor,3);assert.equal(se.tasks[0].assigned_id,worker.id);assert.equal(se.rebind_history.length,1);assert.equal(se.rebind_history[0].from.id,v1.id);assert.equal(se.rebind_history[0].to.id,v2.id)
  assert.equal(snapshot(),before,'Rebinding appends only its audit record and cannot rewrite the plan, tasks, output, payments or inventory')
  await error('execution_request_conflict',base(sd)+'/rebind',{...body,reason:'Different'},manager.cookie)
  await error('execution_rebind_current',base(sd)+'/rebind-preview',undefined,manager.cookie)
  const liveWorker=await expect(200,base(sd),undefined,worker.cookie);assert.equal(liveWorker.held_reason,null);assert.equal(liveWorker.effective_spec_revision_id,v2.id);assert(!Object.hasOwn(liveWorker,'rebind_history'));assert(!JSON.stringify(liveWorker).includes('PRIVATE APPROVAL'))
  assert((await expect(200,base(hd),undefined,worker.cookie)).held_reason)
  await act(hd,he,'cut',{action:'start'},worker.cookie,409)
  se=await act(sd,se,'cut',{action:'start'})
  se=await act(sd,se,'cut',{action:'finish',quantity_minor:2})
  assert.equal(se.tasks[0].completed_minor,5)
  // Cross-module regression: analytics follows the effective specification binding without
  // counting the same output twice or resuming the changed position.
  const statistics=await expect(200,'/production/executions/stats',undefined,manager.cookie)
  const cutGroups=statistics.rows.filter(r=>r.operation_id==='cut')
  assert.equal(cutGroups.find(r=>r.status==='not_held')?.reported_minor,5)
  assert.equal(cutGroups.find(r=>r.status==='held')?.reported_minor,1)
  assert.equal(cutGroups.reduce((total,row)=>total+row.reported_minor,0),6)
  // A second legitimate rebind appends a link; the original plan does not move.
  await expect(200,'/jobs/'+job,{line_sizes:[shirtLine,{...hoodieLine,sizes:{L:7}}]},owner,'PUT')
  const v3=await approve(job,await capture(job))
  const p3=await expect(200,base(sd)+'/rebind-preview',undefined,manager.cookie)
  assert.equal(p3.review.from.id,v2.id);assert.equal(p3.review.to.id,v3.id);assert.equal(p3.review.previous_event_id,db.prepare('SELECT id FROM production_execution_rebindings').get().id)
  se=(await expect(201,base(sd)+'/rebind',{review_sha256:p3.review_sha256,verified_rebind:true,reason:'Second unchanged continuation',request_id:randomUUID()},manager.cookie)).execution
  assert.equal(se.effective_spec_revision_id,v3.id);assert.equal(se.tasks[0].completed_minor,5);assert.equal(se.rebind_history.length,2)
  // Later duplicate and reversion do not erase ambiguous intermediate positions.
  await expect(200,'/jobs/'+job,{line_sizes:[shirtLine,shirtLine,{...hoodieLine,sizes:{L:7}}]},owner,'PUT')
  await approve(job,await capture(job))
  await error('execution_rebind_ambiguous',base(sd)+'/rebind-preview',undefined,manager.cookie)
  await expect(200,'/jobs/'+job,{line_sizes:[shirtLine,{...hoodieLine,sizes:{L:7}}]},owner,'PUT')
  await approve(job,await capture(job))
  await error('execution_rebind_ambiguous',base(sd)+'/rebind-preview',undefined,manager.cookie)
  // Raw source change hidden by the historical projection is detected.
  const hiddenLine={...shirtLine,internal_print_recipe:'Fixture hidden old recipe'}
  const hiddenJob=createJob('REBIND-HIDDEN',[hiddenLine])
  const hiddenDemand=await makeDemand(hiddenJob,tshirt)
  const hv1=await approve(hiddenJob,await capture(hiddenJob));await activate(hiddenDemand,hv1,0)
  db.prepare('UPDATE jobs SET line_sizes=? WHERE id=?').run(JSON.stringify([{...hiddenLine,internal_print_recipe:'Fixture changed recipe'}]),hiddenJob)
  assert((await expect(200,base(hiddenDemand))).held_reason)
  const hv2=await approve(hiddenJob,await capture(hiddenJob))
  assert.deepEqual(hv2.snapshot.positions,hv1.snapshot.positions)
  assert.notDeepEqual(hv2.snapshot.raw_position_fingerprints,hv1.snapshot.raw_position_fingerprints)
  await error('execution_rebind_changed',base(hiddenDemand)+'/rebind-preview')
  // An unassigned artwork file affects shared evidence, even when a row is identical.
  const sharedJob=createJob('REBIND-SHARED',[shirtLine])
  const sharedDemand=await makeDemand(sharedJob,tshirt)
  const sv1=await approve(sharedJob,await capture(sharedJob));await activate(sharedDemand,sv1,0)
  const file='rebind-test-art.png',bytes=Buffer.from('synthetic file bytes')
  mkdirSync(join(dest,'public/uploads'),{recursive:true});writeFileSync(join(dest,'public/uploads',file),bytes)
  db.prepare('INSERT INTO art_assets(job_id,role,filename,original_name,mime,size,sha256,created_by) VALUES(?,?,?,?,?,?,?,?)').run(sharedJob,'source',file,'new-art.png','image/png',bytes.length,createHash('sha256').update(bytes).digest('hex'),'Operator')
  const sv2=await approve(sharedJob,await capture(sharedJob))
  assert.equal(sv2.snapshot.attachments[0].integrity,'verified')
  await error('execution_rebind_shared',base(sharedDemand)+'/rebind-preview')
  // Simulate an existing immutable v1 snapshot created before raw fingerprints were introduced.
  const legacyJob=createJob('REBIND-V1',[shirtLine]),legacyDemand=await makeDemand(legacyJob,tshirt)
  const oldDraft=await capture(legacyJob)
  const {raw_position_fingerprints,...oldShape}=oldDraft.snapshot
  oldShape.schema_version=1
  const normal=x=>Array.isArray(x)?x.map(normal):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,normal(x[k])])):x
  const bytesV1=JSON.stringify(normal(oldShape)),hashV1=createHash('sha256').update(bytesV1).digest('hex')
  await server.stop()
  db.exec('DROP TRIGGER spec_revision_no_update')
  db.prepare('UPDATE spec_revisions SET snapshot=?,hash=? WHERE id=?').run(bytesV1,hashV1,oldDraft.id)
  await start()
  const oldRev=await approve(legacyJob,{...oldDraft,snapshot:oldShape,hash:hashV1})
  let legacyExec=await activate(legacyDemand,oldRev,0)
  assert.equal(legacyExec.held_reason,null);assert.equal(legacyExec.spec_revision_id,oldRev.id);assert(!Object.hasOwn(legacyExec.binding,'raw_position_sha256'))
  const beforeRestart=await expect(200,specPath(legacyJob)+'/'+oldRev.id)
  await server.stop();await start()
  assert.deepEqual(await expect(200,specPath(legacyJob)+'/'+oldRev.id),beforeRestart,'Old history and approval remain byte-equivalent')
  legacyExec=await expect(200,base(legacyDemand));assert.equal(legacyExec.held_reason,null)
  legacyExec=await act(legacyDemand,legacyExec,'cut',{action:'assign',assigned_id:worker.id},manager.cookie)
  legacyExec=await act(legacyDemand,legacyExec,'cut',{action:'start'})
  legacyExec=await act(legacyDemand,legacyExec,'cut',{action:'finish',quantity_minor:2})
  assert.equal(legacyExec.tasks[0].completed_minor,2)
  await approve(legacyJob,await capture(legacyJob))
  await error('execution_rebind_legacy',base(legacyDemand)+'/rebind-preview')
  assert.throws(()=>db.prepare('UPDATE production_execution_rebindings SET reason=?').run('Tamper'),/immutable/)
  assert.throws(()=>db.prepare('DELETE FROM production_execution_rebindings').run(),/immutable/)
  assert.equal(db.prepare('SELECT count(*) n FROM production_execution_rebindings').get().n,2)
  await server.stop();await start()
  const stored=await expect(200,base(sd),undefined,manager.cookie)
  assert.equal(stored.effective_spec_revision_id,v3.id);assert.equal(stored.tasks[0].completed_minor,5);assert(stored.held_reason)
 }finally{db?.close();control?.close();await server.close();rmSync(temp,{recursive:true,force:true,maxRetries:10,retryDelay:200})}
})
