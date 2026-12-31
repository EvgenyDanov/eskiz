import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {randomUUID} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {isolateBrowser,appRequestAllowed} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE).href)
const f=await makeStatsFixture({ESKIZ_CUSTOM_ACCESS_PILOT:'1'}),browser=await chromium.launch({executablePath:process.env.PSC_CHROMIUM_PATH||undefined,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']})
const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},contexts=[]
const make=async(cookie,mobile,lang,theme)=>{const context=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,locale:lang==='ru'?'ru-RU':'en-GB',serviceWorkers:'block',colorScheme:theme});const iso=await isolateBrowser(context,f.server.base,evidence),page=await context.newPage(),errors=[];contexts.push({context,iso,errors});context.on('page',p=>p.on('pageerror',err=>errors.push(err.message)));page.on('pageerror',err=>errors.push(err.message));if(cookie)await context.addCookies([{name:'psc_session',value:cookie.match(/psc_session=([^;]+)/)[1],url:f.server.base,httpOnly:true,sameSite:'Lax'}]);await context.addInitScript(({lang,theme})=>{try{localStorage.setItem('eskiz-interface-language',lang);localStorage.setItem('psc-theme',theme)}catch{}},{lang,theme});return page}
const req=async(method,path,body,cookie=f.owner,status=200)=>{const r=await fetch(f.server.base+path,{method,headers:{Cookie:cookie,'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});const raw=await r.text();assert.equal(r.status,status,method+' '+path+' '+raw.slice(0,200));return {data:JSON.parse(raw),headers:r.headers}}
const loginApi=async(email,password)=>(await req('POST','/api/auth/login',{email,password},'')).headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
try{
 const owner=await make(f.owner,false,'ru','light');await owner.goto(f.server.base+'/#/team/roles');await owner.locator('[data-ca-role-new]').click()
 const editor=owner.locator('#ca-role-form');await editor.locator('[name=name]').fill('Документы UI');const permission=editor.locator('[data-capability="finance.primary_documents.prepare"]');assert.deepEqual(await permission.locator('option').evaluateAll(x=>x.map(e=>e.value)),['','own'])
 await permission.selectOption('own');await editor.locator('[data-primary-draft-prerequisite]:visible').waitFor()
 await editor.locator('[data-capability="sales.orders.read"]').selectOption('own');await editor.locator('[data-primary-draft-prerequisite]:visible').waitFor()
 await editor.locator('[data-capability="sales.contacts.read"]').selectOption('all');assert.equal(await editor.locator('[data-primary-draft-prerequisite]:visible').count(),0)
 await editor.locator('[type=submit]').click();await owner.locator('[data-ca-role]').filter({hasText:'Документы UI'}).waitFor()
 const role=(await f.expect(200,'/custom-access')).roles.find(r=>r.name==='Документы UI'),email='primary-ui@example.test',password='Synthetic-Primary-Draft-59'
 const a=(await f.expect(201,'/custom-access/accounts',{name:'Менеджер UI',email,password,role_id:role.id,department_codes:[]})).account
 const c=(await req('POST','/api/contacts',{name:'SECRET_BUYER',email:'private@example.test'})).data
 const d={type:'Юридическое лицо. Россия',legal_name:'ООО «Проверяемый покупатель»',legal_address:'Деловой адрес покупателя',inn:'1234567890',kpp:'123456789',bank_account:'SECRET_BUYER_BANK'}
 f.db.prepare('INSERT INTO contact_counterparty_details(contact_id,inn,kpp,details,imported_at) VALUES(?,?,?,?,?)').run(c.id,d.inn,d.kpp,JSON.stringify(d),new Date().toISOString())
 f.db.prepare("INSERT INTO settings(key,value) VALUES('currency','RUB') ON CONFLICT(key) DO UPDATE SET value='RUB'").run()
 const j=(await req('POST','/api/jobs',{contact_id:c.id,title:'SECRET_ORDER'})).data
 const lineCount=42; f.db.prepare('UPDATE jobs SET line_sizes=?,sizes=? WHERE id=?').run(JSON.stringify(Array.from({length:lineCount},(_,n)=>({description:'Тираж футболок, позиция '+(n+1),sizes:{M:3}}))),JSON.stringify({M:lineCount*3}),j.id)
 const uid=f.db.prepare('SELECT order_uid FROM sales_order_identities WHERE job_id=?').get(j.id).order_uid
 await req('PATCH','/api/custom-access/orders/'+uid+'/responsibility',{revision:0,member_id:a.id,department_code:null})
 const review=(await req('GET','/api/invoices/new/order/'+j.id)).data
 const i=(await req('POST','/api/invoices',{request_id:randomUUID(),job_id:j.id,contact_id:c.id,base:review.base,prices:Array(lineCount).fill(122),basis:'Тираж',due_date:'2027-01-19',tax_rate:22,tax_mode:'included',currency:'RUB',verified:true},f.owner,201)).data
 const seller=(await req('POST','/api/document-forms/sellers',{expected_version:0,value:{type:'entrepreneur',tax_label:'vat',name:'ИП Продавец',address:'Деловой адрес продавца',inn:'123456789012',bank:'SECRET_BANK',bik:'123456789',bank_account:'12345678901234567890',bank_corr:'09876543210987654321'}})).data
 await req('POST','/api/invoices/'+i.id+'/print-forms',{seller_id:seller.id,seller_version:1,template_id:'ru-invoice',template_version:2})
 const tables=['jobs','estimates','invoices','payments','inventory_documents','inventory_movements','production_jobs','production_tasks','production_demands','spec_revisions','order_code_identities','shipping_records','shipping_events','pickup_receipts','activities','email_log','messages']
 const take=()=>Object.fromEntries(tables.map(t=>[t,f.db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()])),before=take()
 const login=async(lang,theme,mobile)=>{const p=await make(null,mobile,lang,theme);await p.context().route(f.server.base+'/',async route=>{assert(appRequestAllowed(route.request().url(),f.server.base));const response=await route.fetch({maxRedirects:0});assert.equal(response.status(),302);assert.equal(response.headers().location,'/custom-workspace');await route.fulfill({response})});await p.goto(f.server.base+'/login');await p.locator('#f-email').fill(email);await p.locator('#f-password').fill(password);await p.locator('button[type=submit]').click();await p.locator('#custom-desk .desk-nav').waitFor();return p}
 const open=async p=>{await p.locator('[data-tab=orders]').click();await p.locator('[data-order-open="'+uid+'"]').click();await p.locator('[data-primary-form]').waitFor()}
 const custom=await login('ru','dark',true);await open(custom);const form=custom.locator('[data-primary-form]');assert.equal(await form.locator('option[value=act]').evaluate(e=>e.disabled),true)
 assert.equal(await custom.getByText(/SECRET_/).count(),0);assert(await custom.getByText('ООО «Проверяемый покупатель»',{exact:false}).count()>0)
 await form.locator('[name=kind]').selectOption('torg12');await form.locator('[name=confirmed]').check();await form.locator('[name=classification]').check();await form.locator('[type=submit]').click()
 await custom.getByText('Черновик сохранён. Документ не выставлен и не проведён.',{exact:true}).waitFor();assert.equal(f.db.prepare('SELECT count(*) n FROM primary_document_drafts').get().n,1)
 const popupPromise=custom.waitForEvent('popup');await custom.locator('[data-primary-open]').click();const popup=await popupPromise;await popup.waitForLoadState('domcontentloaded');assert.match(await popup.locator('main').innerText(),/ЧЕРНОВИК · НЕ ДЛЯ УЧЁТА/);assert.match(await popup.locator('table').innerText(),/Кол-во по счёту \(план\)/);assert.equal(await popup.getByText(/SECRET_/).count(),0);const pdf=await popup.pdf({preferCSSPageSize:true,printBackground:true});const extracted=spawnSync('pdftotext',['-layout','-','-'],{input:pdf,encoding:'utf8'});assert.equal(extracted.status,0,extracted.stderr);const pdfPages=extracted.stdout.split('\f').filter(p=>p.trim());assert(pdfPages.length>=2);for(const p of pdfPages){assert.match(p,/ЧЕРНОВИК/);assert.match(p,/НЕ ДЛЯ УЧЁТА/)}await popup.close()
 const legacy=await make(await loginApi('stats-manager@example.test',f.secrets[1]),false,'ru','light');await legacy.goto(f.server.base+'/#/work-order/job/'+j.id+'?tab=documents');const legacyPanel=legacy.locator('[data-legacy-primary-drafts]');await legacyPanel.locator('[data-primary-form]').waitFor();assert.equal(await legacyPanel.locator('[data-primary-open]').count(),1)
 await legacyPanel.locator('[name=kind]').selectOption('upd1');await legacyPanel.locator('[name=confirmed]').check();await legacyPanel.locator('[type=submit]').click();await legacyPanel.getByText('Черновик сохранён. Документ не выставлен и не проведён.',{exact:true}).waitFor();assert.equal(await legacyPanel.locator('[data-primary-open]').count(),2)
 const en=await login('en','light',false);await en.locator('[data-tab=profile]').click();await en.locator('[data-preferences] [name=language]').selectOption('en');await en.locator('[data-preferences] [name=theme]').selectOption('light');await en.locator('[data-preferences] [type=submit]').click();await en.waitForFunction(()=>document.documentElement.lang==='en');await open(en)
 const panel=en.locator('[data-primary-drafts]');await panel.getByRole('heading',{name:'Prepare dispatch documents',exact:true}).waitFor();assert.equal(await panel.locator('[data-primary-open]').count(),1);await panel.getByText('Electronic waybill (ETRN) is a future stage:',{exact:false}).waitFor()
 assert.deepEqual(take(),before)
 await req('PATCH','/api/custom-access/roles/'+role.id,{revision:role.revision,name:role.name,grants:role.grants.filter(g=>g.id!=='finance.primary_documents.prepare')})
 await en.locator('[data-order-refresh]').click();await en.getByText('Your access changed. Sign in again or contact your administrator.',{exact:true}).waitFor()
 for(const p of [owner,custom,en,legacy])assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2))
 for(const {iso,errors} of contexts){await iso.waitForIdle();assert.deepEqual(errors,[])}assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
 console.log('PASS actual role editor, restricted RU mobile draft, internal preview, legacy manager order documents and EN desk, scope revocation, protected tables unchanged')
}finally{for(const {context,iso} of contexts){await iso.close();await context.close()}await browser.close();await f.close()}
