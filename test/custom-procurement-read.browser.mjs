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
  const req=async(status,method,path,body,cookie=f.owner,headers={})=>{
   const r=await fetch(f.server.base+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie,...headers},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)})
   const raw=await r.text();let data;try{data=JSON.parse(raw)}catch{data=raw}
   assert.equal(r.status,status,method+' '+path+' '+r.status+' '+raw.slice(0,200));return {data,headers:r.headers}
  }
  const login=async(email,password)=>(await req(200,'POST','/api/auth/login',{email,password},'')).headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
  const password='Synthetic-Procurement-Read-59'
  const roleUser=async(name,grants,owner=f.owner)=>{
   const role=(await req(201,'POST','/api/custom-access/roles',{name,grants},owner)).data.role,email=name+'@example.test'
   const account=(await req(201,'POST','/api/custom-access/accounts',{name,email,password,role_id:role.id,department_codes:[]},owner)).data.account
   return {role,account,email,cookie:await login(email,password)}
  }
  const grant={id:'procurement.requests.read',scope:'all'}
  const owner=await make(f.owner,false,'ru','light');await owner.goto(f.server.base+'/#/team/roles');await owner.locator('[data-ca-role-new]').click()
  const form=owner.locator('#ca-role-form');await form.locator('[name=name]').fill('Закупщик UI');const permission=form.locator('[data-capability="procurement.requests.read"]');assert.deepEqual(await permission.locator('option').evaluateAll(x=>x.map(e=>e.value)),['','all']);await permission.selectOption('all');await shot(owner,'procurement-role');await form.locator('[type=submit]').click();await owner.locator('[data-ca-role]').filter({hasText:'Закупщик UI'}).waitFor()
  const role=(await req(200,'GET','/api/custom-access')).data.roles.find(r=>r.name==='Закупщик UI'),email='proc-reader@example.test'
  const reader={role,email,account:(await req(201,'POST','/api/custom-access/accounts',{name:'Закупщик UI',email,password,role_id:role.id,department_codes:[]})).data.account,cookie:await login(email,password)},other=await roleUser('no-proc-reader',[{id:'warehouse.cells.read',scope:'all'}])
  const base='/api/custom-workspace/procurement/demands',legacy='/api/procurement/demands',orders='/api/procurement/orders/'
  const variant_id=f.kgVariant.id,warehouse=(await req(201,'POST','/api/inventory/warehouses',{code:'PROC-SCOPE',name:'Склад закупки'})).data.warehouse
  const buyer=(await req(200,'POST','/api/contacts',{name:'SECRET_CLIENT_NAME',email:'SECRET_CLIENT@example.test'})).data
  const job=(await req(200,'POST','/api/jobs',{contact_id:buyer.id,title:'SECRET_ORDER_TITLE',notes:'SECRET_ORDER_NOTES'})).data
  const demandInput={variant_id,quantity_minor:5000,source:'purchased',purpose:'SECRET_PURPOSE'}
  const demand=(await req(201,'POST','/api/production-demands/job/'+job.id,{...demandInput,request_id:randomUUID()})).data.demand
  const stock=(await req(201,'POST','/api/production-demands/stock',{...demandInput,quantity_minor:1000,request_id:randomUUID()})).data.demand
  const unrelated=(await req(201,'POST','/api/production-demands/job/'+job.id,{...demandInput,source:'manufactured',request_id:randomUUID()})).data.demand
  const supplier=(await req(200,'POST','/api/contacts',{name:'Поставщик А',company:'SECRET_COMPANY',email:'SECRET_SUPPLIER@example.test',phone:'+12345678',notes:'SECRET_SUPPLIER_NOTE'})).data
  const candidate=(await req(200,'GET','/api/procurement/suppliers?q='+encodeURIComponent('Поставщик А'))).data.rows.find(r=>r.contact_id===supplier.id)
  assert(candidate)
  const create={request_id:randomUUID(),warehouse_id:warehouse.id,quantity_minor:3000,supplier:{contact_id:candidate.contact_id,selection_sha256:candidate.selection_sha256,confirmed:true}}
  const p1=(await req(201,'POST',legacy+'/'+demand.uid,create)).data.order
  const p2=(await req(201,'POST',legacy+'/'+demand.uid,{request_id:randomUUID(),warehouse_id:warehouse.id,quantity_minor:2000,supplier_reference:'SECRET_LEGACY_SUPPLIER_REFERENCE'})).data.order
  const stockP=(await req(201,'POST',legacy+'/'+stock.uid,{request_id:randomUUID(),warehouse_id:warehouse.id,quantity_minor:1000,supplier_reference:'SECRET_OTHER_REFERENCE'})).data.order
  const confirm={request_id:randomUUID(),revision:1,reference:'SECRET_CONFIRMATION',confirmed:true}
  await req(201,'POST',orders+p1.uid+'/confirm',confirm)
  await req(201,'POST','/api/inventory/documents',{kind:'opening',reason:'SECRET_OPENING',request_id:randomUUID(),lines:[{warehouse_id:warehouse.id,variant_id,quantity_minor:1000,revision:0}]})
  const receive=(revision,quantity_minor,position_revision)=>({request_id:randomUUID(),revision,quantity_minor,position_revision,reference:'SECRET_RECEIPT_REFERENCE',confirmed:true})
  const r1=(await req(201,'POST',orders+p1.uid+'/receive',receive(2,1000,1))).data
  const r2=(await req(201,'POST',orders+p1.uid+'/receive',receive(3,2000,2))).data
  const event=r1.order.history.find(e=>e.inventory_document_id===r1.inventory_document_id)
  await req(201,'POST',orders+p1.uid+'/receipts/'+event.id+'/evidence',{action:'record',expected_revision:0,request_id:randomUUID(),document_reference:'SECRET_INVOICE_REFERENCE',document_date:new Date().toISOString().slice(0,10),currency:'RUB',amount_minor:987654,reason:'SECRET_EXPENSE_NOTE',verified:true})
  await req(201,'POST','/api/inventory/documents/'+r2.inventory_document_id+'/reverse',{request_id:randomUUID(),reason:'SECRET_REVERSE_NOTE',lines:[{warehouse_id:warehouse.id,variant_id,revision:3}]})
  // An actual canonical specification-linked purchase becomes held after a
  // new immutable version; the linked order is retained in the directory.
  const specJob=(await req(201,'POST','/api/jobs/create/structured',{request_id:randomUUID(),contact_id:buyer.id,title:'SECRET_SPEC_JOB',line_sizes:[{catalog_variant_id:f.variant.id,sku:'PRIVATE-STATS-SKU',sizes:{M:3}}]})).data
  const specPath='/api/order-workspace/job/'+specJob.id+'/spec-revisions'
  const capture=async()=>{const p=(await req(200,'GET',specPath)).data;return (await req(200,'POST',specPath,{base_id:p.latest_id,source_hash:p.source_hash,request_id:randomUUID()})).data.revision}
  const v=await capture()
  await req(200,'POST',specPath+'/'+v.id+'/events',{action:'submit',expected_status:'draft',hash:v.hash,request_id:randomUUID()})
  await req(200,'POST',specPath+'/'+v.id+'/events',{action:'approve',expected_status:'submitted',hash:v.hash,request_id:randomUUID(),source:'email',client_name:'SECRET_CLIENT_NAME',client_at:new Date().toISOString(),evidence:'SECRET_APPROVAL'})
  const matPath=specPath+'/'+v.id+'/material-demands',mat=(await req(200,'GET',matPath)).data.positions[0]
  assert(mat.eligible)
  const held=(await req(200,'POST',matPath,{request_id:randomUUID(),spec_sha256:v.hash,position_index:mat.position_index,review_sha256:mat.review_sha256,source:'purchased',reason:'SECRET_SPEC_DEMAND',verified:true})).data.demand
  await req(201,'POST',legacy+'/'+held.uid,{warehouse_id:warehouse.id,quantity_minor:3,supplier_reference:'SECRET_HELD_SUPPLIER',request_id:randomUUID()})
  assert.equal((await req(200,'GET',base+'/'+held.uid,undefined,reader.cookie)).data.demand.source_held,false)
  await req(200,'PUT','/api/jobs/'+specJob.id,{notes:'SECRET_CHANGED_SPEC'});await capture()
  const protectedTables=['inventory_positions','inventory_documents','inventory_movements','procurement_orders','procurement_events','procurement_receipt_evidence','procurement_counterparties','production_demands','production_demand_events','jobs','invoices','estimates','payments','purchase_orders','po_lines','contacts']
  const take=()=>Object.fromEntries(protectedTables.map(t=>[t,f.db.prepare('SELECT * FROM '+t).all()]))
  const before=take()

  const browserLogin=async(email,theme='dark',mobile=true)=>{const p=await make(null,mobile,'ru',theme);await p.context().route(f.server.base+'/',async route=>{assert(appRequestAllowed(route.request().url(),f.server.base));const response=await route.fetch({maxRedirects:0});assert.equal(response.status(),302);assert.equal(response.headers().location,'/custom-workspace');await route.fulfill({response})});await p.goto(f.server.base+'/login');await p.locator('#f-email').fill(email);await p.locator('#f-password').fill(password);await p.locator('button[type=submit]').click();await p.locator('#custom-desk .desk-nav').waitFor();return p}
  const custom=await browserLogin(reader.email);assert.deepEqual(await custom.locator('[data-tab]').evaluateAll(x=>x.map(e=>e.dataset.tab)),['procurement','profile'])
  const writes=[];custom.on('request',r=>{if(r.url().includes('/procurement/')&&r.method()!=='GET')writes.push(r.method())})
  await custom.locator('[data-proc-row="'+demand.uid+'"]').waitFor();assert.equal(await custom.locator('[data-proc-row="'+unrelated.uid+'"]').count(),0)
  assert.equal(await custom.getByText(/SECRET/).count(),0);await shot(custom,'procurement-list-mobile-dark')
  const search=custom.locator('[data-proc-search]');await search.locator('[name=query]').fill('PRIVATE-STATS-KG');await search.locator('[type=submit]').click();await custom.locator('[data-proc-row="'+demand.uid+'"]').waitFor();await custom.locator('[data-proc-row="'+held.uid+'"]').waitFor({state:'detached'});assert.equal(await custom.locator('[data-proc-row]').count(),2)
  await custom.locator('[data-proc-open="'+demand.uid+'"]').click();const order=custom.locator('[data-proc-order-card="'+p1.uid+'"]');await order.waitFor()
  assert.match(await order.innerText(),/Поставщик А[\s\S]*Частично поступило[\s\S]*1 кг[\s\S]*2 кг/);assert.equal(await custom.getByText(/SECRET|987654/).count(),0)
  await order.scrollIntoViewIfNeeded();await shot(custom,'procurement-detail-mobile-dark')
  await custom.locator('[data-proc-receipts="'+p1.uid+'"]').click();await custom.locator('[data-proc-receipt-status="reversed"]').waitFor();assert.match(await custom.locator('[data-proc-receipt-status="reversed"]').innerText(),/Сторнировано[\s\S]*2 кг/);assert.match(await custom.locator('[data-proc-receipt-status="received"]').innerText(),/Поступление[\s\S]*1 кг/);await shot(custom,'procurement-receipts-mobile-dark')
  await custom.locator('[data-proc-back]').click();await custom.locator('[data-proc-order-card]').first().waitFor();await custom.locator('[data-proc-back]').click();await custom.locator('[data-proc-search] [name=query]').fill('');await custom.locator('[data-proc-search] [type=submit]').click();await custom.locator('[data-proc-open="'+held.uid+'"]').click();await custom.getByText('Потребность приостановлена: исходная версия ТЗ изменилась или недоступна.',{exact:true}).waitFor();assert.equal(await custom.locator('[data-proc-order-card]').count(),1)
  assert.deepEqual(take(),before);assert.deepEqual(writes,[])
  const en=await browserLogin(reader.email,'light',false);await en.locator('[data-tab=profile]').click();await en.locator('[data-preferences] [name=language]').selectOption('en');await en.locator('[data-preferences] [name=theme]').selectOption('light');await en.locator('[data-preferences] [type=submit]').click();await en.waitForFunction(()=>document.documentElement.lang==='en');await en.locator('[data-tab=procurement]').click();await en.locator('[data-proc-open="'+demand.uid+'"]').click();await en.getByText('Supplier (saved name): Поставщик А',{exact:true}).waitFor();await shot(en,'procurement-detail-desktop-light')
  const noAccess=await browserLogin(other.email,'light',false);assert.equal(await noAccess.locator('[data-tab=procurement]').count(),0)
  await req(200,'PATCH','/api/custom-access/roles/'+reader.role.id,{revision:reader.role.revision,name:reader.role.name,grants:[]});await en.locator('[data-proc-refresh]').click();await en.getByText('Your access changed. Sign in again or contact your administrator.',{exact:true}).waitFor()
  for(const p of [custom,en,noAccess])assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2))
  for(const {iso,errors} of contexts){await iso.waitForIdle();assert.deepEqual(errors,[])}assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
  console.log('PASS actual procurement owner grant, all-only, canonical needs and exact receipts, net partial and reversal, spec hold, no legacy or writes, RU/EN, revoke')
}finally{for(const {context,iso} of contexts){await iso.close();await context.close()}await browser.close();await f.close()}
