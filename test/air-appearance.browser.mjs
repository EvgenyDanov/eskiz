/** Air family (light or storm): real authenticated browser, synthetic local fixture. */
import assert from 'node:assert/strict'
import {mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {pathToFileURL} from 'node:url'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {isolateBrowser,redact} from './browser/isolation.mjs'
import {chooseTheme} from './browser/choose-theme.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools/node_modules/playwright/index.mjs')).href)
const f=await makeStatsFixture();let browser
const theme=['storm','glass'].includes(process.env.PSC_AIR_THEME)?process.env.PSC_AIR_THEME:'air'
const expected=theme==='storm'?{scheme:'dark',bg:'#32383f',label:/Ливень/}:theme==='glass'?{scheme:'light',bg:'#e3eaf4',label:/Стекло/}:{scheme:'light',bg:'#eaf0f6',label:/Воздушная/}
const out=process.env.PSC_AIR_SCREENSHOTS
if(out)mkdirSync(out,{recursive:true})
try {
 browser=await chromium.launch({headless:true,executablePath:process.env.PSC_CHROMIUM_PATH||undefined,chromiumSandbox:false})
 for(const width of [1440,390,1920]){
  const context=await browser.newContext({viewport:{width,height:width===390?844:1000},isMobile:width===390,hasTouch:width===390,colorScheme:'dark',locale:'ru-RU',serviceWorkers:'block'})
  const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},isolation=await isolateBrowser(context,f.server.base,evidence),p=await context.newPage(),errors=[]
  p.on('pageerror',e=>errors.push(String(e.message||e)))
  await context.addCookies([{name:'psc_session',value:f.owner.match(/psc_session=([^;]+)/)[1],url:f.server.base,httpOnly:true,sameSite:'Lax'}])
  try {
   await p.goto(f.server.base+'/#/profile');await p.locator('#profile-theme').waitFor()
   if(width===1440){
    await p.locator('#profile-theme').selectOption(theme);await p.locator('#profile-save-preferences').click();await p.waitForFunction(value=>document.documentElement.dataset.theme===value,theme)
   }else assert.equal(await p.locator('html').getAttribute('data-theme'),theme,'Fresh context lost account preference')
   assert.equal(await p.locator('#profile-theme').inputValue(),theme)
   assert.equal(await p.locator('#theme-toggle').getAttribute('aria-label'),'Тема оформления')
   assert.equal(await p.locator('#theme-toggle').inputValue(),theme)
   assert.match(await p.locator('#theme-toggle option:checked').textContent(),expected.label)
   assert.deepEqual(await p.locator('#theme-toggle option').evaluateAll(nodes=>nodes.map(n=>n.value)),['dark','light','air','storm','glass','system'])
   for(const [name,path,selector] of [['home','/','.tdy-pulse'],['orders','/board','.jcard'],['catalog','/catalog','.catalog-page'],['new-order','/do/job','#order-create-form'],['pricing','/pricing/profiles','#view'],['profile','/profile','#profile-theme']]){
    await p.goto(f.server.base+'/#'+path);await p.locator(selector).first().waitFor({state:'attached'});await isolation.waitForIdle({quietMs:180,timeoutMs:10000})
    const result=await p.evaluate(()=>({mode:document.documentElement.dataset.theme,scheme:getComputedStyle(document.documentElement).colorScheme,bg:getComputedStyle(document.documentElement).getPropertyValue('--bg').trim(),meta:document.querySelector('meta[name=theme-color]').content,w:document.documentElement.scrollWidth,inner:innerWidth,header:getComputedStyle(document.querySelector('.business-header')).backgroundColor}))
    assert.equal(result.mode,theme,name);assert.equal(result.scheme,expected.scheme);assert.equal(result.bg,expected.bg);assert.equal(result.meta,result.bg)
    assert(result.w<=result.inner+1,name+' document overflow '+JSON.stringify(result))
    if(theme==='glass'&&name==='catalog'){const material=await p.locator('.business-header').evaluate(e=>({blur:getComputedStyle(e).backdropFilter,bg:getComputedStyle(e).backgroundColor}));assert.match(material.blur,/blur/);assert.match(material.bg,/rgba/)}
    if(theme==='glass'&&name==='catalog'&&width===1440){
     await p.emulateMedia({forcedColors:'active',reducedMotion:'reduce'})
     await p.waitForFunction(()=>matchMedia('(forced-colors: active)').matches&&getComputedStyle(document.querySelector('.business-header')).backdropFilter==='none',null,{timeout:5000})
     assert.equal(await p.locator('.business-header').evaluate(e=>getComputedStyle(e).backdropFilter),'none')
     await p.emulateMedia({forcedColors:'none',reducedMotion:'no-preference'})
    }
    if(name==='catalog'&&width===390){
     await p.setViewportSize({width:320,height:844})
     await p.waitForFunction(()=>document.querySelectorAll('#section-links .section-visible .section-page').length===1)
     assert.equal(await p.locator('#section-links [aria-current=page]').count(),1)
     assert(await p.locator('#section-links .section-more').isVisible())
     assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
     await p.setViewportSize({width:390,height:844})
    }

    if(theme==='storm'&&name==='new-order')assert.equal(await p.locator('#job-title').evaluate(el=>getComputedStyle(el,'::placeholder').color),'rgb(183, 196, 206)')
    if(out)await p.screenshot({path:join(out,name+'-'+width+'.png'),animations:'disabled'})
   }
   if(width===1440){
    // No action triggered: release the mouse outside the pressed button.
    const save=p.locator('#profile-save-preferences'),rect=await save.boundingBox()
    await p.mouse.move(rect.x+rect.width*.23,rect.y+rect.height*.6);await p.mouse.down()
    assert.equal(await save.evaluate(el=>el.classList.contains('air-press')),true)
    assert.match(await save.evaluate(el=>el.style.getPropertyValue('--air-press-x')),/^2[0-6]\./)
    await p.mouse.move(2,2);await p.mouse.up()
    assert.equal(await save.evaluate(el=>el.classList.contains('air-press')),false)
    // Real navigation animates only an aria-hidden, pointer-transparent capsule.
    await p.evaluate(()=>{window.__airCapsules=0;new MutationObserver(records=>{for(const r of records)for(const n of r.addedNodes)if(n instanceof Element && n.matches('.air-nav-ink[aria-hidden=true]'))window.__airCapsules++}).observe(document.querySelector('#nav'),{childList:true})})
    await p.locator('#nav [data-nav-section=customers]').click()
    await p.waitForFunction(()=>window.__airCapsules>0)
    assert.equal(await p.locator('#nav [aria-current=true]').count(),1)
    await p.locator('#nav [data-nav-section=company]').click()
    await p.locator('#nav .air-nav-ink').waitFor({state:'detached'})
    await p.emulateMedia({reducedMotion:'reduce'})
    const before=await p.evaluate(()=>window.__airCapsules)
    await p.locator('#nav [data-nav-section=customers]').click()
    await p.locator('#nav [data-nav-section=customers][aria-current=true]').waitFor()
    assert.equal(await p.evaluate(()=>window.__airCapsules),before)
    await p.emulateMedia({reducedMotion:'no-preference'})
    await p.goto(f.server.base+'/#/profile');await p.locator('#profile-theme').waitFor()
    await chooseTheme(p,'dark');await chooseTheme(p,'light');await chooseTheme(p,'air');await chooseTheme(p,'storm');await chooseTheme(p,'glass');await chooseTheme(p,theme)
    assert.equal(await p.locator('#profile-theme').inputValue(),theme)
    const endpoint=f.server.base+'/api/auth/profile'
    await p.route(endpoint,route=>route.request().method()==='PATCH'?route.fulfill({status:409,contentType:'application/json',body:JSON.stringify({error:'Synthetic rejected preference'})}):route.fallback())
    const failedResponse=p.waitForResponse(r=>r.url()===endpoint&&r.request().method()==='PATCH')
    await p.locator('#theme-toggle').selectOption(theme==='glass'?'storm':'glass')
    assert.equal((await failedResponse).status(),409)
    await p.waitForFunction(value=>document.documentElement.dataset.theme===value&&document.querySelector('#theme-toggle').value===value&&!document.querySelector('#theme-toggle').disabled,theme)
    await p.unroute(endpoint)
    await p.reload();await p.locator('#profile-theme').waitFor();assert.equal(await p.locator('html').getAttribute('data-theme'),theme)
   }
   console.log('PASS',width,theme,'theme, persistence, toolbar, six routes without document overflow')
  }finally{await isolation.waitForIdle();await isolation.close();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[]);await context.close()}
 }
}catch(e){console.error(redact(e.stack||e,f.secrets));process.exitCode=1}
finally{await browser?.close();await f.close()}
