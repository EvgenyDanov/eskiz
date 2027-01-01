import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {join} from 'node:path'
import {mkdirSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {isolateBrowser,appRequestAllowed} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE).href)
const f=await makeStatsFixture({ESKIZ_CUSTOM_ACCESS_PILOT:'1'}),browser=await chromium.launch({executablePath:process.env.PSC_CHROMIUM_PATH||undefined,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']})
const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},contexts=[],shots=process.env.PSC_COMPANY_ACCESS_SCREENSHOTS
if(shots)mkdirSync(shots,{recursive:true})
const make=async(cookie,mobile,lang,theme)=>{const context=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,locale:lang==='ru'?'ru-RU':'en-GB',serviceWorkers:'block',colorScheme:theme});const iso=await isolateBrowser(context,f.server.base,evidence),page=await context.newPage(),errors=[];contexts.push({context,iso,errors});page.on('pageerror',err=>errors.push(err.message));if(cookie)await context.addCookies([{name:'psc_session',value:cookie.match(/psc_session=([^;]+)/)[1],url:f.server.base,httpOnly:true,sameSite:'Lax'}]);await context.addInitScript(({lang,theme})=>{localStorage.setItem('eskiz-interface-language',lang);localStorage.setItem('psc-theme',theme)},{lang,theme});return page}
const shot=async(p,n)=>{if(shots)await p.screenshot({path:join(shots,n+'.png'),animations:'disabled'})}
try{
 await f.expect(201,'/production/departments',{code:'SEW',name:'Швейный отдел',route_department_id:'sewing'})
 const grants=[{id:'sales.orders.read',scope:'own'},{id:'warehouse.cells.read',scope:'all'},{id:'production.tasks.read',scope:'department'}],password='Synthetic-Layout-Password-27'
 const role=(await f.expect(201,'/custom-access/roles',{name:'Произвольное рабочее место',grants})).role
 const makeAccount=async(name,department_codes)=>(await f.expect(201,'/custom-access/accounts',{name,email:name+'@example.test',password,role_id:role.id,department_codes})).account
 const a=await makeAccount('layout-dept',['SEW']),b=await makeAccount('layout-none',[])
 const second=(await f.expect(201,'/custom-access/roles',{name:'Другая роль',grants:[{id:'warehouse.cells.read',scope:'all'}]})).role
 const c=(await f.expect(201,'/custom-access/accounts',{name:'Other fixture',email:'layout-other@example.test',password,role_id:second.id,department_codes:[]})).account
 const owner=await make(f.owner,false,'ru','light');await owner.goto(f.server.base+'/#/team/workspaces')
 await owner.locator('[data-preview-role]').selectOption(String(role.id));const form=owner.locator('#ca-layout-form')
 await form.waitFor();assert.equal(await owner.locator('[data-preview-member] option[value=""]').textContent(),'Без сотрудника · настройка роли');assert.deepEqual(await form.locator('[data-layout-row]').evaluateAll(x=>x.map(e=>e.dataset.layoutRow)),['sales.orders.read','warehouse.cells.read','production.tasks.read'])
 await form.locator('[data-layout-up="warehouse.cells.read"]').click()
 await form.locator('[data-layout-show="sales.orders.read"]').uncheck()
 await form.locator('[data-layout-start]').selectOption('production.tasks.read')
 assert.deepEqual(await owner.locator('[data-preview-cap]').evaluateAll(x=>x.map(e=>e.dataset.previewCap)),['warehouse.cells.read','production.tasks.read','profile'])
 assert.equal(await owner.locator('[data-preview-cap="production.tasks.read"] .ca-badge').innerText(),'При входе')
 await shot(owner,'layout-owner-preview-draft')
 await form.locator('[type=submit]').click();await form.locator('[type=submit]:disabled').waitFor();await form.locator('[data-layout-start]:not(:disabled)').waitFor()
 const saved=(await f.expect(200,'/custom-access')).roles.find(r=>r.id===role.id)
 assert.deepEqual(saved.workspace_layout.order,['warehouse.cells.read','sales.orders.read','production.tasks.read']);assert.deepEqual(saved.workspace_layout.hidden,['sales.orders.read']);assert.equal(saved.workspace_layout.start,'production.tasks.read')
 await owner.locator('[data-preview-member]').selectOption(String(b.id))
 assert.deepEqual(await owner.locator('[data-preview-cap]').evaluateAll(x=>x.map(e=>e.dataset.previewCap)),['warehouse.cells.read','profile'])
 assert.equal(await owner.locator('[data-preview-cap="warehouse.cells.read"] .ca-badge').innerText(),'При входе');assert.equal(await owner.locator('#ca-layout-form').count(),0)
 await shot(owner,'layout-effective-fallback-owner')
 await owner.locator('[data-preview-member]').selectOption(String(c.id));assert.equal(await owner.locator('[data-preview-role]').inputValue(),String(second.id));assert.match(await owner.locator('[data-preview-actual-role]').innerText(),/Другая роль/);await owner.locator('[data-edit-preview-role]').click();await form.waitFor();assert.equal(await owner.locator('[data-preview-member]').inputValue(),'');assert.equal(await owner.locator('[data-preview-role]').inputValue(),String(second.id));assert.equal(await form.locator('[data-layout-row]').count(),1)
 await owner.locator('[data-preview-role]').selectOption(String(role.id));await owner.locator('[data-preview-member]').selectOption(String(b.id))
 const mobileOwner=await make(f.owner,true,'en','dark');await mobileOwner.goto(f.server.base+'/#/team/workspaces');await mobileOwner.locator('[data-preview-role]').selectOption(String(role.id));await mobileOwner.locator('#ca-layout-form').waitFor();assert.equal(await mobileOwner.locator('[data-preview-member] option[value=""]').textContent(),'No employee — role configuration');assert(await mobileOwner.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));await mobileOwner.waitForFunction(()=>document.documentElement.dataset.theme==='dark');await shot(mobileOwner,'layout-owner-mobile-dark-en');
 await mobileOwner.goto(f.server.base+'/#/team/roles');await mobileOwner.locator('[data-ca-role]').filter({hasText:role.name}).click();await mobileOwner.locator('#ca-role-form').waitFor();assert(await mobileOwner.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));await shot(mobileOwner,'roles-owner-mobile-dark-en')
 const login=async(email,theme='dark',mobile=true)=>{const p=await make(null,mobile,'ru',theme);await p.context().route(f.server.base+'/',async route=>{assert(appRequestAllowed(route.request().url(),f.server.base));const response=await route.fetch({maxRedirects:0});assert.equal(response.status(),302);assert.equal(response.headers().location,'/custom-workspace');await route.fulfill({response})});await p.goto(f.server.base+'/login');await p.locator('#f-email').fill(email);await p.locator('#f-password').fill(password);await p.locator('button[type=submit]').click();await p.locator('#custom-desk .desk-nav').waitFor();return p}
 const custom=await login(a.email),fallback=await login(b.email,'light',false)
 assert.deepEqual(await custom.locator('[data-tab]').evaluateAll(x=>x.map(e=>e.dataset.tab)),['cells','tasks','profile'])
 assert.equal(await custom.locator('[data-tab=tasks]').getAttribute('aria-pressed'),'true');assert(await custom.locator('[data-tab=tasks]').evaluate(e=>{const c=getComputedStyle(e);return c.transform==='none'&&c.transitionProperty.includes('background-color')&&!c.transitionProperty.includes('all')&&c.animationName==='none'}));await custom.locator('.desk-task').first().waitFor();await shot(custom,'layout-custom-mobile-start')
 assert.deepEqual(await fallback.locator('[data-tab]').evaluateAll(x=>x.map(e=>e.dataset.tab)),['cells','profile'])
 assert.equal(await fallback.locator('[data-tab=cells]').getAttribute('aria-pressed'),'true');await shot(fallback,'layout-custom-desktop-fallback')
 // Display hiding does not revoke permission; a hidden authorized API stays allowed,
 // while an actually absent permission remains denied.
 assert.deepEqual(await custom.evaluate(async()=>Promise.all(['/api/custom-workspace/orders','/api/invoices'].map(path=>fetch(path).then(r=>r.status)))),[200,403])
 await owner.locator('[data-preview-member]').selectOption('');await form.waitFor()
 await form.locator('[data-layout-show="warehouse.cells.read"]').uncheck();await form.locator('[data-layout-show="production.tasks.read"]').uncheck()
 assert.equal(await form.locator('[data-layout-start]').inputValue(),'profile');assert.deepEqual(await owner.locator('[data-preview-cap]').evaluateAll(x=>x.map(e=>e.dataset.previewCap)),['profile'])
 // Cancel the dirty settings and retain the saved layout.
 await form.locator('[data-layout-cancel]').click();await owner.locator('.modal-bg #yes').click();await form.locator('[data-layout-show="warehouse.cells.read"]:checked').waitFor()
 await form.locator('[data-layout-show="warehouse.cells.read"]').uncheck();await form.locator('[data-layout-show="production.tasks.read"]').uncheck()
 await form.locator('[type=submit]').click();await form.locator('[type=submit]:disabled').waitFor();await form.locator('[data-layout-start]:not(:disabled)').waitFor()
 const hidden=(await f.expect(200,'/custom-access')).roles.find(r=>r.id===role.id);assert.equal(hidden.workspace_layout.hidden.length,3);assert.equal(hidden.workspace_layout.start,'profile')
 await custom.reload();await custom.locator('[data-personal]').waitFor();assert.deepEqual(await custom.locator('[data-tab]').evaluateAll(x=>x.map(e=>e.dataset.tab)),['profile']);await shot(custom,'layout-profile-only-mobile')
 assert.equal(await custom.locator('[data-tab=profile]').getAttribute('aria-pressed'),'true')
 // Revoking permission through normal owner role screen remains independent from layout.
 await owner.goto(f.server.base+'/#/team/roles');await owner.locator('[data-ca-role]').filter({hasText:role.name}).click();await owner.locator('[data-capability="warehouse.cells.read"]').selectOption('');await owner.locator('#ca-role-form [type=submit]').click();await owner.locator('[data-ca-role]').filter({hasText:role.name}).getByText(/Разрешения: 2/).waitFor()
 assert.equal(await custom.evaluate(async()=> (await (await fetch('/api/auth/me')).json()).authed),false)
 const latest=(await f.expect(200,'/custom-access')).roles.find(r=>r.id===role.id);assert(!latest.workspace_layout.order.includes('warehouse.cells.read'));assert(!latest.workspace_layout.hidden.includes('warehouse.cells.read'))
 const relog=await login(a.email,'light',false);await relog.locator('[data-personal]').waitFor();assert.deepEqual(await relog.locator('[data-tab]').evaluateAll(x=>x.map(e=>e.dataset.tab)),['profile']);assert.equal(await relog.evaluate(async()=> (await fetch('/api/custom-workspace/cells')).status),403)
 for(const {iso,errors} of contexts){await iso.waitForIdle();assert.deepEqual(errors,[])}assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
 console.log('PASS saved role layout order/hide/start, effective employee projection and fallback, actual login mobile/desktop, hidden API remains authorized, all hidden profile and grant revocation')
}finally{for(const {context,iso} of contexts){await iso.close();await context.close()}await browser.close();await f.close()}
