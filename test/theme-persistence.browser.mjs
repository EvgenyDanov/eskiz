/** Real localized browser theme select, recover lost acknowledgement and avoid reapplying a stale preference. */
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {pathToFileURL} from 'node:url'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {isolateBrowser,redact} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools/node_modules/playwright/index.mjs')).href)
const f=await makeStatsFixture();let b
try{
 b=await chromium.launch({executablePath:process.env.PSC_CHROMIUM_PATH||undefined,headless:true,chromiumSandbox:false})
 const c=await b.newContext({locale:'ru-RU',colorScheme:'dark',viewport:{width:1440,height:1000},serviceWorkers:'block'})
 const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},iso=await isolateBrowser(c,f.server.base,evidence),p=await c.newPage(),errs=[]
 p.on('pageerror',e=>errs.push(e.message))
 await c.addCookies([{name:'psc_session',value:f.owner.match(/psc_session=([^;]+)/)[1],url:f.server.base,httpOnly:true,sameSite:'Lax'}])
 const url=f.server.base+'/api/auth/profile'
 const select=p.locator('#theme-toggle')
 const after=async mode=>p.waitForFunction(mode=>document.documentElement.dataset.theme===mode&&document.querySelector('#theme-toggle').value===mode&&!document.querySelector('#theme-toggle').disabled,mode)
 const localProfile=async()=>await p.evaluate(()=>fetch('/api/auth/profile').then(r=>r.json()).then(x=>x.profile.theme))
 await p.goto(f.server.base+'/#/catalog');await p.locator('.catalog-page').waitFor()
 await select.selectOption('light');await after('light')
 // Commit once then lose HTTP acknowledgement: GET readback, not duplicate mutation.
 let patchCalls=0
 await p.route(url,async r=>{
  if(r.request().method()!=='PATCH')return r.fallback()
  patchCalls++;const real=await r.fetch();assert.equal(real.status(),200)
  await r.fulfill({status:502,contentType:'text/html',body:'Temporary gateway interruption'})
 })
 await select.selectOption('glass');await after('glass')
 assert.equal(await localProfile(),'glass');assert.equal(patchCalls,1)
 assert.equal(await p.locator('.toast').filter({hasText:'Сохранение темы не подтверждено'}).count(),0)
 await p.unroute(url)
 // Failure before commit then known prior still current: retry exactly once.
 patchCalls=0
 await p.route(url,async r=>{
  if(r.request().method()!=='PATCH')return r.fallback()
  patchCalls++;if(patchCalls===1)return r.fulfill({status:503,body:'Restarting'})
  await r.fallback()
 })
 await select.selectOption('storm');await after('storm')
 assert.equal(patchCalls,2);assert.equal(await localProfile(),'storm')
 await p.unroute(url)
 // Genuine limit must not trigger a retry storm; control restored with the reason.
 patchCalls=0
 await p.route(url,async r=>{
  if(r.request().method()!=='PATCH')return r.fallback()
  patchCalls++;return r.fulfill({status:429,contentType:'application/json',body:JSON.stringify({code:'rate_limited'})})
 })
 await select.selectOption('air');await after('storm');assert.equal(patchCalls,1)
 await p.locator('.toast').filter({hasText:'Слишком много переключений темы за минуту. Попробуйте чуть позже.'}).waitFor()
 await p.unroute(url)
 // Other authenticated window changes preference while first request fails.
 patchCalls=0
 await p.route(url,async r=>{
   if(r.request().method()!=='PATCH')return r.fallback()
   patchCalls++
   const other=await r.fetch({postData:JSON.stringify({theme:'dark'})})
   assert.equal(other.status(),200)
   await r.fulfill({status:502,body:'Gateway interrupted'})
 })
 await select.selectOption('air');await after('dark')
 assert.equal(patchCalls,1);assert.equal(await localProfile(),'dark')
 await p.locator('.toast').filter({hasText:'Тема изменилась в другом окне. При необходимости выберите её заново.'}).waitFor()
 await p.unroute(url)
 await p.reload();await p.locator('.catalog-page').waitFor();await after('dark')
 assert.deepEqual(errs,[]);await iso.waitForIdle();await iso.close();assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[]);await c.close()
 console.log('PASS profile theme lost ACK, retry, bounded 429, other window and restored native selector')
}catch(e){console.error(redact(e.stack||e,f.secrets));process.exitCode=1}
finally{await b?.close();await f.close()}
