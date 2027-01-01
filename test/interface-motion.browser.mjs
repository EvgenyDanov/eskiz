// Real interaction audit using authenticated disposable ERP UI, not synthetic DOM widgets.
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {isolateBrowser} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE).href)
const f=await makeStatsFixture(), browser=await chromium.launch({executablePath:process.env.PSC_CHROMIUM_PATH||undefined,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']})
const strict=process.env.PSC_MOTION_ASSERT!=='0', reports=[]
const read=(locator,pseudo=null)=>locator.evaluate((el,pseudo)=>{const s=getComputedStyle(el,pseudo),b=el.getBoundingClientRect();return {transition:s.transitionProperty,duration:s.transitionDuration,animation:s.animationName,animationDuration:s.animationDuration,transform:s.transform,scale:s.scale,background:s.backgroundColor,shadow:s.boxShadow,opacity:s.opacity,pointer:s.pointerEvents,outline:s.outlineStyle,outlineWidth:s.outlineWidth,content:s.content,box:[b.x,b.y,b.width,b.height]}},pseudo)
const times=v=>v.split(',').map(d=>Number.parseFloat(d)*(d.trim().endsWith('ms')?1:1000))
const durationZero=v=>times(v).every(t=>t<1)
const nearlyEqual=(a,b)=>a.every((v,i)=>Math.abs(v-b[i])<0.6)
const wait=(page,ms=175)=>page.waitForTimeout(ms)
try{
 for(const [lang,theme,width,reduced] of [['ru','light',1440,false],['en','dark',1440,false],['ru','dark',390,false],['en','light',360,false],['ru','dark',1440,true],['en','light',390,true]]){
  const mobile=width<600, context=await browser.newContext({viewport:{width,height:900},isMobile:mobile,hasTouch:mobile,colorScheme:theme,locale:lang==='ru'?'ru-RU':'en-US',reducedMotion:reduced?'reduce':'no-preference',serviceWorkers:'block'}),evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},iso=await isolateBrowser(context,f.server.base,evidence),page=await context.newPage(),errors=[]
  const writes=[];page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(['POST','PUT','PATCH','DELETE'].includes(r.method())&&new URL(r.url()).pathname.startsWith('/api/'))writes.push(new URL(r.url()).pathname)})
  try{
   await context.addCookies([{name:'psc_session',value:f.owner.match(/psc_session=([^;]+)/)[1],url:f.server.base,httpOnly:true,sameSite:'Lax'}]);await page.addInitScript(({lang,theme})=>{localStorage.setItem('eskiz-interface-language',lang);localStorage.setItem('psc-theme',theme)},{lang,theme})
   await page.goto(f.server.base+'/#/modules');await page.locator('[data-mod-action=install]').waitFor();await iso.waitForIdle()
   const trigger=page.locator('#new-trigger'), icon=trigger.locator('.ico'), root=page.locator('#modal-root')
   assert(await trigger.isVisible());const initial=await read(trigger), iconInitial=await read(icon)
   const b=await trigger.boundingBox(), point={x:b.x+b.width/2,y:b.y+b.height/2}
   await trigger.evaluate(e=>{window.motionClickCount=0;window.motionPointer=[];for(const event of ['pointerdown','pointerup','click'])e.addEventListener(event,x=>{window.motionPointer.push([x.type,x.pointerType??'mouse']);if(x.type==='click')window.motionClickCount++})})
   let hovered=null,pressed,iconPressed,cdp
   if(mobile){
    cdp=await context.newCDPSession(page);await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});await wait(page,100);pressed=await read(trigger);iconPressed=await read(icon);await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
   }else{
    await page.mouse.move(point.x,point.y);await wait(page);hovered=await read(trigger);await page.mouse.down();await wait(page,100);pressed=await read(trigger);iconPressed=await read(icon);await page.mouse.up()
   }
   const dialog=root.locator('[role=dialog]');await dialog.waitFor();const opening=await read(dialog), backdrop=await read(root.locator('.modal-bg'))
   assert.equal(await page.evaluate(()=>window.motionClickCount),1);assert(await dialog.evaluate(e=>e.contains(document.activeElement)))
   await page.keyboard.press('Escape');assert.equal(await root.locator('[role=dialog]').count(),0);assert(await trigger.evaluate(e=>e===document.activeElement));const closing=await read(root,'::after'),focused=await read(trigger)
   // The disappearing veil must not own a hit area, even in its first frame.
   const hit=await trigger.evaluate(e=>{const b=e.getBoundingClientRect();return e.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2))});assert(hit)
   if(strict){assert.equal(focused.outline,'solid');assert(Number.parseFloat(focused.outlineWidth)>=2)}
   // Reopen immediately with keyboard; no stale overlay or duplicate dialog.
   await page.keyboard.press('Enter');await dialog.waitFor();assert.equal(await root.locator('[role=dialog]').count(),1);assert.equal(await read(root,'::after').then(x=>x.content),'none');await page.keyboard.press('Escape');assert.equal(await root.locator('[role=dialog]').count(),0)
   if(strict&&mobile){
    // Multi-touch cancels the decorative state; native gesture is untouched and no click occurs.
    const mb=await trigger.boundingBox(), mp={x:mb.x+mb.width/2,y:mb.y+mb.height/2,id:1}, second={x:mp.x+30,y:mp.y+50,id:2}
    const previousClicks=await page.evaluate(()=>window.motionClickCount)
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[mp]});assert(await trigger.evaluate(e=>e.classList.contains('motion-touch-pressed')))
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[mp,second]});assert.equal(await trigger.evaluate(e=>e.classList.contains('motion-touch-pressed')),false)
    await cdp.send('Input.dispatchTouchEvent',{type:'touchCancel',touchPoints:[]});assert.equal(await page.evaluate(()=>window.motionClickCount),previousClicks)
    // A real one-finger scroll begins on the same button; passive feedback cannot intercept it.
    await page.evaluate(()=>window.scrollTo(0,0));await wait(page,60);const sb=await trigger.boundingBox(),sp={x:sb.x+sb.width/2,y:sb.y+sb.height/2,id:1}
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[sp]});assert(await trigger.evaluate(e=>e.classList.contains('motion-touch-pressed')))
    for(const delta of [30,70,120]){await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{...sp,y:sp.y-delta}]});await wait(page,40)}
    await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await wait(page,120)
    assert(await page.evaluate(()=>scrollY>0),'scroll starting on a button must stay native');assert.equal(await trigger.evaluate(e=>e.classList.contains('motion-touch-pressed')),false);assert.equal(await page.evaluate(()=>window.motionClickCount),previousClicks)
   }
   // Actual top-level/secondary navigation (mobile uses the native section picker).
   const nav=page.locator(mobile?'#section-links .section-page:visible':'.section-nav .section-link:visible').first();await nav.waitFor();const navBefore=await read(nav)
   if(!mobile){const n=await nav.boundingBox();await page.mouse.move(n.x+n.width/2,n.y+n.height/2);await wait(page);const navHover=await read(nav);if(strict){assert(nearlyEqual(navBefore.box,navHover.box));assert.equal(navHover.transform,'none');assert(!navHover.transition.includes('all'))}}
   // The actual module expander preserves native keyboard and disclosure semantics.
   const summary=page.locator('[data-cat-custom] summary'),details=page.locator('[data-cat-custom]');await summary.scrollIntoViewIfNeeded();const markerClosed=await read(summary,'::after');await summary.focus();await page.keyboard.press('Space');assert(await details.evaluate(e=>e.open));await wait(page,180);const markerOpen=await read(summary,'::after');await page.keyboard.press('Space');assert.equal(await details.evaluate(e=>e.open),false)
   // Real rendered action in a disabled UI state: no click or misleading press/hover. No API write.
   const install=page.locator('[data-mod-action=install]');await install.scrollIntoViewIfNeeded();await install.evaluate(e=>{e.disabled=true;window.disabledMotionClicks=0;e.addEventListener('click',()=>window.disabledMotionClicks++)});const disabled=await read(install);const d=await install.boundingBox(),dp={x:d.x+d.width/2,y:d.y+d.height/2}
   if(mobile){await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[dp]});await wait(page,100);await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})}else{await page.mouse.move(dp.x,dp.y);await wait(page);await page.mouse.down();await wait(page,100);await page.mouse.up()}
   const disabledAfter=await read(install);assert.equal(await page.evaluate(()=>window.disabledMotionClicks),0)
   // Warehouse operation toolbar stays geometrically still. Pointer-down then cancel, no POST.
   await page.goto(f.server.base+'/#/inventory');await page.locator('#view .btn:visible').first().waitFor();const operational=page.locator('#view .btn:visible').first();await operational.scrollIntoViewIfNeeded();const op=await read(operational)
   await operational.evaluate(e=>{window.motionOperationalClicks=0;e.addEventListener('click',()=>window.motionOperationalClicks++)});const ob=await operational.boundingBox(),obp={x:ob.x+ob.width/2,y:ob.y+ob.height/2};let opPressed
   if(mobile){await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[obp]});await wait(page,100);opPressed=await read(operational);await cdp.send('Input.dispatchTouchEvent',{type:'touchCancel',touchPoints:[]})}else{await page.mouse.move(obp.x,obp.y);await wait(page);await page.mouse.down();await wait(page,100);opPressed=await read(operational);await page.mouse.move(1,1);await page.mouse.up()}
   assert.equal(await page.evaluate(()=>window.motionOperationalClicks),0);assert.equal(await operational.evaluate(e=>e.classList.contains('motion-touch-pressed')),false);assert.equal(await page.locator('.motion-touch-pressed').count(),0)

   if(strict){
    assert(initial.transition!=='all');assert(nearlyEqual(initial.box,pressed.box));assert.equal(pressed.transform,'none');assert.equal(pressed.scale,'none');assert.equal(disabledAfter.transform,'none');assert.equal(disabledAfter.shadow,disabled.shadow);assert(durationZero(disabledAfter.duration));assert.equal(op.transform,'none');assert.equal(op.scale,'none');assert(durationZero(op.duration));assert(durationZero(opPressed.duration));assert.notEqual(opPressed.shadow,op.shadow);assert(await page.locator('html').evaluate(e=>e.classList.contains('steady-work-motion')));assert.equal(opPressed.transform,'none');assert.equal(opPressed.scale,'none');assert(nearlyEqual(op.box,opPressed.box));assert.notEqual(markerClosed.transform,markerOpen.transform);
    assert.equal(closing.pointer,'none');assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),true)
    if(reduced){assert(durationZero(initial.duration));assert(durationZero(iconInitial.duration));assert(durationZero(opening.animationDuration));assert(durationZero(backdrop.animationDuration));assert(durationZero(markerOpen.duration));assert.equal(closing.animation,'none');assert.equal(iconPressed.transform,'none');assert.notEqual(pressed.shadow,initial.shadow)}
    else{assert(!durationZero(initial.duration));assert(!initial.transition.includes('all'));assert.equal(opening.animation,'eskiz-dialog-enter');assert.equal(backdrop.animation,'eskiz-veil-enter');assert.equal(closing.animation,'eskiz-veil-exit');assert.equal(markerClosed.transform!==markerOpen.transform,true);if(!mobile){assert(nearlyEqual(initial.box,hovered.box));assert.notEqual(pressed.shadow,hovered.shadow);assert.notEqual(iconPressed.transform,iconInitial.transform)}else{assert.equal(iconPressed.transform,'none');assert.notEqual(pressed.shadow,initial.shadow);assert.notEqual(pressed.background,initial.background)}}
   }
   if(strict&&mobile){
    const t=await operational.boundingBox();await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:t.x+t.width/2,y:t.y+t.height/2}]});assert(await operational.evaluate(e=>e.classList.contains('motion-touch-pressed')))
    await page.goto(f.server.base+'/#/modules');await page.locator('[data-mod-action=install]').waitFor();await cdp.send('Input.dispatchTouchEvent',{type:'touchCancel',touchPoints:[]});assert.equal(await page.locator('.motion-touch-pressed').count(),0);assert.equal(await page.locator('html').evaluate(e=>e.classList.contains('steady-work-motion')),false)
   }
   reports.push({lang,theme,width,reduced,initial,hovered,pressed,iconInitial,iconPressed,opening,backdrop,closing,focused,navBefore,markerClosed,markerOpen,disabled,disabledAfter,op,opPressed,pointer:await page.evaluate(()=>window.motionPointer??[])})
   await iso.waitForIdle();assert.deepEqual(writes,[],'motion audit must not cause any writes');assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
  }finally{await iso.close();await context.close()}
 }
 console.log(JSON.stringify(reports,null,2))
}finally{await browser.close();await f.close()}
