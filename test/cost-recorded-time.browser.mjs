/** Synthetic browser smoke, no external traffic. */
import assert from 'node:assert/strict'
import {mkdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {makeCostTimeFixture} from './helpers/cost-recorded-time-fixture.mjs'
import {isolateBrowser,redact} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools','node_modules','playwright','index.mjs')).href)
const f=await makeCostTimeFixture();let browser
const shotDir=process.env.PSC_PACE_SCREENSHOTS;if(shotDir)mkdirSync(shotDir,{recursive:true})
try{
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

 for(const [lang,mobile] of [['ru',false],['en',true]]){
  const c=await context(f.manager.cookie,lang,mobile),p=c.p
  await p.goto(f.server.base+'/#/costing/jobs/'+f.job);const panel=p.locator('#cost-route-time')
  await panel.locator(':scope > summary').click()
  await panel.locator('.prod-task').first().waitFor()
  assert.equal(await panel.locator('.prod-task').count(),3)
  assert.match(await panel.innerText(),lang==='ru'?/Измеренная суммарная длительность.*15 мин/:/Measurable recorded person-time.*15 min/)
  assert.match(await panel.innerText(),lang==='ru'?/Время до отчёта о выполнении: 10 мин.*Время до паузы: 5 мин/:/Time before completion reports: 10 min.*Time before pauses: 5 min/)
  await panel.locator('.prod-task').first().locator('summary').click()
  assert.match(await panel.locator('.prod-task').first().innerText(),lang==='ru'?/Пересечения вне этого заказа: 1/:/Overlap outside this order: 1/)
  assert(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+2),'Cost time panel overflows')
  await panel.locator('[data-time-refresh]').click();await panel.locator('.prod-task').first().waitFor()
  await c.end()
 }
 const staff=await context(f.worker.cookie,'en',true)
 await staff.p.goto(f.server.base+'/#/costing/jobs/'+f.job);await staff.p.getByText('Manager access required').waitFor()
 assert.equal(await staff.p.locator('#cost-route-time').count(),0);await staff.end()
 console.log('Recorded cost route time Chromium RU and EN mobile, refresh and staff protection; no external traffic.')
}catch(e){console.error(redact(e.stack||e,f.secrets));process.exitCode=1}
finally{await browser?.close();await f.close()}
