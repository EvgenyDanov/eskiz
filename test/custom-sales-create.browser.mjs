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
 await f.expect(201,'/production/departments',{code:'CONTACT-A',name:'Продажи A'})
 await f.expect(201,'/production/departments',{code:'CONTACT-B',name:'Продажи B'})
 const owner=await make(f.owner,false,'ru','light');await owner.goto(f.server.base+'/#/team/roles');await owner.locator('[data-ca-role-new]').click()
 const editor=owner.locator('#ca-role-form');await editor.locator('[name=name]').fill('Создание своих заказов')
 await editor.locator('[data-capability="sales.orders.create"]').selectOption('own');await editor.locator('[data-create-prerequisite]:visible').waitFor()
 assert.equal(await owner.locator('[data-preview-cap="sales.orders.create"]').count(),0)
 await editor.locator('[data-capability="sales.orders.read"]').selectOption('own');await editor.locator('[data-capability="sales.contacts.read"]').selectOption('own')
 assert.equal(await editor.locator('[data-create-prerequisite]:visible').count(),0);assert.equal(await owner.locator('[data-preview-cap="sales.orders.create"]').count(),1)
 assert.equal(await editor.locator('.ca-permission-group').count(),3);await shot(owner,'sales-create-owner-matrix')
 await editor.locator('[type=submit]').click();await owner.locator('[data-ca-role]').filter({hasText:'Создание своих заказов'}).waitFor()
 const role=(await f.expect(200,'/custom-access')).roles.find(r=>r.name==='Создание своих заказов'),password='Synthetic-Contact-Role-Password-27',email='creator-ui@example.test'
 const creator=(await f.expect(201,'/custom-access/accounts',{name:'Создатель заказа',email,password,role_id:role.id,department_codes:['CONTACT-A']})).account
 const account=async(name,grants,department_codes=[])=>{const role=(await f.expect(201,'/custom-access/roles',{name:'Role '+name,grants})).role;const email=name+'@example.test';return {...(await f.expect(201,'/custom-access/accounts',{name,email,password,role_id:role.id,department_codes})).account,role,email}}
 const dept=await account('contacts-dept-ui',[{id:'sales.contacts.read',scope:'department'}],['CONTACT-A'])
 const all=await account('contacts-all-ui',[{id:'sales.contacts.read',scope:'all'}])
 const other=await account('creator-other-ui',role.grants,[])
 const blocked=await account('create-without-contact-ui',[{id:'sales.orders.read',scope:'own'},{id:'sales.orders.create',scope:'own'}])
 const addContact=name=>Number(f.db.prepare("INSERT INTO contacts(name,company,email,phone,notes) VALUES(?,'Synthetic company','PRIVATE-CONTACT-EMAIL@example.test','+1234567890','PRIVATE-CONTACT-NOTE')").run(name).lastInsertRowid)
 const ids=[addContact('Buyer UI A'),addContact('Buyer UI B'),addContact('Buyer UI C')]
 const uid=ids.map(id=>f.db.prepare('SELECT contact_uid FROM sales_contact_identities WHERE contact_id=?').get(id).contact_uid)
 await owner.locator('a[href="#/team/roles/contacts"]').click();await owner.locator('.ca-order-search [name=q]').fill('Buyer UI A');await owner.locator('.ca-order-search [type=submit]').click();await owner.locator('.ca-order-row').filter({hasText:'Buyer UI A'}).locator('[data-order-assign]').click()
 assert(owner.url().endsWith(uid[0]));const form=owner.locator('#ca-order-responsibility');await form.locator('[name=department_code]').selectOption('CONTACT-A');await form.locator('[name=member_id]').selectOption(String(creator.id));await form.locator('[type=submit]').click();await owner.locator('.ca-order-history').filter({hasText:'Создатель заказа'}).waitFor();await shot(owner,'contacts-owner-assignment')
 const assign=async(u,department_code)=>{const r=await fetch(f.server.base+'/api/custom-access/contacts/'+u+'/responsibility',{method:'PATCH',headers:{Cookie:f.owner,'Content-Type':'application/json'},body:JSON.stringify({revision:0,member_id:null,department_code})});assert.equal(r.status,200)}
 await assign(uid[1],'CONTACT-A');await assign(uid[2],'CONTACT-B')
 const login=async(email,theme='dark',mobile=true)=>{const p=await make(null,mobile,'ru',theme);await p.context().route(f.server.base+'/',async route=>{assert(appRequestAllowed(route.request().url(),f.server.base));const response=await route.fetch({maxRedirects:0});assert.equal(response.status(),302);assert.equal(response.headers().location,'/custom-workspace');await route.fulfill({response})});await p.goto(f.server.base+'/login');await p.locator('#f-email').fill(email);await p.locator('#f-password').fill(password);await p.locator('button[type=submit]').click();await p.locator('#custom-desk .desk-nav').waitFor();return p}
 const custom=await login(email);assert.deepEqual(new Set(await custom.locator('[data-tab]').evaluateAll(x=>x.map(e=>e.dataset.tab))),new Set(['orders','contacts','new-order','profile']))
 await custom.locator('[data-tab=contacts]').click();await custom.locator('[data-contact-open]').waitFor();assert.deepEqual(await custom.locator('[data-contact-open]').evaluateAll(x=>x.map(e=>e.dataset.contactOpen)),[uid[0]])
 await custom.locator('[data-contact-open]').click();await custom.getByText('Buyer UI A',{exact:true}).waitFor();assert.equal(await custom.getByText(/PRIVATE-CONTACT|1234567890/).count(),0);await shot(custom,'contact-own-mobile')
 const d=await login(dept.email,'light',false);await d.locator('[data-contact-open]').first().waitFor();assert.deepEqual(new Set(await d.locator('[data-contact-open]').evaluateAll(x=>x.map(e=>e.dataset.contactOpen))),new Set(uid.slice(0,2)));assert.equal(await d.locator('[data-tab=new-order]').count(),0)
 const g=await login(all.email,'light',false);await g.locator('[data-contact-open]').first().waitFor();assert.equal(await g.locator('[data-contact-open="'+uid[2]+'"]').count(),1);await shot(g,'contact-all-desktop')
 const no=await login(blocked.email,'light',false);assert.equal(await no.locator('[data-tab=new-order]').count(),0);assert.equal(await no.evaluate(async()=> (await fetch('/api/custom-workspace/order-catalog?q=PRIVATE-STATS-SKU')).status),403)
 await custom.locator('[data-tab=new-order]').click();const create=custom.locator('#desk-create-form');await create.waitFor()
 await create.locator('[name=contact_q]').fill('Buyer UI A');await create.locator('[data-create-contact-search]').click();await create.locator('[data-create-contact="'+uid[0]+'"]').click()
 await create.locator('[name=title]').fill('Synthetic UI order private title');await create.locator('[name=due_date]').fill('2027-01-15');assert.equal(await create.locator('[data-local-due]').innerText(),'15.01.2027');await create.locator('[name=notes]').fill('Synthetic private notes')
 const line=create.locator('[data-create-line]').first();await line.locator('[name=catalog_q]').fill('PRIVATE-STATS-SKU');await line.locator('[data-catalog-search]').click();await line.locator('[data-variant="'+f.variant.id+'"]').click()
 await line.locator('[name=size]').selectOption('M');await line.locator('[name=count]').fill('2');await line.locator('[data-add-size]').click();await line.locator('[name=size]').nth(1).selectOption('L');await line.locator('[name=count]').nth(1).fill('3')
 await line.locator('[name=decoration]').fill('DTF');assert.equal(await create.locator('[data-create-total]').innerText(),'5');await shot(custom,'sales-create-form-mobile-dark')
 const protectedTables=['estimates','invoices','payments','inventory_documents','inventory_movements','production_demands','production_execution_plans','email_log']
 const counts=()=>Object.fromEntries(protectedTables.map(t=>[t,f.db.prepare('SELECT count(*) n FROM '+t).get().n]))
 const before=counts(),jobs=f.db.prepare('SELECT count(*) n FROM jobs').get().n
 const endpoint=f.server.base+'/api/custom-workspace/orders';let frozen=null,submits=0
 await custom.context().route(endpoint,async route=>{assert(appRequestAllowed(route.request().url(),f.server.base));if(route.request().method()!=='POST'){await route.fallback();return}submits++;frozen=route.request().postDataJSON();const response=await route.fetch({maxRedirects:0});assert.equal(response.status(),201);await route.fulfill({status:504,contentType:'application/json',body:'{}'})},{times:1})
 await create.locator('[type=submit]').click();await custom.locator('[data-create-retry]').waitFor()
 assert.equal(f.db.prepare('SELECT count(*) n FROM jobs').get().n,jobs+1)
 const stored=await custom.evaluate(()=>JSON.parse(sessionStorage.getItem('eskiz-custom-order-pending-v1')));assert.deepEqual(stored.body,frozen);assert.match(stored.scope,/^[A-Za-z0-9_-]{43}$/)
 await shot(custom,'sales-create-pending')
 custom.once('dialog',dialog=>dialog.accept());await custom.reload();await custom.locator('#custom-desk .desk-nav').waitFor()
 if(await custom.locator('[data-pending-open]').count())await custom.locator('[data-pending-open]').click();else await custom.locator('[data-tab=new-order]').click()
 await custom.locator('[data-create-retry]').waitFor();assert.equal(submits,1);assert.equal(f.db.prepare('SELECT count(*) n FROM jobs').get().n,jobs+1)
 let replayBody=null;await custom.context().route(endpoint,async route=>{assert(appRequestAllowed(route.request().url(),f.server.base));if(route.request().method()!=='POST'){await route.fallback();return}replayBody=route.request().postDataJSON();const response=await route.fetch({maxRedirects:0});assert.equal(response.status(),200);await route.fulfill({response})},{times:1})
 await custom.locator('[data-create-retry]').click();await custom.getByText('Позиция 1',{exact:true}).waitFor();assert.deepEqual(replayBody,frozen);assert.equal(f.db.prepare('SELECT count(*) n FROM jobs').get().n,jobs+1);assert.deepEqual(counts(),before);assert.equal(await custom.evaluate(()=>sessionStorage.getItem('eskiz-custom-order-pending-v1')),null)
 assert.equal(await custom.getByText(/Synthetic UI order private title|Synthetic private notes/).count(),0);await shot(custom,'sales-create-confirmed')
 // A later account in this same tab must never see a previous account's frozen body.
 await custom.evaluate(stored=>sessionStorage.setItem('eskiz-custom-order-pending-v1',JSON.stringify(stored)),stored)
 await custom.context().clearCookies();await custom.goto(f.server.base+'/login');await custom.locator('#f-email').fill(other.email);await custom.locator('#f-password').fill(password);await custom.locator('button[type=submit]').click();await custom.locator('#custom-desk .desk-nav').waitFor()
 assert.equal(await custom.evaluate(()=>sessionStorage.getItem('eskiz-custom-order-pending-v1')),null);assert.equal(await custom.locator('[data-pending-open],[data-create-retry]').count(),0)
 await custom.locator('[data-tab=new-order]').click();await custom.locator('#desk-create-form').waitFor();assert.equal(await custom.locator('[name=title]').inputValue(),'')
 assert(await custom.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2))
 for(const {iso,errors} of contexts){await iso.waitForIdle();assert.deepEqual(errors,[])}assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
 console.log('PASS grouped owner grants/prerequisites, exact contact responsibility, own/department/all reads, full mobile create, lost response + reload exact retry 200, no duplicate/side effects, account scope mismatch clears draft')
}finally{for(const {context,iso} of contexts){await iso.close();await context.close()}await browser.close();await f.close()}
