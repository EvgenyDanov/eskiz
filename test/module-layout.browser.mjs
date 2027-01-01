// Real UI entry points (direct and after Settings CSS injection), synthetic disposable data.
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {isolateBrowser} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE).href)
const f=await makeStatsFixture(), browser=await chromium.launch({executablePath:process.env.PSC_CHROMIUM_PATH||undefined,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']})
const out=process.env.PSC_MODULE_LAYOUT_SCREEN_DIR, strict=process.env.PSC_MODULE_LAYOUT_ASSERT!=='0', reports=[]
if(out)mkdirSync(out,{recursive:true})
const scenarios=[['ru','light',1440],['en','dark',1440],['ru','dark',390],['en','light',360]]
try{
 for(const [lang,theme,width] of scenarios){
  for(const entry of ['direct','settings']){
   const context=await browser.newContext({viewport:{width,height:900},isMobile:width<600,hasTouch:width<600,colorScheme:theme,locale:lang==='ru'?'ru-RU':'en-US',serviceWorkers:'block'}),evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},iso=await isolateBrowser(context,f.server.base,evidence),page=await context.newPage(),errors=[]
   page.on('pageerror',e=>errors.push(e.message))
   try{
    await context.addCookies([{name:'psc_session',value:f.owner.match(/psc_session=([^;]+)/)[1],url:f.server.base,httpOnly:true,sameSite:'Lax'}])
    await page.addInitScript(({lang,theme})=>{localStorage.setItem('eskiz-interface-language',lang);localStorage.setItem('psc-theme',theme)},{lang,theme})
    if(entry==='settings'){
     await page.goto(f.server.base+'/#/settings');const link=page.locator('.settings-jumps a[href="#/modules"]');await link.waitFor({state:'attached'})
     if(!await link.isVisible())await page.locator('.settings-related summary').click()
     await link.click()
    }else await page.goto(f.server.base+'/#/modules')
    await page.locator('[data-cat-source=official]').waitFor();await page.getByRole('heading',{name:'PayKeeper',exact:true}).waitFor();await iso.waitForIdle()
    const r=await page.evaluate(()=>{
     const m=document.querySelector('[data-independent-catalog]').parentElement
     const pay=[...m.querySelectorAll('h3')].find(e=>e.textContent==='PayKeeper')?.closest('section')
     const cat=m.querySelector('[data-independent-catalog]')
     const rect=e=>{let b=e.getBoundingClientRect();return {x:Math.round(b.x),y:Math.round(b.y),w:Math.round(b.width),h:Math.round(b.height)}}
     return {shell:rect(m),pay:rect(pay),catalog:rect(cat),grid:getComputedStyle(m).gridTemplateColumns,overflow:document.documentElement.scrollWidth>innerWidth+2,heading:pay?.querySelector('h3')?.textContent}
    })
    reports.push({lang,theme,width,entry,...r})
    if(out)await page.screenshot({path:join(out,`${lang}-${theme}-${width}-${entry}.png`),fullPage:true,animations:'disabled'})
    if(strict){assert(!r.overflow);assert(r.pay.w>=r.shell.w-2);assert(r.catalog.w>=r.shell.w-2);assert(r.pay.y<r.catalog.y);assert.equal(r.pay.x,r.catalog.x);assert.equal(await page.locator('[data-cat-source=official]').isVisible(),true);assert(await page.locator('[data-mod-action=install]').evaluate(e=>e.getBoundingClientRect().bottom<=innerHeight));assert.equal(await page.getByText(lang==='ru'?'Встроенный адаптер доступен':'Bundled adapter available',{exact:true}).count(),1)}
    if(strict&&entry==='settings'){
     // UI rendering of unusual but valid server-returned states (no actual payment or trust change).
     const baseModule=(await f.req('/modules')).body.modules[0],baseCatalog=(await f.req('/modules/catalog')).body
     const changedModule={...baseModule,installed:true,configured:true,requested_enabled:true,enabled:false,adapter_ready:false,unresolved_count:3,origin:'https://fixture.server.paykeeper.ru'}
     const changedCatalog={...baseCatalog,mode:'signed',trust:{...baseCatalog.official,source:'custom',url:'https://catalog.example.test/'+('very-long-catalog-path-'.repeat(8))+'index.json',fingerprint:'a'.repeat(64)},sequence:3,active_version:'1.0.0',adapter_ready:false,active_revoked:true,catalog_expired:true,available:[{id:'paykeeper',version:'1.1.0',core_api:1}],rollback_versions:['0.9.0']}
     const reply=(route,value)=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(value)})
     await context.route(f.server.base+'/api/modules',route=>{assert.equal(route.request().method(),'GET');return reply(route,{modules:[changedModule]})})
     await context.route(f.server.base+'/api/modules/catalog',route=>{assert.equal(route.request().method(),'GET');return reply(route,changedCatalog)})
     await context.route(f.server.base+'/api/modules/paykeeper/config',route=>{assert.equal(route.request().method(),'GET');return reply(route,{revision:1,editable:false,secure:true,configured:true,module_enabled:true,source:'legacy'})})
     await page.locator('[data-mod-refresh]').click()
     await page.getByText(lang==='ru'?'Подключение недоступно':'Connection unavailable',{exact:true}).waitFor()
     await page.locator('[data-cat=rollback]').waitFor()
     const alerts=page.locator('.module-catalog-card [role=alert]:visible');assert.equal(await alerts.count(),2)
     for(const sel of ['[data-cat=rollback]','[data-cat=install]','[data-cat=remove]','[data-cat-source=official]'])assert(await page.locator(sel).isDisabled(),sel)
     assert.equal(await page.locator('[data-mod-action=disable]').isEnabled(),true)
     assert.equal(await page.locator('[data-mod-config]').evaluate(e=>e.open),false)
     await page.locator('[data-mod-config] summary').click();await page.locator('[data-paykeeper-config-panel] [role=status]').waitFor()
     assert.equal(await page.locator('[data-paykeeper-config-form]').count(),0)
     assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2))
     if(out)await page.screenshot({path:join(out,`${lang}-${theme}-${width}-review.png`),fullPage:true,animations:'disabled'})
     await iso.waitForIdle()
    }
    assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
   }finally{await iso.close();await context.close()}
  }
 }
 const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'}),evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},iso=await isolateBrowser(context,f.server.base,evidence),page=await context.newPage()
 try{
  await context.addCookies([{name:'psc_session',value:f.manager.cookie.split('=')[1],url:f.server.base,httpOnly:true,sameSite:'Lax'}]);await page.goto(f.server.base+'/#/modules');await iso.waitForIdle()
  assert.equal((await f.req('/modules',undefined,f.manager.cookie)).status,403);assert.equal(await page.locator('[data-cat-source=official]').count(),0);assert.equal(await page.locator('[data-mod-action]').count(),0)
 }finally{await iso.close();await context.close()}
 console.log(JSON.stringify(reports,null,2))
}finally{await browser.close();await f.close()}
