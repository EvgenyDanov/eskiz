/** Workday QA: real completed assignments must not hide older unfinished ones on page 2. */
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {appRequestAllowed} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE).href)
const f=await makeStatsFixture({ESKIZ_CUSTOM_ACCESS_PILOT:'1'}),browser=await chromium.launch({executablePath:process.env.PSC_CHROMIUM_PATH||undefined,headless:true,chromiumSandbox:false})
const password='Synthetic-Backlog-Password-27',email='backlog-worker@example.test'
try{
 await f.expect(201,'/production/departments',{code:'CUT',name:'Раскрой',route_department_id:'cutting'})
 const role=(await f.expect(201,'/custom-access/roles',{name:'Раскройщик',grants:[{id:'production.tasks.work',scope:'own'}]})).role
 const worker=(await f.expect(201,'/custom-access/accounts',{name:'Раскройщик учебный',email,password,role_id:role.id,department_codes:['CUT']})).account
 await f.expect(201,'/production/route-rules',{expected_revision:1,request_id:randomUUID(),reason:'Test',operations:[{id:'cut',title:'Раскрой бланка',department_id:'cutting',quantity:'line',requires:[]}]})
 const login=await fetch(f.server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password})});assert.equal(login.status,200)
 const cookie=login.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ')
 const make=async(done=false)=>{
  const {d,e}=await f.release(f.variant.id,1,2),task=e.tasks[0]
  await f.expect(201,'/production-demands/'+d.uid+'/execution/tasks/'+task.task_id,{action:'assign',assigned_id:worker.id,revision:0,request_id:randomUUID()},f.manager.cookie)
  if(done){
   const path='/custom-workspace/my-tasks/'+d.uid+'/'+task.task_id
   const detail=await f.expect(200,'/custom-workspace/my-tasks/'+d.uid,undefined,cookie)
   const start=await f.expect(201,path,{action:'start',request_id:randomUUID(),revision:detail.tasks[0].revision},cookie)
   await f.expect(201,path,{action:'finish',request_id:randomUUID(),revision:start.execution.tasks[0].revision,quantity_minor:1},cookie)
  }
  return {d,task}
 }
 const pending=await make()
 for(let n=0;n<26;n++)await make(true)
 const c=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,locale:'ru-RU',serviceWorkers:'block'}),blocked=[],errors=[]
 await c.route('**/*',r=>appRequestAllowed(r.request().url(),f.server.base)?r.continue():(blocked.push(r.request().url()),r.abort()))
 await c.routeWebSocket('**/*',ws=>{blocked.push(ws.url());ws.close()})
 const p=await c.newPage();p.on('pageerror',e=>errors.push(e.message));await p.goto(f.server.base+'/login');await p.locator('#f-email').fill(email);await p.locator('#f-password').fill(password);await p.locator('[type=submit]').click();await p.locator('[data-work-open]').first().waitFor()
 const first={cards:await p.locator('[data-work-open]').count(),complete:await p.locator('[data-work-state=complete]').count(),pending:await p.locator('[data-work-open="'+pending.d.uid+'"]').count(),search:await p.locator('#desk-content input[type=search]').count(),filter:await p.locator('#desk-content select').count()}
 assert.deepEqual(first,{cards:25,complete:24,pending:1,search:0,filter:0})
 assert.equal(await p.locator('[data-work-open]').first().getAttribute('data-work-open'),pending.d.uid)
 assert.equal(await p.locator('[data-work-group=current] [data-work-open]').count(),1)
 assert.equal(await p.locator('[data-work-group=history] [data-work-open]').count(),24)
 const page1=await p.locator('[data-work-open]').evaluateAll(x=>x.map(e=>e.dataset.workOpen))
 await p.reload();await p.locator('[data-work-open]').first().waitFor()
 assert.deepEqual(await p.locator('[data-work-open]').evaluateAll(x=>x.map(e=>e.dataset.workOpen)),page1)
 await p.locator('[data-page="2"]').click();await p.locator('[data-work-open]').first().waitFor()
 assert.equal(await p.locator('[data-work-state=candidate]').count(),0)
 const page2=await p.locator('[data-work-open]').evaluateAll(x=>x.map(e=>e.dataset.workOpen))
 assert.equal(page2.length,2);assert(page2.every(uid=>!page1.includes(uid)))
 await p.locator('[data-page="1"]').click();await p.locator('[data-work-open="'+pending.d.uid+'"]').waitFor()
 await p.locator('[data-work-open="'+pending.d.uid+'"]').click();await p.locator('[data-work-task="'+pending.task.task_id+'"] [data-work-action=start]').waitFor()
 assert.deepEqual(errors,[]);assert.deepEqual(blocked,[])
 console.log(JSON.stringify({verified:'older open assignment first, completed history retained',page1:first,page2:{complete:2,pending:0},pendingActionAvailable:true,production_data:'synthetic only'}))
}finally{await browser.close();await f.close()}
