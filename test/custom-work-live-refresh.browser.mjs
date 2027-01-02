/** Real independent employee sessions: automatic dependency updates, draft retention and scoped lifecycle. */
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {appRequestAllowed} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE).href)
const f=await makeStatsFixture({ESKIZ_CUSTOM_ACCESS_PILOT:'1'}),browser=await chromium.launch({executablePath:process.env.PSC_CHROMIUM_PATH||undefined,headless:true,chromiumSandbox:false,args:['--disable-dev-shm-usage']})
const errors=[],blocked=[],requests=[],password='Synthetic-Live-Refresh-Password-27'
try{
 await f.expect(201,'/production/departments',{code:'CUT',name:'Раскрой',route_department_id:'cutting'})
 await f.expect(201,'/production/departments',{code:'SEW',name:'Швейный отдел',route_department_id:'sewing'})
 const role=(await f.expect(201,'/custom-access/roles',{name:'Рабочий',grants:[{id:'production.tasks.work',scope:'own'}]})).role
 const make=async(n,dept)=>(await f.expect(201,'/custom-access/accounts',{name:n,email:n+'@example.test',password,role_id:role.id,department_codes:[dept]})).account
 const cutter=await make('cutter-live','CUT'),sewer=await make('sewer-live','SEW')
 await f.expect(201,'/production/route-rules',{expected_revision:1,request_id:randomUUID(),reason:'Test',operations:[
  {id:'cut',title:'Раскрой новой партии',department_id:'cutting',quantity:'line',requires:[]},
  {id:'sew',title:'Пошив новой партии',department_id:'sewing',quantity:'line',requires:[{operation_id:'cut',mode:'quantity'}]}
 ]})
 const {d,e}=await f.release(f.variant.id,5,2),cut=e.tasks.find(t=>t.operation_id==='cut'),sew=e.tasks.find(t=>t.operation_id==='sew')
 const base='/api/custom-workspace/my-tasks',path=base+'/'+d.uid
 await f.expect(201,'/production-demands/'+d.uid+'/execution/tasks/'+cut.task_id,{action:'assign',assigned_id:cutter.id,revision:0,request_id:randomUUID()},f.manager.cookie)
 await f.expect(201,'/production-demands/'+d.uid+'/execution/tasks/'+sew.task_id,{action:'assign',assigned_id:sewer.id,revision:0,request_id:randomUUID()},f.manager.cookie)
 const login=async(actor,mobile)=>{
  const c=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:980},isMobile:mobile,hasTouch:mobile,locale:'ru-RU',serviceWorkers:'block'})
  await c.route('**/*',r=>appRequestAllowed(r.request().url(),f.server.base)?r.continue():(blocked.push(r.request().url()),r.abort()))
  await c.routeWebSocket('**/*',ws=>{blocked.push(ws.url());ws.close()})
  const p=await c.newPage();p.on('pageerror',e=>errors.push(e.message))
  p.on('request',r=>{if(r.url().includes(base))requests.push({who:actor.email,method:r.method(),url:new URL(r.url()).pathname,at:Date.now()})})
  await p.goto(f.server.base+'/login');await p.locator('#f-email').fill(actor.email);await p.locator('#f-password').fill(password);await p.locator('[type=submit]').click();await p.locator('[data-work-open="'+d.uid+'"]').waitFor();return p
 }
 const a=await login(cutter,false),b=await login(sewer,true)
 await Promise.all([a.locator('[data-work-open="'+d.uid+'"]').click(),b.locator('[data-work-open="'+d.uid+'"]').click()])
 const ca=a.locator('[data-work-task="'+cut.task_id+'"]'),sb=b.locator('[data-work-task="'+sew.task_id+'"]')
 await ca.locator('[data-work-action=start]').waitFor();await sb.waitFor();assert.equal(await sb.getAttribute('data-work-state'),'blocked')
 const report=async(card,quantity)=>{await card.locator('[name=amount]').fill(String(quantity));await card.locator('[data-work-report] [type=submit]').click();await card.locator('[data-work-report]').waitFor({state:'detached'})}
 await ca.locator('[data-work-action=start]').click();await ca.locator('[data-work-report]').waitFor();await report(ca,2)
 const t0=Date.now();await sb.locator('[data-work-action=start]').waitFor({timeout:12000});console.log('automatic readiness after partial upstream:',Date.now()-t0,'ms')
 await sb.locator('[data-work-action=start]').click()
 const amount=sb.locator('[name=amount]');await amount.fill('1');await amount.focus();await amount.evaluate(x=>x.setSelectionRange(0,1))
 assert.match(await sb.locator('.desk-work-available').innerText(),/2 шт/)
 await ca.locator('[data-work-action=start]').click();await ca.locator('[data-work-report]').waitFor();await report(ca,3)
 await sb.locator('.desk-work-available').filter({hasText:'5 шт.'}).waitFor({timeout:12000})
 assert.equal(await amount.inputValue(),'1');assert(await amount.evaluate(x=>document.activeElement===x&&x.selectionStart===0&&x.selectionEnd===1))
 await amount.evaluate(x=>x.dataset.retained='yes')
 const before=requests.filter(r=>r.who===sewer.email&&r.method==='GET'&&r.url===path).length
 // Explicitly emulate visibility state in the browser without waiting for platform tab throttling.
 await b.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});document.dispatchEvent(new Event('visibilitychange'))})
 await new Promise(r=>setTimeout(r,6200))
 assert.equal(requests.filter(r=>r.who===sewer.email&&r.method==='GET'&&r.url===path).length,before)
 assert.equal(await amount.inputValue(),'1')
 await b.evaluate(()=>{delete document.hidden;document.dispatchEvent(new Event('visibilitychange'))})
 const resumed=Date.now()
 await b.waitForFunction(()=>!document.hidden)
 while(requests.filter(r=>r.who===sewer.email&&r.method==='GET'&&r.url===path).length===before&&Date.now()-resumed<3000)await new Promise(r=>setTimeout(r,100))
 assert.equal(requests.filter(r=>r.who===sewer.email&&r.method==='GET'&&r.url===path).length,before+1)
 assert.equal(await amount.inputValue(),'1')
 assert.equal(await amount.getAttribute('data-retained'),'yes')
 assert(await amount.evaluate(x=>document.activeElement===x))
 await sb.locator('[data-work-report] [type=submit]').click();await sb.locator('[data-work-action=start]').waitFor()
 const finishes=f.db.prepare("SELECT count(*) n,sum(reported_minor) q FROM production_execution_events WHERE task_id=? AND action='finish'").get(sew.task_id)
 assert.deepEqual({...finishes},{n:1,q:1})
 await b.locator('[data-tab=profile]').click();await b.locator('[data-personal]').waitFor()
 const afterNav=requests.filter(r=>r.who===sewer.email&&r.method==='GET').length
 await new Promise(r=>setTimeout(r,6200));assert.equal(requests.filter(r=>r.who===sewer.email&&r.method==='GET').length,afterNav)
 await b.locator('[data-tab=my-tasks]').click();await b.locator('[data-work-open="'+d.uid+'"]').waitFor();await b.locator('[data-work-open="'+d.uid+'"]').click();await sb.waitFor()
 const changed=await fetch(f.server.base+'/api/custom-access/accounts/'+sewer.id,{method:'PATCH',headers:{Cookie:f.owner,'Content-Type':'application/json'},body:JSON.stringify({revision:sewer.revision,role_id:role.id,department_codes:['SEW'],status:'disabled'})});assert.equal(changed.status,200)
 await b.locator('.desk-signin').waitFor({timeout:12000});assert.equal(await b.locator('[data-work-task]').count(),0)
 const afterRevoke=requests.filter(r=>r.who===sewer.email&&r.method==='GET').length
 await new Promise(r=>setTimeout(r,6200));assert.equal(requests.filter(r=>r.who===sewer.email&&r.method==='GET').length,afterRevoke)
 assert.deepEqual(errors,[]);assert.deepEqual(blocked,[])
 console.log('PASS automatic readiness + draft text/caret + hidden stop/resume + navigation stop + revocation + one output POST; no broad WebSocket.')
}finally{await browser.close();await f.close()}
