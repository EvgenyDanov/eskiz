// Production workflow / capacity list markers must stay inside the card content inset.
// Filled and empty real API-backed pages; only the disposable fixture is mutated.
import assert from 'node:assert/strict'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {isolateBrowser} from './browser/isolation.mjs'
import {pathToFileURL} from 'node:url'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE))
const f=await makeStatsFixture();let browser
try{
 f.db.prepare("INSERT INTO settings(key,value) VALUES('locale','ru-RU') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run()
 f.db.prepare("INSERT INTO settings(key,value) VALUES('currency','RUB') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run()
 browser=await chromium.launch({executablePath:process.env.PSC_CHROMIUM_PATH,headless:true,chromiumSandbox:false})
 for(const state of ['filled','empty']){
  if(state==='empty'){
   // Synthetic demo only. Leave existing production task records alone.
   f.db.prepare("UPDATE jobs SET status='complete',stage='complete' WHERE status='active'").run()
   f.db.prepare('DELETE FROM production_templates').run()
  }
  for(const width of [1440,390]){
   const context=await browser.newContext({viewport:{width,height:900},isMobile:width<500,hasTouch:width<500,colorScheme:'dark',locale:'ru-RU',serviceWorkers:'block'}),evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},iso=await isolateBrowser(context,f.server.base,evidence),p=await context.newPage(),errors=[]
   p.on('pageerror',e=>errors.push(String(e.message)))
   await context.addCookies([{name:'psc_session',value:f.owner.match(/psc_session=([^;]+)/)[1],url:f.server.base,httpOnly:true,sameSite:'Lax'}]);await context.addInitScript(()=>{localStorage.setItem('eskiz-interface-language','ru');localStorage.setItem('psc-theme','dark')})
   try {
    for(const [route,ready,selector] of [['/production/workflows','.production-page','#view .prod-workflow-steps'],['/capacity','#capacity-page','#capacity-page .cap-review-list']]){
     await p.goto(f.server.base+'/#'+route);await p.locator(ready).waitFor();await iso.waitForIdle({quietMs:500,timeoutMs:10000})
     const lists=p.locator(selector)
     if(state==='filled'){
      assert(await lists.count()>0)
      for(const list of await lists.all()){
       assert(await list.locator('li').count()>0)
       const m=await list.evaluate(el=>{const style=getComputedStyle(el),first=el.firstElementChild,card=el.closest('.card'),r=el.getBoundingClientRect(),li=first.getBoundingClientRect(),cr=card.getBoundingClientRect();return {pad:parseFloat(style.paddingInlineStart),listX:r.left,itemX:li.left,cardX:cr.left,right:li.right,cardRight:cr.right,type:getComputedStyle(first).listStyleType,position:getComputedStyle(first).listStylePosition}})
       assert(m.pad>=24,JSON.stringify(m))
       assert(m.itemX>=m.listX+24&&m.itemX>=m.cardX+30,JSON.stringify(m))
       assert(m.right<=m.cardRight+1,JSON.stringify(m))
       assert.equal(m.position,'outside');assert.equal(m.type,route==='/capacity'?'disc':'decimal')
      }
      if(process.env.PSC_LOCALE_SCREENSHOT){await lists.first().scrollIntoViewIfNeeded();await p.screenshot({path:`${process.env.PSC_LOCALE_SCREENSHOT}/${state}-${width}-${route.replaceAll('/','_')}.png`,animations:'disabled'})}
     }else{
      assert.equal(await lists.count(),0)
      if(route==='/capacity')assert.match(await p.locator(ready).innerText(),/Нет активных заказов/)
      else assert(await p.locator('#prod-new-flow').isVisible())
      if(process.env.PSC_LOCALE_SCREENSHOT)await p.screenshot({path:`${process.env.PSC_LOCALE_SCREENSHOT}/${state}-${width}-${route.replaceAll('/','_')}.png`,animations:'disabled'})
     }
     assert(await p.locator(ready).evaluate(el=>el.scrollWidth<=el.clientWidth+2),'no page horizontal overflow')
    }
    assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
   }finally{await iso.close();await context.close()}
  }
 }
 console.log('Production workflow and capacity: filled/empty, desktop/mobile real lists stay inside the card.')
}finally{await browser?.close();await f.close()}
