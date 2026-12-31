import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {dirname,join} from 'node:path'
import {readFileSync,writeFileSync} from 'node:fs'
import {makeArtworkFixture} from './helpers/task-artwork-review-fixture.mjs'
test('owner records explicitly reviewed files for one task, no download without separate grant and no collateral writes',{timeout:150000},async()=>{
 const f=await makeArtworkFixture()
 try{
  const path=f.reviewPath(0),other=f.reviewPath(1)
  const tables=['jobs','art_versions','art_assets','art_releases','spec_revisions','spec_revision_events','production_execution_plans','production_execution_tasks','production_execution_events','inventory_movements','inventory_positions','invoices','payments']
  const take=()=>Object.fromEntries(tables.map(t=>[t,f.db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()]))
  const before=take(),preview=(await f.request(200,'GET',path)).data
  assert.equal(preview.eligible,true);assert.equal(preview.worker_downloads_enabled,false);assert.equal(preview.revision,0)
  assert.deepEqual(preview.candidates.map(c=>c.id),[f.file1.id,f.file2.id])
  assert(!JSON.stringify(preview).includes(f.src.original_name));assert(!JSON.stringify(preview).includes(f.file3.original_name))
  assert(!JSON.stringify(preview).includes(f.file1.sha256));assert(!JSON.stringify(preview).includes(f.file1.filename))
  await f.request(403,'GET',path,undefined,f.actor.cookie)
  await f.request(403,'POST',path,f.body(preview),f.actor.cookie)
  await f.request(403,'GET',path,undefined,f.manager.cookie)
  const foreignLogin=await f.request(200,'POST','/auth/login',{email:'stats-other-owner@example.test',password:f.secrets[1]},'')
  const foreign=foreignLogin.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
  assert.equal((await f.get('/auth/me',foreign)).custom_access_admin,true)
  await f.request(404,'GET',path,undefined,foreign)
  await f.request(404,'POST',path,f.body(preview),foreign)
  await f.request([401,403,404],'GET',path,undefined,'')
  await f.request(403,'GET','/custom-workspace/my-tasks/'+f.d.uid+'/'+f.e.tasks[0].task_id+'/artwork',undefined,f.actor.cookie)
  await f.request(403,'GET','/jobs/'+f.job.id+'/art-assets/'+f.file1.id+'/download',undefined,f.actor.cookie)
  await f.request(400,'POST',path,f.body(preview,[f.src.id]))
  await f.request(400,'POST',path,f.body(preview,[f.file3.id]))
  await f.request(400,'POST',path,{...f.body(preview),reviewed_confirmed:false})
  await f.request(409,'POST',other,f.body(preview))
  assert.deepEqual(take(),before)
  assert.equal(f.db.prepare('SELECT count(*) n FROM task_artwork_review_events').get().n,0)
  const b=f.body(preview),first=await f.post(201,path,b)
  assert.equal(first.event.action,'bind');assert.equal(first.worker_downloads_enabled,process.platform==='linux');assert.deepEqual(first.event.files.map(x=>x.id),[f.file1.id])
  assert.equal((await f.post(200,path,b)).replayed,true)
  await f.request(409,'POST',path,{...b,file_ids:[f.file2.id]})
  await f.request(409,'POST',path,f.body(preview))
  let p=await f.get(path);assert.equal(p.history.length,1);assert.equal(p.can_revoke,true)
  assert.equal((await f.get(other)).history.length,0);assert.deepEqual(take(),before)
  assert.throws(()=>f.db.prepare('UPDATE task_artwork_review_events SET reason=? WHERE id=?').run('Changed',first.event.revision))
  assert.throws(()=>f.db.prepare('DELETE FROM task_artwork_review_events WHERE id=?').run(first.event.revision))
  const oldPreview=p;await f.assign(0,f.otherActor);await f.request(409,'POST',path,f.body(oldPreview))
  p=await f.get(path);assert.equal(p.eligible,true);assert.equal(p.history.length,1)
  await f.assign(0,null);p=await f.get(path);assert.equal(p.eligible,false);assert.equal(p.can_revoke,true)
  await f.assign(0,f.actor);p=await f.get(path);assert.equal(p.eligible,true)
  // Tampering with bytes, even under the same name/size, blocks both preview and confirmation.
  const tenantDb=f.db.prepare('PRAGMA database_list').all().find(r=>r.name==='main').file
  const dest=dirname(dirname(dirname(dirname(tenantDb)))),file=join(dest,'public/uploads',f.file1.filename),original=readFileSync(file)
  const changed=Buffer.from(original);changed[changed.length-2]=65;writeFileSync(file,changed)
  assert.equal((await f.get(path)).eligible,false);await f.request(409,'POST',path,f.body(p))
  writeFileSync(file,original)
  await new Promise(r=>setTimeout(r,2100))
  // Completion of a different exact operation cannot be confused with this review.
  const secondPath='/custom-workspace/my-tasks/'+f.d.uid+'/'+f.e.tasks[1].task_id
  const details=await f.get('/custom-workspace/my-tasks/'+f.d.uid,f.otherActor.cookie)
  const task=details.tasks.find(t=>t.task_id===f.e.tasks[1].task_id)
  const started=await f.post(201,secondPath,{action:'start',revision:task.revision,request_id:randomUUID()},f.otherActor.cookie)
  const running=started.execution.tasks.find(t=>t.task_id===task.task_id)
  await f.post(201,secondPath,{action:'finish',revision:running.revision,quantity_minor:5,request_id:randomUUID()},f.otherActor.cookie)
  assert.equal((await f.get(other)).eligible,false)
  assert.equal((await f.get(path)).eligible,true)
  const reviewed=await f.get(path)
  await f.request(200,'PUT','/jobs/'+f.job.id,{title:'Synthetic changed source'})
  assert.equal((await f.get(path)).eligible,false)
  await f.request(409,'POST',path,f.body(reviewed))
  // Revocation is available for recorded owner history even when the underlying source changes.
  const state=await f.get('/jobs/'+f.job.id+'/art-production')
  await f.post(200,'/jobs/'+f.job.id+'/art-release/revoke',{revision:state.revision,note:'Synthetic revoke'})
  p=await f.get(path);assert.equal(p.eligible,false);assert.equal(p.can_revoke,true)
  const revoke={action:'revoke',revision:p.revision,reason:'Synthetic withdrawal',request_id:randomUUID()}
  const r=await f.post(201,path,revoke);assert.equal(r.event.action,'revoke')
  assert.equal((await f.post(200,path,revoke)).replayed,true)
  p=await f.get(path);assert.equal(p.can_revoke,false);assert.equal(p.history.length,2)
  await f.request(409,'POST',path,{...revoke,request_id:randomUUID()})
  assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(),[])
  await f.restart();assert.equal((await f.get(path)).history.length,2)
 }finally{await f.close()}
})
