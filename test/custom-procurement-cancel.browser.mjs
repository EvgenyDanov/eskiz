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
  const password='Synthetic-Procurement-Cancellation-59'
  const roleUser=async(name,grants,owner=f.owner)=>{
   const role=(await req(201,'POST','/api/custom-access/roles',{name,grants},owner)).data.role,email=name+'@example.test'
   const account=(await req(201,'POST','/api/custom-access/accounts',{name,email,password,role_id:role.id,department_codes:[]},owner)).data.account
   return {role,account,email,cookie:await login(email,password)}
  }
  const read={id:'procurement.requests.read',scope:'all'},cancel={id:'procurement.requests.cancel',scope:'all'},receive={id:'procurement.requests.receive',scope:'all'}
  const owner=await make(f.owner,false,'ru','light');await owner.goto(f.server.base+'/#/team/roles');await owner.locator('[data-ca-role-new]').click()
  const roleForm=owner.locator('#ca-role-form');await roleForm.locator('[name=name]').fill('Отмена закупок UI');await roleForm.locator('[data-capability="procurement.requests.cancel"]').selectOption('all');await roleForm.locator('[data-proc-cancel-prerequisite]:visible').waitFor();await roleForm.locator('[data-capability="procurement.requests.read"]').selectOption('all');assert.equal(await roleForm.locator('[data-proc-cancel-prerequisite]:visible').count(),0);await shot(owner,'procurement-cancel-role');await roleForm.locator('[type=submit]').click();await owner.locator('[data-ca-role]').filter({hasText:'Отмена закупок UI'}).waitFor()
  const role=(await req(200,'GET','/api/custom-access')).data.roles.find(r=>r.name==='Отмена закупок UI'),email='proc-cancel-a@example.test'
  const a={role,email,account:(await req(201,'POST','/api/custom-access/accounts',{name:'Закупщик UI',email,password,role_id:role.id,department_codes:[]})).data.account,cookie:await login(email,password)},receiver=await roleUser('proc-cancel-receiver',[read,receive]),viewer=await roleUser('proc-cancel-viewer',[read]),missing=await roleUser('proc-cancel-missing',[cancel])
  const base='/api/custom-workspace/procurement',legacy='/api/procurement/demands',orders='/api/procurement/orders/'
  const path=(d,p)=>base+'/demands/'+d.uid+'/orders/'+p.uid+'/cancel'
  const variant_id=f.kgVariant.id,w=(await req(201,'POST','/api/inventory/warehouses',{code:'PROC-CANCEL',name:'Склад закупки'})).data.warehouse
  const w2=(await req(201,'POST','/api/inventory/warehouses',{code:'PROC-CANCEL-OLD',name:'Старый склад'})).data.warehouse
  const contact=async(name)=>(await req(200,'POST','/api/contacts',{name,email:'secret@example.test',notes:'SECRET_NOTE'})).data
  const supplierA=await contact('Поставщик A'),supplierB=await contact('Поставщик B'),client=await contact('SECRET_CLIENT')
  const job=(await req(200,'POST','/api/jobs',{contact_id:client.id,title:'SECRET_ORDER'})).data
  const d=(await req(201,'POST','/api/production-demands/job/'+job.id,{variant_id,quantity_minor:15000,source:'purchased',purpose:'SECRET_PURPOSE',request_id:randomUUID()})).data.demand
  const otherDemand=(await req(201,'POST','/api/production-demands/stock',{variant_id,quantity_minor:3000,source:'purchased',purpose:'Other demand',request_id:randomUUID()})).data.demand
  const choose=async(c)=>{
   const r=(await req(200,'GET','/api/procurement/suppliers?q='+encodeURIComponent(c.name))).data.rows.find(x=>x.contact_id===c.id)
   return {contact_id:r.contact_id,selection_sha256:r.selection_sha256,confirmed:true}
  }
  const draft=async(d,c,quantity_minor,warehouse_id=w.id)=>(await req(201,'POST',legacy+'/'+d.uid,{request_id:randomUUID(),warehouse_id,quantity_minor,...(c?{supplier:await choose(c)}:{supplier_reference:'SECRET_LEGACY_ARBITRARY_REFERENCE'})})).data.order
  const confirmOrder=async p=>(await req(201,'POST',orders+p.uid+'/confirm',{request_id:randomUUID(),revision:1,reference:'SECRET_EXTERNAL_REFERENCE',confirmed:true})).data.order
  const p1=await confirmOrder(await draft(d,supplierB,3000)),changed=await confirmOrder(await draft(d,supplierA,1000)),p2=await draft(d,null,1000),manual=await confirmOrder(await draft(d,null,500)),other=await confirmOrder(await draft(otherDemand,supplierB,1000))
  const full=await confirmOrder(await draft(d,supplierB,1000)),compete=await confirmOrder(await draft(d,supplierB,1000)),archived=await confirmOrder(await draft(d,supplierB,500,w2.id))
  await req(201,'PUT','/api/inventory/warehouses/'+w2.id,{revision:1,archived:true})
  const open=(variant_id,quantity_minor)=>req(201,'POST','/api/inventory/documents',{kind:'opening',reason:'Verified opening',request_id:randomUUID(),lines:[{warehouse_id:w.id,variant_id,quantity_minor,revision:0}]})
  await open(variant_id,1000)
  const received=(p,qty,position_revision)=>req(201,'POST',orders+p.uid+'/receive',{request_id:randomUUID(),revision:p.revision,quantity_minor:qty,position_revision,reference:'SECRET_RECEIPT',confirmed:true})
  await received(full,1000,1)
  await received(p1,1000,2)
  // A held specification-linked active purchase may cancel outstanding
  // quantity even though a new receipt would be forbidden.
  const specJob=(await req(201,'POST','/api/jobs/create/structured',{request_id:randomUUID(),contact_id:client.id,title:'SECRET_SPEC',line_sizes:[{catalog_variant_id:f.variant.id,sku:'PRIVATE-STATS-SKU',sizes:{M:3}}]})).data
  const specPath='/api/order-workspace/job/'+specJob.id+'/spec-revisions'
  const capture=async()=>{const p=(await req(200,'GET',specPath)).data;return (await req(200,'POST',specPath,{base_id:p.latest_id,source_hash:p.source_hash,request_id:randomUUID()})).data.revision}
  const v=await capture()
  await req(200,'POST',specPath+'/'+v.id+'/events',{action:'submit',expected_status:'draft',hash:v.hash,request_id:randomUUID()})
  await req(200,'POST',specPath+'/'+v.id+'/events',{action:'approve',expected_status:'submitted',hash:v.hash,request_id:randomUUID(),source:'email',client_name:'SECRET_CLIENT',client_at:new Date().toISOString(),evidence:'SECRET_APPROVAL'})
  const matPath=specPath+'/'+v.id+'/material-demands',mat=(await req(200,'GET',matPath)).data.positions[0]
  const held=(await req(200,'POST',matPath,{request_id:randomUUID(),spec_sha256:v.hash,position_index:mat.position_index,review_sha256:mat.review_sha256,source:'purchased',reason:'Synthetic',verified:true})).data.demand
  const heldP=await confirmOrder(await draft(held,supplierB,3))
  await req(200,'PUT','/api/jobs/'+specJob.id,{notes:'SECRET_LATER_SPEC'});await capture()
  const protectedTables=['inventory_positions','inventory_documents','inventory_movements','production_demands','production_demand_events','picking_tasks','picking_commands','picking_lines','storage_current','handling_current','production_tasks','production_execution_plans','jobs','estimates','invoices','payments','contacts','purchase_orders','po_lines','email_log','messages','webhook_deliveries','procurement_receipt_evidence','procurement_orders','procurement_counterparties']
  const changes=['procurement_events','procurement_custom_cancellation_proofs']
  const take=tables=>Object.fromEntries(tables.map(t=>[t,f.db.prepare('SELECT * FROM '+t).all()]))
  const position=()=>f.db.prepare('SELECT quantity_minor,revision,last_document_id FROM inventory_positions WHERE warehouse_id=? AND variant_id=?').get(w.id,variant_id)

  const browserLogin=async(email,theme='dark',mobile=true)=>{const p=await make(null,mobile,'ru',theme);await p.context().route(f.server.base+'/',async route=>{assert(appRequestAllowed(route.request().url(),f.server.base));const response=await route.fetch({maxRedirects:0});assert.equal(response.status(),302);assert.equal(response.headers().location,'/custom-workspace');await route.fulfill({response})});await p.goto(f.server.base+'/login');await p.locator('#f-email').fill(email);await p.locator('#f-password').fill(password);await p.locator('button[type=submit]').click();await p.locator('#custom-desk .desk-nav').waitFor();return p}
  const custom=await browserLogin(a.email);const openDemand=async(p,row)=>{await p.locator('[data-tab=procurement]').click();await p.locator('[data-proc-open="'+row.uid+'"]').click();await p.locator('[data-proc-order-card]').first().waitFor()}
  const openCancel=async(p,o)=>{await p.locator('[data-proc-cancel-open="'+o.uid+'"]').click();await p.locator('[data-proc-cancel-editor="'+o.uid+'"]').waitFor()}
  await openDemand(custom,d);assert.equal(await custom.locator('[data-proc-create],[data-proc-confirm-open],[data-proc-receive-open]').count(),0);assert.equal(await custom.locator('[data-proc-cancel-open="'+full.uid+'"]').count(),0)
  await openCancel(custom,manual);await custom.getByText('Поставщик не связан с актуальным проверенным контрагентом. Нужна проверка владельцем или уполномоченным менеджером.',{exact:true}).waitFor();assert.equal(await custom.locator('[data-proc-cancel-form]').count(),0);await custom.locator('[data-proc-cancel-close]').click()
  await req(200,'PUT','/api/contacts/'+supplierA.id,{name:'Изменённый поставщик A'})
  await openCancel(custom,changed);await custom.getByText('Поставщик не связан с актуальным проверенным контрагентом. Нужна проверка владельцем или уполномоченным менеджером.',{exact:true}).waitFor();await custom.locator('[data-proc-cancel-close]').click()
  const form=custom.locator('[data-proc-cancel-form]'),submit=form.locator('[type=submit]')
  const initialProtected=take(protectedTables)
  await openCancel(custom,p2);await form.waitFor();assert.equal(await form.locator('[name=reference]').count(),0);await form.locator('[name=reason]').fill('SYNTHETIC-DRAFT-DISCARD');assert(await submit.isDisabled());await form.locator('[name=confirmed]').check();await form.scrollIntoViewIfNeeded();await shot(custom,'procurement-cancel-draft-mobile-dark');await submit.click();await custom.getByText(/Отмена записана.*0 кг \/ 1 кг/).waitFor();assert.equal(await custom.locator('[data-proc-cancel-open="'+p2.uid+'"]').count(),0);assert.deepEqual(take(protectedTables),initialProtected)
  const fillExternal=async(reference='SYNTHETIC-EXTERNAL-CANCEL',reason='SYNTHETIC-REASON')=>{await form.locator('[name=reference]').fill(reference);await form.locator('[name=reason]').fill(reason);await form.locator('[name=confirmed]').check();assert(await submit.isEnabled())}
  await openCancel(custom,archived);await form.waitFor();await fillExternal();await submit.click();await custom.getByText(/Отмена записана.*0 кг \/ 0,5 кг/).waitFor();assert.deepEqual(take(protectedTables),initialProtected)
  await openDemand(custom,held);await openCancel(custom,heldP);await form.waitFor();await fillExternal();await submit.click();await custom.getByText(/Отмена записана.*0 шт\. \/ 3 шт\./).waitFor();assert.deepEqual(take(protectedTables),initialProtected)
  await openDemand(custom,d);await openCancel(custom,p1);await form.waitFor();assert.match(await form.innerText(),/1 кг[\s\S]*2 кг/);assert(await submit.isDisabled());await fillExternal('SYNTHETIC-EXTERNAL-REF','SYNTHETIC-REASON')
  await form.locator('[data-proc-cancel-close]').click();await form.locator('[data-proc-cancel-close-no]').click();assert.equal(await form.locator('[name=reference]').inputValue(),'SYNTHETIC-EXTERNAL-REF')
  await req(201,'POST',orders+p1.uid+'/receive',{request_id:randomUUID(),revision:3,quantity_minor:500,position_revision:3,reference:'SECRET_MORE_RECEIPT',confirmed:true})
  const before=take(protectedTables),beforeChanges=take(changes);assert.equal(position().quantity_minor,3500)
  await submit.click();await custom.getByText('Данные изменились. Отмена не записана. Проверьте обновлённые количества и подтвердите заново.',{exact:true}).waitFor();await form.waitFor();assert.equal(await form.locator('[name=reference]').inputValue(),'SYNTHETIC-EXTERNAL-REF');assert.equal(await form.locator('[name=reason]').inputValue(),'SYNTHETIC-REASON');assert(!(await form.locator('[name=confirmed]').isChecked()));assert.deepEqual(take(changes),beforeChanges);assert.match(await form.innerText(),/1,5 кг[\s\S]*1,5 кг/)
  await form.locator('[name=confirmed]').check();await form.scrollIntoViewIfNeeded();await shot(custom,'procurement-cancel-external-mobile-dark')
  let frozen=null,replay=null;const endpoint=f.server.base+path(d,p1)
  await custom.context().route(endpoint,async route=>{if(route.request().method()!=='POST'){await route.fallback();return}frozen=route.request().postDataJSON();const response=await route.fetch({maxRedirects:0});assert.equal(response.status(),201);await route.fulfill({status:504,contentType:'application/json',body:'{}'})},{times:1})
  await submit.click();await custom.locator('[data-proc-cancel-retry]').waitFor();assert.equal(frozen.received_minor,1500);assert.equal(frozen.remaining_minor,1500);assert.equal(position().quantity_minor,3500);assert.deepEqual(take(protectedTables),before);assert.equal(f.db.prepare('SELECT count(*) n FROM procurement_custom_cancellation_proofs').get().n,4)
  await shot(custom,'procurement-cancel-pending-mobile-dark')
  custom.once('dialog',d=>d.accept());await custom.reload();await custom.locator('[data-proc-cancel-retry]').waitFor();assert.equal(position().quantity_minor,3500)
  const pos=position();await req(201,'POST','/api/inventory/documents/'+pos.last_document_id+'/reverse',{request_id:randomUUID(),reason:'Actual wrong receipt',lines:[{warehouse_id:w.id,variant_id,revision:pos.revision}]});const afterReverse=take([...protectedTables,...changes]);assert.equal(position().quantity_minor,3000)
  await custom.context().route(endpoint,async route=>{if(route.request().method()!=='POST'){await route.fallback();return}replay=route.request().postDataJSON();const response=await route.fetch({maxRedirects:0});assert.equal(response.status(),200);await route.fulfill({response})},{times:1})
  await custom.locator('[data-proc-cancel-retry]').click();await custom.getByText(/Запись отмены найдена.*На момент отмены: поступило \/ отменено: 1,5 кг \/ 1,5 кг.*Сейчас: поступило \(нетто\) \/ отменено: 1 кг \/ 2 кг/).waitFor();assert.deepEqual(replay,frozen);assert.deepEqual(take([...protectedTables,...changes]),afterReverse);assert.equal(await custom.evaluate(()=>sessionStorage.getItem('eskiz-custom-procurement-cancel-pending-v1')),null);assert.equal(await custom.getByText(/SECRET|SYNTHETIC-EXTERNAL-REF/).count(),0)
  const readonly=await browserLogin(viewer.email,'light',false);await openDemand(readonly,d);assert.equal(await readonly.locator('[data-proc-cancel-open]').count(),0)
  const receiverOnly=await browserLogin(receiver.email,'light',false);await openDemand(receiverOnly,otherDemand);assert.equal(await receiverOnly.locator('[data-proc-cancel-open]').count(),0);assert.equal(await receiverOnly.locator('[data-proc-receive-open]').count(),1)
  const noRead=await browserLogin(missing.email,'light',false);assert.equal(await noRead.locator('[data-tab=procurement]').count(),0)
  const en=await browserLogin(a.email,'light',false);await en.locator('[data-tab=profile]').click();await en.locator('[data-preferences] [name=language]').selectOption('en');await en.locator('[data-preferences] [name=theme]').selectOption('light');await en.locator('[data-preferences] [type=submit]').click();await en.waitForFunction(()=>document.documentElement.lang==='en');await openDemand(en,otherDemand);await openCancel(en,other);await en.locator('[data-proc-cancel-form]').waitFor();await en.getByText('External cancellation identifier',{exact:true}).waitFor();await shot(en,'procurement-cancel-desktop-light')
  await req(200,'PATCH','/api/custom-access/roles/'+a.role.id,{revision:a.role.revision,name:a.role.name,grants:[read]});await en.locator('[data-proc-refresh]').click();await en.getByText('Your access changed. Sign in again or contact your administrator.',{exact:true}).waitFor();assert.deepEqual(take([...protectedTables,...changes]),afterReverse)
  for(const p of [custom,en,readonly,receiverOnly,noRead])assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2))
  for(const {iso,errors} of contexts){await iso.waitForIdle();assert.deepEqual(errors,[])}assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
  console.log('PASS actual cancellation independent grant, draft and external modes, held/archived allowed, manual/changed blocked, stale received quantity, exact lost ack/reversal historical replay, no duplicate, readonly/receive-only/revoke, RU/EN, no stock/finance changes')
}finally{for(const {context,iso} of contexts){await iso.close();await context.close()}await browser.close();await f.close()}
