/** Synthetic real-browser reset readback: never discard another service's draft. */
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {isolateBrowser,redact} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE).href)
const f=await makeStatsFixture();let browser
try{
 f.db.prepare("INSERT INTO settings(key,value) VALUES('currency','RUB'),('locale','ru-RU') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run()
 const seed=async(value)=>{
  const response=await fetch(f.server.base+'/api/pricebook',{method:'PUT',headers:{Cookie:f.owner,'Content-Type':'application/json'},body:JSON.stringify({services:{'Screen Print':{base:value}}})});assert.equal(response.status,200)
 }
 await seed(12)
 const read=async(name)=> (await f.expect(200,'/pricebook')).services.find(s=>s.name===name)
 browser=await chromium.launch({headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false})
 const c=await browser.newContext({viewport:{width:1440,height:920},serviceWorkers:'block'}),ev={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},isolation=await isolateBrowser(c,f.server.base,ev)
 await c.addCookies([{name:'psc_session',value:f.owner.match(/psc_session=([^;]+)/)[1],url:f.server.base,httpOnly:true,sameSite:'Lax'}])
 const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(String(e.message||e)))
 await p.addInitScript(()=>localStorage.setItem('eskiz-interface-language','ru'))
 const open=async()=>{await p.goto(f.server.base+'/#/pricing?chart=book');await p.locator('.pb-svc[data-svc="Screen Print"]').waitFor();await p.locator('.pm-editable').waitFor()}
 await open()
 const screen=p.locator('.pb-svc[data-svc="Screen Print"]'),otherCard=p.locator('.pb-svc[data-svc="Embroidery"]'),other=otherCard.locator('[data-f=perUnit]')
 const otherBefore=await read('Embroidery'),otherRevision=await otherCard.getAttribute('data-rate-revision')
 await other.fill('44.44')
 let seen,release,commit=new Promise(r=>seen=r),wait=new Promise(r=>release=r)
 const deleteUrl='**/api/pricebook?name=*'
 const delayDelete=async route=>{if(route.request().method()!=='DELETE')return route.continue();const response=await route.fetch();assert.equal(response.status(),200);seen();await wait;await route.fulfill({response})}
 await p.route(deleteUrl,delayDelete)
 await screen.locator('.pb-reset').click();await p.locator('#yes').click();await commit
 assert.equal(await other.inputValue(),'44.44');assert.equal(await screen.locator('[data-f=base]').isDisabled(),true);release()
 await p.waitForFunction(()=>!document.querySelector('.pb-svc[data-svc="Screen Print"] .pb-reset'))
 assert.equal(await other.inputValue(),'44.44');assert.equal(await otherCard.getAttribute('data-rate-revision'),otherRevision)
 assert.deepEqual(await read('Embroidery'),otherBefore);await p.unroute(deleteUrl,delayDelete)
 // Verify deliberate saving of the surviving independent draft is still authorized.
 const saveOther=p.waitForResponse(r=>r.request().method()==='PUT'&&r.url().endsWith('/api/pricebook'));await otherCard.locator('.pb-save').click();assert.equal((await saveOther).status(),200)
 await otherCard.locator('.pb-note').filter({hasText:'сохран'}).waitFor();assert.equal((await read('Embroidery')).perUnit,44.44)
 // Mobile, successful reset but failed subsequent GET of its card: the unrelated form survives,
 // old reset card loses its token, and a fresh comparison/reload is explicit.
 await seed(18);await p.setViewportSize({width:390,height:844});await p.reload();await screen.locator('.pb-reset').waitFor();await other.fill('56.78')
 assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'mobile document overflow')
 const rejectRead=route=>route.request().method()==='GET'?route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Synthetic readback unavailable'})}):route.continue()
 await p.route('**/api/pricebook',rejectRead)
 await screen.locator('.pb-reset').click();await p.locator('#yes').click();await screen.locator('.pb-note').filter({hasText:'актуальные данные не загрузились'}).waitFor()
 assert.equal(await screen.getAttribute('data-rate-revision'),'');assert.equal(await other.inputValue(),'56.78')
 assert.equal((await read('Embroidery')).perUnit,44.44);assert.equal((await read('Screen Print')).edited,false)
 let staleWrites=0;p.on('request',r=>{if(r.method()==='PUT'&&r.url().endsWith('/api/pricebook'))staleWrites++})
 await screen.locator('[data-f=base]').fill('99');await screen.locator('.pb-save').click();await screen.locator('[data-pb-refresh]').waitFor();assert.equal(staleWrites,0)
 await p.unroute('**/api/pricebook',rejectRead);await screen.locator('[data-pb-refresh]').click();await p.locator('#pb-use-saved').click()
 await p.waitForFunction(()=>!!document.querySelector('.pb-svc[data-svc="Screen Print"]')?.dataset.rateRevision)
 assert.equal(await other.inputValue(),'56.78');assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2))
 await isolation.waitForIdle();await isolation.close();assert.deepEqual(errors,[]);assert.deepEqual(ev.networkErrors,[]);assert.deepEqual(ev.blockedRequests,[]);await c.close()
 console.log('PASS desktop reset preserves independent unsaved rate; 390px mobile 503 readback blocks stale save and preserves separate draft; explicit compare restores current rate.')
}catch(e){console.error(redact(e.stack||e,f.secrets));process.exitCode=1}finally{await browser?.close();await f.close()}
