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
 await f.expect(201,'/production/departments',{code:'PRINT',name:'Отдел печати',route_department_id:'printing'})
 await f.expect(201,'/production/departments',{code:'OFFICE',name:'Офис'})
 await f.expect(201,'/production/route-rules',{expected_revision:1,request_id:randomUUID(),reason:'Test',operations:[{id:'cut',title:'Печать чужого отдела',department_id:'printing',quantity:'line',requires:[]}]})
 await f.release(f.variant.id,3,2)
 const w=(await f.expect(201,'/inventory/warehouses',{code:'W-UI-CUSTOM',name:'Склад тестовый'})).warehouse
 const cell=(await f.expect(201,'/storage/locations',{warehouse_id:w.id,kind:'bin',code:'BIN-UI-CUSTOM',name:'Ячейка тестовая'})).location
 await f.expect(201,'/inventory/documents',{kind:'opening',request_id:randomUUID(),reason:'Synthetic',lines:[{warehouse_id:w.id,variant_id:f.variant.id,quantity_minor:100,revision:0}]})
 await f.expect(201,'/storage/commands',{kind:'place',request_id:randomUUID(),variant_id:f.variant.id,quantity_minor:40,to_uid:cell.uid,to_revision:0})
 const owner=await make(f.owner,false,'ru','light')
 await owner.goto(f.server.base+'/#/team/roles');await owner.locator('[data-ca-role-new]').waitFor();assert.equal(await owner.locator('#nav [aria-current=true]').getAttribute('data-nav-section'),'company')
 assert.equal(await owner.locator('#section-links a[href="#/team/roles"]').count(),1)
 await owner.locator('[data-ca-role-new]').click()
 const editor=owner.locator('#ca-role-form');await editor.locator('[name=name]').fill('Моя произвольная роль 23')
 const warehouse=editor.locator('[data-capability="warehouse.cells.read"]'),production=editor.locator('[data-capability="production.tasks.read"]')
 assert.equal(await warehouse.locator('option[value=department]').count(),0)
 assert.equal(await production.locator('option[value=own]').count(),0)
 assert.equal(await editor.locator('.ca-permission-group').count(),3);assert.equal(await editor.locator('.ca-not-supported').count(),0);assert.deepEqual((await editor.locator('[data-capability]').evaluateAll(x=>x.map(e=>e.dataset.capability))).sort(),['production.tasks.assign','production.tasks.read','production.tasks.work','sales.contacts.create','sales.contacts.read','sales.orders.create','sales.orders.read','warehouse.address.work','warehouse.cells.read'])
 await warehouse.selectOption('all');await production.selectOption('department')
 assert.equal(await owner.locator('.ca-preview article').count(),3)
 await shot(owner,'roles-owner-matrix-light')
 await editor.locator('[type=submit]').click();await owner.locator('[data-ca-role]').filter({hasText:'Моя произвольная роль 23'}).waitFor()
 const first=(await f.expect(200,'/custom-access')).roles.find(r=>r.name==='Моя произвольная роль 23');assert(first)
 assert.deepEqual(first.grants.map(g=>g.id).sort(),['production.tasks.read','warehouse.cells.read'])
 // Explicit copy creates a distinct custom role, not a system role.
 await owner.locator('[data-ca-copy]').click();await editor.locator('[name=name]').fill('Копия моей роли')
 await production.selectOption('');await editor.locator('[type=submit]').click();await owner.locator('[data-ca-role]').filter({hasText:'Копия моей роли'}).waitFor()
 const copy=(await f.expect(200,'/custom-access')).roles.find(r=>r.name==='Копия моей роли');assert.notEqual(first.id,copy.id);assert.equal(copy.grants.length,1)
 await owner.goto(f.server.base+'/#/team');await owner.locator('[data-ca-add-account]').waitFor()
 await owner.locator('[data-ca-add-account]').click();const account=owner.locator('#ca-account-form')
 const email='custom-ui@example.test',password='Synthetic-Desk-Password-27'
 await account.locator('[name=name]').fill('Сотрудник ограниченного доступа')
 await account.locator('[name=email]').fill(email);await account.locator('[name=password]').fill(password);await account.locator('[name=role_id]').selectOption(first.id)
 await account.locator('[name=department_codes][value=SEW]').check();await owner.locator('[form=ca-account-form][type=submit]').click()
 await owner.locator('.ca-account-row').filter({hasText:email}).waitFor();const acct=(await f.expect(200,'/custom-access')).accounts.find(a=>a.email===email)
 assert.deepEqual(acct.department_codes,['SEW']);assert.equal(acct.effective_capabilities.length,2)
 await shot(owner,'employees-with-custom-assignment')
 await owner.goto(f.server.base+'/#/team/workspaces');await owner.locator('[data-preview-member]').selectOption(String(acct.id))
 assert.match(await owner.locator('.ca-preview').innerText(),/Действующие разрешения этого сотрудника/);assert.equal(await owner.locator('.ca-preview article').count(),3);await shot(owner,'effective-workplace-owner')
 // Genuine custom login on a mobile browser. Allow only the exact expected local
 // root redirect that the general isolation wrapper intentionally blocks.
 const custom=await make(null,true,'ru','dark')
 await custom.context().route(f.server.base+'/',async route=>{assert(appRequestAllowed(route.request().url(),f.server.base));const response=await route.fetch({maxRedirects:0});assert.equal(response.status(),302);assert.equal(response.headers().location,'/custom-workspace');await route.fulfill({response})})
 const requested=[];custom.on('request',r=>requested.push(new URL(r.url()).pathname))
 await custom.goto(f.server.base+'/login');await custom.locator('#f-email').fill(email);await custom.locator('#f-password').fill(password);await custom.locator('button[type=submit]').click()
 await custom.locator('#custom-desk .desk-nav').waitFor();assert.equal(new URL(custom.url()).pathname,'/custom-workspace')
 assert.deepEqual(await custom.locator('[data-tab]').evaluateAll(x=>x.map(e=>e.dataset.tab)),['cells','tasks','profile'])
 assert.equal(await custom.locator('#nav,#new-trigger,#search-trigger').count(),0);requested.length=0
 // The first allowed section is cells. No broad SPA or unrelated module loaded.
 await custom.locator('[data-tab=cells]').click();await custom.locator('.desk-row').filter({hasText:'Ячейка тестовая'}).waitFor()
 await custom.locator('.desk-row').filter({hasText:'Ячейка тестовая'}).locator('[data-cell]').click();await custom.getByText('PRIVATE-STATS-SKU',{exact:true}).waitFor()
 assert.match(await custom.locator('#desk-content').innerText(),/40 шт\./);await shot(custom,'custom-cells-mobile')
 await custom.locator('[data-tab=tasks]').click();await custom.getByText('Раскрой',{exact:true}).waitFor();assert.equal(await custom.getByText('Печать чужого отдела',{exact:true}).count(),0)
 assert(!await custom.getByText('Private purpose',{exact:false}).count());assert.equal(await custom.locator('.desk-task').count(),2)
 await shot(custom,'custom-tasks-mobile')
 assert(!requested.some(path=>path.startsWith('/js/')||path==='/api/jobs'||path==='/api/contacts'||path==='/api/members'))
 assert(await custom.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2))
 // Owner role reassignment invalidates the custom session. Until then API gate denies unauthorized routes.
 const cookie=(await custom.context().cookies()).find(c=>c.name==='psc_session');assert(cookie)
 const desktop=await make('psc_session='+cookie.value,false,'ru','light')
 await desktop.goto(f.server.base+'/custom-workspace');await desktop.locator('[data-tab=tasks]').click();await desktop.getByText('Раскрой',{exact:true}).waitFor();assert.equal(await desktop.locator('.desk-task').count(),2);await shot(desktop,'custom-tasks-desktop')
 const deny=await custom.evaluate(async()=>await Promise.all(['/api/custom-access','/api/contacts','/api/jobs','/js/app.js','/api/invoices','/api/settings'].map(path=>fetch(path,{cache:'no-store'}).then(r=>r.status))))
 assert.deepEqual(deny,[403,403,403,403,403,403])
 await custom.locator('[data-tab=profile]').click();await custom.locator('[data-personal]').waitFor();await custom.locator('[data-personal] [name=name]').fill('Сотрудник пилот');await custom.locator('[data-personal] [type=submit]').click();await custom.locator('.desk-person strong').getByText('Сотрудник пилот',{exact:true}).waitFor()
 await custom.locator('[data-preferences] [name=theme]').selectOption('dark');await custom.locator('[data-preferences] [type=submit]').click();await custom.waitForFunction(()=>document.documentElement.dataset.theme==='dark');await shot(custom,'custom-profile-dark-mobile')
 // A role assignment update terminates the prior session, rather than silently widening its menu.
 await owner.goto(f.server.base+'/#/team');await owner.locator('.ca-account-row').filter({hasText:email}).locator('[data-ca-account]').click();await owner.locator('#ca-account-form [name=role_id]').selectOption(copy.id);await owner.locator('[form=ca-account-form][type=submit]').click();await owner.locator('.ca-account-row').filter({hasText:email}).getByText('Копия моей роли',{exact:true}).waitFor()
 const me=await custom.evaluate(async()=>await (await fetch('/api/auth/me',{cache:'no-store'})).json());assert.equal(me.authed,false);await custom.locator('[data-tab=cells]').click();await custom.locator('.desk-signin').waitFor();assert.equal(await custom.locator('.desk-stock,.desk-task').count(),0)
 // Manager cannot reach the owner-only administration, even through a deep link.
 const manager=await make(f.manager.cookie,true,'en','dark');await manager.goto(f.server.base+'/#/team/roles');await manager.getByText('Only the signed-in owner can administer custom access.',{exact:true}).waitFor();assert.equal(await manager.locator('[data-ca-role-new]').count(),0)
 for(const {iso,errors} of contexts){await iso.waitForIdle();assert.deepEqual(errors,[])}assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
 console.log('PASS arbitrary owner role creation/copy, assignment, exact effective preview, real custom login + scoped tasks/cells/profile, role change revocation, unauthorized manager')
}finally{for(const {context,iso} of contexts){await iso.close();await context.close()}await browser.close();await f.close()}
