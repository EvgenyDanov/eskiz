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
 const role=(await f.expect(201,'/custom-access/roles',{name:'Создатель заказа UI',grants:[{id:'sales.orders.read',scope:'own'},{id:'sales.orders.create',scope:'own'},{id:'sales.contacts.read',scope:'all'}]})).role
 const password='Synthetic-Order-Workflow-59',email='order-workflow-ui@example.test'
 await f.expect(201,'/custom-access/accounts',{name:'Создатель заказа',email,password,role_id:role.id,department_codes:[]})
 const buyer=(await f.expect(200,'/contacts',{name:'Synthetic customer'})),uid=f.db.prepare('SELECT contact_uid FROM sales_contact_identities WHERE contact_id=?').get(buyer.id).contact_uid
 const setAuto=async enabled=>{const r=await fetch(f.server.base+'/api/production/auto',{method:'PUT',headers:{Cookie:f.owner,'Content-Type':'application/json'},body:JSON.stringify({enabled})});assert.equal(r.status,200)}
 await setAuto(true)
 const custom=await make(null,true,'ru','dark')
 await custom.context().route(f.server.base+'/',async route=>{assert(appRequestAllowed(route.request().url(),f.server.base));const response=await route.fetch({maxRedirects:0});assert.equal(response.status(),302);assert.equal(response.headers().location,'/custom-workspace');await route.fulfill({response})})
 await custom.goto(f.server.base+'/login');await custom.locator('#f-email').fill(email);await custom.locator('#f-password').fill(password);await custom.locator('button[type=submit]').click();await custom.locator('#custom-desk .desk-nav').waitFor()
 await custom.locator('[data-tab=new-order]').click();const form=custom.locator('#desk-create-form')
 await form.locator('[name=contact_q]').fill('Synthetic customer');await form.locator('[data-create-contact-search]').click();await form.locator('[data-create-contact="'+uid+'"]').click()
 await form.locator('[name=title]').fill('Synthetic draft');await form.locator('[name=due_date]').fill('2027-01-15');await form.locator('[name=notes]').fill('Synthetic notes')
 const line=form.locator('[data-create-line]').first();await line.locator('[name=catalog_q]').fill('PRIVATE-STATS-SKU');await line.locator('[data-catalog-search]').click();await line.locator('[data-variant="'+f.variant.id+'"]').click()
 await line.locator('[name=size]').selectOption('M');await line.locator('[name=count]').fill('3');await line.locator('[name=decoration]').fill('DTF')
 const tables=['jobs','production_jobs','production_tasks','production_demands','custom_sales_order_creations','invoices','payments'],counts=()=>Object.fromEntries(tables.map(t=>[t,f.db.prepare('SELECT count(*) n FROM '+t).get().n]))
 const before=counts(),endpoint=f.server.base+'/api/custom-workspace/orders';let submits=0
 custom.on('request',req=>{if(req.url()===endpoint&&req.method()==='POST')submits++})
 const message='Для выбранной технологии включён автоматический запуск производства; черновик не создан. Обратитесь к администратору.'
 await form.locator('[type=submit]').click();await form.getByText(message,{exact:true}).waitFor();assert.deepEqual(counts(),before);assert.equal(submits,1);assert.equal(await custom.evaluate(()=>sessionStorage.getItem('eskiz-custom-order-pending-v1')),null)
 assert.equal(await form.locator('[name=title]').inputValue(),'Synthetic draft');assert.equal(await line.locator('[name=count]').inputValue(),'3');await shot(custom,'auto-workflow-conflict')
 // Simulate unavailable acknowledgement for a second rejected attempt, then reload
 // and explicitly check the same pending request. A proven refusal restores form.
 await custom.context().route(endpoint,async route=>{if(route.request().method()!=='POST'){await route.fallback();return}const r=await route.fetch({maxRedirects:0});assert.equal(r.status(),409);await route.fulfill({status:504,contentType:'application/json',body:'{}'})},{times:1})
 await form.locator('[type=submit]').click();await custom.locator('[data-create-retry]').waitFor();custom.once('dialog',d=>d.accept());await custom.reload();await custom.locator('#custom-desk .desk-nav').waitFor()
 if(await custom.locator('[data-pending-open]').count())await custom.locator('[data-pending-open]').click();else await custom.locator('[data-tab=new-order]').click()
 await custom.locator('[data-create-retry]').waitFor();assert.equal(submits,2);await custom.locator('[data-create-retry]').click();await form.getByText(message,{exact:true}).waitFor();assert.equal(submits,3);assert.deepEqual(counts(),before);assert.equal(await form.locator('[name=title]').inputValue(),'Synthetic draft');assert.equal(await form.locator('[name=notes]').inputValue(),'Synthetic notes');assert.equal(await line.locator('[name=count]').inputValue(),'3');await form.getByText('Synthetic customer',{exact:true}).waitFor()
 await setAuto(false);assert.equal(submits,3)
 await form.locator('[type=submit]').click();await custom.getByRole('heading',{name:'Карточка заказа',exact:true}).waitFor()
 assert.equal(submits,4);assert.deepEqual(counts(),{...before,jobs:before.jobs+1,custom_sales_order_creations:before.custom_sales_order_creations+1})
 assert.equal(await custom.evaluate(()=>sessionStorage.getItem('eskiz-custom-order-pending-v1')),null)
 for(const {iso,errors} of contexts){await iso.waitForIdle();assert.deepEqual(errors,[])}assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
 console.log('PASS actual conflict 409: editable form preserved, no auto retry, lost-ack exact retry after reload restores form, administrator disables auto then explicit submit creates only one draft')
}finally{for(const {context,iso} of contexts){await iso.close();await context.close()}await browser.close();await f.close()}
