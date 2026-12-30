/** Integrated production UI visual audit using disposable real fixtures only. */
import assert from 'node:assert/strict'
import {mkdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {addWorkloadFixture} from './helpers/production-workload-fixture.mjs'
import {isolateBrowser,redact} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools','node_modules','playwright','index.mjs')).href)
const f=await makeStatsFixture();let browser
const out=process.env.PSC_PRODUCTION_UI_SCREENSHOTS;if(out)mkdirSync(out,{recursive:true})
const audit=process.env.PSC_PRODUCTION_UI_AUDIT==='before'
const screenshot=async(p,name)=>{if(out){await p.screenshot({path:join(out,name+'.png'),animations:'disabled'})}}
const report=[]
async function inspect(p,name,selector){
 const metrics=await p.locator(selector).evaluate(el=>({width:el.clientWidth,scrollWidth:el.scrollWidth,overflow:el.scrollWidth>el.clientWidth+2,unlabelled:[...el.querySelectorAll('input:not([type=hidden]),select,textarea')].filter(n=>n.getClientRects().length&&!n.labels?.length&&!n.getAttribute('aria-label')&&!n.getAttribute('aria-labelledby')).map(n=>n.id||n.name||n.outerHTML.slice(0,100))}))
 report.push({name,theme:await p.locator('html').getAttribute('data-theme'),...metrics})
 if(!audit){assert.equal(metrics.overflow,false,name+' overflows');assert.deepEqual(metrics.unlabelled,[],name+' unlabeled controls')}
 await screenshot(p,name)
}
try{
 const {current}=await addWorkloadFixture(f)
 const task=current.e.tasks.find(t=>t.operation_id==='cut'),route='/production-demands/'+current.d.uid+'/execution',href='#/production-execution/'+current.d.uid+'?task='+task.task_id
 await f.expect(201,route+'/tasks/'+task.task_id+'/schedule',{action:'set',expected_revision:0,local_start:'2026-12-28T08:30',local_end:'2026-12-28T12:00',timezone:'Europe/Moscow',reason:'Synthetic plan',request_id:randomUUID()},f.manager.cookie)
 const workload=(await f.expect(200,'/production/executions/workload')).departments.flatMap(d=>d.operations)
 const g=workload.find(x=>x.operation_id==='cut'&&x.ruleset_revision===1&&x.unit==='piece')
 const identity=Object.fromEntries(['ruleset_id','ruleset_revision','ruleset_sha256','department_id','operation_id','unit','precision'].map(k=>[k,g[k]]))
 await f.expect(201,'/production/operation-norm',{identity,enabled:true,expected_revision:0,setup_milli_minutes:5000,per_unit_milli_minutes:3125,reason:'Synthetic norm'},f.manager.cookie)
 f.db.prepare("INSERT INTO settings(key,value) VALUES('brand_theme','system') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run()
 browser=await chromium.launch(process.env.PSC_CHROMIUM_PATH?{headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false}:{channel:'chrome',headless:true,chromiumSandbox:true})
 async function context(cookie,lang,mobile,theme){
  const c=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,colorScheme:theme,serviceWorkers:'block'})
  const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},isolation=await isolateBrowser(c,f.server.base,evidence)
  const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(String(e.message||e)))
  const token=cookie.match(/psc_session=([^;]+)/)[1]
  await c.addCookies([{name:'psc_session',value:token,url:f.server.base,httpOnly:true,sameSite:'Lax'}])
  await p.addInitScript(({lang,theme})=>{localStorage.setItem('eskiz-interface-language',lang);localStorage.setItem('psc-theme',theme)}, {lang,theme})
  return {p,async end(){await isolation.waitForIdle();await isolation.close();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[]);await c.close()}}
 }
 async function ensureConfig(p){
  const panel=p.locator('.rr-config')
  if(await panel.count()&&!(await panel.evaluate(el=>el.open)))await panel.locator('> summary').click()
 }
 const desktop=await context(f.manager.cookie,'ru',false,'light'),p=desktop.p
 await p.goto(f.server.base+'/#/production-rules')
 await p.locator('.rr-operation').first().waitFor()
 await inspect(p,'rules-light-desktop','.rr-page')
 if(!audit){
  assert(await p.locator('.rr-config').count(),'grouped production setup panel')
  assert.equal(await p.locator('.rr-config').evaluate(el=>el.open),false)
 }
 await ensureConfig(p)
 await p.locator('.rr-departments > summary').click()
 await p.locator('[data-rr-action="dept-roster"]').first().click()
 await p.locator('#department-roster-root .rr-roster-members').waitFor()
 await inspect(p,'roster-light-desktop','#department-roster-root')
 await p.locator('.modal-bg [data-close]').first().click()
 await p.goto(f.server.base+'/#/production-workload');await p.locator('.workload-dept-head').waitFor()
 await inspect(p,'workload-light-desktop','.workload-page')
 await p.goto(f.server.base+'/'+href);await p.locator('[data-ex-task-id="'+task.task_id+'"]').waitFor()
 await inspect(p,'route-light-desktop','.ex-page')
 await p.goto(f.server.base+'/#/tv?department='+encodeURIComponent('route:sewing'));await p.locator('.tv-card').first().waitFor()
 await inspect(p,'tv-light-desktop','.tv')
 await desktop.end()
 const mobile=await context(f.manager.cookie,'ru',true,'dark'),m=mobile.p
 await m.goto(f.server.base+'/#/production-rules');await m.locator('.rr-operation').first().waitFor()
 await inspect(m,'rules-dark-mobile','.rr-page')
 await ensureConfig(m)
 await m.locator('.rr-departments > summary').click()
 // Verify editing name survives an unrelated rule editor select render (before vs after).
 const name=m.locator('[data-dept-name="work-center"]');await name.fill('Черновик названия')
 await m.locator('[data-rr-path="operations.0.quantity.mode"]').selectOption('fixed')
 if(!audit){assert.equal(await name.inputValue(),'Черновик названия');assert.equal(await m.locator('.rr-departments').evaluate(el=>el.open),true)}
 await m.locator('[data-rr-path="operations.0.quantity.mode"]').selectOption('line')
 await ensureConfig(m)
 if(!(await m.locator('.rr-departments').evaluate(el=>el.open)))await m.locator('.rr-departments > summary').click()
 await m.locator('[data-rr-action="dept-roster"]').first().click()
 await m.locator('#department-roster-root .rr-roster-members').waitFor()
 await inspect(m,'roster-dark-mobile','#department-roster-root')
 await m.locator('.modal-bg [data-close]').first().click()
 await ensureConfig(m);await m.locator('.rr-calendar > summary').click()
 await m.locator('[data-cp-field="choice"]').selectOption('work-center');await m.locator('[data-cp-action="load"]').click()
 await m.locator('[data-cp-field="weekly.0.0.start"]').waitFor()
 await m.locator('.rr-calendar > summary').scrollIntoViewIfNeeded()
 await inspect(m,'calendar-dark-mobile','.rr-calendar')
 await ensureConfig(m);await m.locator('.rr-payment-policy > summary').click()
 await m.locator('.rr-payment-policy > summary').scrollIntoViewIfNeeded()
 await inspect(m,'payment-dark-mobile','.rr-payment-policy')
 await m.locator('.rr-starter > summary').click()
 const selects=m.locator('.rr-starter [data-rs-field^="department."]')
 for(let i=0;i<await selects.count();i++){await selects.nth(i).focus();await selects.nth(i).selectOption('sewing')}
 if(!audit)assert.equal(await m.evaluate(()=>document.activeElement?.dataset.rsField),'department.final','starter selection keyboard focus retained')
 await m.locator('[data-rs-action="preview"]').click();await m.locator('.rr-starter-result').waitFor()
 await m.locator('.rr-starter-result h3').scrollIntoViewIfNeeded()
 await inspect(m,'starter-dark-mobile','.rr-starter')
 await m.goto(f.server.base+'/#/production-workload');await m.locator('.workload-dept-head').waitFor()
 await inspect(m,'workload-dark-mobile','.workload-page')
 await m.goto(f.server.base+'/'+href);await m.locator('[data-ex-task-id="'+task.task_id+'"]').waitFor()
 const taskCard=m.locator('[data-ex-task-id="'+task.task_id+'"]');await taskCard.locator('.task-plan-editor > summary').click()
 await taskCard.locator('.task-plan-editor > summary').scrollIntoViewIfNeeded()
 await inspect(m,'route-plan-dark-mobile','.ex-page')
 await m.goto(f.server.base+'/#/tv?department='+encodeURIComponent('route:sewing'));await m.locator('.tv-card').first().waitFor()
 await inspect(m,'tv-dark-mobile','.tv')
 await mobile.end()
 const worker=await context(f.worker.cookie,'ru',true,'light'),w=worker.p
 await w.goto(f.server.base+'/#/production-execution/mine')
 await w.locator('.ex-queue-task').first().waitFor()
 await inspect(w,'employee-light-mobile','.ex-queue')
 await w.goto(f.server.base+'/'+href);await w.locator('[data-ex-task-id="'+task.task_id+'"]').waitFor()
 await inspect(w,'employee-route-light-mobile','.ex-page')
 await worker.end()
 console.log(JSON.stringify(report))
 console.log('Production UI integrated visual audit '+(audit?'before':'after')+' complete.')
}catch(e){console.error(redact(e.stack||e,f.secrets));console.log(JSON.stringify(report));process.exitCode=1}
finally{await browser?.close();await f.close()}
