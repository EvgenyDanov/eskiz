/** Real custom matrix input, structural redraw, strict validation and guarded saves.
 * All prices and accounts below are disposable local fixtures. */
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {isolateBrowser,redact} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE).href)
const f=await makeStatsFixture();let browser
try{
 browser=await chromium.launch({executablePath:process.env.PSC_CHROMIUM_PATH,headless:true,chromiumSandbox:false})
 const api=async(method,path,body)=>{
  const response=await fetch(f.server.base+'/api'+path,{method,headers:{Cookie:f.owner,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})})
  assert.equal(response.status,200);return response.json()
 }
 for(const [width,lang,theme,locale] of [[1440,'ru','dark','ru-RU'],[390,'en','light','en-GB']]){
  f.db.prepare("INSERT INTO settings(key,value) VALUES('locale',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(locale)
  f.db.prepare("INSERT INTO settings(key,value) VALUES('currency','RUB') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run()
  const original=[[11,22,33,44,55,66],[1,2,3,4,5,6],[71,72,73,74,75,76]]
  const {matrix}=await api('POST','/matrices',{name:'Decimal fixture '+lang,rowLabel:'Quantity',colLabel:'Option',rows:['1–10','11–20','21+'],cols:['A','B','C','D','E','F'],cells:original,unit:'piece'})
  const path='/matrices/'+matrix.id
  const context=await browser.newContext({viewport:{width,height:width<500?844:1000},isMobile:width<500,hasTouch:width<500,colorScheme:theme,locale,serviceWorkers:'block'})
  const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},iso=await isolateBrowser(context,f.server.base,evidence),p=await context.newPage(),errors=[]
  p.on('pageerror',e=>errors.push(redact(e.message,f.secrets)))
  await context.addCookies([{name:'psc_session',value:f.owner.match(/psc_session=([^;]+)/)[1],url:f.server.base,httpOnly:true,sameSite:'Lax'}])
  await context.addInitScript(({lang,theme})=>{localStorage.setItem('eskiz-interface-language',lang);localStorage.setItem('psc-theme',theme)},{lang,theme})
  let releasePending
  try{
   await p.goto(f.server.base+'/#'+path);await p.locator('#mx-table .mx-in').first().waitFor()
   const price=(r,c)=>p.locator(`#mx-table .mx-in[data-r="${r}"][data-c="${c}"]`)
   const typed=async(r,c,text)=>{const input=price(r,c);await input.scrollIntoViewIfNeeded();await input.click();await input.fill('');await p.keyboard.type(text);assert.equal(await input.inputValue(),text)}
   await typed(0,0,'12,50');await typed(0,1,'18.75');await typed(0,2,'0');await price(0,3).fill('')
   assert(await price(0,0).evaluate(n=>n.getBoundingClientRect().height>=44&&parseFloat(getComputedStyle(n).borderTopLeftRadius)>=8))
   const invalidRaw='<img src=x onerror=alert(1)>'
   await price(2,5).fill(invalidRaw)
   assert.equal(await price(2,5).getAttribute('aria-invalid'),'true')
   // An add, then deletion of preceding row and column, must preserve exactly the
   // same malformed text in the shifted cell, not turn it into zero/null or markup.
   await p.locator('#mx-add-row').click();await p.locator('#mx-add-col').click()
   assert.equal(await price(2,5).inputValue(),invalidRaw)
   await p.locator('[data-delrow="1"]').click()
   await p.locator('[data-delcol="4"]').click()
   assert.equal(await price(1,4).inputValue(),invalidRaw)
   assert.equal(await price(1,4).getAttribute('aria-invalid'),'true')
   assert.equal(await p.locator('#mx-table img').count(),0)
   assert.equal(await price(0,0).inputValue(),'12,50');assert.equal(await price(0,1).inputValue(),'18.75')
   let writes=0,body=null
   p.on('request',req=>{if(req.url().endsWith('/api'+path)&&req.method()==='PUT'){writes++;body=req.postDataJSON()}})
   await p.locator('#mx-save').click()
   assert.equal(writes,0,'invalid direct input must not make any write')
   assert(await price(1,4).evaluate(el=>el===document.activeElement))
   assert.match(await p.locator('#mx-note').innerText(),lang==='ru'?/Проверьте цену/:/Check the price/)
   assert.deepEqual((await api('GET',path)).matrix.cells,original)
   // Recover the exact draft; a real positive price, zero, and blank stay distinct.
   await typed(1,4,'0,50')
   assert.equal(await price(1,4).getAttribute('aria-invalid'),null)
   // Simulate a rejected save with no mutation. All inputs are unlocked again, and
   // the text draft, including comma/dot notation, survives without redrawing.
   let attempt=0,signalPending
   const pending=new Promise(resolve=>{signalPending=resolve})
   const hold=new Promise(resolve=>{releasePending=resolve})
   await p.route('**/api'+path,async route=>{
    if(route.request().method()!=='PUT')return route.fallback()
    if(++attempt===1)return route.fulfill({status:400,contentType:'application/json',body:JSON.stringify({error:'Synthetic rejected save'})})
    signalPending();await hold;return route.fallback()
   })
   await p.locator('#mx-save').click();await p.getByText('Synthetic rejected save',{exact:true}).waitFor()
   assert.equal(await p.locator('#mx-save').isEnabled(),true)
   assert.equal(await price(0,0).inputValue(),'12,50');assert.equal(await price(0,1).inputValue(),'18.75')
   assert.deepEqual((await api('GET',path)).matrix.cells,original)
   await p.locator('#mx-save').click();await pending
   assert.equal(await p.locator('#mx-save').isDisabled(),true);assert.equal(await p.locator('#mx-back').isDisabled(),true);assert.equal(await price(0,0).isDisabled(),true)
   await p.locator('#mx-save').evaluate(el=>{el.click();el.click()})
   assert.equal(writes,2,'one rejected attempt plus one pending retry, no duplicate saves')
   const saved=p.waitForResponse(r=>r.url().endsWith('/api'+path)&&r.request().method()==='PUT'&&r.status()===200)
   releasePending();await saved
   await p.waitForFunction(()=>!document.querySelector('#mx-save')?.disabled&&document.querySelector('#mx-note')?.textContent?.trim().length>0)
   const reopened=(await api('GET',path)).matrix
   assert.equal(body.cells[0][0],12.5);assert.equal(body.cells[0][1],18.75);assert.equal(body.cells[0][2],0);assert.equal(body.cells[0][3],null);assert.equal(body.cells[1][4],.5)
   assert.deepEqual(reopened.cells,[[12.5,18.75,0,null,66,null],[71,72,73,74,.5,null],[null,null,null,null,null,null]])
   assert.equal(await price(0,2).inputValue(),locale.startsWith('ru')?'0,00':'0.00');assert.equal(await price(0,3).inputValue(),'')
   await p.locator('#mx-back').click();await p.locator('#mx-list').waitFor()
   await p.locator(`#mx-list [data-edit="${matrix.id}"]`).click();await price(0,0).waitFor()
   assert.equal(await price(0,0).inputValue(),locale.startsWith('ru')?'12,50':'12.50')
   assert.equal(await price(0,1).inputValue(),locale.startsWith('ru')?'18,75':'18.75')
   assert.equal(await price(0,2).inputValue(),locale.startsWith('ru')?'0,00':'0.00')
   assert.equal(await price(0,3).inputValue(),'')
   assert.equal(await price(1,4).inputValue(),locale.startsWith('ru')?'0,50':'0.50')
   assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2))
   console.log(width,lang,theme,'custom matrix comma/dot, actual zero, blank, malformed draft shifts, rejected save, pending lock and reopen passed')
  }finally{releasePending?.();await iso.waitForIdle();await iso.close();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[]);await context.close()}
 }
}finally{await browser?.close();await f.close()}
