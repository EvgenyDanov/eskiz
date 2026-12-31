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
 const password='Synthetic-Scoped-Issue-59',req=async(method,path,body,cookie=f.owner,status=200)=>{const r=await fetch(f.server.base+path,{method,headers:{Cookie:cookie,'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});const raw=await r.text();assert.equal(r.status,status,method+' '+path+' '+raw.slice(0,200));return {data:JSON.parse(raw),headers:r.headers}}
 const owner=await make(f.owner,false,'ru','light');await owner.goto(f.server.base+'/#/team/roles');await owner.locator('[data-ca-role-new]').click()
 const editor=owner.locator('#ca-role-form');await editor.locator('[name=name]').fill('Выставление счетов UI');const permission=editor.locator('[data-capability="finance.invoices.issue"]');assert.deepEqual(await permission.locator('option').evaluateAll(x=>x.map(e=>e.value)),['','own']);await permission.selectOption('own');await editor.locator('[data-invoice-issue-prerequisite]:visible').waitFor()
 await editor.locator('[data-capability="sales.orders.read"]').selectOption('own');assert.equal(await editor.locator('[data-invoice-issue-prerequisite]:visible').count(),1)
 await editor.locator('[data-capability="sales.orders.create"]').selectOption('own');await editor.locator('[data-capability="sales.contacts.read"]').selectOption('all');assert.equal(await editor.locator('[data-invoice-issue-prerequisite]:visible').count(),0)
 await shot(owner,'invoice-issue-role');await editor.locator('[type=submit]').click();await owner.locator('[data-ca-role]').filter({hasText:'Выставление счетов UI'}).waitFor()
 const role=(await f.expect(200,'/custom-access')).roles.find(r=>r.name==='Выставление счетов UI'),email='invoice-issue-ui@example.test'
 const a=(await f.expect(201,'/custom-access/accounts',{name:'Сотрудник UI',email,password,role_id:role.id,department_codes:[]})).account
 const loginApi=await req('POST','/api/auth/login',{email,password},''),cookie=loginApi.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
 const buyer=(await req('POST','/api/contacts',{name:'Тестовый покупатель',notes:'SECRET_BUYER_NOTE',phone:'+12345678'})).data,contact_uid=f.db.prepare('SELECT contact_uid FROM sales_contact_identities WHERE contact_id=?').get(buyer.id).contact_uid
 f.db.prepare("INSERT INTO settings(key,value) VALUES('currency','RUB') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run()
 const create=async()=> (await req('POST','/api/custom-workspace/orders',{request_id:randomUUID(),contact_uid,title:'SECRET_ORDER',notes:'SECRET_NOTES',line_sizes:[{catalog_variant_id:f.variant.id,sku:'PRIVATE-STATS-SKU',sizes:{M:3},description:'Тестовая позиция А'},{catalog_variant_id:f.variant.id,sku:'PRIVATE-STATS-SKU',sizes:{L:2},description:'Тестовая позиция Б'}]},cookie,201)).data.order
 const order=await create(),other=await create(),invoiceCount=f.db.prepare('SELECT COUNT(*) n FROM invoices').get().n
 const tables=['estimates','payments','inventory_documents','inventory_movements','production_jobs','production_tasks','production_demands','spec_revisions','order_code_identities','sales_order_responsibility','custom_sales_order_creations','structured_job_create_receipts','email_log','messages']
 const take=()=>Object.fromEntries(tables.map(t=>[t,f.db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()])),before=take()
 const login=async(lang,theme,mobile)=>{const p=await make(null,mobile,lang,theme);await p.context().route(f.server.base+'/',async route=>{assert(appRequestAllowed(route.request().url(),f.server.base));const response=await route.fetch({maxRedirects:0});assert.equal(response.status(),302);assert.equal(response.headers().location,'/custom-workspace');await route.fulfill({response})});await p.goto(f.server.base+'/login');await p.locator('#f-email').fill(email);await p.locator('#f-password').fill(password);await p.locator('button[type=submit]').click();await p.locator('#custom-desk .desk-nav').waitFor();return p}
 const open=async(p,o)=>{await p.locator('[data-tab=orders]').click();await p.locator('[data-order-open="'+o.order_uid+'"]').click();await p.locator('[data-invoice-issue]').waitFor()}
 const fill=async p=>{const form=p.locator('[data-ii-form]');await form.waitFor();await form.locator('[data-ii-price="0"]').fill('125,00');await form.locator('[data-ii-price="1"]').fill('300.50');await form.locator('[name=mode]').selectOption('exclusive');await form.locator('[name=rate]').fill('22');await form.locator('[name=basis]').fill('Согласовано');await form.locator('button[type=submit]').click();await p.locator('[data-ii-confirm]').waitFor()}
 const ru=await login('ru','dark',true);await open(ru,order);assert.equal(await ru.locator('[data-tab=invoices]').count(),0);assert.equal(await ru.getByText(/SECRET_/).count(),0);await ru.getByText('Тестовый покупатель',{exact:false}).first().waitFor()
 await fill(ru);assert.equal((await ru.locator('[data-ii-total]').innerText()).replace(/[\u00a0\u202f]/g,' '),'1 190,72 RUB')
 assert.equal(f.db.prepare('SELECT COUNT(*) n FROM invoices').get().n,invoiceCount);assert.deepEqual(take(),before)
 const confirmation=ru.locator('[data-ii-confirm]');assert(await confirmation.locator('[data-ii-submit]').isDisabled());await confirmation.locator('[name=confirmed]').check();await shot(ru,'invoice-issue-review-mobile-dark')
 const endpoint=f.server.base+'/api/custom-workspace/orders/'+order.order_uid+'/invoice-issue'
 // A real committed issue with lost acknowledgement is recovered by the exact
 // same browser request without creating a second invoice.
 let lost=false,originalBody
 await ru.route(endpoint,async route=>{const body=route.request().postDataJSON();if(body?.action!=='issue')return route.continue()
  if(!lost){lost=true;originalBody=body;const response=await route.fetch();assert.equal(response.status(),201);await route.fulfill({status:503,contentType:'application/json',body:'{}'})}else{assert.deepEqual(body,originalBody);await route.continue()}
 })
 await confirmation.locator('[data-ii-submit]').click();await ru.getByText('Результат выставления не подтверждён. Не создавайте другой счёт; уточните результат.',{exact:true}).waitFor();await confirmation.locator('[data-ii-retry]').click()
 await ru.getByText(/Счёт выставлен · INV-/).waitFor();await shot(ru,'invoice-issue-success-mobile-dark');assert.equal(f.db.prepare('SELECT COUNT(*) n FROM invoices').get().n,invoiceCount+1);assert.deepEqual(take(),before)
 const en=await login('en','light',false);await en.locator('[data-tab=profile]').click();await en.locator('[data-preferences] [name=language]').selectOption('en');await en.locator('[data-preferences] [name=theme]').selectOption('light');await en.locator('[data-preferences] [type=submit]').click();await en.waitForFunction(()=>document.documentElement.lang==='en')
 await open(en,order);await en.getByRole('heading',{name:/Invoice issued · INV-/}).waitFor();await en.locator('[data-order-back]').click();await en.locator('[data-order-open="'+other.order_uid+'"]').click();await fill(en)
 await en.getByRole('heading',{name:'Review before issuing',exact:true}).waitFor();await shot(en,'invoice-issue-review-desktop-light')
 await req('PATCH','/api/custom-access/roles/'+role.id,{revision:role.revision,name:role.name,grants:role.grants.filter(g=>g.id!=='finance.invoices.issue')})
 await en.locator('[data-ii-confirm] [name=confirmed]').check();await en.locator('[data-ii-submit]').click();await en.getByText('Your access changed. Sign in again or contact your administrator.',{exact:true}).waitFor();assert.equal(f.db.prepare('SELECT COUNT(*) n FROM invoices').get().n,invoiceCount+1)
 for(const p of [owner,ru,en])assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2))
 for(const {iso,errors} of contexts){await iso.waitForIdle();assert.deepEqual(errors,[])}assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
 console.log('PASS role editor, scoped RU mobile invoice, two-stage preview, lost acknowledgement retry, EN desktop receipt/preview, revocation, protected tables unchanged')
}finally{for(const {context,iso} of contexts){await iso.close();await context.close()}await browser.close();await f.close()}
