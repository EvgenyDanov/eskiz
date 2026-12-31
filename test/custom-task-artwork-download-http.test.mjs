import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {dirname,join} from 'node:path'
import {readFileSync,writeFileSync,renameSync,symlinkSync,linkSync,unlinkSync} from 'node:fs'
import {get as httpGet} from 'node:http'
import {makeArtworkFixture} from './helpers/task-artwork-review-fixture.mjs'
const art={id:'production.tasks.artwork.read',scope:'own'}
const fileBase=(f,t=0)=>'/custom-workspace/my-tasks/'+f.d.uid+'/'+f.e.tasks[t].task_id+'/artwork'
const filePath=(f,row)=>join(dirname(dirname(dirname(dirname(f.db.prepare('PRAGMA database_list').all().find(r=>r.name==='main').file)))),'public/uploads',row.filename)
const grant=async f=>{
 await f.request(200,'PATCH','/custom-access/roles/'+f.role.id,{revision:f.role.revision,name:f.role.name,grants:[f.work,f.spec,art]})
 return [await f.loginMember(f.actor.email),await f.loginMember(f.otherActor.email)]
}
const download=async(f,path,file,cookie,status=200,extra={})=>{
 const r=await fetch(f.server.base+'/api'+path+'/files/'+file.uid,{headers:{Cookie:cookie,...extra},redirect:'manual',signal:AbortSignal.timeout(10000)})
 assert.equal(r.status,status,await (status===200?Promise.resolve(''):r.clone().text()))
 const bytes=Buffer.from(await r.arrayBuffer())
 if(status===200){
  assert.equal(r.headers.get('content-type'),'application/octet-stream');assert.equal(r.headers.get('content-disposition'),'attachment; filename="artwork-'+file.number+file.extension+'"')
  assert.equal(r.headers.get('cache-control'),'private, no-store');assert.equal(r.headers.get('x-content-type-options'),'nosniff');assert.equal(r.headers.get('accept-ranges'),'none')
  assert.equal(bytes.length,file.size);assert.equal(r.headers.get('content-length'),String(file.size));assert.match(r.headers.get('content-security-policy'),/^sandbox;/)
 }
 return bytes
}
test('only exact current owner-bound files, own grant and scope; source/bytes roundtrips never revive a binding',{timeout:150000,skip:process.platform!=='linux'},async()=>{
 const f=await makeArtworkFixture(null,{oversize:true})
 try{
  const path=fileBase(f),other=fileBase(f,1),ownerPath=f.reviewPath(0)
  const review=(await f.get(ownerPath));assert.equal(review.worker_downloads_supported,true);assert.equal(review.excluded_oversize,1)
  assert.deepEqual(review.candidates.map(c=>c.id),[f.file1.id,f.file2.id])
  await f.request(400,'POST',ownerPath,f.body(review,[f.bigFile.id]))
  const take=()=>Object.fromEntries(['jobs','art_versions','art_assets','art_releases','spec_revisions','spec_revision_events','production_execution_plans','production_execution_tasks','production_execution_events','inventory_movements','inventory_positions','invoices','payments','task_artwork_source_epochs','task_artwork_currency_epoch'].map(t=>[t,f.db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()]))
  const before=take()
  const b1=await f.post(201,ownerPath,f.body(review,[f.file1.id]))
  assert.equal(b1.worker_downloads_enabled,true)
  await f.request(403,'GET',path,undefined,f.actor.cookie)
  const [actor,otherActor]=await grant(f)
  assert((await f.get('/auth/me',actor)).capabilities.some(g=>g.id===art.id))
  const listed=await f.request(200,'GET',path,undefined,actor),list=listed.data,file=list.files[0]
  assert.equal(listed.headers.get('cache-control'),'private, no-store');assert.equal(listed.headers.get('cross-origin-resource-policy'),'same-origin')
  assert.deepEqual(Object.keys(list),['files']);assert.equal(list.files.length,1);assert.deepEqual(Object.keys(file).sort(),['extension','number','size','uid'])
  assert.deepEqual({number:file.number,size:file.size,extension:file.extension},{number:1,size:f.file1.size,extension:'.eps'})
  assert(!JSON.stringify(list).includes(f.file1.original_name));assert(!JSON.stringify(list).includes(f.file1.sha256));assert(!JSON.stringify(list).includes(f.file1.filename))
  assert.deepEqual(await download(f,path,file,actor),f.cut)
  await download(f,path,file,actor,400,{Range:'bytes=0-5'})
  await download(f,path,file,actor,403,{'Sec-Fetch-Site':'cross-site'})
  for(const site of ['same-site','cross-site']){const denied=await fetch(f.server.base+'/api'+ownerPath,{headers:{Cookie:f.owner,'Sec-Fetch-Site':site}});assert.equal(denied.status,403)}
  await f.request(404,'GET',other,undefined,actor);await f.request(404,'GET',path,undefined,otherActor)
  await f.request(403,'GET','/jobs/'+f.job.id+'/art-assets/'+f.file1.id+'/download',undefined,actor)
  await f.request(403,'GET',path+'/files/'+f.file1.id,undefined,actor)
  await f.request(404,'GET',path+'/files/'+randomUUID(),undefined,actor)
  await f.request(400,'GET',path+'?path=../../etc/passwd',undefined,actor)
  await f.request(403,'POST',path,{},actor)
  await f.request(403,'GET',path,undefined,f.manager.cookie)
  assert.deepEqual(take(),before)
  // A grant without its prerequisites is ineffective; old broad APIs stay closed.
  const only=(await f.post(201,'/custom-access/roles',{name:'Only artwork',grants:[art]})).role
  const onlyEmail='task-art-only@example.test'
  await f.post(201,'/custom-access/accounts',{name:'Only art',email:onlyEmail,password:f.pass,role_id:only.id,department_codes:[]})
  const onlyCookie=await f.loginMember(onlyEmail);assert(!(await f.get('/auth/me',onlyCookie)).capabilities.some(g=>g.id===art.id))
  await f.request(403,'GET',path,undefined,onlyCookie)
  // Genuine foreign tenant and foreign custom account, not a forged local cookie.
  const foreign=await f.loginMember('stats-other-owner@example.test',f.secrets[1])
  const foreignRole=(await f.post(201,'/custom-access/roles',{name:'Foreign artwork',grants:[f.work,f.spec,art]},foreign)).role
  const foreignEmail='foreign-artwork@example.test'
  await f.post(201,'/custom-access/accounts',{name:'Foreign artwork',email:foreignEmail,password:f.pass,role_id:foreignRole.id,department_codes:[]},foreign)
  const foreignActor=await f.loginMember(foreignEmail)
  await f.request(404,'GET',path,undefined,foreignActor);await download(f,path,file,foreignActor,404)
  // Reassignment follows the exact verified assignment, not the old person's session.
  await f.assign(0,f.otherActor);await f.request(404,'GET',path,undefined,actor);assert.deepEqual(await download(f,path,file,otherActor),f.cut)
  await f.assign(0,f.actor);assert.deepEqual(await download(f,path,file,actor),f.cut)
  // Source changed and returned while no file endpoint was called. Latched epoch
  // denies the old record even when the regular current-specification read succeeds.
  await f.request(200,'PUT','/jobs/'+f.job.id,{title:'Synthetic roundtrip'})
  await f.request(200,'PUT','/jobs/'+f.job.id,{title:f.job.title})
  await f.request(200,'GET',path.replace('/artwork','/specification'),undefined,actor)
  await download(f,path,file,actor,409)
  const rebind=async(ids=[f.file1.id])=>{
   let p=await f.get(ownerPath);for(let n=0;!p.eligible&&n<24;n++){await new Promise(r=>setTimeout(r,100));p=await f.get(ownerPath)}
   assert.equal(p.eligible,true);assert.equal(p.worker_downloads_enabled,false)
   await f.post(201,ownerPath,f.body(p,ids));return (await f.get(path,actor)).files[0]
  }
  let fresh=await rebind();await download(f,path,file,actor,404);assert.deepEqual(await download(f,path,fresh,actor),f.cut)
  // Catalog archival and currency changes are also latched even on a roundtrip.
  const variant=f.db.prepare('SELECT variant_id FROM production_demands WHERE uid=?').get(f.d.uid).variant_id
  f.db.prepare('UPDATE inventory_variants SET archived=1 WHERE id=?').run(variant)
  f.db.prepare('UPDATE inventory_variants SET archived=0 WHERE id=?').run(variant)
  await download(f,path,fresh,actor,409);fresh=await rebind()
  const currency=f.db.prepare("SELECT value FROM settings WHERE key='currency'").get()?.value
  f.db.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES('currency',?)").run(currency==='EUR'?'USD':'EUR')
  if(currency===undefined)f.db.prepare("DELETE FROM settings WHERE key='currency'").run()
  else f.db.prepare("UPDATE settings SET value=? WHERE key='currency'").run(currency)
  await download(f,path,fresh,actor,409);fresh=await rebind()
  // File bytes changed and restored, unobserved by the app: POSIX identity changes.
  const local=filePath(f,f.file1),bytes=readFileSync(local),changed=Buffer.from(bytes);changed[changed.length-2]=65
  writeFileSync(local,changed);writeFileSync(local,bytes)
  await download(f,path,fresh,actor,409);fresh=await rebind()
  // Nonselected attachments are also part of the proof and serve no bytes.
  const sourceLocal=filePath(f,f.src),sourceBytes=readFileSync(sourceLocal)
  writeFileSync(sourceLocal,sourceBytes);await download(f,path,fresh,actor,409);fresh=await rebind()
  renameSync(local,local+'.hold');symlinkSync(local+'.hold',local)
  await download(f,path,fresh,actor,409);unlinkSync(local);renameSync(local+'.hold',local)
  await download(f,path,fresh,actor,409);fresh=await rebind()
  linkSync(local,local+'.link');await download(f,path,fresh,actor,409);unlinkSync(local+'.link')
  await download(f,path,fresh,actor,409);fresh=await rebind([f.file2.id])
  assert.equal(fresh.extension,'.eps');assert.deepEqual(await download(f,path,fresh,actor),readFileSync(filePath(f,f.file2)))
  // Revoking and reissuing a release with identical files never revives old permission.
  const rel=await f.get('/jobs/'+f.job.id+'/art-production')
  await f.post(200,'/jobs/'+f.job.id+'/art-release/revoke',{revision:rel.revision,note:'Synthetic revoke release'})
  await download(f,path,fresh,actor,409)
  const revoked=await f.get('/jobs/'+f.job.id+'/art-production')
  await f.post(200,'/jobs/'+f.job.id+'/art-release',{...f.releaseBody,revision:revoked.revision})
  await download(f,path,fresh,actor,409);fresh=await rebind()
  // Completion independently closes access for a different bound operation.
  const otherReview=await f.get(f.reviewPath(1));await f.post(201,f.reviewPath(1),f.body(otherReview,[f.file2.id]))
  const otherFile=(await f.get(other,otherActor)).files[0],taskPath=other.replace('/artwork','')
  assert.deepEqual(await download(f,other,otherFile,otherActor),readFileSync(filePath(f,f.file2)))
  const details=await f.get(other.replace('/'+f.e.tasks[1].task_id+'/artwork',''),otherActor)
  const task=details.tasks.find(t=>t.task_id===f.e.tasks[1].task_id)
  const started=await f.post(201,taskPath,{action:'start',revision:task.revision,request_id:randomUUID()},otherActor)
  const running=started.execution.tasks.find(t=>t.task_id===task.task_id)
  await f.post(201,taskPath,{action:'finish',revision:running.revision,quantity_minor:5,request_id:randomUUID()},otherActor)
  await download(f,other,otherFile,otherActor,409)
  assert.deepEqual(await download(f,path,fresh,actor),f.cut)
  const p=await f.get(ownerPath);await f.post(201,ownerPath,{action:'revoke',revision:p.revision,reason:'Synthetic withdraw',request_id:randomUUID()})
  await download(f,path,fresh,actor,409)
  fresh=await rebind()
  // Grant revoked, existing session invalid; new sign-in still lacks access.
  const role=(await f.get('/custom-access')).roles.find(r=>r.id===f.role.id)
  await f.request(200,'PATCH','/custom-access/roles/'+role.id,{revision:role.revision,name:role.name,grants:[f.work,f.spec]})
  await f.request([401,403],'GET',path,undefined,actor)
  const noGrant=await f.loginMember(f.actor.email);await f.request(403,'GET',path,undefined,noGrant)
  assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(),[])
 }finally{await f.close()}
})
test('one slow attachment response occupies one global slot; abort releases it and revocation remains available',{timeout:150000,skip:process.platform!=='linux'},async()=>{
 const f=await makeArtworkFixture(null,{productionSize:15*1024*1024})
 let pending,response
 try{
  const path=fileBase(f),ownerPath=f.reviewPath(0),preview=await f.get(ownerPath)
  await f.post(201,ownerPath,f.body(preview));const [actor]=await grant(f),file=(await f.get(path,actor)).files[0]
  await new Promise((resolve,reject)=>{
   pending=httpGet(f.server.base+'/api'+path+'/files/'+file.uid,{headers:{Cookie:actor}},r=>{response=r;assert.equal(r.statusCode,200);r.pause();resolve()});pending.once('error',reject);pending.setTimeout(10000,()=>pending.destroy(Error('timeout')))
  })
  // While bytes cannot be flushed, another verification gets a bounded refusal
  // rather than allocating another file-sized buffer.
  await f.request(429,'GET',path,undefined,actor)
  const revision=f.db.prepare('SELECT max(id) r FROM task_artwork_review_events WHERE task_id=?').get(f.e.tasks[0].task_id).r
  await f.post(201,ownerPath,{action:'revoke',revision,reason:'Synthetic withdraw during response',request_id:randomUUID()})
  response.destroy();pending.destroy()
  let status=429
  for(let i=0;i<30&&status===429;i++){await new Promise(r=>setTimeout(r,30));status=(await f.request([429,409],'GET',path,undefined,actor)).status}
  assert.equal(status,409)
 }finally{response?.destroy();pending?.destroy();await f.close()}
})

