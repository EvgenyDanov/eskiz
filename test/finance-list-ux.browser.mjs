/** Synthetic real-browser check of finance list usability, no production data or writes. */
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {pathToFileURL} from 'node:url'
import {mkdirSync} from 'node:fs'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {isolateBrowser,redact} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools/node_modules/playwright/index.mjs')).href)
const f=await makeStatsFixture(), shots=process.env.PSC_FINANCE_UX_SHOTS
if(shots)mkdirSync(shots,{recursive:true})
let browser
try {
 const db=f.db, buyer=Number(db.prepare("INSERT INTO contacts(name,company) VALUES('Проверка длинного имени контрагента','Test finance')").run().lastInsertRowid)
 const inv=db.prepare("INSERT INTO invoices(contact_id,invoice_number,status,amount_due,amount_paid,due_date) VALUES(?,?,?,?,?,?)")
 const est=db.prepare("INSERT INTO estimates(contact_id,estimate_number,status,total,items) VALUES(?,?,?,?,?)")
 for(let i=1;i<=53;i++){
  const n=String(i).padStart(3,'0')
  inv.run(buyer,'UXFIN-'+n,'unpaid',i+0.5,0,'2099-01-01')
  est.run(buyer,'UXEST-'+n,'draft',i+0.5,JSON.stringify([{description:'Синтетическая работа',qty:1,unit_price:i+0.5}]))
 }
 inv.run(buyer,'UXFIN-VOID','void',9999,0,'2099-01-01')
 const snapshot=()=>JSON.stringify(['invoices','estimates','payments'].map(t=>db.prepare('SELECT * FROM '+t+' ORDER BY id').all()))
 const before=snapshot()
 browser=await chromium.launch(process.env.PSC_CHROMIUM_PATH?{headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false}:{channel:'chrome',headless:true,chromiumSandbox:true})
 for(const [lang,mobile,theme] of [['ru',true,'light'],['en',true,'dark'],['ru',false,'dark'],['en',false,'light']]){
  const context=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:960},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'}),evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},isolation=await isolateBrowser(context,f.server.base,evidence),page=await context.newPage(),errors=[],writes=[]
  page.on('pageerror',e=>errors.push(String(e.message||e)))
  page.on('request',r=>{if(['POST','PUT','PATCH','DELETE'].includes(r.method())&&new URL(r.url()).pathname.startsWith('/api/'))writes.push(new URL(r.url()).pathname)})
  const token=f.manager.cookie.split('=')[1]
  await context.addCookies([{name:'psc_session',value:token,url:f.server.base,httpOnly:true,sameSite:'Lax'}])
  await page.addInitScript(lang=>localStorage.setItem('eskiz-interface-language',lang),lang)
  try {
   for(const [route,prefix,count] of [['invoices','UXFIN',54],['estimates','UXEST',53]]){
    await page.goto(f.server.base+'/#/'+route);await page.locator('#list .doc-list').waitFor()
    await page.evaluate(t=>{document.documentElement.dataset.theme=t},theme)
    await page.locator('#list-q').fill(prefix)
    assert.equal(await page.locator('#list tbody tr').count(),50)
    assert.match(await page.locator('.doc-list-foot').innerText(),new RegExp('50.*'+count))
    await page.locator('[data-more-rows]').click();assert.equal(await page.locator('#list tbody tr').count(),count)
    // Stable layout uses language-independent fields; Russian and English must occupy same grid areas.
    if(mobile){
     const positions=await page.locator('#list tbody tr').first().evaluate(r=>Object.fromEntries([...r.children].map(c=>[c.dataset.col,getComputedStyle(c).gridArea])))
     assert.equal(positions.customer,'1 / 1');assert.equal(positions.total,'1 / 2');assert.equal(positions.number,'2 / 1');assert.equal(positions.status,'2 / 2')
     await page.locator('#list-sort').selectOption('total:asc')
    } else {
     const sort=page.locator('[data-sort=total]');await sort.click();await sort.click()
     assert(await sort.evaluate(n=>document.activeElement===n));assert.equal(await sort.locator('..').getAttribute('aria-sort'),'ascending')
    }
    assert.equal(await page.locator('.doc-no-link').first().innerText(),prefix+'-001')
    if(shots)await page.screenshot({path:join(shots,route+'-'+lang+'-'+theme+'-'+(mobile?'mobile':'desktop')+'.png'),animations:'disabled'})
    const dimensions=await page.evaluate(()=>({w:document.documentElement.clientWidth,s:document.documentElement.scrollWidth}))
    assert(dimensions.s<=dimensions.w+1,JSON.stringify(dimensions))
    await page.locator('#list-q').fill(prefix+'-001')
    assert.equal(await page.locator('#list tbody tr').count(),1)
    if(route==='invoices'){
     const total=await page.locator('#sum strong').innerText()
     assert.match(total,/1[.,]50/) // exact fractional amount for one matching invoice, not total of all statuses
    }
    await page.locator('#list-q').fill('NO-SUCH-FINANCE-RECORD')
    await page.locator('[data-reset-search]').click();assert.equal(await page.locator('#list-q').inputValue(),'')
    assert(await page.locator('#list-q').evaluate(n=>document.activeElement===n))
    if(route==='invoices'){
     await page.locator('#list-q').fill('UXFIN-VOID')
     assert.match(await page.locator('#sum strong').innerText(),/0[.,]00/)
    }
    await page.locator('#list-q').fill(prefix+'-001')
    const link=page.locator('.doc-no-link');await link.focus();await link.press('Enter')
    await page.waitForURL(new RegExp('/'+route+'/[0-9]+$'))
    await isolation.waitForIdle()
    await page.goto(f.server.base+'/#/'+route);await page.locator('#list .doc-list').waitFor()
    // Actual error state under a new tab; previous rows must never remain visible or clickable.
    const status=route==='invoices'?'paid':'declined',pattern='**/api/'+route+'?status='+status
    await page.route(pattern,r=>r.fulfill({status:503,contentType:'application/json',body:'{"error":"unavailable"}'}))
    await page.locator('#tabs [data-s='+status+']').click();await page.locator('[data-list-retry]').waitFor()
    assert.equal(await page.locator('#list tbody tr').count(),0)
    if(route==='invoices')assert.equal(await page.locator('#sum').innerText(),'')
    await page.unroute(pattern)
    await page.locator('[data-list-retry]').click();await page.waitForFunction(()=>document.querySelector('#list').getAttribute('aria-busy')==='false')
    await page.locator('#tabs [data-s=all]').click();await page.locator('#list .doc-list').waitFor()
    await isolation.waitForIdle()
   }
   if(mobile){
    await page.goto(f.server.base+'/#/estimates/new');await page.locator('#items .qtycell').waitFor()
    const content=await page.locator('#items .qtycell,#items .rate-cell,#items .amt').evaluateAll(nodes=>nodes.map(n=>getComputedStyle(n,'::before').content))
    assert.deepEqual(content,lang==='ru'?['"Кол-во"','"Цена"','"Сумма"']:['"Qty"','"Rate"','"Amount"'])
    await isolation.waitForIdle()
   }
   assert.deepEqual(errors,[]);assert.deepEqual(writes,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
   console.log('PASS',lang,mobile?'mobile':'desktop',theme,'lists, search, exact total, keyboard, sort, error recovery')
  }finally{await isolation.close()}
 }
 assert.equal(snapshot(),before)
 console.log('PASS finance list actual HTTP/browser; business data unchanged')
}catch(e){console.error(redact(e.stack||e,f.secrets));process.exitCode=1}
finally{await browser?.close();await f.close()}
