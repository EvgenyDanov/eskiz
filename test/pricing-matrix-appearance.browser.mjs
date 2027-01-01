/** Real price-book controls, matrix saves, keyboard input and horizontal scrolling.
 * Disposable local demo only. Run with PSC_PLAYWRIGHT_MODULE and PSC_CHROMIUM_PATH. */
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {isolateBrowser,redact} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE).href)
const f=await makeStatsFixture();let browser
try{
 f.db.prepare("INSERT INTO settings(key,value) VALUES('currency','RUB') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run()
 f.db.prepare("INSERT INTO settings(key,value) VALUES('locale','ru-RU') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run()
 browser=await chromium.launch({executablePath:process.env.PSC_CHROMIUM_PATH,headless:true,chromiumSandbox:false})
 const api=async(method,path,body)=>{
  const response=await fetch(f.server.base+'/api'+path,{method,headers:{Cookie:f.owner,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})})
  assert.equal(response.status,200);return response.json()
 }
 for(const [width,lang,theme] of [[1440,'ru','dark'],[1920,'ru','light'],[390,'ru','light'],[360,'en','dark']]){
  // Seed the two cells that the real form will clear with 0 and blank, respectively.
  await api('PUT','/pricebook',{matrices:{'Screen Print':{'1|1':'','1|2':55,'1|3':77}}})
  const context=await browser.newContext({viewport:{width,height:width<500?844:1000},isMobile:width<500,hasTouch:width<500,colorScheme:theme,locale:lang==='ru'?'ru-RU':'en-GB',serviceWorkers:'block'})
  const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},iso=await isolateBrowser(context,f.server.base,evidence),p=await context.newPage(),errors=[]
  p.on('pageerror',e=>errors.push(redact(e.message,f.secrets)))
  await context.addCookies([{name:'psc_session',value:f.owner.match(/psc_session=([^;]+)/)[1],url:f.server.base,httpOnly:true,sameSite:'Lax'}])
  await context.addInitScript(({lang,theme})=>{localStorage.setItem('eskiz-interface-language',lang);localStorage.setItem('psc-theme',theme)},{lang,theme})
  try{
   await p.goto(f.server.base+'/#/pricing');await p.locator('#pm-tabs [data-c=book]').click()
   const matrix=p.locator('#pm-matrix-card .pm-editable');await matrix.waitFor()
   const wrap=p.locator('#pm-matrix-card .pm-matrix-scroll'),cells=matrix.locator('.pm-in'),cell=cells.first(),zero=cells.nth(1),empty=cells.nth(2)
   const bounds=()=>matrix.evaluate(table=>{
    const wrapper=table.closest('.tbl-wrap'),s=getComputedStyle(table.querySelector('.pm-in')),r=table.querySelector('.pm-in').getBoundingClientRect()
    const sample=document.createElement('span');sample.style.cssText='position:absolute;visibility:hidden;background:var(--field)';table.parentElement.append(sample);const fieldColor=getComputedStyle(sample).backgroundColor;sample.remove()
    return {window:innerWidth,doc:document.documentElement.scrollWidth,table:table.getBoundingClientRect().width,wrapper:wrapper.clientWidth,scroll:wrapper.scrollWidth,columns:table.tHead.rows[0].cells.length,rows:table.tBodies[0].rows.length,input:r.width,height:r.height,background:s.backgroundColor,fieldColor,radius:parseFloat(s.borderTopLeftRadius),type:table.querySelector('.pm-in').type,named:[...table.querySelectorAll('.pm-in')].every(i=>i.getAttribute('aria-label'))}
   })
   const initial=await bounds()
   assert.equal(initial.columns,9);assert.equal(initial.rows,8);assert(initial.doc<=width+2);assert(initial.height>=44&&initial.input>=70&&initial.radius>=8&&initial.background===initial.fieldColor&&initial.named,JSON.stringify(initial))
   if(width>=1440){assert(initial.scroll<=initial.wrapper+2,'All eight editable columns must fit the desktop');assert(await p.locator('.pm-matrix-scroll-hint').isHidden())}
   else {assert(initial.scroll>initial.wrapper+100,'Narrow screen scrolls the price table, not the page');assert(await p.locator('.pm-matrix-scroll-hint').isVisible())}
   assert(await zero.inputValue());assert(await empty.inputValue());assert.equal(await cell.inputValue(),'')
   const filledColor=await zero.evaluate(n=>getComputedStyle(n).backgroundColor);assert.notEqual(filledColor,initial.background)
   assert((await cell.getAttribute('placeholder')).includes(','),'Regional currency formatting uses a comma')
   await cell.scrollIntoViewIfNeeded();await cell.click();await p.keyboard.type('12,50')
   assert.equal(await cell.inputValue(),'12,50','real keyboard must not lose the comma')
   assert.equal(await cell.evaluate(n=>getComputedStyle(n).outlineStyle),'solid');assert.equal(await cell.evaluate(n=>getComputedStyle(n).borderTopLeftRadius),'10px')
   await zero.fill('0');await empty.fill('1,2.3')
   let writes=0;let sent=null
   p.on('request',req=>{if(req.url().endsWith('/api/pricebook')&&req.method()==='PUT'){writes++;sent=req.postDataJSON()}})
   await p.locator('#mx-save').click()
   await p.locator('#pm-matrix-card .pm-in[aria-invalid=true]').waitFor()
   assert.equal(writes,0,'malformed price must make no write')
   assert(await empty.evaluate(n=>n===document.activeElement),'invalid field keeps the focus')
   assert((await p.locator('#mx-note').innerText()).trim(),'the error message is visible')
   assert.equal(await cell.inputValue(),'12,50')
   const before=await api('GET','/pricebook/matrix?service=Screen%20Print&colors=8')
   assert.equal(before.matrix.rows[0].cells[1],55);assert.equal(before.matrix.rows[0].cells[2],77)
   // Delete the third cell through a blank and the second cell through zero.
   // Preserve the dot as well as a comma: an independent value in the fourth column.
   await empty.fill('');await cells.nth(3).fill('18.75')
   const reloaded=p.waitForResponse(r=>r.url().includes('/api/pricebook/matrix?')&&r.request().method()==='GET')
   await p.locator('#mx-save').click();await reloaded;await matrix.waitFor();await p.waitForFunction(()=>document.querySelector('#pm-matrix-card .pm-in')?.value==='12,50')
   assert.equal(writes,1);const payload=sent.matrices['Screen Print'];assert.equal(payload['1|1'],12.5);assert.equal(payload['1|2'],0);assert.equal(payload['1|3'],'');assert.equal(payload['1|4'],18.75)
   const after=await api('GET','/pricebook/matrix?service=Screen%20Print&colors=8')
   assert.equal(after.matrix.rows[0].cells[0],12.5);assert.equal(after.matrix.rows[0].custom[0],true)
   assert.equal(after.matrix.rows[0].custom[1],false);assert.equal(after.matrix.rows[0].custom[2],false);assert.equal(after.matrix.rows[0].cells[3],18.75)
   assert.equal(await zero.inputValue(),'');assert.equal(await empty.inputValue(),'')
   const shot=process.env.PSC_APPEARANCE_SCREENSHOTS
   if(shot){mkdirSync(shot,{recursive:true});await p.locator('#pm-matrix-card').evaluate(n=>{n.scrollIntoView({block:'start'});if(innerWidth>640)scrollBy(0,-125)});await p.screenshot({path:join(shot,`pricing-${width}-${lang}-${theme}.png`),animations:'disabled'})}
   // 14 rows' worth of color columns must also remain reachable without blowing
   // up the page. A sticky quantity label stays on screen as the user pans.
   if(width===1440||width===390){
    const req=p.waitForResponse(r=>r.url().includes('/api/pricebook/matrix?colors=14')&&r.request().method()==='GET')
    await p.locator('#mx-colors').fill('14');await p.locator('#mx-colors').press('Tab');await req;await p.waitForFunction(()=>document.querySelector('.pm-editable thead tr')?.cells.length===15)
    const b=await bounds();assert.equal(b.columns,15);assert(b.doc<=width+2);assert(b.scroll>b.wrapper)
    const left=await matrix.locator('.pm-qty').first().evaluate(n=>n.getBoundingClientRect().left)
    await wrap.evaluate(n=>n.scrollLeft=n.scrollWidth)
    const sticky=await matrix.locator('.pm-qty').first().evaluate(n=>({left:n.getBoundingClientRect().left,right:n.getBoundingClientRect().right}))
    assert(Math.abs(sticky.left-left)<=6,'quantity must remain pinned during horizontal scrolling')
    const last=matrix.locator('tbody tr').first().locator('.pm-in').last();await last.focus()
    const lastR=await last.evaluate(n=>({left:n.getBoundingClientRect().left,right:n.getBoundingClientRect().right,inside:n===document.activeElement,wrapperRight:n.closest('.pm-matrix-scroll').getBoundingClientRect().right}))
    assert(lastR.inside&&lastR.left>=sticky.right-1&&lastR.right<=lastR.wrapperRight+2,JSON.stringify(lastR))
   }
   console.log(width,lang,theme,'eight columns',Math.round(initial.table),'wrapper',initial.wrapper,'real comma/dot, invalid and clear checked')
  }finally{await iso.waitForIdle();await iso.close();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[]);await context.close()}
 }
}finally{await browser?.close();await f.close()}
