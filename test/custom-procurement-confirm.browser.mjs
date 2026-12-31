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
   assert.ok([status].flat().includes(r.status),method+' '+path+' '+r.status+' '+raw.slice(0,200));return {status:r.status,data,headers:r.headers}
  }
  const login=async(email,password)=>(await req(200,'POST','/api/auth/login',{email,password},'')).headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
  const password='Synthetic-Procurement-Confirmation-59'
  const roleUser=async(name,grants,owner=f.owner)=>{
   const role=(await req(201,'POST','/api/custom-access/roles',{name,grants},owner)).data.role,email=name+'@example.test'
   const account=(await req(201,'POST','/api/custom-access/accounts',{name,email,password,role_id:role.id,department_codes:[]},owner)).data.account
   return {role,account,email,cookie:await login(email,password)}
  }
  const read={id:'procurement.requests.read',scope:'all'},confirm={id:'procurement.requests.confirm',scope:'all'},create={id:'procurement.requests.create',scope:'all'}
  const owner=await make(f.owner,false,'ru','light');await owner.goto(f.server.base+'/#/team/roles');await owner.locator('[data-ca-role-new]').click()
  const form=owner.locator('#ca-role-form');await form.locator('[name=name]').fill('Подтверждение закупки UI');await form.locator('[data-capability="procurement.requests.confirm"]').selectOption('all');await form.locator('[data-proc-confirm-prerequisite]:visible').waitFor();await form.locator('[data-capability="procurement.requests.read"]').selectOption('all');assert.equal(await form.locator('[data-proc-confirm-prerequisite]:visible').count(),0);await shot(owner,'procurement-confirm-role');await form.locator('[type=submit]').click();await owner.locator('[data-ca-role]').filter({hasText:'Подтверждение закупки UI'}).waitFor()
  const role=(await req(200,'GET','/api/custom-access')).data.roles.find(r=>r.name==='Подтверждение закупки UI'),email='proc-confirm-a@example.test'
  const a={role,email,account:(await req(201,'POST','/api/custom-access/accounts',{name:'Закупщик UI',email,password,role_id:role.id,department_codes:[]})).data.account,cookie:await login(email,password)},creator=await roleUser('proc-confirm-creator',[read,create]),viewer=await roleUser('proc-confirm-viewer',[read]),missing=await roleUser('proc-confirm-missing',[confirm])
  const base='/api/custom-workspace/procurement',legacy='/api/procurement/demands',orders='/api/procurement/orders/'
  const path=(d,p)=>base+'/demands/'+d.uid+'/orders/'+p.uid+'/confirm'
  const variant_id=f.kgVariant.id,w=(await req(201,'POST','/api/inventory/warehouses',{code:'PROC-CONF',name:'Склад закупки'})).data.warehouse
  const contact=async(name)=>(await req(200,'POST','/api/contacts',{name,email:'secret@example.test',notes:'SECRET_NOTE'})).data
  const supplierA=await contact('Поставщик A'),supplierB=await contact('Поставщик B'),client=await contact('SECRET_CLIENT')
  const job=(await req(200,'POST','/api/jobs',{contact_id:client.id,title:'SECRET_ORDER'})).data
  const d=(await req(201,'POST','/api/production-demands/job/'+job.id,{variant_id,quantity_minor:5000,source:'purchased',purpose:'SECRET_PURPOSE',request_id:randomUUID()})).data.demand
  const otherDemand=(await req(201,'POST','/api/production-demands/stock',{variant_id,quantity_minor:2000,source:'purchased',purpose:'Other demand',request_id:randomUUID()})).data.demand
  const choose=async(c)=>{
   const r=(await req(200,'GET','/api/procurement/suppliers?q='+encodeURIComponent(c.name))).data.rows.find(x=>x.contact_id===c.id)
   return {contact_id:r.contact_id,selection_sha256:r.selection_sha256,confirmed:true}
  }
  const draft=async(d,c,quantity_minor)=>(await req(201,'POST',legacy+'/'+d.uid,{request_id:randomUUID(),warehouse_id:w.id,quantity_minor,...(c?{supplier:await choose(c)}:{supplier_reference:'SECRET_LEGACY_ARBITRARY_REFERENCE'})})).data.order
  const p1=await draft(d,supplierA,1000),p2=await draft(d,supplierB,1000),p3=await draft(d,supplierB,1000),manual=await draft(d,null,500),other=await draft(otherDemand,supplierB,1000)
  // A real specification-linked draft is no longer confirmable when a new
  // canonical draft version makes its approved source stale.
  const specJob=(await req(201,'POST','/api/jobs/create/structured',{request_id:randomUUID(),contact_id:client.id,title:'SECRET_SPEC',line_sizes:[{catalog_variant_id:f.variant.id,sku:'PRIVATE-STATS-SKU',sizes:{M:3}}]})).data
  const specPath='/api/order-workspace/job/'+specJob.id+'/spec-revisions'
  const capture=async()=>{const p=(await req(200,'GET',specPath)).data;return (await req(200,'POST',specPath,{base_id:p.latest_id,source_hash:p.source_hash,request_id:randomUUID()})).data.revision}
  const v=await capture()
  await req(200,'POST',specPath+'/'+v.id+'/events',{action:'submit',expected_status:'draft',hash:v.hash,request_id:randomUUID()})
  await req(200,'POST',specPath+'/'+v.id+'/events',{action:'approve',expected_status:'submitted',hash:v.hash,request_id:randomUUID(),source:'email',client_name:'SECRET_CLIENT',client_at:new Date().toISOString(),evidence:'SECRET_APPROVAL'})
  const matPath=specPath+'/'+v.id+'/material-demands',mat=(await req(200,'GET',matPath)).data.positions[0]
  const held=(await req(200,'POST',matPath,{request_id:randomUUID(),spec_sha256:v.hash,position_index:mat.position_index,review_sha256:mat.review_sha256,source:'purchased',reason:'Synthetic',verified:true})).data.demand
  const heldOrder=await draft(held,supplierB,3);await req(200,'PUT','/api/jobs/'+specJob.id,{notes:'SECRET_LATER_SPEC'});await capture()
  const protectedTables=['inventory_positions','inventory_documents','inventory_movements','production_demands','production_demand_events','picking_tasks','production_tasks','production_execution_plans','jobs','estimates','invoices','payments','contacts','purchase_orders','po_lines','email_log','messages','webhook_deliveries','procurement_receipt_evidence','procurement_orders','procurement_counterparties']
  const changeTables=['procurement_events','procurement_custom_confirmation_proofs']
  const take=tables=>Object.fromEntries(tables.map(t=>[t,f.db.prepare('SELECT * FROM '+t).all()]))

  const browserLogin=async(email,theme='dark',mobile=true)=>{const p=await make(null,mobile,'ru',theme);await p.context().route(f.server.base+'/',async route=>{assert(appRequestAllowed(route.request().url(),f.server.base));const response=await route.fetch({maxRedirects:0});assert.equal(response.status(),302);assert.equal(response.headers().location,'/custom-workspace');await route.fulfill({response})});await p.goto(f.server.base+'/login');await p.locator('#f-email').fill(email);await p.locator('#f-password').fill(password);await p.locator('button[type=submit]').click();await p.locator('#custom-desk .desk-nav').waitFor();return p}
  const custom=await browserLogin(a.email);const open=async(p,row)=>{await p.locator('[data-tab=procurement]').click();await p.locator('[data-proc-open="'+row.uid+'"]').click();await p.locator('[data-proc-order-card]').first().waitFor()}
  const openConfirm=async(p,o)=>{await p.locator('[data-proc-confirm-open="'+o.uid+'"]').click();await p.locator('[data-proc-confirm-editor="'+o.uid+'"]').waitFor()}
  await open(custom,d);assert.equal(await custom.locator('[data-proc-create]').count(),0)
  await openConfirm(custom,manual);await custom.getByText('Поставщик не связан с актуальным проверенным контрагентом. Нужна проверка владельцем или уполномоченным менеджером.',{exact:true}).waitFor();assert.equal(await custom.locator('[data-proc-confirm-form]').count(),0);await custom.locator('[data-proc-confirm-cancel]').click()
  await req(200,'PUT','/api/contacts/'+supplierA.id,{name:'Изменённый поставщик A'})
  await openConfirm(custom,p1);await custom.getByText('Поставщик не связан с актуальным проверенным контрагентом. Нужна проверка владельцем или уполномоченным менеджером.',{exact:true}).waitFor();await custom.locator('[data-proc-confirm-cancel]').click()
  await open(custom,held);await openConfirm(custom,heldOrder);await custom.getByText('Подтверждение недоступно. Проверьте статус закупки и потребности у руководителя.',{exact:true}).waitFor();assert.equal(await custom.locator('[data-proc-confirm-form]').count(),0);await custom.locator('[data-proc-confirm-cancel]').click();await open(custom,d)
  await openConfirm(custom,p2);const draftForm=custom.locator('[data-proc-confirm-form]'),submit=draftForm.locator('[type=submit]');await draftForm.waitFor()
  assert.equal(await draftForm.locator('input').count(),2);assert(await submit.isDisabled());assert.match(await draftForm.innerText(),/Поставщик B[\s\S]*PRIVATE-STATS-KG[\s\S]*1 кг/)
  await draftForm.locator('[name=reference]').fill('SYNTHETIC-EXTERNAL-REF');assert(await submit.isDisabled());await draftForm.locator('[name=confirmed]').check();assert(await submit.isEnabled())
  await draftForm.locator('[data-proc-confirm-cancel]').click();await draftForm.locator('[data-proc-confirm-cancel-no]').click();assert.equal(await draftForm.locator('[name=reference]').inputValue(),'SYNTHETIC-EXTERNAL-REF')
  await req(201,'PUT','/api/inventory/warehouses/'+w.id,{revision:1,name:'Склад закупки 2'})
  const before=take(protectedTables),beforeEvents=take(changeTables)
  await submit.click();await custom.getByText('Данные изменились. Подтверждение не записано. Проверьте обновлённые условия и подтвердите факт заново.',{exact:true}).waitFor();await draftForm.waitFor();assert.equal(await draftForm.locator('[name=reference]').inputValue(),'SYNTHETIC-EXTERNAL-REF');assert(!(await draftForm.locator('[name=confirmed]').isChecked()));assert.deepEqual(take(changeTables),beforeEvents)
  await draftForm.locator('[name=confirmed]').check();await draftForm.scrollIntoViewIfNeeded();await shot(custom,'procurement-confirm-mobile-dark')
  let frozen=null,replay=null;const endpoint=f.server.base+path(d,p2)
  await custom.context().route(endpoint,async route=>{if(route.request().method()!=='POST'){await route.fallback();return}frozen=route.request().postDataJSON();const response=await route.fetch({maxRedirects:0});assert.equal(response.status(),201);await route.fulfill({status:504,contentType:'application/json',body:'{}'})},{times:1})
  await submit.click();await custom.locator('[data-proc-confirm-retry]').waitFor();assert.equal(frozen.quantity_minor,1000);assert.equal(f.db.prepare('SELECT count(*) n FROM procurement_custom_confirmation_proofs').get().n,1)
  await shot(custom,'procurement-confirm-pending-mobile-dark')
  custom.once('dialog',d=>d.accept());await custom.reload();await custom.locator('[data-proc-confirm-retry]').waitFor();assert.equal(f.db.prepare('SELECT count(*) n FROM procurement_custom_confirmation_proofs').get().n,1)
  await req(201,'POST',orders+p2.uid+'/cancel',{request_id:randomUUID(),revision:2,received_minor:0,reference:'SECRET_CANCELLATION',confirmed:true})
  await custom.context().route(endpoint,async route=>{if(route.request().method()!=='POST'){await route.fallback();return}replay=route.request().postDataJSON();const response=await route.fetch({maxRedirects:0});assert.equal(response.status(),200);await route.fulfill({response})},{times:1})
  await custom.locator('[data-proc-confirm-retry]').click();await custom.getByText('Факт размещения записан. Текущий статус: Отменена',{exact:true}).waitFor();assert.deepEqual(replay,frozen);assert.equal(f.db.prepare('SELECT count(*) n FROM procurement_custom_confirmation_proofs').get().n,1);assert.deepEqual(take(protectedTables),before);assert.equal(await custom.evaluate(()=>sessionStorage.getItem('eskiz-custom-procurement-confirm-pending-v1')),null);assert.equal(await custom.getByText(/SECRET|SYNTHETIC-EXTERNAL-REF/).count(),0)
  const readonly=await browserLogin(viewer.email,'light',false);await open(readonly,d);assert.equal(await readonly.locator('[data-proc-confirm-open]').count(),0)
  const createOnly=await browserLogin(creator.email,'light',false);await open(createOnly,d);assert.equal(await createOnly.locator('[data-proc-confirm-open]').count(),0);assert.equal(await createOnly.locator('[data-proc-create]').count(),1)
  const noRead=await browserLogin(missing.email,'light',false);assert.equal(await noRead.locator('[data-tab=procurement]').count(),0)
  const en=await browserLogin(a.email,'light',false);await en.locator('[data-tab=profile]').click();await en.locator('[data-preferences] [name=language]').selectOption('en');await en.locator('[data-preferences] [name=theme]').selectOption('light');await en.locator('[data-preferences] [type=submit]').click();await en.waitForFunction(()=>document.documentElement.lang==='en');await open(en,d);await openConfirm(en,p3);await en.locator('[data-proc-confirm-form]').waitFor();await en.getByText('External order number or identifier',{exact:true}).waitFor();await shot(en,'procurement-confirm-desktop-light')
  await req(200,'PATCH','/api/custom-access/roles/'+a.role.id,{revision:a.role.revision,name:a.role.name,grants:[read]});await en.locator('[data-proc-refresh]').click();await en.getByText('Your access changed. Sign in again or contact your administrator.',{exact:true}).waitFor()
  assert.deepEqual(take(protectedTables),before)
  for(const p of [custom,en,readonly,createOnly,noRead])assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2))
  for(const {iso,errors} of contexts){await iso.waitForIdle();assert.deepEqual(errors,[])}assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
  console.log('PASS actual confirmation permission, already placed attestation, blocked manual/changed supplier and held spec, stale warehouse, exact lost ack replay current cancelled status, no duplicate, readonly/create-only, RU/EN, revoke, no stock/finance changes')
}finally{for(const {context,iso} of contexts){await iso.close();await context.close()}await browser.close();await f.close()}
