import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {tmpdir} from 'node:os'
import {join,dirname} from 'node:path'
import {readFileSync,writeFileSync,openSync,writeSync,closeSync,utimesSync,statSync,rmSync,linkSync,unlinkSync} from 'node:fs'
import {makeArtworkFixture} from './helpers/task-artwork-review-fixture.mjs'
import {taskArtworkFileIdentity} from '../lib/task-artwork-file-proof.mjs'

test('personal artwork polling reuses only exact verified local identity and never weakens POST proof or scope',{timeout:150000,skip:process.platform!=='linux'},async()=>{
 const log=join(tmpdir(),'eskiz-work-poll-read-count-'+randomUUID()+'.log'),clock=join(tmpdir(),'eskiz-work-poll-clock-'+randomUUID()+'.txt'),size=20*1024*1024
 writeFileSync(log,'');writeFileSync(clock,'0')
 const f=await makeArtworkFixture(null,{productionSize:size,extraEnv:{PSC_WORK_POLL_READ_LOG:log,PSC_WORK_POLL_CLOCK_FILE:clock},extraPreloads:[fileURLToPath(new URL('./helpers/work-poll-read-count.mjs',import.meta.url))]})
 try{
  const base='/custom-workspace/my-tasks',path=base+'/'+f.d.uid,task=f.e.tasks[0],readBytes=()=>readFileSync(log,'utf8').trim().split(/\s+/).filter(Boolean).map(Number).reduce((a,b)=>a+b,0)
  const call=async(method,url,cookie=f.actor.cookie,body=null,poll=false)=>{
   const response=await fetch(f.server.base+'/api'+url,{method,headers:{Cookie:cookie,...(body?{'Content-Type':'application/json'}:{}),...(poll?{'X-Eskiz-Work-Poll':'1'}:{})},...(body?{body:JSON.stringify(body)}:{})})
   return {status:response.status,auto:response.headers.get('X-Eskiz-Work-Auto-Refresh'),data:await response.json()}
  }
  const tenantDb=f.db.prepare('PRAGMA database_list').all().find(r=>r.name==='main').file
  const uploads=join(dirname(dirname(dirname(dirname(tenantDb)))),'public/uploads'),file=join(uploads,f.file1.filename)
  const identity=taskArtworkFileIdentity(f.file1,uploads)
  writeFileSync(log,'')
  const cold=await call('GET',path,f.actor.cookie,null,true)
  assert.equal(cold.status,409);assert.equal(cold.data.code,'custom_work_poll_manual');assert.equal(readBytes(),0,'Cold cache must not stream an oversized background attachment')
  const full=await call('GET',path)
  assert.equal(full.status,200);assert.equal(readBytes(),size)
  if(!identity){
   assert.equal(full.auto,'0');const n=readBytes(),poll=await call('GET',path,f.actor.cookie,null,true)
   assert.equal(poll.status,409);assert.equal(poll.data.code,'custom_work_poll_manual');assert.equal(readBytes(),n)
   return
  }
  assert.equal(full.auto,'1')
  const before=readBytes()
  for(let n=0;n<3;n++){
   const p=await call('GET',path,f.actor.cookie,null,true);assert.equal(p.status,200);assert.equal(p.auto,'1');assert.deepEqual(p.data,full.data)
  }
  const list=await call('GET',base+'?page=1',f.actor.cookie,null,true);assert.equal(list.status,200);assert.equal(list.auto,'1')
  assert.equal(readBytes(),before,'Unchanged detail/list poll must not stream 20 MiB again')
  // LRU touches cannot extend a verified byte digest's absolute lifetime.
  writeFileSync(clock,String(46*60*1000))
  const expired=await call('GET',path,f.actor.cookie,null,true)
  assert.equal(expired.status,409);assert.equal(expired.data.code,'custom_work_poll_manual');assert.equal(readBytes(),before)
  writeFileSync(clock,'0')
  const refreshed=await call('GET',path);assert.equal(refreshed.status,200);assert.equal(refreshed.auto,'1');assert.equal(readBytes()-before,size)
  // Multiple links are deliberately ineligible for cached identity.
  const link=join(uploads,'synthetic-work-poll-'+randomUUID()+'.eps')
  linkSync(file,link)
  try{
   const beforeLink=readBytes(),paused=await call('GET',path,f.actor.cookie,null,true)
   assert.equal(paused.status,409);assert.equal(paused.data.code,'custom_work_poll_manual');assert.equal(readBytes(),beforeLink)
   const manualLink=await call('GET',path);assert.equal(manualLink.status,200);assert.equal(manualLink.auto,'0');assert.equal(manualLink.data.held,false)
   assert.equal(readBytes()-beforeLink,size)
  }finally{unlinkSync(link)}
  await new Promise(r=>setTimeout(r,2100))
  const stable=await call('GET',path);assert.equal(stable.status,200);assert.equal(stable.auto,'1')
  const prior=statSync(file),fd=openSync(file,'r+')
  try{writeSync(fd,Buffer.from('X'),0,1,size-1)}finally{closeSync(fd)}
  utimesSync(file,prior.atime,prior.mtime)
  const priorPoll=readBytes(),changed=await call('GET',path,f.actor.cookie,null,true)
  assert.equal(changed.status,409);assert.equal(changed.data.code,'custom_work_poll_manual');assert.equal(readBytes(),priorPoll)
  const start=await call('POST',path+'/'+task.task_id,f.actor.cookie,{action:'start',revision:full.data.tasks[0].revision,request_id:randomUUID()},true)
  assert.equal(start.status,409);assert.equal(readBytes()-priorPoll,size,'Mutation proof must independently hash the modified file')
  assert.equal(f.db.prepare("SELECT count(*) n FROM production_execution_events WHERE task_id=? AND action='start'").get(task.task_id).n,0)
  const guardBytes=readBytes(),denied=await call('POST',path+'/'+task.task_id,f.otherActor.cookie,{action:'start',revision:full.data.tasks[0].revision,request_id:randomUUID()},true);assert.equal(denied.status,404);assert.equal(readBytes(),guardBytes)
  const foreign=await call('GET',base+'?page=1',f.foreign.cookie,null,true);assert([401,403,404].includes(foreign.status))
  const restore=openSync(file,'r+');try{writeSync(restore,f.cut.subarray(size-1),0,1,size-1)}finally{closeSync(restore)}
  utimesSync(file,prior.atime,prior.mtime)
  const recovered=await call('GET',path);assert.equal(recovered.status,200);assert.equal(recovered.data.held,false)
  const begin=await call('POST',path+'/'+task.task_id,f.actor.cookie,{action:'start',revision:recovered.data.tasks[0].revision,request_id:randomUUID()})
  assert.equal(begin.status,201)
  const done=await call('POST',path+'/'+task.task_id,f.actor.cookie,{action:'finish',revision:begin.data.execution.tasks[0].revision,quantity_minor:5,request_id:randomUUID()})
  assert.equal(done.status,201)
  const beforeHistory=readBytes(),history=await call('GET',base+'?page=1')
  assert.equal(history.status,200);assert.equal(history.data.rows[0].tasks[0].state,'complete');assert.equal(readBytes(),beforeHistory)
  console.log('20 MiB normal read and mutation verification preserved; four stable GET polls read 0 attachment bytes, 45 minute absolute expiry and same-size tampering pause poll.')
 }finally{await f.close();rmSync(log,{force:true});rmSync(clock,{force:true})}
})
