/** Synthetic reproduction: an import result must never authorize the previous displayed matrix. */
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {isolateBrowser,redact} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE).href)
const f=await makeStatsFixture();let browser
try{
 f.db.prepare("INSERT INTO settings(key,value) VALUES('currency','RUB'),('locale','ru-RU') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run()
 browser=await chromium.launch({headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false})
 const c=await browser.newContext({viewport:{width:1440,height:920},serviceWorkers:'block'}),ev={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},isolation=await isolateBrowser(c,f.server.base,ev)
 await c.addCookies([{name:'psc_session',value:f.owner.match(/psc_session=([^;]+)/)[1],url:f.server.base,httpOnly:true,sameSite:'Lax'}])
 const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(String(e.message||e)))
 await p.addInitScript(()=>localStorage.setItem('eskiz-interface-language','ru'))
 const path='/pricebook/matrix?service=Screen%20Print',open=async()=>{await p.goto(f.server.base+'/#/pricing?chart=book&service=Screen%20Print');await p.locator('.pm-editable').waitFor()}
 await open()
 const first=await f.expect(200,path),row=first.matrix.rows[0].qty,k1=row+'|1',k2=row+'|2',cell=key=>p.locator('[data-cell="'+key+'"]'),value=async(key)=>Number((await cell(key).inputValue()).replace(',','.'))
 const values=async()=> (await f.expect(200,path)).matrix.rows[0].cells.slice(0,2)
 const importFile=async(a,b)=>p.locator('#pb-mx-file').setInputFiles({name:'prices.csv',mimeType:'text/csv',buffer:Buffer.from('Quantity,1,2\n'+row+','+a+','+b)})
 const isPut=r=>r.request().method()==='PUT'&&r.url().endsWith('/api/pricebook')
 const save=async()=>{const r=p.waitForResponse(isPut);await p.locator('#mx-save').click();return (await r).status()}
 let seen,release,wait=new Promise(r=>release=r),getStarted=new Promise(r=>seen=r)
 const getUrl='**/api/pricebook/matrix?**'
 const delayGet=async route=>{seen();await wait;await route.continue()}
 await p.route(getUrl,delayGet)
 const imported=p.waitForResponse(isPut);await importFile(125,155);assert.equal((await imported).status(),200);await getStarted
 assert.deepEqual(await values(),[125,155])
 assert.equal(await cell(k1).inputValue(),'','old grid remains visible only while locked')
 assert.equal(await cell(k2).isDisabled(),true);assert.equal(await p.locator('#mx-save').isDisabled(),true)
 // Begin typing immediately after successful import; Playwright must wait for the real new grid.
 const edit=cell(k2).fill('199');release();await edit;await p.unroute(getUrl,delayGet)
 assert.equal(await value(k1),125);assert.equal(await save(),200);assert.deepEqual(await values(),[125,199])
 console.log('Import lock + immediate next edit preserves untouched imported cell: [125,199]')
 // An ordinary save may retain a coherent grid while a quick next edit is entered.
 await cell(k1).fill('130');assert.equal(await save(),200);await cell(k2).fill('200');await p.waitForTimeout(800);assert.equal(await save(),200);assert.deepEqual(await values(),[130,200])
 // A failed post-import fetch must never expose an old editable grid or adopt the new revision.
 const rejectGet=route=>route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Synthetic read failure'})})
 await p.route(getUrl,rejectGet);const second=p.waitForResponse(isPut);await importFile(175,185);assert.equal((await second).status(),200)
 await p.getByRole('alert').filter({hasText:'Не удалось загрузить актуальную таблицу'}).waitFor()
 assert.deepEqual(await values(),[175,185]);assert.equal(await p.locator('.pm-in').count(),0);assert.equal(await p.locator('#mx-save').count(),0)
 await p.unroute(getUrl,rejectGet);await p.locator('#pb-mx-refresh').click();await cell(k1).waitFor();assert.equal(await value(k1),175);assert.equal(await value(k2),185)
 await cell(k2).fill('210');assert.equal(await save(),200);assert.deepEqual(await values(),[175,210])
 // Commit import on the server, hold its response, navigate away, and release.
 let committed,letResponse;const commit=new Promise(r=>committed=r),hold=new Promise(r=>letResponse=r)
 const delayPut=async route=>{if(route.request().method()!=='PUT')return route.continue();const response=await route.fetch();assert.equal(response.status(),200);committed();await hold;await route.fulfill({response})}
 await p.route('**/api/pricebook',delayPut);await importFile(225,235);await commit
 assert.deepEqual(await values(),[225,235]);await p.goto(f.server.base+'/#/profile');await p.locator('#profile-theme').waitFor();letResponse();await p.waitForTimeout(900)
 assert.match(p.url(),/#\/profile$/);assert.equal(await p.locator('.pm-editable,.pb-svc').count(),0);await p.unroute('**/api/pricebook',delayPut)
 await open();assert.equal(await value(k1),225);assert.equal(await value(k2),235)
 // Reset callback previously called loadBook after navigation and repainted pricing onto profile.
 let resetSeen,resetRelease;const resetCommitted=new Promise(r=>resetSeen=r),resetHeld=new Promise(r=>resetRelease=r)
 const deleteUrl='**/api/pricebook?name=*'
 const delayDelete=async route=>{if(route.request().method()!=='DELETE')return route.continue();const response=await route.fetch();assert.equal(response.status(),200);resetSeen();await resetHeld;await route.fulfill({response})}
 await p.route(deleteUrl,delayDelete);await p.locator('.pb-reset').click();await p.locator('#yes').click();await resetCommitted
 await p.goto(f.server.base+'/#/profile');await p.locator('#profile-theme').waitFor();resetRelease();await p.waitForTimeout(900)
 assert.match(p.url(),/#\/profile$/);assert.equal(await p.locator('.pm-editable,.pb-svc').count(),0);await p.unroute(deleteUrl,delayDelete)
 await open();assert.equal(await cell(k1).inputValue(),'');assert.equal(await cell(k2).inputValue(),'')
 await isolation.waitForIdle();await isolation.close();assert.deepEqual(errors,[]);assert.deepEqual(ev.networkErrors,[]);assert.deepEqual(ev.blockedRequests,[]);await c.close()
 console.log('PASS ordinary quick edit, failed import refresh, delayed import navigation, delayed reset navigation; no external traffic.')
}catch(e){console.error(redact(e.stack||e,f.secrets));process.exitCode=1}finally{await browser?.close();await f.close()}
