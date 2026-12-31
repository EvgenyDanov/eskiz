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
 await f.expect(201,'/production/departments',{code:'SALES',name:'Продажи'})
 const owner=await make(f.owner,false,'ru','light');await owner.goto(f.server.base+'/#/team/roles');await owner.locator('[data-ca-role-new]').click()
 const editor=owner.locator('#ca-role-form');await editor.locator('[name=name]').fill('Создание контрагентов UI')
 const grant=editor.locator('[data-capability="sales.contacts.create"]');assert.deepEqual(await grant.locator('option').evaluateAll(x=>x.map(e=>e.value)),['','own'])
 await grant.selectOption('own');await editor.locator('[data-contact-create-prerequisite]:visible').waitFor();assert.equal(await owner.locator('[data-preview-cap="sales.contacts.create"]').count(),0)
 await editor.locator('[data-capability="sales.contacts.read"]').selectOption('department');assert.equal(await editor.locator('[data-contact-create-prerequisite]:visible').count(),1)
 await editor.locator('[data-capability="sales.contacts.read"]').selectOption('own');assert.equal(await editor.locator('[data-contact-create-prerequisite]:visible').count(),0);assert.equal(await owner.locator('[data-preview-cap="sales.contacts.create"]').count(),1)
 await editor.locator('[data-capability="sales.orders.read"]').selectOption('own');await editor.locator('[data-capability="sales.orders.create"]').selectOption('own')
 await shot(owner,'contact-create-role-owner');await editor.locator('[type=submit]').click();await owner.locator('[data-ca-role]').filter({hasText:'Создание контрагентов UI'}).waitFor()
 const role=(await f.expect(200,'/custom-access')).roles.find(r=>r.name==='Создание контрагентов UI'),password='Synthetic-Contact-Create-58'
 const account=async(name,role,department_codes=[])=>{const email=name+'@example.test';return {...(await f.expect(201,'/custom-access/accounts',{name,email,password,role_id:role.id,department_codes})).account,role,email}}
 const creator=await account('contact-creator-ui',role),other=await account('contact-other-ui',role)
 const allRole=(await f.expect(201,'/custom-access/roles',{name:'Создание при просмотре всех',grants:[{id:'sales.contacts.read',scope:'all'},{id:'sales.contacts.create',scope:'own'}]})).role,all=await account('contact-all-ui',allRole)
 const deptRole=(await f.expect(201,'/custom-access/roles',{name:'Контрагенты отдела',grants:[{id:'sales.contacts.read',scope:'department'},{id:'sales.contacts.create',scope:'own'}]})).role,dept=await account('contact-dept-ui',deptRole,['SALES'])
 const login=async(email,theme='dark',mobile=true)=>{const p=await make(null,mobile,'ru',theme);await p.context().route(f.server.base+'/',async route=>{assert(appRequestAllowed(route.request().url(),f.server.base));const response=await route.fetch({maxRedirects:0});assert.equal(response.status(),302);assert.equal(response.headers().location,'/custom-workspace');await route.fulfill({response})});await p.goto(f.server.base+'/login');await p.locator('#f-email').fill(email);await p.locator('#f-password').fill(password);await p.locator('button[type=submit]').click();await p.locator('#custom-desk .desk-nav').waitFor();return p}
 const custom=await login(creator.email);assert.deepEqual(new Set(await custom.locator('[data-tab]').evaluateAll(x=>x.map(e=>e.dataset.tab))),new Set(['orders','contacts','new-order','new-contact','profile']))
 await custom.locator('[data-tab=contacts]').click();await custom.locator('[data-new-contact]').click();const form=custom.locator('#desk-contact-create-form');await form.waitFor()
 assert.deepEqual(await form.locator('input').evaluateAll(x=>x.map(e=>e.name)),['name','company'])
 await form.locator('[name=name]').fill('<abc>');await form.locator('[type=submit]').click();await form.locator('[data-contact-create-error]:visible').waitFor()
 await form.locator('[name=name]').fill('Synthetic Contact A');await form.locator('[name=company]').fill('Synthetic Company A')
 const contacts=()=>f.db.prepare('SELECT count(*) n FROM contacts').get().n,jobs=()=>f.db.prepare('SELECT count(*) n FROM jobs').get().n
 const tables=['jobs','estimates','invoices','payments','inventory_documents','inventory_positions','inventory_movements','email_log','messages','campaigns','webhook_deliveries'].filter(t=>f.db.prepare("SELECT 1 FROM sqlite_master WHERE name=? AND type='table'").get(t))
 const snapshot=()=>Object.fromEntries(tables.map(t=>[t,f.db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()])),before=snapshot(),n=contacts(),j=jobs(),endpoint=f.server.base+'/api/custom-workspace/contacts'
 await shot(custom,'contact-create-mobile-dark')
 async function loseAck(){
  let frozen=null;await custom.context().route(endpoint,async route=>{assert(appRequestAllowed(route.request().url(),f.server.base));if(route.request().method()!=='POST'){await route.fallback();return}frozen=route.request().postDataJSON();const response=await route.fetch({maxRedirects:0});assert.equal(response.status(),201);await route.fulfill({status:504,contentType:'application/json',body:'{}'})},{times:1})
  await form.locator('[type=submit]').click();await custom.locator('[data-contact-create-retry]').waitFor();return frozen
 }
 async function replayAfterReload(frozen){
  const stored=await custom.evaluate(()=>JSON.parse(sessionStorage.getItem('eskiz-custom-contact-pending-v1')));assert.deepEqual(stored.body,frozen);assert.match(stored.scope,/^[A-Za-z0-9_-]{43}$/)
  custom.once('dialog',dialog=>dialog.accept());await custom.reload();await custom.locator('#custom-desk .desk-nav').waitFor()
  if(await custom.locator('[data-contact-pending-open]').count())await custom.locator('[data-contact-pending-open]').click();else await custom.locator('[data-tab=new-contact]').click()
  await custom.locator('[data-contact-create-retry]').waitFor();let replay=null
  await custom.context().route(endpoint,async route=>{assert(appRequestAllowed(route.request().url(),f.server.base));if(route.request().method()!=='POST'){await route.fallback();return}replay=route.request().postDataJSON();const response=await route.fetch({maxRedirects:0});assert.equal(response.status(),200);await route.fulfill({response})},{times:1})
  await custom.locator('[data-contact-create-retry]').click();return {stored,body:()=>replay}
 }
 const first=await loseAck();assert.equal(contacts(),n+1);await shot(custom,'contact-create-pending')
 const replay=await replayAfterReload(first);await custom.getByText('Synthetic Contact A',{exact:true}).waitFor();assert.deepEqual(replay.body(),first);assert.equal(contacts(),n+1);assert.deepEqual(snapshot(),before)
 await custom.locator('[data-contact-back]').click();await custom.locator('[data-contact-open]').waitFor();assert.equal(await custom.locator('[data-contact-open]').count(),1)
 // Begin an order before the contact is added; preserve entered fields and item sizes across the nested flow and even lost-response reload.
 await custom.locator('[data-tab=new-order]').click();const order=custom.locator('#desk-create-form');await order.locator('[name=title]').fill('Synthetic nested order')
 await order.locator('[name=due_date]').fill('2027-01-15');await order.locator('[name=notes]').fill('Synthetic nested draft notes')
 const line=order.locator('[data-create-line]').first();await line.locator('[name=catalog_q]').fill('PRIVATE-STATS-SKU');await line.locator('[data-catalog-search]').click();await line.locator('[data-variant="'+f.variant.id+'"]').click();await line.locator('[name=size]').selectOption('M');await line.locator('[name=count]').fill('4')
 await order.locator('[data-add-contact-order]').click();await form.locator('[name=name]').fill('Synthetic Contact B');await form.locator('[name=company]').fill('Synthetic Company B')
 await custom.getByText('После сохранения новый контрагент будет выбран в вашем черновике заказа.',{exact:true}).waitFor()
 const second=await loseAck();assert.equal(contacts(),n+2);const again=await replayAfterReload(second);assert.equal(again.stored.orderDraft.title,'Synthetic nested order')
 await order.waitFor();assert.deepEqual(again.body(),second);assert.equal(contacts(),n+2);assert.equal(await order.locator('[name=title]').inputValue(),'Synthetic nested order');assert.equal(await order.locator('[name=notes]').inputValue(),'Synthetic nested draft notes');assert.equal(await order.locator('[name=due_date]').inputValue(),'2027-01-15');assert.equal(await line.locator('[name=count]').inputValue(),'4');await order.getByText('Synthetic Contact B',{exact:true}).waitFor();await shot(custom,'contact-created-into-order')
 await order.locator('[type=submit]').click();await custom.getByRole('heading',{name:'Карточка заказа',exact:true}).waitFor();await custom.getByText('Позиция 1',{exact:true}).waitFor();assert.equal(jobs(),j+1);assert.equal(contacts(),n+2);assert.equal(await custom.evaluate(()=>sessionStorage.getItem('eskiz-custom-contact-pending-v1')),null)
 // Same marker remains for order creation after contact-create revoke. Its own pending namespace must survive; contact body and nested order draft must not.
 const state=await custom.evaluate(async()=> (await (await fetch('/api/auth/me')).json()).draft_scope)
 await custom.evaluate(({scope,body,orderDraft})=>{sessionStorage.setItem('eskiz-custom-contact-pending-v1',JSON.stringify({scope,body,returnToOrder:true,orderDraft}));sessionStorage.setItem('eskiz-custom-order-pending-v1',JSON.stringify({scope,body:{request_id:'synthetic-order-0001',contact_uid:'a'.repeat(32),line_sizes:[]}}))},{scope:state,body:second,orderDraft:again.stored.orderDraft})
 const revoked=await fetch(f.server.base+'/api/custom-access/roles/'+role.id,{method:'PATCH',headers:{Cookie:f.owner,'Content-Type':'application/json'},body:JSON.stringify({revision:role.revision,name:role.name,grants:role.grants.filter(g=>g.id!=='sales.contacts.create')})});assert.equal(revoked.status,200)
 await custom.context().clearCookies();await custom.goto(f.server.base+'/login');await custom.locator('#f-email').fill(creator.email);await custom.locator('#f-password').fill(password);await custom.locator('button[type=submit]').click();await custom.locator('#custom-desk .desk-nav').waitFor()
 const after=await custom.evaluate(async()=>({me:await (await fetch('/api/auth/me')).json(),contact:sessionStorage.getItem('eskiz-custom-contact-pending-v1'),order:sessionStorage.getItem('eskiz-custom-order-pending-v1')}))
 assert.equal(after.me.draft_scope,state);assert.equal(after.contact,null);assert(after.order);assert.equal(await custom.locator('[data-tab=new-contact],[data-contact-pending-open]').count(),0)
 const deny=await custom.evaluate(async()=> (await fetch('/api/custom-workspace/contacts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'Forbidden',request_id:'synthetic-forbidden-contact'})})).status);assert.equal(deny,403)
 const desktop=await login(all.email,'light',false);await desktop.locator('[data-tab=new-contact]').click();await desktop.locator('#desk-contact-create-form').waitFor();await shot(desktop,'contact-create-desktop-light');assert(await desktop.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2))
 const read=await login(dept.email,'light',false);assert.equal(await read.locator('[data-tab=new-contact]').count(),0);assert.equal(await read.locator('[data-new-contact]').count(),0);await shot(read,'contact-department-no-create')
 const foreign=await login(other.email,'light',false);assert.equal(await foreign.locator('[data-tab=new-contact]').count(),0)
 assert(await custom.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2))
 for(const {iso,errors} of contexts){await iso.waitForIdle();assert.deepEqual(errors,[])}assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
 console.log('PASS contact create prerequisite, minimal real form, lost ack/reload exact replay, own list, nested order draft preserved and new contact selected, order created, independent namespace revoke and denied department')
}finally{for(const {context,iso} of contexts){await iso.close();await context.close()}await browser.close();await f.close()}
