/** Synthetic browser smoke, no external traffic. */
import assert from 'node:assert/strict'
import {mkdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {makeActualEvidenceFixture} from './helpers/cost-actual-evidence-fixture.mjs'
import {isolateBrowser,redact} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools','node_modules','playwright','index.mjs')).href)
const f=await makeActualEvidenceFixture();let browser
// The fixture uses explicit Russian regional settings independently of UI language.
for(const [key,value] of [['locale','ru-RU'],['currency','RUB'],['timezone','Europe/Moscow']])f.db.prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key,value)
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
  await p.goto(f.server.base+'/#/costing/jobs/'+f.job);const panel=p.locator('#cost-actual-evidence')
  await panel.locator(':scope > summary').click();await panel.locator('.prod-task').first().waitFor()
  assert.equal(await panel.locator('.prod-task').count(),5)
  const body=await panel.innerText()
  assert.match(body,lang==='ru'?/Фактическая себестоимость заказа не установлена/:/Actual order cost is not established/)
  assert.match(body,lang==='ru'?/Суммы документов показаны отдельно/:/Document amounts are listed individually/)
  assert.match(body,/12 JPY/);assert.match(body,/123[.,]45 RUB/)
  assert(!body.includes('567.89 CHF'));assert(!body.includes('OTHER JOB PRIVATE'))
  assert(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+2),'Evidence panel overflows')
  await panel.locator('[data-evidence-refresh]').click();await panel.locator('.prod-task').first().waitFor()
  if(process.env.PSC_DAY_SCREENSHOTS){const dir=process.env.PSC_DAY_SCREENSHOTS;mkdirSync(dir,{recursive:true});await panel.locator(':scope > summary').scrollIntoViewIfNeeded();await p.screenshot({path:join(dir,`purchase-evidence-${lang}.png`)})}
  await c.end()
 }
 const staff=await context(f.worker.cookie,'en',true)
 await staff.p.goto(f.server.base+'/#/costing/jobs/'+f.job);await staff.p.getByText('Manager access required').waitFor()
 assert.equal(await staff.p.locator('#cost-actual-evidence').count(),0);await staff.end()
 console.log('Purchase evidence Chromium RU and EN mobile, refresh and staff protection; no external traffic.')
}catch(e){console.error(redact(e.stack||e,f.secrets));process.exitCode=1}
finally{await browser?.close();await f.close()}
