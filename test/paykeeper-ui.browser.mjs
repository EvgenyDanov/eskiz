// Real browser against a disposable ESKIZ server. The payment endpoints are
// intercepted with local synthetic projections; no provider credentials,
// actual payment requests or navigation to the payment link may occur.
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {isolateBrowser,appRequestAllowed} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE).href)
const f=await makeStatsFixture({ESKIZ_CUSTOM_ACCESS_PILOT:'1'}),browser=await chromium.launch({executablePath:process.env.PSC_CHROMIUM_PATH||undefined,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']})
const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},contexts=[],writes=[]
const origin='https://synthetic.server.paykeeper.ru',link=origin+'/bill/123456789/',proof='9'.repeat(64),meta={invoice_number:'СЧ-900',currency:'RUB',total_minor:123450,checked_at:'2026-12-31T21:40:00Z'}
let moduleState={id:'paykeeper',version:'1',installed:false,configured:false,enabled:false,requested_enabled:false,revision:0,origin:null,tenant_id:3,tenant_slug:'synthetic',unresolved_count:0,webhook_configured:false}
let state={enabled:false}
const shot=async(p,name)=>{if(process.env.PSC_PAYKEEPER_SCREEN_DIR){mkdirSync(process.env.PSC_PAYKEEPER_SCREEN_DIR,{recursive:true});await p.screenshot({path:join(process.env.PSC_PAYKEEPER_SCREEN_DIR,name+'.png'),fullPage:true,animations:'disabled'})}}
const reply=(route,obj)=>route.fulfill({status:200,json:obj})
const make=async(cookie,mobile=false,lang='ru',theme='light')=>{
 const context=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,locale:lang==='ru'?'ru-RU':'en-GB',serviceWorkers:'block',colorScheme:theme});const iso=await isolateBrowser(context,f.server.base,evidence),page=await context.newPage(),errors=[];contexts.push({context,iso,errors});context.on('page',p=>p.on('pageerror',err=>errors.push(err.message)));page.on('pageerror',err=>errors.push(err.message))
 if(cookie)await context.addCookies([{name:'psc_session',value:cookie.match(/psc_session=([^;]+)/)[1],url:f.server.base,httpOnly:true,sameSite:'Lax'}])
 await context.addInitScript(({lang,theme})=>{try{localStorage.setItem('eskiz-interface-language',lang);localStorage.setItem('psc-theme',theme)}catch{};Object.defineProperty(navigator,'clipboard',{value:{writeText:async v=>{window.syntheticClipboard=v}},configurable:true})},{lang,theme})
 return page
}
const req=async(method,path,body,cookie=f.owner,status=200)=>{const r=await fetch(f.server.base+path,{method,headers:{Cookie:cookie,'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});const raw=await r.text();assert.equal(r.status,status,method+' '+path+' '+raw.slice(0,200));return {data:JSON.parse(raw),headers:r.headers}}
const setupPaymentRoutes=async(p,endpoint)=>{
 await p.context().route(f.server.base+endpoint,async route=>{
  assert(appRequestAllowed(route.request().url(),f.server.base))
  if(route.request().method()==='POST'){
   const body=route.request().postDataJSON();writes.push(body)
   if(body.action==='create'){
    assert.deepEqual(body,{action:'create',proof,confirmed:true})
    state={enabled:true,history:true,state:'awaiting_payment',...meta,link,refresh_available:true}
   }else assert.deepEqual(body,{action:'refresh'})
  }
  await reply(route,state)
 })
}
try{
 const owner=await make(f.owner)
 await owner.context().route(f.server.base+'/api/modules',route=>reply(route,{modules:[moduleState]}))
 await owner.context().route(f.server.base+'/api/modules/paykeeper/config',route=>{assert.equal(route.request().method(),'GET');return reply(route,{revision:moduleState.revision,editable:true,secure:true,configured:moduleState.configured,module_enabled:moduleState.enabled,origin:moduleState.origin,source:'ui',webhook_configured:false})})
 await owner.context().route(f.server.base+'/api/modules/paykeeper',async route=>{
  const b=route.request().postDataJSON();assert.equal(b.revision,moduleState.revision);assert.equal(b.confirmed,true)
  const {action}=b
  if(action==='install'){moduleState={...moduleState,installed:true,revision:moduleState.revision+1}}
  if(action==='enable'){moduleState={...moduleState,enabled:true,requested_enabled:true,revision:moduleState.revision+1}}
  if(action==='disable'){moduleState={...moduleState,enabled:false,requested_enabled:false,revision:moduleState.revision+1}}
  if(action==='uninstall'){moduleState={...moduleState,installed:false,enabled:false,requested_enabled:false,revision:moduleState.revision+1}}
  await reply(route,{modules:[moduleState],...(action==='test'?{connection_ok:true}:{})})
 })
 await owner.goto(f.server.base+'/#/settings');{const moduleLink=owner.locator('.settings-jumps a[href="#/modules"]');await moduleLink.waitFor({state:'attached'});if(!await moduleLink.isVisible())await owner.locator('.settings-related summary').click();await moduleLink.click()}
 await owner.getByRole('heading',{name:'PayKeeper',exact:true}).waitFor();await owner.locator('[data-mod-action=install]').click();await owner.locator('#modal-root [data-close]').last().click();assert.equal(moduleState.installed,false);await owner.locator('[data-mod-action=install]').click();await owner.locator('#modal-root #yes').click();await owner.locator('[data-mod-config]').waitFor()
 assert.equal(await owner.locator('[data-mod-action=enable]').isDisabled(),true)
 await owner.locator('[data-paykeeper-config-form]').waitFor();for(const name of ['merchant_login','merchant_password','notification_secret','current_password'])assert.equal(await owner.locator('[data-paykeeper-config-form] [name='+name+']').inputValue(),'') // credentials are never read back
 moduleState={...moduleState,configured:true,origin};await owner.locator('[data-mod-refresh]').click();await owner.locator('[data-mod-action=test]').waitFor();await owner.locator('[data-mod-action=test]').click();await owner.getByText('Подключение подтверждено.',{exact:true}).waitFor()
 await owner.locator('[data-mod-action=enable]').click();await owner.locator('#modal-root #yes').click();await owner.locator('[data-mod-action=disable]').waitFor();await shot(owner,'modules-owner')
 await owner.locator('[data-mod-action=disable]').click();await owner.locator('#modal-root #yes').click();await owner.locator('[data-mod-action=uninstall]').waitFor()
 await owner.locator('[data-mod-action=uninstall]').click();await owner.locator('#modal-root #yes').click();await owner.locator('[data-mod-action=install]').waitFor()
 // The actual role editor must label the nested permission and surface prerequisites.
 await owner.goto(f.server.base+'/#/team/roles');await owner.locator('[data-ca-role-new]').click()
 const form=owner.locator('#ca-role-form');await form.locator('[name=name]').fill('PayKeeper manager UI')
 const grant=form.locator('[data-capability="finance.paykeeper.links"]');await grant.selectOption('own');await form.locator('[data-paykeeper-prerequisite]:visible').waitFor()
 await form.locator('[data-capability="sales.orders.read"]').selectOption('own');await form.locator('[data-capability="sales.contacts.read"]').selectOption('all');assert.equal(await form.locator('[data-paykeeper-prerequisite]:visible').count(),0)
 await form.locator('[type=submit]').click();await owner.locator('[data-ca-role]').filter({hasText:'PayKeeper manager UI'}).waitFor()
 const role=(await f.expect(200,'/custom-access')).roles.find(r=>r.name==='PayKeeper manager UI'),email='paykeeper-ui@example.test',password='Synthetic-Paykeeper-Desk-73'
 const a=(await f.expect(201,'/custom-access/accounts',{name:'PayKeeper UI manager',email,password,role_id:role.id,department_codes:[]})).account
 const c=(await req('POST','/api/contacts',{name:'Synthetic buyer'})).data,j=(await req('POST','/api/jobs',{contact_id:c.id,title:'Synthetic payment order'})).data
 const uid=f.db.prepare('SELECT order_uid FROM sales_order_identities WHERE job_id=?').get(j.id).order_uid
 await req('PATCH','/api/custom-access/orders/'+uid+'/responsibility',{revision:0,member_id:a.id,department_code:null})
 // Ordinary manager: no card when disabled, then the correct order status and amount.
 const managerLogin=await req('POST','/api/auth/login',{email:'stats-manager@example.test',password:f.secrets[1]},'');const managerCookie=managerLogin.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0];const manager=await make(managerCookie);await setupPaymentRoutes(manager,'/api/jobs/'+j.id+'/paykeeper')
 await manager.goto(f.server.base+'/#/work-order/job/'+j.id);const legacy=manager.locator('[data-legacy-paykeeper]');await legacy.waitFor({state:'attached'});assert.equal(await legacy.isVisible(),false)
 state={enabled:true,state:'ready',invoice_number:meta.invoice_number,currency:'RUB',total_minor:meta.total_minor,proof}
 await manager.locator('#ow-refresh').click();await legacy.locator('[data-pk-create]').waitFor();assert.equal(await legacy.locator('[type=submit]').isDisabled(),true)
 await legacy.locator('[name=confirmed]').check();await legacy.locator('[type=submit]').click();await legacy.locator('[data-pk-state="awaiting_payment"]').waitFor()
 await shot(manager,'manager-awaiting');await legacy.locator('[data-pk-copy]').click();await legacy.getByText('Ссылка скопирована',{exact:true}).waitFor();assert.equal(await manager.evaluate(()=>window.syntheticClipboard),link)
 state={enabled:true,history:true,state:'paid',...meta,refresh_available:true}
 await legacy.locator('[data-pk-refresh]').click();await legacy.locator('[data-pk-state="paid"]').waitFor();assert.equal(await legacy.locator('[data-pk-copy]').count(),0)
 assert.match(await legacy.innerText(),/Последняя проверка PayKeeper/);assert.match(await legacy.innerText(),/не к банковской выписке/);await shot(manager,'manager-paid')
 state={enabled:true,history:true,state:'awaiting_payment',...meta,refresh_available:true,link_withheld:true}
 await legacy.locator('[data-pk-refresh]').click();await legacy.locator('[data-pk-state="awaiting_payment"]').waitFor();assert.equal(await legacy.locator('[data-pk-copy]').count(),0);assert.match(await legacy.innerText(),/больше не доступна для копирования/)
 // A real custom session sees the nested panel (not a new navigation section).
 const login=await req('POST','/api/auth/login',{email,password},'')
 const cookie=login.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
 const custom=await make(cookie,true,'en','dark');await setupPaymentRoutes(custom,'/api/custom-workspace/orders/'+uid+'/paykeeper')
 state={enabled:true,history:true,state:'partial_refund',...meta,refresh_available:true}
 await custom.goto(f.server.base+'/custom-workspace');await custom.locator('#custom-desk .desk-nav').waitFor()
 await custom.locator('[data-tab=profile]').click();await custom.locator('[data-preferences] [name=language]').selectOption('en');await custom.locator('[data-preferences] [name=theme]').selectOption('dark');await custom.locator('[data-preferences] [type=submit]').click();await custom.waitForFunction(()=>document.documentElement.lang==='en')
 await custom.locator('[data-tab=orders]').click();await custom.locator('[data-order-open="'+uid+'"]').click();const panel=custom.locator('[data-order-paykeeper]')
 await panel.getByRole('heading',{name:'PayKeeper payment',exact:true}).waitFor();await panel.locator('[data-pk-state="partial_refund"]').waitFor()
 assert.equal(await panel.locator('[data-pk-copy]').count(),0);assert.equal(await custom.locator('[data-tab=paykeeper]').count(),0);await shot(custom,'custom-mobile-refund')
 state={enabled:false,history:true,state:'unknown',...meta,refresh_available:false};await custom.locator('[data-order-refresh]').click();await panel.locator('[data-pk-state="unknown"]').waitFor();assert.match(await panel.innerText(),/module is disabled/);assert.equal(await panel.locator('[data-pk-refresh]').count(),0)
 state={enabled:false};await custom.locator('[data-order-refresh]').click();await panel.waitFor({state:'hidden'})
 assert.equal(writes.filter(x=>x.action==='create').length,1)
 for(const p of [owner,manager,custom])assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2))
 for(const {iso,errors} of contexts){await iso.waitForIdle();assert.deepEqual(errors,[])}assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
 console.log('PASS real owner module page, role editor, legacy order payment link/copy/check, withheld link, custom mobile EN and disabled/history; endpoints synthetic and no external traffic')
}finally{for(const {context,iso} of contexts){await iso.close();await context.close()}await browser.close();await f.close()}
