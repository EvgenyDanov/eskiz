/** Theme switch regression on actual synthetic owner routes and controls, desktop and mobile. */
import assert from 'node:assert/strict'
import {mkdirSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {addWorkloadFixture} from './helpers/production-workload-fixture.mjs'
import {isolateBrowser,redact} from './browser/isolation.mjs'

const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools/node_modules/playwright/index.mjs')).href)
const f=await makeStatsFixture();let browser
const out=process.env.PSC_THEME_SCREENSHOTS
if(out)mkdirSync(out,{recursive:true})
const report=[]
const snapshot=async(p,name)=>{if(out)await p.screenshot({path:join(out,name+'.png'),animations:'disabled'})}
const luminance=([r,g,b])=>[r,g,b].map(x=>x/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4).reduce((n,v,i)=>n+v*[.2126,.7152,.0722][i],0)
const ratio=(a,b)=>{const [l,d]=[luminance(a),luminance(b)].sort((a,b)=>b-a);return (l+.05)/(d+.05)}

// Read resolved, alpha-composited colors in the browser, including CSS color-mix()/sRGB.
async function metrics(p,selector){
 return p.evaluate(selector=>{
  const canvas=document.createElement('canvas');canvas.width=canvas.height=1
  const ctx=canvas.getContext('2d',{willReadFrequently:true})
  const rgba=value=>{ctx.clearRect(0,0,1,1);ctx.fillStyle='#ff00ff';ctx.fillStyle=value;ctx.fillRect(0,0,1,1);return Array.from(ctx.getImageData(0,0,1,1).data)}
  const over=(top,bottom)=>top.slice(0,3).map((v,i)=>Math.round(v*top[3]/255+bottom[i]*(1-top[3]/255))).concat(255)
  const background=node=>{let chain=[];for(let n=node;n;n=n.parentElement)chain.push(rgba(getComputedStyle(n).backgroundColor));return chain.reverse().reduce((b,a)=>over(a,b),[255,255,255,255])}
  const nodes=[...document.querySelectorAll(selector)].filter(n=>n.getClientRects().length&&getComputedStyle(n).visibility!=='hidden'&&getComputedStyle(n).display!=='none')
  return nodes.slice(0,25).map(n=>{const style=getComputedStyle(n);return{tag:n.tagName,id:n.id,kind:n.className?.baseVal??n.className,label:n.innerText?.trim().slice(0,70),foreground:rgba(style.color),background:background(n),surface:rgba(style.backgroundColor),scheme:style.colorScheme,border:style.borderTopStyle}})
 },selector)
}
async function check(p,selector,mode,name,{surface=false}={}){
 const colors=await metrics(p,selector)
 assert(colors.length,`${name} missing ${selector}`)
 for(const c of colors){
  const bg=luminance(c.background)
  if(surface)assert(['light','air','glass'].includes(mode)?bg>.65:bg<.20,`${name} ${selector} ${c.id||c.kind} surface ${bg.toFixed(2)} in ${mode}`)
  // Semantic controls and text must meet normal AA; leave intentional image/diagram content out.
  const contrast=ratio(c.foreground,c.background)
  assert(contrast>=4.5-0.03,`${name} ${selector} ${c.id||c.kind} contrast ${contrast.toFixed(2)} in ${mode} ${JSON.stringify(c)}`)
 }
 return colors
}
async function toggle(p,target){
 await p.evaluate(()=>{window.__themeAuditMarker='same-document'})
 await p.locator('#theme-toggle').selectOption(target)
 await p.waitForFunction(mode=>document.documentElement.dataset.theme===mode,target)
 assert.equal(await p.evaluate(()=>window.__themeAuditMarker),'same-document','Theme toggle reloaded the page')
 const info=await p.evaluate(()=>({mode:document.documentElement.dataset.theme,scheme:getComputedStyle(document.documentElement).colorScheme,bg:getComputedStyle(document.documentElement).getPropertyValue('--bg').trim(),meta:document.querySelector('meta[name=theme-color]').content,hint:localStorage.getItem('psc-theme')}))
 assert.equal(await p.locator('#theme-toggle').inputValue(),target,'Direct appearance selection');assert.equal(await p.locator('#theme-toggle option').count(),6,'Five themes plus system');assert.notEqual(await p.locator('#theme-toggle').evaluate(el=>getComputedStyle(el).backgroundImage),'none');assert.notEqual(await p.locator('#app-language').evaluate(el=>getComputedStyle(el).backgroundImage),'none')
 assert.equal(info.mode,target);assert.equal(info.scheme,['air','glass'].includes(target)?'light':target==='storm'?'dark':target);assert.equal(info.meta,info.bg);assert.equal(info.hint,target)
 await check(p,'body',target,'first theme frame',{surface:true});await check(p,'.topbar',target,'first theme frame',{surface:true})
 // The actual authenticated profile is the source of truth across devices/reloads.
 const profile=await p.evaluate(()=>fetch('/api/auth/profile').then(r=>r.json()))
 assert.equal(profile.profile.theme,target)
}
try{
 const {current}=await addWorkloadFixture(f)
 const wh=(await f.expect(201,'/inventory/warehouses',{code:'THEME-WH',name:'Тестовый склад темы'})).warehouse
 await f.expect(201,'/inventory/documents',{kind:'opening',request_id:randomUUID(),reason:'Синтетический остаток',lines:[{warehouse_id:wh.id,variant_id:f.variant.id,quantity_minor:31,revision:0}]})
 const bin=(await f.expect(201,'/storage/locations',{kind:'bin',code:'THEME-01',name:'Тестовая ячейка',parent_uid:null,warehouse_id:wh.id})).location
 f.db.prepare("INSERT INTO settings(key,value) VALUES('brand_theme','system') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run()
 const job=f.db.prepare('SELECT id FROM jobs ORDER BY id LIMIT 1').get()
 assert(job.id)
 browser=await chromium.launch(process.env.PSC_CHROMIUM_PATH?{headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false}:{channel:'chrome',headless:true,chromiumSandbox:true})
 const routes=[['home','/','.tdy-pulse'],['orders','/board','.jcard'],['order-detail','/work-order/job/'+job.id,'.ow'],['catalog','/catalog','.catalog-page'],['inventory','/inventory','.inventory'],['storage','/storage/'+bin.uid,'.sl-bin'],['production','/production-rules','.rr-operation'],['workload','/production-workload','.workload-dept-head'],['assigned','/production-execution/'+current.d.uid,'.ex-task'],['settings','/settings','#fs-shop_name'],['profile','/profile','#profile-name'],['automations','/automations','#au-body']]
 for(const mobile of [false,true]){
  const context=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,colorScheme:'dark',locale:'ru-RU',serviceWorkers:'block'})
  const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},isolation=await isolateBrowser(context,f.server.base,evidence),page=await context.newPage(),errors=[]
  page.on('pageerror',e=>errors.push(String(e.message||e)))
  await context.addCookies([{name:'psc_session',value:f.owner.match(/psc_session=([^;]+)/)[1],url:f.server.base,httpOnly:true,sameSite:'Lax'}])
  await context.addInitScript(()=>localStorage.setItem('eskiz-interface-language','ru'))
  try{
   await page.goto(f.server.base+'/#/');await page.locator('.tdy-pulse').waitFor();await page.waitForFunction(()=>window.__me?.can_edit_profile===true)
   if(mobile)assert.equal(await page.locator('html').getAttribute('data-theme'),'glass','Saved profile appearance lost in a fresh browser context')
   if(await page.locator('html').getAttribute('data-theme')!=='dark')await toggle(page,'dark')
   else {
    // Ensure the profile itself now records a preference, even if it originally follows OS.
    await toggle(page,'light');await toggle(page,'dark')
   }
   for(const mode of ['dark','light','air','storm','glass']){
    if(mode!=='dark')await toggle(page,mode)
    const selected=mobile?routes.filter(([n])=>['orders','inventory','storage','production','profile','automations'].includes(n)):routes
    for(const [name,path,selector] of selected){
     await page.goto(f.server.base+'/#'+path);await page.locator(selector).first().waitFor({state:'attached'});await isolation.waitForIdle({quietMs:180,timeoutMs:10000})
     assert.equal(await page.locator('html').getAttribute('data-theme'),mode,name+' theme changed on navigation')
     const baseline=await check(page,'body',mode,name,{surface:true})
     const surface=await check(page,'#view',mode,name,{surface:true})
     const top=await check(page,'.topbar',mode,name,{surface:true})
     const extra=[]
     for(const sel of ['#view .input:not([type=color]):not([type=hidden]):not(:disabled):not([readonly])','#view .card-h h3','#view .pill.violet','#view .workload-rush']){
      if(await page.locator(sel).first().isVisible().catch(()=>false))extra.push(...await check(page,sel,mode,name,{surface:sel.includes('.input')}))
     }
     report.push({name,mode,mobile,baseline,surface,top,extra})
     if(['orders','inventory','production','profile'].includes(name))await snapshot(page,`${name}-${mode}-${mobile?'mobile':'desktop'}`)
    }
    await page.goto(f.server.base+'/#/automations');await page.locator('#au-body').waitFor();await page.locator('#new-auto').click();await page.locator('.autobuild').waitFor()
    await check(page,'.modal',mode,'automation dialog',{surface:true});await check(page,'.ab-badge.when',mode,'automation trigger badge');await check(page,'.modal select.input',mode,'automation select',{surface:true})
    await snapshot(page,`dialog-${mode}-${mobile?'mobile':'desktop'}`)
    await page.locator('.modal-f [data-close]').first().click();await page.locator('.modal').waitFor({state:'detached'})
    await page.goto(f.server.base+'/#/board');await page.locator('.jcard').first().waitFor()
    if(mobile&&await page.locator('#menu-btn').isVisible()&&!(await page.locator('#sidebar').evaluate(n=>n.getBoundingClientRect().right>2))) {
     await page.locator('#menu-btn').click();await page.waitForFunction(()=>document.querySelector('#sidebar').getBoundingClientRect().left>=-2)
    }
    await check(page,'#sidebar',mode,'navigation shell',{surface:true})
    if(await page.locator('header.business-header#sidebar').count()){
     // The replacement two-level shell uses the same palette; test actual visible destinations
     // and native mobile section picker, not hidden compatibility elements from the old drawer.
     if(await page.locator('#nav [data-nav-section]').first().isVisible().catch(()=>false))await check(page,'#nav [data-nav-section]',mode,'section navigation')
     await check(page,'#section-links',mode,'section secondary bar',{surface:true})
     await check(page,'#section-links a[aria-current=page]',mode,'active section destination')
     if(mobile){const select=await check(page,'#section-select',mode,'mobile section select',{surface:true});assert.equal(select[0].scheme,['air','glass'].includes(mode)?'light':mode==='storm'?'dark':mode)}
    } else {
     await check(page,'#sidebar .nav a',mode,'navigation links')
     if(await page.locator('#sidebar .nav-workspace select').isVisible().catch(()=>false)){
      const select=await check(page,'#sidebar .nav-workspace select',mode,'workspace select',{surface:true});assert.equal(select[0].scheme,['air','glass'].includes(mode)?'light':mode==='storm'?'dark':mode)
     }
    }
    await snapshot(page,`navigation-${mode}-${mobile?'mobile':'desktop'}`)
    if(mobile&&await page.locator('#drawer-backdrop').isVisible().catch(()=>false))await page.locator('#drawer-backdrop').click({position:{x:375,y:30}})
   }
   await page.reload();await page.locator('.jcard').first().waitFor();await isolation.waitForIdle({quietMs:200,timeoutMs:10000});assert.equal(await page.locator('html').getAttribute('data-theme'),'glass','Saved profile appearance lost on reload')
   const aliases=await page.evaluate(()=>['--border','--muted','--txt-1','--green','--warn','--surface-2','--card'].map(k=>getComputedStyle(document.documentElement).getPropertyValue(k).trim()))
   assert(aliases.every(Boolean),'ERP surface aliases missing')
   if(!mobile){
    await page.goto(f.server.base+'/#/tv?department='+encodeURIComponent('route:sewing'));await page.locator('.tv-card').first().waitFor();assert.equal(await page.locator('html').getAttribute('data-theme'),'dark','Production TV should use its intentional dark palette')
    await page.goto(f.server.base+'/#/board');await page.locator('.jcard').first().waitFor();await page.waitForFunction(()=>document.documentElement.dataset.theme==='glass');assert.equal(await page.evaluate(()=>localStorage.getItem('psc-theme')),'glass','TV altered the saved personal theme')
   } else {
    await page.goto(f.server.base+'/#/profile');await page.locator('#profile-theme').waitFor();await page.locator('#theme-toggle').selectOption('system');await page.waitForFunction(()=>document.documentElement.dataset.theme==='dark');assert.equal(await page.locator('#profile-theme').inputValue(),'system');assert.equal(await page.evaluate(()=>localStorage.getItem('psc-theme')),null,'System preference froze to old local hint')
    await page.emulateMedia({colorScheme:'light'});await page.waitForFunction(()=>document.documentElement.dataset.theme==='light');assert.equal(await page.evaluate(()=>localStorage.getItem('psc-theme')),null);assert.equal(await page.locator('#theme-toggle').inputValue(),'system')
    // A genuinely unauthenticated page: do not invalidate the active SPA session mid-navigation.
    const loginContext=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,colorScheme:'light',locale:'ru-RU',serviceWorkers:'block'})
    const loginEvidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},loginIsolation=await isolateBrowser(loginContext,f.server.base,loginEvidence),loginPage=await loginContext.newPage(),loginErrors=[]
    loginPage.on('pageerror',e=>loginErrors.push(String(e.message||e)))
    try{
     await loginPage.goto(f.server.base+'/login');await loginPage.locator('#f-email').waitFor();assert.equal(await loginPage.locator('html').evaluate(n=>getComputedStyle(n).colorScheme),'light');await check(loginPage,'#f-email','light','sign-in input',{surface:true})
     await snapshot(loginPage,'login-light-mobile')
     await loginPage.evaluate(()=>localStorage.setItem('psc-theme','air'));await loginPage.reload();await loginPage.locator('#f-email').waitFor();assert.equal(await loginPage.locator('html').getAttribute('data-theme'),'air');await check(loginPage,'#f-email','air','sign-in input',{surface:true});await snapshot(loginPage,'login-air-mobile');await loginPage.evaluate(()=>localStorage.setItem('psc-theme','storm'));await loginPage.reload();await loginPage.locator('#f-email').waitFor();assert.equal(await loginPage.locator('html').getAttribute('data-theme'),'storm');await check(loginPage,'#f-email','storm','sign-in input',{surface:true});await snapshot(loginPage,'login-storm-mobile');await loginPage.evaluate(()=>localStorage.setItem('psc-theme','glass'));await loginPage.reload();await loginPage.locator('#f-email').waitFor();assert.equal(await loginPage.locator('html').getAttribute('data-theme'),'glass');await check(loginPage,'#f-email','glass','sign-in input',{surface:true});await snapshot(loginPage,'login-glass-mobile');await loginPage.evaluate(()=>localStorage.removeItem('psc-theme'));await loginPage.reload()
     await loginPage.emulateMedia({colorScheme:'dark'});await loginPage.waitForFunction(()=>getComputedStyle(document.documentElement).colorScheme==='dark');await check(loginPage,'#f-email','dark','sign-in input',{surface:true})
    }finally{await loginIsolation.waitForIdle();await loginIsolation.close();assert.deepEqual(loginErrors,[]);assert.deepEqual(loginEvidence.networkErrors,[]);assert.deepEqual(loginEvidence.blockedRequests,[]);await loginContext.close()}
   }
  }finally{await isolation.waitForIdle();await isolation.close();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[]);await context.close()}
 }
 console.log('Theme completeness: actual profile toggle/persistence, 12 desktop and six mobile routes per appearance, navigation, modal, controls, semantic contrast, aliases, TV restoration, system theme and login; no outside traffic.')
}catch(e){console.error(redact(e.stack||e,f.secrets));process.exitCode=1}
finally{if(out)writeFileSync(join(out,'theme-report.json'),JSON.stringify(report,null,2));await browser?.close();await f.close()}
