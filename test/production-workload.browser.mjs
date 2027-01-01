/** Synthetic browser smoke, no external traffic. */
import assert from 'node:assert/strict'
import {mkdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {addWorkloadFixture} from './helpers/production-workload-fixture.mjs'
import {isolateBrowser,redact} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools','node_modules','playwright','index.mjs')).href)
const f=await makeStatsFixture();let browser
const shotDir=process.env.PSC_WORKLOAD_SCREENSHOTS;if(shotDir)mkdirSync(shotDir,{recursive:true})
try{
 const {current}=await addWorkloadFixture(f)
 browser=await chromium.launch(process.env.PSC_CHROMIUM_PATH?{headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false}:{channel:'chrome',headless:true,chromiumSandbox:true})
 async function context(cookie,lang,mobile){
  const c=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'})
  const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},isolation=await isolateBrowser(c,f.server.base,evidence)
  const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(String(e.message||e)))
  const token=cookie.match(/psc_session=([^;]+)/)[1]
  await c.addCookies([{name:'psc_session',value:token,url:f.server.base,httpOnly:true,sameSite:'Lax'}])
  await p.addInitScript(lang=>localStorage.setItem('eskiz-interface-language',lang),lang)
  return {p,async end(){await isolation.waitForIdle();await isolation.close();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[]);await c.close()}}
 }
 async function filter(p){
  await p.locator('.workload-filter-panel > summary').click()
  for(const [name,value] of [['from','2026-12-28'],['to','2027-01-03'],['pace_from',f.day],['pace_to',f.day]])await p.locator('#workload-filter input[name="'+name+'"]').fill(value)
  await p.locator('#workload-filter button').click()
  await p.locator('.workload-cal strong').filter({hasText:/1[\s\u00a0\u202f]?920/}).waitFor()
 }
 const ru=await context(f.manager.cookie,'ru',false),p=ru.p
 await p.goto(f.server.base+'/#/production')
 await p.locator('.prod-work-links a[href="#/production-workload"]').click()
 await p.locator('.workload-dept-head').waitFor()
 await filter(p)
 assert.match(await p.locator('.workload-dept-head').innerText(),/Швейный цех/)
 assert.match(await p.locator('.workload-page').innerText(),/Потребности без запущенных маршрутов/)
 assert.match(await p.locator('.workload-pace').filter({hasText:'2,5 мин'}).innerText(),/Подходящие сессии: 5/)
 assert.deepEqual(await p.locator('#workload-filter input').evaluateAll(nodes=>nodes.filter(n=>!n.labels?.length).map(n=>n.name)),[])
 const active=p.locator('.workload-operation').filter({has:p.locator('a[href="#/production-execution/'+current.d.uid+'"]')}).filter({hasText:'2,5 мин'})
 await active.locator('details').filter({has:p.locator('.workload-tasks')}).locator('summary').click()
 assert.match(await active.locator('.workload-task').first().innerText(),/К запуску по этапам/)
 if(shotDir){await active.screenshot({path:join(shotDir,'workload-operation-desktop.png'),animations:'disabled'});await p.locator('.workload-notice').scrollIntoViewIfNeeded();await p.screenshot({path:join(shotDir,'workload-desktop.png'),animations:'disabled'})}
 await active.locator('a.btn[href^="#/production-execution/'+current.d.uid+'?task="]').click()
 await p.waitForFunction(uid=>location.hash.startsWith('#/production-execution/'+uid+'?task='),current.d.uid)
 await ru.end()
 const en=await context(f.manager.cookie,'en',true)
 await en.p.goto(f.server.base+'/#/production-workload');await en.p.locator('.workload-dept-head').waitFor();await filter(en.p)
 assert.match(await en.p.locator('.workload-filter-panel > summary').innerText(),/Reporting periods/)
 await en.p.locator('.workload-filter-panel > summary').click()
 assert.match(await en.p.locator('.workload-filter-panel').innerText(),/Measured pace: past reporting period/)
 await en.p.locator('.workload-filter-panel > summary').click()
 assert.match(await en.p.locator('.workload-pace').filter({hasText:'2,5 min'}).innerText(),/5 eligible sessions/)
 assert(await en.p.locator('.workload-page').evaluate(el=>el.scrollWidth<=el.clientWidth+2),'Workload page overflows mobile')
 if(shotDir)await en.p.locator('.workload-dept-head').screenshot({path:join(shotDir,'workload-mobile.png'),animations:'disabled'})
 await en.end()
 const staff=await context(f.worker.cookie,'en',true)
 await staff.p.goto(f.server.base+'/#/production');await staff.p.locator('.production-page').waitFor()
 assert.equal(await staff.p.locator('a[href="#/production-workload"]').count(),0)
 await staff.p.goto(f.server.base+'/#/production-workload');await staff.p.getByText('Only managers can view planning.').waitFor()
 assert.equal(await staff.p.locator('.workload-dept-head').count(),0);await staff.end()
 console.log('Production workload browser: RU production navigation, calendar/date filter, exact measured pace, route link, EN mobile, staff guard, no external traffic.')
}catch(e){console.error(redact(e.stack||e,f.secrets));process.exitCode=1}
finally{await browser?.close();await f.close()}
