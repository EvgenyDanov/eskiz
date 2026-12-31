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
 await f.expect(201,'/production/departments',{code:'SALES-A',name:'Продажи A'})
 await f.expect(201,'/production/departments',{code:'SALES-B',name:'Продажи B'})
 const owner=await make(f.owner,false,'ru','light')
 await owner.goto(f.server.base+'/#/team/roles');await owner.locator('[data-ca-role-new]').click()
 const editor=owner.locator('#ca-role-form');await editor.locator('[name=name]').fill('Свои заказы UI')
 const grant=editor.locator('[data-capability="sales.orders.read"]')
 assert.deepEqual(await grant.locator('option').evaluateAll(x=>x.map(e=>e.value)),['','own','department','all'])
 await grant.selectOption('own');assert.equal(await owner.locator('.ca-preview article').count(),2);await shot(owner,'sales-role-owner')
 await editor.locator('[type=submit]').click();await owner.locator('[data-ca-role]').filter({hasText:'Свои заказы UI'}).waitFor()
 const role=(await f.expect(200,'/custom-access')).roles.find(r=>r.name==='Свои заказы UI')
 const password='Synthetic-Order-Role-Password-27',email='sales-own-ui@example.test'
 const own=(await f.expect(201,'/custom-access/accounts',{name:'Свои продажи',email,password,role_id:role.id,department_codes:['SALES-A']})).account
 const account=async(name,scope,department_codes)=>{const role=(await f.expect(201,'/custom-access/roles',{name:'Role '+name,grants:[{id:'sales.orders.read',scope}]})).role;const email=name+'@example.test';return {...(await f.expect(201,'/custom-access/accounts',{name,email,password,role_id:role.id,department_codes})).account,role,email}}
 const dept=await account('department-ui','department',['SALES-A']),other=await account('other-dept-ui','department',['SALES-B']),global=await account('all-sales-ui','all',[])
 const contact=f.db.prepare('SELECT id FROM contacts LIMIT 1').get().id
 const insert=(number,title)=>Number(f.db.prepare("INSERT INTO jobs(contact_id,job_number,title,status,stage,due_date,sizes,line_sizes,assigned_to,notes,art_files) VALUES(?,?,?,'active','new','2026-12-31',?,?,?,?,?)").run(contact,number,title,JSON.stringify({M:4}),JSON.stringify([{description:'Synthetic garment',sizes:{M:4},unit_price:99999,notes:'PRIVATE-FIELD'}]),'owner','PRIVATE-NOTE',JSON.stringify(['PRIVATE-FILE'])).lastInsertRowid)
 const ids=[insert('JOB-900001','Первый заказ'),insert('JOB-900002','Second order'),insert('JOB-900003','Third order')]
 const uid=ids.map(id=>f.db.prepare('SELECT order_uid FROM sales_order_identities WHERE job_id=?').get(id).order_uid)
 // Existing canonical order card exposes owner-only assignment with exact resolve.
 await owner.goto(f.server.base+'/#/work-order/job/'+ids[0]);await owner.locator('[data-order-responsibility]').click()
 assert(owner.url().endsWith('/team/roles/orders/'+uid[0]));const form=owner.locator('#ca-order-responsibility');await form.waitFor()
 await form.locator('[name=department_code]').selectOption('SALES-A');await form.locator('[name=member_id]').selectOption(String(own.id));await shot(owner,'sales-owner-assignment')
 await form.locator('[type=submit]').click();await owner.locator('.ca-order-history').filter({hasText:'Свои продажи'}).waitFor();await owner.getByText('Первый заказ',{exact:true}).waitFor()
 // Normal owner list: server-side search + opening exact assignment.
 await owner.locator('a[href="#/team/roles/orders"]').click();await owner.locator('.ca-order-search [name=q]').fill('JOB-900002');await owner.locator('.ca-order-search [type=submit]').click()
 await owner.locator('.ca-order-row').filter({hasText:'JOB-900002'}).locator('[data-order-assign]').click();assert(owner.url().endsWith(uid[1]))
 await form.locator('[name=department_code]').selectOption('SALES-A');await form.locator('[type=submit]').click();await owner.locator('.ca-order-history').filter({hasText:'Продажи A'}).waitFor()
 const patch=await fetch(f.server.base+'/api/custom-access/orders/'+uid[2]+'/responsibility',{method:'PATCH',headers:{Cookie:f.owner,'Content-Type':'application/json'},body:JSON.stringify({revision:0,member_id:null,department_code:'SALES-B'})});assert.equal(patch.status,200)
 const login=async(email,theme='dark',mobile=true,lang='ru')=>{const p=await make(null,mobile,lang,theme);await p.context().route(f.server.base+'/',async route=>{assert(appRequestAllowed(route.request().url(),f.server.base));const response=await route.fetch({maxRedirects:0});assert.equal(response.status(),302);assert.equal(response.headers().location,'/custom-workspace');await route.fulfill({response})});await p.goto(f.server.base+'/login');await p.locator('#f-email').fill(email);await p.locator('#f-password').fill(password);await p.locator('button[type=submit]').click();await p.locator('#custom-desk .desk-nav').waitFor();return p}
 const custom=await login(email);assert.deepEqual(await custom.locator('[data-tab]').evaluateAll(x=>x.map(e=>e.dataset.tab)),['orders','profile'])
 await custom.locator('[data-order-open]').waitFor();assert.deepEqual(await custom.locator('[data-order-open]').evaluateAll(x=>x.map(e=>e.dataset.orderOpen)),[uid[0]])
 await custom.locator('[data-order-open]').click();await custom.getByText('Позиция 1',{exact:true}).waitFor();assert.equal(await custom.getByText('Synthetic garment',{exact:true}).count(),0);assert.equal(await custom.getByText('Первый заказ',{exact:true}).count(),0);assert.match(await custom.locator('#desk-content').innerText(),/M · 4 шт\./);assert.match(await custom.locator('#desk-content').innerText(),/31.12.2026/);assert(!await custom.getByText(/PRIVATE|99999/).count());assert.equal(await custom.locator('#desk-content a').count(),0)
 await shot(custom,'sales-order-mobile-dark');await custom.locator('[data-order-back]').click();await custom.locator('[name=q]').fill('Первый заказ');await custom.locator('.desk-order-search [type=submit]').click();await custom.getByText('Нет доступных записей.',{exact:true}).waitFor();await custom.locator('[data-order-clear]').click();await custom.locator('[data-order-open]').click();await custom.getByText('Позиция 1',{exact:true}).waitFor()
 const deny=await custom.evaluate(async({uid,id})=>Promise.all(['/api/custom-workspace/orders/'+uid,'/api/jobs/'+id,'/api/contacts','/api/invoices','/api/custom-access/orders'].map(path=>fetch(path).then(r=>r.status))),{uid:uid[1],id:ids[0]});assert.deepEqual(deny,[404,403,403,403,403])
 const d=await login(dept.email,'light',false);await d.locator('[data-order-open]').first().waitFor();assert.deepEqual(new Set(await d.locator('[data-order-open]').evaluateAll(x=>x.map(e=>e.dataset.orderOpen))),new Set(uid.slice(0,2)));await shot(d,'sales-department-desktop')
 const otherDesk=await login(other.email);await otherDesk.locator('[data-order-open]').waitFor();assert.deepEqual(await otherDesk.locator('[data-order-open]').evaluateAll(x=>x.map(e=>e.dataset.orderOpen)),[uid[2]])
 const all=await login(global.email,'light',false,'en');await all.locator('[data-order-open]').first().waitFor();await all.locator('.desk-order-search [name=q]').fill('JOB-900003');await all.locator('.desk-order-search [type=submit]').click();await all.locator('[data-order-open="'+uid[2]+'"]').waitFor();assert.equal(await all.locator('[data-order-open]').count(),1)
 await all.locator('[data-tab=profile]').click();await all.locator('[data-preferences] [name=language]').selectOption('en');await all.locator('[data-preferences] [type=submit]').click();await all.waitForFunction(()=>document.documentElement.lang==='en');await all.locator('[data-tab=orders]').click();await all.getByRole('heading',{name:'Orders',exact:true}).waitFor();await shot(all,'sales-all-desktop-en')
 // Reassignment removes current access immediately on refresh without deleting record.
 await owner.goto(f.server.base+'/#/team/roles/orders/'+uid[0]);await form.locator('[name=member_id]').selectOption('');await form.locator('[type=submit]').click();await owner.locator('.ca-order-history').filter({hasText:'Не назначено'}).waitFor()
 await custom.locator('[data-order-refresh]').click();await custom.getByText('Доступ к этой записи не предоставлен.',{exact:true}).waitFor();assert.equal(await custom.locator('[data-order-open]').count(),0)
 // Revocation then clears contents and signs the employee out.
 await owner.goto(f.server.base+'/#/team/roles');await owner.locator('[data-ca-role]').filter({hasText:role.name}).click();await owner.locator('[data-capability="sales.orders.read"]').selectOption('');await owner.locator('#ca-role-form [type=submit]').click()
 await owner.locator('[data-ca-role]').filter({hasText:role.name}).getByText(/Разрешения: 0/).waitFor();await custom.locator('[data-order-refresh]').click();await custom.locator('.desk-signin').waitFor()
 const manager=await make(f.manager.cookie,false,'ru','light');await manager.goto(f.server.base+'/#/work-order/job/'+ids[0]);await manager.locator('.ow-hero').waitFor();assert.equal(await manager.locator('[data-order-responsibility]').count(),0);await manager.goto(f.server.base+'/#/team/roles/orders');await manager.getByText('Только вошедший в систему владелец может назначать ответственных за заказы.',{exact:true}).waitFor()
 assert(await custom.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2))
 for(const {iso,errors} of contexts){await iso.waitForIdle();assert.deepEqual(errors,[])}assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
 console.log('PASS owner order permission/explicit assignment and exact card link, genuine own/department/all reads, search/positions, reassign/revoke and unauthorized denial')
}finally{for(const {context,iso} of contexts){await iso.close();await context.close()}await browser.close();await f.close()}
