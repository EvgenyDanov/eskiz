import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {mkdtempSync,readFileSync,readdirSync,rmSync,mkdirSync} from 'node:fs'
import {randomUUID,createHash} from 'node:crypto'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {WebSocket} from 'ws'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {readDemoEmail} from './helpers/demo-credentials.mjs'

test('isolated worker login, immutable role, only assigned route projection and actions, no broad API or realtime',{timeout:150000},async()=>{
 const temp=mkdtempSync(join(tmpdir(),'eskiz-worker-http-')),dest=join(temp,'demo'),server=await createHttpTestServer();let db,control
 try{
  const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:90000});assert.equal(built.status,0,built.stderr)
  const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000'
  control=new DatabaseSync(join(dest,'data/control.db'));control.exec('PRAGMA busy_timeout=5000')
  const slug=readdirSync(join(dest,'data/tenants'))[0];db=new DatabaseSync(join(dest,'data/tenants',slug,'eskiz.db'));db.exec('PRAGMA busy_timeout=5000;PRAGMA foreign_keys=ON')
  // Rehearse additive migration from the preceding schema, keeping the previous owner account.
  // The earlier schema predates BOTH scoped workers and custom RBAC.
  for(const {name} of control.prepare("SELECT name FROM sqlite_master WHERE type='trigger' AND name LIKE 'custom_%'").all())if(/^custom_[a-z_]+$/.test(name))control.exec('DROP TRIGGER '+name)
  control.exec('DROP TABLE custom_access_events; DROP TABLE custom_access_layouts; DROP TABLE custom_access_accounts; DROP TABLE custom_access_roles')
  control.exec('DROP TRIGGER scoped_member_insert_guard; DROP TRIGGER scoped_member_update_guard; DROP TRIGGER scoped_member_revoke_on_disable; DROP TRIGGER scoped_member_revoke_on_password; DROP TRIGGER scoped_session_insert_guard; DROP TRIGGER scoped_member_identity_insert; DROP TRIGGER scoped_member_identity_update; DROP INDEX scoped_member_identity; ALTER TABLE members DROP COLUMN scoped_epoch; ALTER TABLE members DROP COLUMN scoped_uid')
  db.exec('DROP TABLE production_worker_assignment_proofs')
  const earlier=control.prepare('SELECT id,email,role,status,password_hash FROM members ORDER BY id').all()
  const start=()=>server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']});await start()
  const ownPassword=readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)[1].trim()
  const req=async(method,path,body,cookie,headers={})=>{const r=await fetch(server.base+path,{method,headers:{...(cookie?{Cookie:cookie}:{}),...(body===undefined?{}:{'Content-Type':'application/json'}),...headers},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)});const raw=await r.text();let data;try{data=JSON.parse(raw)}catch{data=raw}return {status:r.status,headers:r.headers,data}}
  const expect=async(status,...args)=>{const r=await req(...args);assert.equal(r.status,status,`${args[0]} ${args[1]} ${JSON.stringify(r.data)?.slice(0,300)}`);return r}
  const signin=async(email,password)=>{const r=await expect(200,'POST','/api/auth/login',{email,password});return r.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]}
  let owner=await signin(readDemoEmail(dest),ownPassword)
  assert.deepEqual(control.prepare('SELECT id,email,role,status,password_hash FROM members ORDER BY id').all(),earlier)
  const key='Synthetic-Worker-Password-86'
  const add=async(role,name,cookie=owner)=>{const email=name+'@example.test';const m=(await expect(200,'POST','/api/members',{role,name,email,password:key},cookie)).data;return {...m,cookie:await signin(email,key)}}
  const manager=await add('manager','scope-manager'),legacy=await add('staff','scope-legacy'),worker=await add('worker','scope-worker'),other=await add('worker','scope-other')
  assert.equal(worker.status,'active');assert.equal(control.prepare('SELECT status FROM members WHERE id=?').get(worker.id).status,'worker_active')
  assert.equal((await expect(200,'GET','/api/members',undefined,owner)).data.members.find(m=>m.id===worker.id).status,'active')
  // An old binary cannot sign a scoped account in; even its old role editor cannot make it active.
  assert.throws(()=>control.prepare("UPDATE members SET role='staff',status='active' WHERE id=?").run(worker.id),/invalid scoped member transition/)
  assert.throws(()=>control.prepare("UPDATE members SET status='active' WHERE id=?").run(worker.id),/invalid scoped member transition/)
  for(const [cookie,role,target] of [[manager.cookie,'worker',legacy.id],[owner,'worker',legacy.id],[manager.cookie,'manager',worker.id],[owner,'staff',worker.id]])await expect(cookie===owner?409:403,'PATCH','/api/members/'+target,{role},cookie)
  await expect(403,'POST','/api/members',{role:'worker',name:'Unauthorized',email:'scope-no@example.test',password:key},manager.cookie)
  await expect(400,'POST','/api/members',{role:'not-a-role',name:'Unknown',email:'scope-unknown@example.test',password:key},owner)
  await expect(403,'PATCH','/api/members/'+worker.id,{status:'disabled'},manager.cookie)
  await expect(403,'DELETE','/api/members/'+worker.id,undefined,manager.cookie)
  await expect(403,'PATCH','/api/members/'+worker.id+'/profile',{department:'Denied'},manager.cookie)
  await expect(403,'PUT','/api/auth/profile/avatar',{remove:true},worker.cookie)
  assert.equal((await expect(302,'GET','/',undefined,worker.cookie)).headers.get('location'),'/worker')
  const shell=await expect(200,'GET','/worker',undefined,worker.cookie);assert.match(shell.data,/\/worker-assets\/desk\.js/);assert.match(shell.data,/source-link/);assert.doesNotMatch(shell.data,/\/js\/app\.js/)
  const me=(await expect(200,'GET','/api/auth/me',undefined,worker.cookie)).data;assert.equal(me.role,'worker');assert.equal(me.can_manage,false);for(const field of ['embed_key','billing','slug','is_admin','preferred_department'])assert(!Object.hasOwn(me,field))
  assert.equal((await expect(200,'GET','/api/auth/profile',undefined,worker.cookie)).data.profile.email,worker.email)
  await expect(200,'PATCH','/api/auth/profile',{name:'Своя учётная запись',language:'ru'},worker.cookie)
  await expect(400,'PATCH','/api/auth/profile',{role:'manager'},worker.cookie)
  await expect(403,'PATCH','/api/auth/profile',{name:'Denied'},worker.cookie,{'Sec-Fetch-Site':'cross-site'})
  for(const p of ['/api/contacts','/api/contacts/1/channels','/api/estimates','/api/invoices','/api/orders','/api/jobs/1','/api/payments','/api/board','/api/dashboard','/api/search?q=x','/api/chrome/badges','/api/work-inbox','/api/settings','/api/production','/api/production/executions/mine','/api/tv','/api/tv/departments','/api/storage','/api/inventory','/api/export/all.json','/api/invoices/1/pdf','/api/admin/updates/status','/api/auth/onboarding','/api/v1/me','/api/v1/customers','/api/v1/jobs','/api/members','/api/scan/a','/api/embed/config','/uploads/demo.svg','/p/estimate/1','/ticket/1','/js/app.js','/api/worker/tasks/','/API/worker/tasks','/api/auth/profile/'])await expect(403,'GET',p,undefined,worker.cookie)
  await expect(403,'HEAD','/api/worker/tasks',undefined,worker.cookie)
  for(const [m,p] of [['POST','/api/payments'],['POST','/api/auth/signup'],['POST','/api/auth/reset'],['POST','/api/developers/key/rotate'],['POST','/api/v1/constructor/intake'],['POST','/api/slack/key/events'],['POST','/webhooks/stripe'],['POST','/api/import/contacts'],['PUT','/api/settings'],['PUT','/api/contacts/1/channels'],['PATCH','/api/members/'+worker.id]])await expect(403,m,p,{},worker.cookie)
  const apiKey=(await expect(200,'POST','/api/developers/key/rotate',{},owner)).data.api_key
  await expect(403,'GET','/api/v1/me',undefined,worker.cookie,{Authorization:'Bearer '+apiKey})
  assert.equal((await expect(200,'GET','/api/v1/me',undefined,undefined,{Authorization:'Bearer '+apiKey})).status,200)
  const wsClosed=await new Promise((resolve,reject)=>{const ws=new WebSocket(server.base.replace('http','ws')+'/ws',{headers:{Cookie:worker.cookie,Origin:server.base}});ws.on('message',()=>reject(Error('worker received realtime data')));ws.on('close',code=>resolve(code));ws.on('error',reject);setTimeout(()=>{ws.terminate();reject(Error('worker realtime remained open'))},2500).unref()});assert.equal(wsClosed,4001)
  await expect(200,'GET','/api/contacts',undefined,legacy.cookie)
  await expect(403,'GET','/api/worker/tasks',undefined,legacy.cookie)
  const post=async(path,body,status=201,cookie=owner)=>(await expect(status,'POST',path,body,cookie)).data
  const item=(await post('/api/inventory/items',{article:'SCOPED-ITEM',name:'Scoped item',kind:'product',unit:'piece',precision:0,supply_mode:'mixed'})).item
  const variant=(await post('/api/inventory/items/'+item.id+'/variants',{sku:'SCOPED-SKU',parameters:{size:'M'}})).variant
  const operations=[{id:'cut',title:'Раскрой',department_id:'sewing',quantity:'line',requires:[]},{id:'sew',title:'Чужая задача',department_id:'sewing',quantity:'line',requires:[{operation_id:'cut',mode:'quantity'}]}]
  await post('/api/production/route-rules',{expected_revision:0,request_id:randomUUID(),reason:'Scope fixture',operations})
  const make=async()=>{const d=(await post('/api/production-demands/stock',{request_id:randomUUID(),variant_id:variant.id,quantity_minor:5,source:'manufactured',purpose:'PRIVATE SOURCE NOTE'})).demand;const path='/api/production-demands/'+d.uid+'/execution',inputs={ruleset_revision:1,facts:{}};const pv=await post(path+'/preview',inputs,200);const plan=await post(path,{...inputs,review_sha256:pv.review_sha256,verified_release:true,release_note:'PRIVATE RELEASE',request_id:randomUUID()});return {d,path,plan:plan.execution}}
  const a=await make(),b=await make();const cut=a.plan.tasks[0].task_id,sew=a.plan.tasks[1].task_id
  await post(a.path+'/tasks/'+cut,{action:'assign',assigned_id:worker.id,revision:0,request_id:randomUUID()},201,manager.cookie)
  await post(a.path+'/tasks/'+sew,{action:'assign',assigned_id:other.id,revision:0,request_id:randomUUID()},201,manager.cookie)
  await post(b.path+'/tasks/'+b.plan.tasks[0].task_id,{action:'assign',assigned_id:other.id,revision:0,request_id:randomUUID()},201,manager.cookie)
  const mine=(await expect(200,'GET','/api/worker/tasks',undefined,worker.cookie)).data;assert.deepEqual(mine.rows.map(x=>x.uid),[a.d.uid]);assert.deepEqual(mine.rows[0].tasks.map(t=>t.task_id),[cut]);assert(!JSON.stringify(mine).includes('Чужая задача'))
  const path='/api/worker/tasks/'+a.d.uid
  let own=(await expect(200,'GET',path,undefined,worker.cookie)).data;assert.deepEqual(own.tasks.map(t=>t.task_id),[cut]);assert(!JSON.stringify(own).includes('PRIVATE'));assert(!JSON.stringify(own).includes('Чужая задача'));assert.deepEqual(Object.keys(own.tasks[0]).sort(),['task_id','title','department_id','department_name','quantity','completed_minor','remaining_minor','available_minor','state','running','planned_window','revision'].sort())
  await expect(400,'GET','/api/worker/tasks?member_id='+other.id,undefined,worker.cookie)
  await expect(404,'GET','/api/worker/tasks/'+b.d.uid,undefined,worker.cookie)
  await expect(404,'POST',path+'/'+sew,{action:'start',revision:0,request_id:randomUUID()},worker.cookie)
  await expect(400,'POST',path+'/'+cut,{action:'assign',assigned_id:other.id,revision:own.tasks[0].revision,request_id:randomUUID()},worker.cookie)
  await expect(403,'POST',path+'/'+cut,{action:'start',revision:own.tasks[0].revision,request_id:randomUUID()},worker.cookie,{'Sec-Fetch-Site':'cross-site'})
  const startBody={action:'start',revision:own.tasks[0].revision,request_id:randomUUID()}
  own=(await post(path+'/'+cut,startBody,201,worker.cookie)).execution
  assert.equal(own.tasks[0].running,true)
  const report={action:'finish',quantity_minor:2,revision:own.tasks[0].revision,request_id:randomUUID()}
  own=(await post(path+'/'+cut,report,201,worker.cookie)).execution;assert.equal(own.tasks[0].completed_minor,2)
  assert.equal((await post(path+'/'+cut,report,200,worker.cookie)).replayed,true)
  await expect(409,'POST',path+'/'+cut,{...report,quantity_minor:3},worker.cookie)
  // Legacy orphan integer IDs (from before the member high-water migration) are not worker proof.
  const ghost=await add('staff','scope-deleted-staff'),ghostPlan=await make(),ghostTask=ghostPlan.plan.tasks[0].task_id
  await post(ghostPlan.path+'/tasks/'+ghostTask,{action:'assign',assigned_id:ghost.id,revision:0,request_id:randomUUID()},201,owner)
  await expect(200,'DELETE','/api/members/'+ghost.id,undefined,owner)
  const orphanId=control.prepare('SELECT last_id+1 AS id FROM member_identity_sequence').get().id,orphanTask=b.plan.tasks[1].task_id
  const oldRequest={action:'assign',assigned_id:orphanId,revision:0,request_id:randomUUID()}
  const signed={key:b.d.uid,taskId:orphanTask,...oldRequest,actor:earlier[0].id}
  const historicSignature=createHash('sha256').update(JSON.stringify(Object.fromEntries(Object.keys(signed).sort().map(k=>[k,signed[k]])))).digest('hex')
  const historic=db.prepare('INSERT INTO production_execution_events(task_id,action,assignee_id,reported_minor,actor_id,actor,created_at,request_id,request_hash) VALUES(?,?,?,?,?,?,?,?,?)').run(orphanTask,'assign',orphanId,0,earlier[0].id,'Old historic manager',new Date().toISOString(),oldRequest.request_id,historicSignature)
  const orphan=await add('worker','scope-orphan-test');assert.equal(orphan.id,orphanId);assert(orphan.id>ghost.id)
  assert.equal((await expect(200,'GET','/api/worker/tasks',undefined,orphan.cookie)).data.rows.length,0)
  const orphanPath='/api/worker/tasks/'+b.d.uid
  await expect(404,'GET',orphanPath,undefined,orphan.cookie)
  assert.equal((await post(b.path+'/tasks/'+orphanTask,oldRequest,200,owner)).replayed,true)
  await expect(404,'GET',orphanPath,undefined,orphan.cookie)
  await expect(404,'GET','/api/worker/tasks/'+ghostPlan.d.uid,undefined,orphan.cookie)
  await expect(404,'POST',orphanPath+'/'+orphanTask,{action:'start',revision:Number(historic.lastInsertRowid),request_id:randomUUID()},orphan.cookie)
  const beforeConfirmation=(await expect(200,'GET',b.path,undefined,owner)).data.tasks.find(t=>t.task_id===orphanTask)
  assert.equal(beforeConfirmation.assignment_needs_confirmation,true)
  // Manager explicitly confirms the same visible integer, which creates a NEW assignment event.
  const assigned=await post(b.path+'/tasks/'+orphanTask,{action:'assign',assigned_id:orphan.id,revision:beforeConfirmation.revision,request_id:randomUUID()},201,manager.cookie)
  assert.equal(assigned.execution.tasks.find(t=>t.task_id===orphanTask).assignment_needs_confirmation,false)
  const confirmed=(await expect(200,'GET',orphanPath,undefined,orphan.cookie)).data
  assert.deepEqual(confirmed.tasks.map(t=>t.task_id),[orphanTask])
  const secretUid=control.prepare('SELECT scoped_uid FROM members WHERE id=?').get(orphan.id).scoped_uid
  assert(!JSON.stringify(confirmed).includes(secretUid));assert(!JSON.stringify(assigned).includes(secretUid))
  assert.equal(db.prepare('SELECT count(*) n FROM production_worker_assignment_proofs WHERE member_id=? AND worker_uid=?').get(orphan.id,secretUid).n,1)
  await expect(200,'DELETE','/api/members/'+orphan.id,undefined,owner)
  await expect(401,'GET','/api/worker/tasks',undefined,orphan.cookie)
  const next=await add('worker','scope-orphan-test');assert(next.id>orphan.id);assert.notEqual(control.prepare('SELECT scoped_uid FROM members WHERE id=?').get(next.id).scoped_uid,secretUid)
  assert.equal((await expect(200,'GET','/api/worker/tasks',undefined,next.cookie)).data.rows.length,0)
  await expect(404,'GET',orphanPath,undefined,next.cookie)
  // Duplicate IDs/UUIDs in another tenant do not make a task accessible to that tenant's worker.
  const baseMember=control.prepare('SELECT * FROM members WHERE id=?').get(earlier[0].id),tenant2=Number(control.prepare('INSERT INTO tenants(slug,shop_name,owner_email,password_hash,embed_key) VALUES(?,?,?,?,?)').run('scope-foreign','Foreign fixture','scope-foreign-owner@example.test',baseMember.password_hash,'scope-foreign-key').lastInsertRowid)
  control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(tenant2,'Foreign owner','scope-foreign-owner@example.test',baseMember.password_hash,'owner','active')
  mkdirSync(join(dest,'data/tenants/scope-foreign'));db.prepare('VACUUM INTO ?').run(join(dest,'data/tenants/scope-foreign/eskiz.db'))
  const foreignOwner=await signin('scope-foreign-owner@example.test',ownPassword),foreign=await add('worker','scope-foreign-worker',foreignOwner)
  await expect(404,'GET',path,undefined,foreign.cookie);assert.equal((await expect(200,'GET','/api/worker/tasks',undefined,foreign.cookie)).data.rows.length,0)
  const newPassword='Synthetic-Changed-Password-77'
  const changed=await expect(200,'POST','/api/auth/password',{current_password:key,new_password:newPassword},worker.cookie)
  const changedCookie=changed.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
  await expect(401,'GET','/api/worker/tasks',undefined,worker.cookie);await expect(200,'GET','/api/worker/tasks',undefined,changedCookie)
  const resetToken='scope-fixture-'+randomUUID()
  control.prepare('INSERT INTO password_resets(member_id,token_hash,expires_at) VALUES(?,?,?)').run(worker.id,createHash('sha256').update(resetToken).digest('hex'),new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19))
  assert.equal((await expect(200,'GET','/api/auth/reset?token='+resetToken)).data.valid,true)
  await expect(200,'PATCH','/api/members/'+worker.id,{status:'disabled'},owner);await expect(401,'GET','/api/worker/tasks',undefined,changedCookie);await expect(403,'POST','/api/auth/login',{email:worker.email,password:newPassword})
  await expect(200,'PATCH','/api/members/'+worker.id,{status:'active'},owner);await expect(401,'GET','/api/worker/tasks',undefined,changedCookie)
  assert.equal((await expect(200,'GET','/api/auth/reset?token='+resetToken)).data.valid,false)
  assert.equal(control.prepare('SELECT count(*) n FROM password_resets WHERE member_id=? AND used_at IS NULL').get(worker.id).n,0)
  const fresh=await signin(worker.email,newPassword);await expect(200,'GET','/api/worker/tasks',undefined,fresh)
  assert.equal(control.prepare('SELECT count(*) n FROM members WHERE role=\'worker\' AND status=\'active\'').get().n,0)
 }finally{await server.close();try{db?.close()}catch{}try{control?.close()}catch{}rmSync(temp,{recursive:true,force:true})}
})
