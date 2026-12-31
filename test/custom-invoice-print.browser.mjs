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
const make=async(cookie,mobile,lang,theme)=>{const context=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,locale:lang==='ru'?'ru-RU':'en-GB',serviceWorkers:'block',colorScheme:theme});const iso=await isolateBrowser(context,f.server.base,evidence),page=await context.newPage(),errors=[];contexts.push({context,iso,errors});page.on('pageerror',err=>errors.push(err.message));if(cookie)await context.addCookies([{name:'psc_session',value:cookie.match(/psc_session=([^;]+)/)[1],url:f.server.base,httpOnly:true,sameSite:'Lax'}]);await context.addInitScript(({lang,theme})=>{try{localStorage.setItem('eskiz-interface-language',lang);localStorage.setItem('psc-theme',theme)}catch{}},{lang,theme});return page}
const shot=async(p,n)=>{if(shots)await p.screenshot({path:join(shots,n+'.png'),animations:'disabled'})}
try{
 const password='Synthetic-Scoped-Print-59',req=async(method,path,body,cookie=f.owner,status=200)=>{const r=await fetch(f.server.base+path,{method,headers:{Cookie:cookie,'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});const raw=await r.text();assert.equal(r.status,status,method+' '+path+' '+raw.slice(0,200));return {data:JSON.parse(raw),headers:r.headers}}
 const supplier=(await req('POST','/api/document-forms/sellers',{expected_version:0,value:{type:'company',tax_label:'vat',name:'ООО «Демонстрационная фабрика»',address:'Пример адрес продавца',inn:'1111111111',kpp:'111111111',bank:'Пример банка',bik:'111111111',bank_account:'11111111111111111111',bank_corr:'22222222222222222222'}})).data
 const owner=await make(f.owner,false,'ru','light');await owner.goto(f.server.base+'/#/team/roles');await owner.locator('[data-ca-role-new]').click()
 const editor=owner.locator('#ca-role-form');await editor.locator('[name=name]').fill('Печать счетов UI');const permission=editor.locator('[data-capability="finance.invoices.print"]');await permission.selectOption('own');await editor.locator('[data-invoice-print-prerequisite]:visible').waitFor()
 await editor.locator('[data-capability="sales.orders.read"]').selectOption('own');await editor.locator('[data-capability="sales.orders.create"]').selectOption('own');await editor.locator('[data-capability="sales.contacts.read"]').selectOption('all');await editor.locator('[data-capability="finance.invoices.issue"]').selectOption('own');await editor.locator('[data-capability="finance.primary_documents.prepare"]').selectOption('own');assert.equal(await editor.locator('[data-invoice-print-prerequisite]:visible').count(),0)
 await editor.locator('[type=submit]').click();await owner.locator('[data-ca-role]').filter({hasText:'Печать счетов UI'}).waitFor()
 const role=(await f.expect(200,'/custom-access')).roles.find(r=>r.name==='Печать счетов UI'),email='invoice-print-ui@example.test'
 const a=(await f.expect(201,'/custom-access/accounts',{name:'Сотрудник UI',email,password,role_id:role.id,department_codes:[]})).account
 const loginApi=await req('POST','/api/auth/login',{email,password},''),cookie=loginApi.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
 const buyer=(await req('POST','/api/contacts',{name:'Тестовый покупатель',notes:'SECRET_BUYER_NOTE',email:'private-buyer@example.test',phone:'+12345678'})).data,contact_uid=f.db.prepare('SELECT contact_uid FROM sales_contact_identities WHERE contact_id=?').get(buyer.id).contact_uid
 const legal={type:'Юридическое лицо. Россия',legal_name:'ООО «Деловой покупатель»',legal_address:'Деловой адрес покупателя',inn:'1234567890',kpp:'123456789',phone:'SECRET_BUYER_PHONE',bank_account:'SECRET_BUYER_BANK'}
 f.db.prepare('INSERT INTO contact_counterparty_details(contact_id,inn,kpp,details,imported_at) VALUES(?,?,?,?,?)').run(buyer.id,legal.inn,legal.kpp,JSON.stringify(legal),new Date().toISOString())
 f.db.prepare("INSERT INTO settings(key,value) VALUES('currency','RUB') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run()
 const invoiceCount=f.db.prepare('SELECT COUNT(*) n FROM invoices').get().n,formCount=f.db.prepare('SELECT COUNT(*) n FROM invoice_print_forms').get().n,orderCount=f.db.prepare('SELECT COUNT(*) n FROM jobs').get().n
 const tables=['estimates','payments','inventory_documents','inventory_movements','production_jobs','production_tasks','production_demands','spec_revisions','order_code_identities','sales_order_responsibility','custom_sales_order_creations','structured_job_create_receipts','email_log','messages','shipping_records','shipping_events','pickup_receipts']
 const take=()=>Object.fromEntries(tables.map(t=>[t,f.db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()]))
 const login=async(lang,theme,mobile)=>{const p=await make(null,mobile,lang,theme);await p.context().route(f.server.base+'/',async route=>{assert(appRequestAllowed(route.request().url(),f.server.base));const response=await route.fetch({maxRedirects:0});assert.equal(response.status(),302);assert.equal(response.headers().location,'/custom-workspace');await route.fulfill({response})});await p.goto(f.server.base+'/login');await p.locator('#f-email').fill(email);await p.locator('#f-password').fill(password);await p.locator('button[type=submit]').click();await p.locator('#custom-desk .desk-nav').waitFor();return p}
 await owner.locator('[data-ca-print-policy]').click();const policy=owner.locator('#ca-print-policy-form');await policy.waitFor();assert(!await policy.innerText().then(x=>x.includes('11111111111111111111')))
 await policy.locator('[name=seller]').selectOption(supplier.id+'|1');await policy.locator('[name=template]').selectOption('ru-invoice|2');assert(await policy.locator('[type=submit]').isDisabled());await policy.locator('[name=confirm]').check();await shot(owner,'invoice-print-policy');await policy.locator('[type=submit]').click();await policy.waitFor({state:'detached'})
 // The same restricted manager creates the custom order in the actual mobile
 // workspace, then issues, prints and prepares the draft without further approval.
 const ru=await login('ru','dark',true)
 await ru.locator('[data-tab=new-order]').click();const create=ru.locator('#desk-create-form');await create.waitFor()
 await create.locator('[name=contact_q]').fill('Тестовый покупатель');await create.locator('[data-create-contact-search]').click();await create.locator('[data-create-contact="'+contact_uid+'"]').click()
 await create.locator('[name=title]').fill('SECRET_ORDER');await create.locator('[name=due_date]').fill(f.today);await create.locator('[name=notes]').fill('SECRET_NOTES')
 const line=create.locator('[data-create-line]').first();await line.locator('[name=catalog_q]').fill('PRIVATE-STATS-SKU');await line.locator('[data-catalog-search]').click();await line.locator('[data-variant="'+f.variant.id+'"]').click()
 await line.locator('[name=description]').fill('Тестовая позиция А');await line.locator('[name=size]').selectOption('M');await line.locator('[name=count]').fill('3')
 await create.locator('[type=submit]').click();await ru.locator('[data-invoice-print]').waitFor()
 assert.equal(f.db.prepare('SELECT count(*) n FROM jobs').get().n,orderCount+1)
 const order=f.db.prepare("SELECT i.order_uid FROM sales_order_identities i JOIN jobs j ON j.id=i.job_id WHERE j.title='SECRET_ORDER'").get();assert(order?.order_uid)
 const before=take(),print=ru.locator('[data-invoice-print]')
 await print.getByText('Нет доступного неоплаченного счёта с подтверждёнными исходными данными и неизменившимися реквизитами. Уточните у руководителя.',{exact:true}).waitFor()
 const open=async p=>{await p.locator('[data-tab=orders]').click();await p.locator('[data-order-open="'+order.order_uid+'"]').click();await p.locator('[data-invoice-print]').waitFor()}
 const issue=ru.locator('[data-ii-form]');await issue.locator('[data-ii-price="0"]').fill('42');await issue.locator('[name=mode]').selectOption('none');await issue.locator('button[type=submit]').click();const review=ru.locator('[data-ii-confirm]');await review.locator('[name=confirmed]').check();await review.locator('[data-ii-submit]').click()
 await ru.getByText(/Счёт выставлен · INV-/).waitFor();await print.locator('[data-ip-form]').waitFor();assert.equal(await ru.locator('[data-tab=invoices]').count(),0)
 assert(!((await print.innerText()).includes('11111111111111111111')));assert(!((await print.innerText()).includes('private-buyer@example.test')))
 await print.getByText('ООО «Демонстрационная фабрика»',{exact:false}).waitFor();await print.getByText('Будет на печатной форме',{exact:true}).waitFor()
 const form=print.locator('[data-ip-form]');assert(await form.locator('[type=submit]').isDisabled());await form.locator('[name=confirmed]').check();await shot(ru,'invoice-print-mobile-dark');await form.locator('[type=submit]').click()
 const link=print.locator('[data-ip-open]');await link.waitFor();const href=await link.getAttribute('href')
 const [doc]=await Promise.all([ru.context().waitForEvent('page'),link.click()]);await doc.waitForLoadState('domcontentloaded');await doc.locator('[data-invoice-layout=modern]').waitFor();await doc.locator('[data-invoice-payment-qr]').waitFor()
 assert.match(await doc.locator('body').innerText(),/11111111111111111111/);assert(!((await doc.locator('body').innerText()).includes('private-buyer@example.test')));assert(!((await doc.locator('body').innerText()).includes('+12345678')))
 await doc.evaluate(()=>{window.print=()=>{window.__printed=true}});await doc.locator('[data-invoice-print]').click();await doc.waitForFunction(()=>window.__printed===true);await shot(doc,'invoice-print-live-modern')
 // Chromium generates an actual browser-print PDF, not an asserted API format.
 const pdf=await doc.pdf({format:'A4',printBackground:true});assert.equal(pdf.subarray(0,5).toString(),'%PDF-');assert(pdf.length>10000);await doc.close()
 const primary=ru.locator('[data-primary-drafts]');await primary.locator('[data-primary-form]').waitFor()
 assert(!((await primary.innerText()).includes('11111111111111111111')))
 assert(!((await primary.innerText()).includes('SECRET_BUYER_PHONE')))
 const primaryForm=primary.locator('[data-primary-form]');await primaryForm.locator('[name=kind]').selectOption('upd1');await primaryForm.locator('[name=confirmed]').check();await primaryForm.locator('[type=submit]').click()
 await primary.getByText('Черновик сохранён. Документ не выставлен и не проведён.',{exact:true}).waitFor();const primaryHref=await primary.locator('[data-primary-open]').getAttribute('href')
 const [worksheet]=await Promise.all([ru.context().waitForEvent('page'),primary.locator('[data-primary-open]').click()]);await worksheet.waitForLoadState('domcontentloaded')
 assert.match(await worksheet.locator('main').innerText(),/ЧЕРНОВИК · НЕ ДЛЯ УЧЁТА/);assert(!((await worksheet.locator('main').innerText()).includes('11111111111111111111')));assert(!((await worksheet.locator('main').innerText()).includes('SECRET_BUYER_BANK')));await worksheet.close()
 assert.equal(f.db.prepare('SELECT count(*) n FROM primary_document_drafts').get().n,1)
 assert.equal(f.db.prepare('SELECT COUNT(*) n FROM invoice_print_forms').get().n,formCount+1);assert.equal(f.db.prepare('SELECT COUNT(*) n FROM invoices').get().n,invoiceCount+1);assert.deepEqual(take(),before)
 const en=await login('en','light',false);await en.locator('[data-tab=profile]').click();await en.locator('[data-preferences] [name=language]').selectOption('en');await en.locator('[data-preferences] [name=theme]').selectOption('light');await en.locator('[data-preferences] [type=submit]').click();await en.waitForFunction(()=>document.documentElement.lang==='en')
 await open(en);await en.getByRole('heading',{name:'Printable invoice',exact:true}).waitFor();assert.equal(await en.locator('[data-ip-open]').getAttribute('href'),href);await shot(en,'invoice-print-desktop-light')
 await owner.locator('[data-ca-print-policy]').click();await owner.locator('[data-print-policy-revoke]').click();await owner.locator('#ca-print-policy-form').waitFor({state:'detached'})
 await en.locator('[data-ip-refresh]').click();await en.getByText('The owner has not approved the current seller profile and template for this role.',{exact:true}).waitFor()
 const blocked=await en.context().request.get(f.server.base+href);assert.equal(blocked.status(),409);assert(!((await blocked.text()).includes('11111111111111111111')))
 await en.locator('[data-primary-refresh]').click();await en.locator('[data-primary-open]').waitFor()
 assert.equal(await en.locator('[data-primary-open]').getAttribute('href'),primaryHref)

 for(const p of [owner,ru,en])assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2))
 for(const {iso,errors} of contexts){await iso.waitForIdle();assert.deepEqual(errors,[])}assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
 console.log('PASS actual owner policy UI, restricted mobile order creation, invoice issue, canonical print with QR, browser PDF, automatic draft refresh and primary document preparation, EN and owner print revoke without bank leak, protected tables unchanged')
}finally{for(const {context,iso} of contexts){await iso.close();await context.close()}await browser.close();await f.close()}