test('oversized immutable event history refuses artwork without leaking assignment and owner can still revoke',{timeout:150000,skip:process.platform!=='linux'},async()=>{
 const f=await makeArtworkFixture()
 try{
  const path=fileBase(f),ownerPath=f.reviewPath(0)
  await f.post(201,ownerPath,f.body(await f.get(ownerPath)))
  const [actor,otherActor]=await grant(f),file=(await f.get(path,actor)).files[0]
  const insert=f.db.prepare('INSERT INTO production_execution_events(task_id,action,assignee_id,reported_minor,actor_id,actor,created_at,request_id,request_hash) VALUES(?,?,?,?,?,?,?,?,?)')
  f.db.exec('BEGIN IMMEDIATE')
  for(let i=0;i<5001;i++)insert.run(f.e.tasks[1].task_id,'assign',f.otherActor.id,0,f.otherActor.id,'Synthetic history','2026-01-01 10:00:00','synthetic-cap-'+i,'0'.repeat(64))
  f.db.exec('COMMIT')
  await f.request(404,'GET',path,undefined,otherActor)
  await f.request(409,'GET',path,undefined,actor);await download(f,path,file,actor,409)
  const review=await f.get(ownerPath);assert.equal(review.eligible,false);assert.equal(review.can_revoke,true)
  await f.post(201,ownerPath,{action:'revoke',revision:review.revision,request_id:randomUUID(),reason:'Synthetic oversized history'})
  assert.equal((await f.get(ownerPath)).can_revoke,false)
 }finally{await f.close()}
})
