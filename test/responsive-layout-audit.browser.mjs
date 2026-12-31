import assert from 'node:assert/strict'
import {mkdirSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {addWorkloadFixture} from './helpers/production-workload-fixture.mjs'
import {isolateBrowser} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE).href)
const f=await makeStatsFixture(), browser=await chromium.launch({executablePath:process.env.PSC_CHROMIUM_PATH,headless:true,chromiumSandbox:false})
const out=process.env.PSC_LAYOUT_OUTPUT;if(out)mkdirSync(out,{recursive:true})
const report=[]
const record=x=>{report.push(x);assert(x.doc<=x.width+2&&x.body<=x.width+2,'document overflow '+JSON.stringify(x));assert.deepEqual(x.bad,[],'uncontained element '+JSON.stringify({name:x.name,width:x.width,role:x.role}));assert.deepEqual(x.clipped,[],'clipped controls '+JSON.stringify({name:x.name,width:x.width,role:x.role}))}
const evaluateLayout=()=> {
 const visible=e=>!e.closest('thead,[hidden]')&&!(e.closest('details:not([open])')&&!e.closest('summary'))&&e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden'&&getComputedStyle(e).display!=='none'&&getComputedStyle(e).opacity!=='0'
 const scrollParent=(e)=>{for(let n=e.parentElement;n&&n!==document.body;n=n.parentElement){let s=getComputedStyle(n);if(/auto|scroll/.test(s.overflowX)&&n.scrollWidth>n.clientWidth+2&&n.getBoundingClientRect().right<=innerWidth+2)return true}return false}
 const desc=e=>({tag:e.tagName,id:e.id,c:String(e.className?.baseVal??e.className).slice(0,100),label:(e.innerText||e.getAttribute('aria-label')||e.placeholder||e.title||'').trim().slice(0,80)})
 const bounds=e=>{const r=e.getBoundingClientRect();return [Math.round(r.left),Math.round(r.right),Math.round(r.width),Math.round(r.height)]}
 const root=document.documentElement
 const bad=[...document.querySelectorAll('#view *,#sidebar *, .topbar *, .modal *')].filter(e=>visible(e)&&!scrollParent(e)).filter(e=>{const r=e.getBoundingClientRect();return r.width>1&&(r.left<-3||r.right>innerWidth+3)&&r.y<innerHeight*3}).map(e=>({...desc(e),bounds:bounds(e)}))
 const clipped=[...document.querySelectorAll('#view button,#view a.btn,#view label,#view h2,#view h3,.topbar h2,.modal button,.section-page')].filter(e=>visible(e)&&!scrollParent(e)&&e.scrollWidth-e.clientWidth>3&&e.clientWidth>5&&getComputedStyle(e).overflowX!=='visible').map(e=>({...desc(e),bounds:bounds(e),scroll:e.scrollWidth,client:e.clientWidth}))
 return {width:innerWidth,doc:root.scrollWidth,body:document.body.scrollWidth,bad:bad.slice(0,18),clipped:clipped.slice(0,12),heading:document.querySelector('.topbar h2')?.innerText}
}
try {
 const {current}=await addWorkloadFixture(f)
 const wh=(await f.expect(201,'/inventory/warehouses',{code:'LAYOUT-WH',name:'Склад проверки верстки'})).warehouse
 await f.expect(201,'/inventory/documents',{kind:'opening',request_id:randomUUID(),reason:'Синтетический остаток',lines:[{warehouse_id:wh.id,variant_id:f.variant.id,quantity_minor:31,revision:0}]})
 const bin=(await f.expect(201,'/storage/locations',{kind:'bin',code:'LAYOUT-01',name:'Ячейка проверки верстки',parent_uid:null,warehouse_id:wh.id})).location
 const job=f.db.prepare('SELECT id FROM jobs ORDER BY id LIMIT 1').get().id
 const invoice=f.db.prepare('SELECT id FROM invoices ORDER BY id LIMIT 1').get()?.id
 const contact=f.db.prepare('SELECT id FROM contacts ORDER BY id LIMIT 1').get()?.id
 const routes=[['home','/','.daily-workspace'],['orders','/orders','#board'],['board','/board','.jcard'],['order-create','/do/job','#order-create'],['order-detail','/work-order/job/'+job,'.ow'],['invoice-new','/invoices/new','#di-form'],['invoices','/invoices','.doc-list'],...(invoice?[['invoice-detail','/invoices/'+invoice,'.invoice-workspace']]:[]),['contacts','/contacts','#q'],...(contact?[['contact-detail','/contacts/'+contact,'#view .cols']]:[]),['catalog','/catalog','.catalog-page'],['inventory','/inventory','.inventory'],['storage','/storage/'+bin.uid,'.sl-bin'],['picks','/warehouse-picks','#pk-status-filter'],['production','/production','.production-page'],['rules','/production-rules','.rr-operation'],['workload','/production-workload','.workload-dept-head'],['task','/production-execution/'+current.d.uid,'.ex-task'],['settings','/settings','#fs-shop_name'],['profile','/profile','.profile-page,.profile-denied'],['tv','/tv?department=route%3Asewing','.tv-card']]
 const matrix=[[360,'ru','light','owner'],[390,'en','dark','manager'],[768,'ru','dark','owner'],[1024,'en','light','manager'],[1440,'ru','light','owner'],[1920,'en','dark','owner'],[390,'ru','light','staff']]
 for(const [width,lang,theme,role] of matrix.filter(([w,, ,r])=>(!process.env.PSC_LAYOUT_WIDTHS||process.env.PSC_LAYOUT_WIDTHS.split(',').includes(String(w)))&&(!process.env.PSC_LAYOUT_ROLES||process.env.PSC_LAYOUT_ROLES.split(',').includes(r)))){
  const cookie=role==='owner'?f.owner:role==='manager'?f.manager.cookie:f.worker.cookie
  const context=await browser.newContext({viewport:{width,height:width<500?844:920},isMobile:width<500,hasTouch:width<800,colorScheme:theme,locale:lang==='ru'?'ru-RU':'en-GB',serviceWorkers:'block'})
  const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},iso=await isolateBrowser(context,f.server.base,evidence),p=await context.newPage(),errors=[]
  p.on('pageerror',e=>errors.push(e.message));await context.addCookies([{name:'psc_session',value:cookie.match(/psc_session=([^;]+)/)[1],url:f.server.base,httpOnly:true,sameSite:'Lax'}]);await context.addInitScript(({lang,theme})=>{localStorage.setItem('eskiz-interface-language',lang);localStorage.setItem('psc-theme',theme)},{lang,theme})
  try{
   for(const [name,path,selector] of routes){
    if(role==='staff'&&['invoice-new','rules','workload','task'].includes(name))continue
    await p.goto(f.server.base+'/#'+path);await p.locator(selector).first().waitFor({state:'attached'});await iso.waitForIdle({quietMs:280,timeoutMs:10000})
    const result=await p.evaluate(evaluateLayout);record({width,lang,theme,role,name,...result})
    if(name!=='tv'){
     assert.equal(await p.evaluate(()=>window.__me?.role),role,'unexpected role on '+name)
     const active=p.locator('#section-links .section-visible [aria-current=page]')
     if(await active.count()===1)assert(await active.evaluate(el=>{const r=el.getBoundingClientRect(),c=el.parentElement.getBoundingClientRect();return r.left>=c.left-2&&r.right<=c.right+2}),'active subpage must fit '+width+' '+name)
    }
    if(width<500&&name==='order-detail'&&role!=='staff'){
     const qr=p.locator('.ow-code-art img');await qr.waitFor()
     assert(await qr.evaluate(el=>el.getBoundingClientRect().width>=170&&getComputedStyle(el.closest('.ow-order-code')).gridTemplateColumns.split(' ').length===1),'on mobile QR must have its own scan-sized row')
     assert(await p.locator('.ow-code-copy-number').evaluate(el=>el.getBoundingClientRect().height>=44),'copy order number touch target')
    }
    if(name==='order-detail'&&role==='staff'){
     // The existing staff policy exposes only the number, never a customer/bearer QR.
     assert.equal(await p.locator('.ow-code-art img').count(),0)
     await p.locator('.ow-code-number').waitFor()
    }
    if(width<500&&name==='tv'){
     assert.equal(await p.locator('.tv-shop-name').evaluate(el=>getComputedStyle(el).whiteSpace),'normal')
     assert(await p.locator('.tv-ctl .tv-btn').evaluateAll(nodes=>nodes.filter(el=>el.getClientRects().length).every(el=>el.getBoundingClientRect().height>=44)))
    }
    if(['contact-detail','invoice-detail'].includes(name)&&await p.locator('#page-actions .more-menu > summary').first().isVisible()){
     const summary=p.locator('#page-actions .more-menu > summary').first()
     if(width<500)await summary.tap();else{await summary.focus();await p.keyboard.press('Enter')}
     await p.locator('#page-actions .more-menu[open]').waitFor();record({width,lang,theme,role,name:name+'-more',...await p.evaluate(evaluateLayout)})
     if(out)await p.screenshot({path:join(out,width+'-'+role+'-'+name+'-more.png'),animations:'disabled'})
     const link=p.locator('#page-actions .more-menu-list .btn:enabled').first();await link.focus()
     const before=await p.evaluate(()=>({hash:location.hash,theme:document.documentElement.dataset.theme}))
     await p.keyboard.press('n');await p.keyboard.press('t');await iso.waitForIdle({quietMs:280,timeoutMs:10000})
     assert.deepEqual(await p.evaluate(()=>({hash:location.hash,theme:document.documentElement.dataset.theme})),before,'global keys must not navigate/retint while More is open')
     await p.keyboard.press('Escape');await p.locator('#page-actions .more-menu:not([open])').waitFor();assert(await summary.evaluate(el=>document.activeElement===el),'Escape returns focus to More')
    }
    if(out&&((result.bad.length||result.clipped.length)&&width<=1024||['home','order-create','order-detail','inventory','settings','tv'].includes(name)&&[360,1440].includes(width)))await p.screenshot({path:join(out,width+'-'+role+'-'+name+'.png'),animations:'disabled'})
    if(name==='home'||name==='inventory'){
     const navMore=p.locator('#section-links .section-more summary')
     if(await navMore.isVisible()){await navMore.focus();await p.keyboard.press('Enter');await p.locator('#section-links .section-more[open]').waitFor();const bounds=await p.locator('#section-links .section-more-panel').boundingBox();assert(bounds.x>=0&&bounds.x+bounds.width<=width+2);await p.keyboard.press('Escape');await p.locator('#section-links .section-more:not([open])').waitFor();assert(await navMore.evaluate(el=>document.activeElement===el))}
    }
    if(name==='home'){
     await p.locator('#new-trigger').click();await p.locator('.create-dialog').waitFor();await p.locator('.create-dialog summary').first().click();await p.locator('.create-dialog details[open]').waitFor();const result=await p.evaluate(evaluateLayout);record({width,lang,theme,role,name:'create-dialog',...result});if(out)await p.screenshot({path:join(out,width+'-'+role+'-create-dialog.png'),animations:'disabled'});await p.keyboard.press('Escape');await p.locator('.create-dialog').waitFor({state:'detached'})
    }
   }
  }finally{await iso.waitForIdle();await iso.close();await context.close();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])}
  console.log('Finished',width,lang,theme,role);if(out)writeFileSync(join(out,'layout-report.json'),JSON.stringify(report,null,2))
 }
}finally{if(out)writeFileSync(join(out,'layout-report.json'),JSON.stringify(report,null,2));await browser.close();await f.close()}
console.log(report.length,'layout states measured')
