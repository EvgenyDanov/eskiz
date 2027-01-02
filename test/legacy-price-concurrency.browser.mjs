import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {isolateBrowser,redact} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE).href)
const f=await makeStatsFixture();let browser
try{
 f.db.prepare("INSERT INTO settings(key,value) VALUES('currency','RUB'),('locale','ru-RU') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run()
 browser=await chromium.launch({headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false})
 const read=async()=> (await f.expect(200,'/pricebook')).services.find(s=>s.name==='Embroidery')
 const before=await read()
 async function open(who){
  const c=await browser.newContext({viewport:{width:1440,height:920},serviceWorkers:'block'}),ev={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},isolation=await isolateBrowser(c,f.server.base,ev)
  await c.addCookies([{name:'psc_session',value:who.match(/psc_session=([^;]+)/)[1],url:f.server.base,httpOnly:true,sameSite:'Lax'}])
  const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(String(e.message||e)))
  await p.addInitScript(()=>localStorage.setItem('eskiz-interface-language','ru'));await p.goto(f.server.base+'/#/pricing?chart=book&service=Embroidery')
  await p.locator('.pb-svc[data-svc="Embroidery"]').waitFor();await p.locator('.pm-editable').waitFor()
  return {p,async end(){await isolation.waitForIdle();await isolation.close();assert.deepEqual(errors,[]);assert.deepEqual(ev.networkErrors,[]);assert.deepEqual(ev.blockedRequests,[]);await c.close()}}
 }
 const [a,b]=await Promise.all([open(f.owner),open(f.manager.cookie)])
 const base=123.45,rate=17.25
 await a.p.locator('[data-f=base]').fill(String(base));await b.p.locator('[data-f=perUnit]').fill(String(rate))
 async function save(p){const response=p.waitForResponse(r=>r.request().method()==='PUT'&&r.url().endsWith('/api/pricebook'));await p.locator('.pb-save').click();return (await response).status()}
 assert.equal(await save(a.p),200);const first=await read();assert.equal(first.base,base);assert.equal(first.perUnit,before.perUnit)
 await a.p.locator('.pb-note').filter({hasText:'сохран'}).waitFor()
 const status=await save(b.p);const rejected=await read()
 assert.equal(status,409);assert.equal(rejected.base,base);assert.equal(rejected.perUnit,before.perUnit)
 await b.p.locator('[data-pb-refresh]').waitFor();assert.equal(await b.p.locator('[data-f=perUnit]').inputValue(),String(rate))
 await b.p.locator('[data-pb-refresh]').click();await b.p.locator('#pb-use-saved').waitFor()
 assert.match(await b.p.locator('.modal-bg').innerText(),/123\.45/);assert.match(await b.p.locator('.modal-bg').innerText(),/17\.25/)
 await b.p.locator('.modal-bg [data-close]').first().click();await b.p.locator('.modal-bg').waitFor({state:'detached'})
 assert.equal(await b.p.locator('[data-f=perUnit]').inputValue(),String(rate))
 await b.p.locator('a[href="#/pricing/profiles"]').first().click();await b.p.locator('#yes').waitFor();await b.p.locator('.modal-bg [data-close]').first().click();await b.p.locator('.modal-bg').waitFor({state:'detached'})
 assert.equal(await b.p.locator('[data-f=perUnit]').inputValue(),String(rate))
 await b.p.locator('[data-pb-refresh]').click();await b.p.locator('#pb-use-saved').click()
 await b.p.waitForFunction(()=>document.querySelector('.pb-svc [data-f=base]')?.value==='123.45')
 assert.equal(await b.p.locator('[data-f=perUnit]').inputValue(),String(before.perUnit))
 await b.p.locator('[data-f=perUnit]').fill(String(rate));assert.equal(await save(b.p),200)
 await b.p.locator('.pb-note').filter({hasText:'сохран'}).waitFor()
 const end=await read();assert.equal(end.base,base);assert.equal(end.perUnit,rate)
 const matrixPath='/pricebook/matrix?service=Embroidery'
 const initial=await f.expect(200,matrixPath),row=initial.matrix.rows[0].qty,firstCell=row+'|'+initial.matrix.cols[0],secondCell=row+'|'+initial.matrix.cols[1]
 const refresh=async(p)=>{const wait=p.waitForResponse(r=>r.request().method()==='GET'&&new URL(r.url()).pathname==='/api/pricebook/matrix');await p.locator('#pb-mx-refresh').click();await wait;await p.locator('.pm-editable').waitFor()}
 const saveMatrix=async(p)=>{const wait=p.waitForResponse(r=>r.request().method()==='PUT'&&r.url().endsWith('/api/pricebook'));await p.locator('#mx-save').click();return (await wait).status()}
 await Promise.all([refresh(a.p),refresh(b.p)])
 await a.p.locator('[data-cell="'+firstCell+'"]').fill('35,25');await b.p.locator('[data-cell="'+secondCell+'"]').fill('42,70')
 assert.equal(await saveMatrix(a.p),200);await a.p.locator('#mx-note').filter({hasText:'Сохранено'}).waitFor()
 assert.equal(await saveMatrix(b.p),409);await b.p.locator('#mx-note').filter({hasText:'Другой сотрудник'}).waitFor()
 assert.equal(await b.p.locator('[data-cell="'+secondCell+'"]').inputValue(),'42,70')
 const afterFirst=await f.expect(200,matrixPath);assert.equal(afterFirst.matrix.rows[0].cells[0],35.25)
 const matrixReload=b.p.waitForResponse(r=>r.request().method()==='GET'&&new URL(r.url()).pathname==='/api/pricebook/matrix')
 await b.p.locator('#pb-mx-refresh').click();await b.p.locator('#yes').click();await matrixReload
 await b.p.waitForFunction(key=>document.querySelector('[data-cell="'+key+'"]')?.value==='35,25',firstCell)
 await b.p.locator('[data-cell="'+secondCell+'"]').fill('42,70');assert.equal(await saveMatrix(b.p),200)
 const afterSecond=await f.expect(200,matrixPath);assert.equal(afterSecond.matrix.rows[0].cells[0],35.25);assert.equal(afterSecond.matrix.rows[0].cells[1],42.7)
 const hiddenName='Synthetic hidden fields',spec={axis:'stitches',base:6,perUnit:2,unitSize:750,minPerPiece:3,pressFee:1.75,setup:{label:'Prep',fee:4,per:'design',note:'Keep original note'}}
 const created=await fetch(f.server.base+'/api/pricebook',{method:'PUT',headers:{Cookie:f.owner,'Content-Type':'application/json'},body:JSON.stringify({services:{[hiddenName]:spec},expected:{services:{[hiddenName]:null}}})})
 assert.equal(created.status,200)
 await a.p.goto(f.server.base+'/#/pricing?chart=book')
 const hiddenCard=a.p.locator('.pb-svc[data-svc="'+hiddenName+'"]');await hiddenCard.waitFor()
 await hiddenCard.locator('[data-f=base]').fill('8.25')
 const hiddenSave=a.p.waitForResponse(r=>r.request().method()==='PUT'&&r.url().endsWith('/api/pricebook'));await hiddenCard.locator('.pb-save').click();assert.equal((await hiddenSave).status(),200)
 const hidden=(await f.expect(200,'/pricebook')).services.find(s=>s.name===hiddenName)
 assert.equal(hidden.base,8.25);assert.equal(hidden.unitSize,750);assert.equal(hidden.pressFee,1.75);assert.equal(hidden.setup.note,'Keep original note')
 await Promise.all([a.end(),b.end()])
 console.log(JSON.stringify({initial:{base:before.base,perUnit:before.perUnit},afterOwner:{base:first.base,perUnit:first.perUnit},managerStaleStatus:status,afterReviewed:{base:end.base,perUnit:end.perUnit},matrix:[35.25,42.7]}))
 console.log('PASS concurrent legacy rate and matrix: stale saves refused, draft kept, explicit comparison/refresh and retry preserve both edits; hidden supported fields retained; synthetic data only.')
}catch(e){console.error(redact(e.stack||e,f.secrets));process.exitCode=1}
finally{await browser?.close();await f.close()}
