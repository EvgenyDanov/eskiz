/** Real synthetic manager browser: dynamic period and task-window diagnostics. */
import assert from 'node:assert/strict'
import {mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {pathToFileURL} from 'node:url'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {addWorkloadFixture} from './helpers/production-workload-fixture.mjs'
import {addWindowReviewFixture} from './helpers/workload-review-fixture.mjs'
import {isolateBrowser,redact} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools','node_modules','playwright','index.mjs')).href)
const f=await makeStatsFixture();let browser
try{
 const fixture=await addWorkloadFixture(f),w=await addWindowReviewFixture(f,fixture)
 browser=await chromium.launch(process.env.PSC_CHROMIUM_PATH?{headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false}:{channel:'chrome',headless:true,chromiumSandbox:true})
 for(const [lang,mobile] of [['ru',false],['en',true]]){
  const c=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'})
  const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},isolation=await isolateBrowser(c,f.server.base,evidence)
  const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(String(e.message||e)))
  await c.addCookies([{name:'psc_session',value:f.manager.cookie.match(/psc_session=([^;]+)/)[1],url:f.server.base,httpOnly:true,sameSite:'Lax'}])
  await p.addInitScript(lang=>localStorage.setItem('eskiz-interface-language',lang),lang)
  await p.goto(f.server.base+'/#/production-workload');await p.locator('.workload-dept-head').waitFor()
  await p.locator('.workload-filter-panel > summary').click()
  await p.locator('#workload-filter input[name=from]').fill(w.from);await p.locator('#workload-filter input[name=to]').fill(w.to)
  await p.locator('#workload-filter button').click()
  const short=p.locator('.workload-window-review .review-short_if_serial');await short.waitFor()
  assert.match(await short.innerText(),lang==='ru'?/Для одного ресурса не хватает времени/:/One serial resource/)
  assert.match(await p.locator('.workload-window-review .review-elapsed').innerText(),lang==='ru'?/окно уже истекло/:/window already elapsed/)
  await p.locator('.workload-window-review summary').click()
  assert.match(await p.locator('.workload-window-review').innerText(),lang==='ru'?/не прогноз и не подтверждение срока/:/Not a forecast or confirmed date/)
  const task=p.locator('.workload-operation').filter({has:p.locator(`a.btn[href="#/production-execution/${fixture.current.d.uid}?task=${w.cut}"]`)})
  await task.locator('details').filter({has:p.locator('.workload-tasks')}).locator('summary').click()
  assert.match(await task.locator('.workload-window-task.review-short_if_serial').innerText(),/20[^\d]+.*30/s)
  assert(await p.locator('.workload-page').evaluate(el=>el.scrollWidth<=el.clientWidth+2),'workload mobile overflow')
  if(process.env.PSC_DAY_SCREENSHOTS){const dir=process.env.PSC_DAY_SCREENSHOTS;mkdirSync(dir,{recursive:true});await p.locator('.workload-window-review').screenshot({path:join(dir,`workload-review-${lang}.png`)})}
  await isolation.waitForIdle();await isolation.close();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[]);await c.close()
 }
 console.log('Window review browser: exact RU/EN diagnostics and task detail, mobile layout, no outside traffic.')
}catch(e){console.error(redact(e.stack||e,f.secrets));process.exitCode=1}
finally{await browser?.close();await f.close()}
