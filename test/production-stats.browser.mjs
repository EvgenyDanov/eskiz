/** Synthetic browser smoke, no external traffic. */
import assert from 'node:assert/strict'
import {mkdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {makeStatsFixture,addPaceEvidence} from './helpers/production-stats-fixture.mjs'
import {isolateBrowser,redact} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools','node_modules','playwright','index.mjs')).href)
const f=await makeStatsFixture();let browser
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
 const ru=await context(f.manager.cookie,'ru',false),p=ru.p
 await p.goto(f.server.base+'/#/production')
 await p.locator('.prod-work-links a[href="#/production-stats"]').click()
 await p.locator('.stats-row').first().waitFor()
 assert.equal(await p.locator('.stats-row').count(),3)
 assert.match(await p.locator('.stats-page').innerText(),/Выборка длительности/)
 await p.locator('#stats-from').fill(f.yesterday);await p.locator('#stats-to').fill(f.today)
 await p.locator('#stats-filter button').click()
 await p.getByText('За выбранный период сессий нет.').waitFor()
 await p.locator('#stats-from').fill(f.day);await p.locator('#stats-to').fill(f.day);await p.locator('#stats-filter button').click()
 await p.locator('.stats-row').first().waitFor()
 assert.equal(await p.locator('.stats-row').count(),3)
 assert.deepEqual(await p.locator('.stats-page input').evaluateAll(nodes=>nodes.filter(n=>!n.labels?.length).map(n=>n.id)),[])
 assert.equal(await p.locator('.stats-pace-value').count(),0)
 assert.equal(await p.locator('.stats-pace-insufficient').count(),3)
 await addPaceEvidence(f)
 await p.locator('#stats-filter button').click();await p.locator('.stats-pace-value').waitFor()
 assert.equal(await p.locator('.stats-pace-value').count(),1)
 assert.match(await p.locator('.stats-pace-value').innerText(),/2[.,]5 мин/)
 const eligible=p.locator('.stats-row').filter({has:p.locator('.stats-pace-value')})
 assert.match(await eligible.locator('.stats-pace').innerText(),/Подходящих сессий\s+5/)
 assert.match(await eligible.locator('.stats-pace').innerText(),/Разных запущенных маршрутов\s+3/)
 await eligible.locator('.stats-pace details summary').click()
 assert.match(await eligible.locator('.stats-pace details').innerText(),/Предыдущая пауза.*\s+1/)
 if(shotDir)await eligible.screenshot({path:join(shotDir,'pace-desktop.png'),animations:'disabled'})
 await ru.end()
 const en=await context(f.manager.cookie,'en',true)
 await en.p.goto(f.server.base+'/#/production-stats');await en.p.locator('.stats-row').first().waitFor()
 assert.match(await en.p.locator('.stats-page').innerText(),/Duration sample/)
 await en.p.locator('.stats-pace-value').waitFor();assert.match(await en.p.locator('.stats-pace-value').innerText(),/2[.,]5 min/)
 assert.match(await en.p.locator('.stats-page').innerText(),/No due date or remaining workload is estimated/)
 if(shotDir)await en.p.locator('.stats-pace').filter({has:en.p.locator('.stats-pace-value')}).screenshot({path:join(shotDir,'pace-mobile.png'),animations:'disabled'})
 assert(await en.p.locator('.stats-page').evaluate(el=>el.scrollWidth<=el.clientWidth+2),'Stats page overflows mobile')
 await en.end()
 const staff=await context(f.worker.cookie,'en',true)
 await staff.p.goto(f.server.base+'/#/production');await staff.p.locator('.production-page').waitFor()
 assert.equal(await staff.p.locator('a[href="#/production-stats"]').count(),0)
 await staff.p.goto(f.server.base+'/#/production-stats');await staff.p.getByText('Only managers can view statistics.').waitFor()
 assert.equal(await staff.p.locator('.stats-row').count(),0);await staff.end()
 console.log('Production statistics browser: RU manager navigation/date filter, insufficient and sufficient pace evidence, EN 390px mobile, staff guard, no external traffic.')
}catch(e){console.error(redact(e.stack||e,f.secrets));process.exitCode=1}
finally{await browser?.close();await f.close()}
