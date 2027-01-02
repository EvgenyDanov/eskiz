/** Real two-worker dependency flow with a large file and measured attachment reads. */
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {tmpdir} from 'node:os'
import {join,dirname} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {readFileSync,writeFileSync,statSync,utimesSync,rmSync} from 'node:fs'
import {makeArtworkFixture} from './helpers/task-artwork-review-fixture.mjs'
import {appRequestAllowed} from './browser/isolation.mjs'
import {taskArtworkFileIdentity} from '../lib/task-artwork-file-proof.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE).href)
const size=20*1024*1024,log=join(tmpdir(),'eskiz-work-poll-read-count-'+randomUUID()+'.log')
writeFileSync(log,'')
const f=await makeArtworkFixture(null,{productionSize:size,dependencyMode:'quantity',extraEnv:{PSC_WORK_POLL_READ_LOG:log},extraPreloads:[fileURLToPath(new URL('./helpers/work-poll-read-count.mjs',import.meta.url))]})
const browser=await chromium.launch({executablePath:process.env.PSC_CHROMIUM_PATH||undefined,headless:true,chromiumSandbox:false})
const errors=[],blocked=[],polls=[]
try{
 const tenantDb=f.db.prepare('PRAGMA database_list').all().find(r=>r.name==='main').file
 const uploads=join(dirname(dirname(dirname(dirname(tenantDb)))),'public/uploads'),file=join(uploads,f.file1.filename)
 const readBytes=()=>readFileSync(log,'utf8').trim().split(/\s+/).filter(Boolean).map(Number).reduce((a,b)=>a+b,0)
 const base='/api/custom-workspace/my-tasks/'+f.d.uid
 const login=async(actor)=>{
  const c=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,locale:'ru-RU',serviceWorkers:'block'})
  await c.route('**/*',r=>appRequestAllowed(r.request().url(),f.server.base)?r.continue():(blocked.push(r.request().url()),r.abort()))
  await c.routeWebSocket('**/*',ws=>{blocked.push(ws.url());ws.close()})
  const p=await c.newPage();p.on('pageerror',e=>errors.push(e.message))
  p.on('response',r=>{if(r.url()===f.server.base+base&&r.request().headers()['x-eskiz-work-poll']==='1')polls.push({who:actor.email,status:r.status()})})
  await p.goto(f.server.base+'/login');await p.locator('#f-email').fill(actor.email);await p.locator('#f-password').fill(f.pass);await p.locator('button[type=submit]').click();await p.locator('[data-work-open="'+f.d.uid+'"]').click();await p.locator('[data-work-task]').waitFor();return p
 }
 const a=await login(f.actor),b=await login(f.otherActor)
 const ca=a.locator('[data-work-task="'+f.e.tasks[0].task_id+'"]'),sb=b.locator('[data-work-task="'+f.e.tasks[1].task_id+'"]')
 assert.equal(await sb.getAttribute('data-work-state'),'blocked')
 const previous=readBytes(),pa=polls.length
 if(!taskArtworkFileIdentity(f.file1,uploads)){
  await b.locator('[data-work-manual]:visible').waitFor()
  await new Promise(r=>setTimeout(r,6200));assert.equal(polls.length,pa);assert.equal(readBytes(),previous)
  console.log('Unsupported filesystem: manual-only browser view, zero background attachment reads.')
 }else{
  const until=Date.now()+15000;while(polls.length<pa+4&&Date.now()<until)await new Promise(r=>setTimeout(r,100))
  assert(polls.length>=pa+4);assert(polls.every(p=>p.status===200));assert.equal(readBytes(),previous,'Unchanged large-artwork polls must read zero bytes')
  await ca.locator('[data-work-action=start]').click();await ca.locator('[data-work-report]').waitFor()
  await ca.locator('[name=amount]').fill('3');await ca.locator('[data-work-report] [type=submit]').click()
  const t0=Date.now();await sb.locator('[data-work-action=start]').waitFor({timeout:12000})
  const elapsed=Date.now()-t0
  await sb.locator('[data-work-action=start]').click();const draft=sb.locator('[name=amount]');await draft.fill('1');await draft.focus()
  await b.getByText('Доступное количество рассчитано по предыдущим операциям, а не по наличию материалов.',{exact:false}).waitFor()
  const baseline=readBytes(),prior=statSync(file);utimesSync(file,prior.atime,new Date(prior.mtimeMs+1000))
  await b.locator('[data-work-manual]:visible').waitFor({timeout:12000})
  assert.equal(await draft.inputValue(),'1');assert(await draft.evaluate(x=>document.activeElement===x))
  assert.equal(readBytes(),baseline)
  await new Promise(r=>setTimeout(r,2100))
  await b.locator('[data-work-refresh]').click()
  await draft.waitFor();assert.equal(await draft.inputValue(),'1')
  assert.equal(await b.locator('[data-work-manual]:visible').count(),0)
  assert(readBytes()-baseline>=size,'Manual refresh must verify the actual attachment bytes again')
  await sb.locator('[data-work-report] [type=submit]').click();await sb.locator('[data-work-action=start]').waitFor()
  assert.equal(f.db.prepare("SELECT count(*) n,sum(reported_minor) q FROM production_execution_events WHERE task_id=? AND action='finish'").get(f.e.tasks[1].task_id).q,1)
  console.log('PASS large-artwork browser live readiness after',elapsed,'ms; stable 4+ polls zero bytes; metadata change manual-only with draft retained.')
 }
 assert.deepEqual(errors,[]);assert.deepEqual(blocked,[])
}finally{await browser.close();await f.close();rmSync(log,{force:true})}
