import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {join} from 'node:path'
import {mkdirSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {attachProcessorReceipt} from './helpers/release-payment-fixture.mjs'
import {scopedInvoiceAmount} from '../public/custom-workspace/desk.js'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {isolateBrowser,appRequestAllowed} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE).href)
const f=await makeStatsFixture({ESKIZ_CUSTOM_ACCESS_PILOT:'1'}),browser=await chromium.launch({executablePath:process.env.PSC_CHROMIUM_PATH||undefined,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']})
const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},contexts=[],shots=process.env.PSC_COMPANY_ACCESS_SCREENSHOTS
if(shots)mkdirSync(shots,{recursive:true})
const make=async(cookie,mobile,lang,theme)=>{const context=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,locale:lang==='ru'?'ru-RU':'en-GB',serviceWorkers:'block',colorScheme:theme});const iso=await isolateBrowser(context,f.server.base,evidence),page=await context.newPage(),errors=[];contexts.push({context,iso,errors});page.on('pageerror',err=>errors.push(err.message));if(cookie)await context.addCookies([{name:'psc_session',value:cookie.match(/psc_session=([^;]+)/)[1],url:f.server.base,httpOnly:true,sameSite:'Lax'}]);await context.addInitScript(({lang,theme})=>{localStorage.setItem('eskiz-interface-language',lang);localStorage.setItem('psc-theme',theme)},{lang,theme});return page}
const shot=async(p,n)=>{if(shots)await p.screenshot({path:join(shots,n+'.png'),animations:'disabled'})}
try{
  const req=async(status,method,path,body,cookie=f.owner,headers={})=>{
   const r=await fetch(f.server.base+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie,...headers},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)})
   const raw=await r.text();let data;try{data=JSON.parse(raw)}catch{data=raw}
   assert.ok([status].flat().includes(r.status),method+' '+path+' '+r.status+' '+raw.slice(0,200));return {status:r.status,data,headers:r.headers}
  }
  const login=async(email,password)=>(await req(200,'POST','/api/auth/login',{email,password},'')).headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
  const password='Synthetic-Finance-Invoice-59'
  const roleUser=async(name,grants,owner=f.owner)=>{
   const role=(await req(201,'POST','/api/custom-access/roles',{name,grants},owner)).data.role,email=name+'@example.test'
   const account=(await req(201,'POST','/api/custom-access/accounts',{name,email,password,role_id:role.id,department_codes:[]},owner)).data.account
   return {role,account,email,cookie:await login(email,password)}
  }
  const grant={id:'finance.invoices.read',scope:'all'}
  const owner=await make(f.owner,false,'ru','light');await owner.goto(f.server.base+'/#/team/roles');await owner.locator('[data-ca-role-new]').click()
  const form=owner.locator('#ca-role-form');await form.locator('[name=name]').fill('Чтение счетов UI');const permission=form.locator('[data-capability="finance.invoices.read"]');assert.deepEqual(await permission.locator('option').evaluateAll(x=>x.map(e=>e.value)),['','all']);await permission.selectOption('all');await shot(owner,'finance-role');await form.locator('[type=submit]').click();await owner.locator('[data-ca-role]').filter({hasText:'Чтение счетов UI'}).waitFor()
  const role=(await req(200,'GET','/api/custom-access')).data.roles.find(r=>r.name==='Чтение счетов UI'),email='finance-reader@example.test'
  const reader={role,email,account:(await req(201,'POST','/api/custom-access/accounts',{name:'Бухгалтер UI',email,password,role_id:role.id,department_codes:[]})).data.account,cookie:await login(email,password)},other=await roleUser('finance-order-only',[{id:'sales.orders.read',scope:'all'}])
  const base='/api/custom-workspace/finance/invoices'
  const cfg=(await req(200,'GET','/api/settings')).data.settings,currency=cfg.currency
  const contact=(await req(200,'POST','/api/contacts',{name:'SECRET_CONTACT',email:'SECRET_EMAIL@example.test',phone:'+12345678',notes:'SECRET_NOTE'})).data
  const issue=async(extra={})=>(await req(201,'POST','/api/invoices',{request_id:randomUUID(),contact_id:contact.id,currency,tax_mode:'none',tax_rate:0,basis:'SECRET_BASIS',due_date:f.today,verified:true,items:[{description:'SECRET_ITEM_DESCRIPTION',qty:5,unit:'piece',unit_price:200}],...extra})).data
  const direct=await issue({tax_mode:'included',tax_rate:5}),manual=await issue(),processor=await issue(),mismatch=await issue(),reviewPending=await issue(),cacheMismatch=await issue(),unknownAttempt=await issue(),zero=await issue()
  await req(200,'POST','/api/invoices/'+manual.id+'/payments',{amount:200,method:'cash',note:'SECRET_MANUAL_NOTE'})
  const creditRef=(await req(200,'GET','/api/invoices/'+direct.id+'/credit-reference')).data.reference
  await req(200,'POST','/api/invoices/'+direct.id+'/credits',{reference:creditRef,subtotal:100,tax:5,reason:'SECRET_CREDIT_REASON'})
  await req(200,'POST','/api/invoices/'+direct.id+'/payment-review',{note:'Reviewed synthetic credit'})
  // Actual direct order issuance with durable source identity.
  const job=(await req(201,'POST','/api/jobs/create/structured',{request_id:randomUUID(),contact_id:contact.id,title:'SECRET_JOB',line_sizes:[{description:'SECRET_CUSTOM_LINE',sizes:{M:5}}]})).data
  const preview=(await req(200,'GET','/api/invoices/new/order/'+job.id)).data
  const jobInv=(await req(201,'POST','/api/invoices',{request_id:randomUUID(),contact_id:contact.id,job_id:job.id,base:preview.base,prices:[100],currency,tax_mode:'none',tax_rate:0,basis:'SECRET_ORDER_BASIS',due_date:f.today,verified:true})).data
  await req(200,'POST','/api/invoices/'+jobInv.id+'/void',{reason:'SECRET_VOID_REASON'})
  // Ordinary legacy conversion uses no frozen invoice currency, even when
  // its numeric amount happens to match a direct document.
  const est=(await req(200,'POST','/api/estimates',{contact_id:contact.id,items:[{description:'SECRET_LEGACY_LINE',qty:1,unit_price:100}]})).data
  const quote=(await req(200,'GET','/api/estimates/'+est.id)).data
  const converted=(await req(200,'POST','/api/estimates/'+est.id+'/convert',{commercial_revision:quote.commercial_revision})).data
  attachProcessorReceipt(f,{invoiceId:processor.id,estimate:null},{amount:1000,refund:200,currency})
  attachProcessorReceipt(f,{invoiceId:mismatch.id,estimate:null},{amount:1000,currency:currency==='RUB'?'USD':'RUB'})
  // A raw arbitrary legacy identifier is not surfaced or searchable.
  const badId=Number(f.db.prepare("INSERT INTO invoices(invoice_number,contact_id,status,amount_due) VALUES('SECRET_LEGACY_NUMBER',?,'unpaid',123)").run(contact.id).lastInsertRowid)
  // Current organization currency cannot relabel a frozen direct invoice.
  f.db.prepare("UPDATE settings SET value=? WHERE key='currency'").run(currency==='RUB'?'USD':'RUB')
  const protectedTables=['invoices','payments','invoice_credits','payment_attempts','payment_collections','payment_collection_receipts','payment_reversals','contacts','jobs','estimates','email_log','messages','activities','production_demands','inventory_positions','inventory_documents']
  const take=()=>Object.fromEntries(protectedTables.map(t=>[t,f.db.prepare('SELECT * FROM '+t).all()]))
  const before=take()

  assert.equal(scopedInvoiceAmount(null,'RUB',2),null);assert.equal(scopedInvoiceAmount(0,'RUB',2),'0,00 RUB');assert.equal(scopedInvoiceAmount(Number.MAX_SAFE_INTEGER,'USD',2,'en'),'90,071,992,547,409.91 USD')
  const browserLogin=async(email,theme='dark',mobile=true)=>{const p=await make(null,mobile,'ru',theme);await p.context().route(f.server.base+'/',async route=>{assert(appRequestAllowed(route.request().url(),f.server.base));const response=await route.fetch({maxRedirects:0});assert.equal(response.status(),302);assert.equal(response.headers().location,'/custom-workspace');await route.fulfill({response})});await p.goto(f.server.base+'/login');await p.locator('#f-email').fill(email);await p.locator('#f-password').fill(password);await p.locator('button[type=submit]').click();await p.locator('#custom-desk .desk-nav').waitFor();return p}
  const custom=await browserLogin(reader.email);assert.deepEqual(await custom.locator('[data-tab]').evaluateAll(x=>x.map(e=>e.dataset.tab)),['invoices','profile'])
  const open=async(p,row)=>{await p.locator('[data-tab=invoices]').click();await p.locator('[data-finance-open="'+row.id+'"]').click();await p.locator('[data-finance-back]').waitFor()}
  const field=(p,k)=>p.locator('[data-finance-field="'+k+'"] strong'),money=(v,lang='ru')=>scopedInvoiceAmount(v,currency,2,lang)
  await custom.locator('[data-finance-row="'+zero.id+'"]').waitFor();assert.equal(await custom.locator('[data-finance-row="'+badId+'"] [data-finance-open]').count(),0);assert.equal(await custom.getByText(/SECRET/).count(),0);await shot(custom,'finance-list-mobile-dark')
  await open(custom,zero);assert.equal(await field(custom,'paid_minor').innerText(),money(0));assert.equal(await field(custom,'outstanding_minor').innerText(),money(100000));await custom.getByText('Сверенный локальный реестр не содержит записанных платежей.',{exact:true}).first().waitFor()
  await open(custom,manual);assert.equal(await field(custom,'paid_minor').innerText(),'Не подтверждено');assert.equal(await field(custom,'outstanding_minor').innerText(),'Не подтверждено');await custom.getByText('В ручных платёжных записях не сохранена исходная валюта. Суммы оплаты и остатка не подтверждены.',{exact:true}).waitFor();await custom.getByText('Частично оплачен',{exact:true}).waitFor();await custom.getByText('Платёжные записи недоступны: реестр не подтверждён. Это не означает отсутствие платежей.',{exact:true}).waitFor();await shot(custom,'finance-manual-mobile-dark')
  await open(custom,{id:converted.invoice_id});assert.equal(await field(custom,'issued_total_minor').innerText(),'Не подтверждено');await custom.getByText('Исходная валюта старого счёта не сохранена. Суммы не подтверждены.',{exact:true}).waitFor()
  await open(custom,direct);assert.equal(await field(custom,'issued_total_minor').innerText(),money(100000));assert.equal(await field(custom,'credit_minor').innerText(),money(10500));assert.equal(await field(custom,'claim_minor').innerText(),money(89500));assert.equal(await field(custom,'outstanding_minor').innerText(),money(89500));assert.equal(await field(custom,'paid_minor').innerText(),money(0))
  await open(custom,jobInv);await custom.getByText('Историческая связь с заказом: '+job.job_number,{exact:false}).waitFor();assert.equal(await field(custom,'outstanding_minor').innerText(),'Не применяется (аннулирован)')
  await open(custom,processor);assert.equal(await field(custom,'paid_minor').innerText(),money(80000));assert.equal(await field(custom,'outstanding_minor').innerText(),money(20000));assert.equal(await custom.locator('[data-finance-payment]').count(),2);assert.match(await custom.locator('[data-finance-payment=processor_reversal_adjustment]').innerText(),/Корректировка сторно/);assert.match(await custom.locator('[data-finance-payment=processor_reversal_adjustment]').innerText(),/−/);await shot(custom,'finance-ledger-mobile-dark')
  await open(custom,mismatch);await custom.getByText('Валюта платёжной записи не совпадает с валютой счёта.',{exact:true}).waitFor();assert.equal(await field(custom,'paid_minor').innerText(),'Не подтверждено')
  await custom.locator('[data-finance-back]').click();const search=custom.locator('[data-finance-search]');await search.locator('[name=query]').fill(manual.invoice_number);await search.locator('[type=submit]').click();await custom.locator('[data-finance-row="'+manual.id+'"]').waitFor();assert.equal(await custom.locator('[data-finance-row]').count(),1)
  await search.locator('[name=query]').fill('SECRET_CONTACT');await search.locator('[type=submit]').click();await custom.locator('[data-finance-row]').first().waitFor({state:'detached'});assert.equal(await custom.locator('[data-finance-row]').count(),0)
  const en=await browserLogin(reader.email,'light',false);await en.locator('[data-tab=profile]').click();await en.locator('[data-preferences] [name=language]').selectOption('en');await en.locator('[data-preferences] [name=theme]').selectOption('light');await en.locator('[data-preferences] [type=submit]').click();await en.waitForFunction(()=>document.documentElement.lang==='en');await open(en,processor);assert.equal(await field(en,'paid_minor').innerText(),money(80000,'en'));await shot(en,'finance-ledger-desktop-light')
  const noFinance=await browserLogin(other.email,'light',false);assert.equal(await noFinance.locator('[data-tab=invoices]').count(),0)
  assert.deepEqual(take(),before)
  await req(200,'PATCH','/api/custom-access/roles/'+reader.role.id,{revision:reader.role.revision,name:reader.role.name,grants:[]});await en.locator('[data-finance-refresh]').click();await en.getByText('Your access changed. Sign in again or contact your administrator.',{exact:true}).waitFor();assert.deepEqual(take(),before)
  for(const p of [custom,en,noFinance])assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2))
  for(const {iso,errors} of contexts){await iso.waitForIdle();assert.deepEqual(errors,[])}assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
  console.log('PASS actual finance read permission, exact invoice number, legacy/manual unknown not zero, verified credit and zero, immutable currency, reconciled processor/reversal, historical void link, privacy, RU/EN, revoke, no writes')
}finally{for(const {context,iso} of contexts){await iso.close();await context.close()}await browser.close();await f.close()}
