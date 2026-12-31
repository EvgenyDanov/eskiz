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
  const password='Synthetic-Procurement-Draft-59'
  const roleUser=async(name,grants,owner=f.owner)=>{
   const role=(await req(201,'POST','/api/custom-access/roles',{name,grants},owner)).data.role,email=name+'@example.test'
   const account=(await req(201,'POST','/api/custom-access/accounts',{name,email,password,role_id:role.id,department_codes:[]},owner)).data.account
   return {role,account,email,cookie:await login(email,password)}
  }
  const read={id:'procurement.requests.read',scope:'all'},create={id:'procurement.requests.create',scope:'all'}
  const owner=await make(f.owner,false,'ru','light');await owner.goto(f.server.base+'/#/team/roles');await owner.locator('[data-ca-role-new]').click()
  const form=owner.locator('#ca-role-form');await form.locator('[name=name]').fill('Закупщик черновик UI');await form.locator('[data-capability="procurement.requests.create"]').selectOption('all');await form.locator('[data-proc-create-prerequisite]:visible').waitFor();await form.locator('[data-capability="procurement.requests.read"]').selectOption('all');assert.equal(await form.locator('[data-proc-create-prerequisite]:visible').count(),0);await shot(owner,'procurement-create-role');await form.locator('[type=submit]').click();await owner.locator('[data-ca-role]').filter({hasText:'Закупщик черновик UI'}).waitFor()
  const role=(await req(200,'GET','/api/custom-access')).data.roles.find(r=>r.name==='Закупщик черновик UI'),email='proc-create-a@example.test'
  const a={role,email,account:(await req(201,'POST','/api/custom-access/accounts',{name:'Закупщик UI',email,password,role_id:role.id,department_codes:[]})).data.account,cookie:await login(email,password)},viewer=await roleUser('proc-create-viewer',[read]),missing=await roleUser('proc-create-missing',[create])
  const base='/api/custom-workspace/procurement',legacy='/api/procurement/demands',orders='/api/procurement/orders/'
  const suppliers=base+'/draft-suppliers',warehouses=base+'/draft-warehouses',path=d=>base+'/demands/'+d.uid+'/draft'
  for(const user of [viewer,missing])await req(403,'GET',suppliers,undefined,user.cookie)
  assert(!(await req(200,'GET','/api/auth/me',undefined,missing.cookie)).data.capabilities.some(g=>g.id===create.id))
  const variant_id=f.kgVariant.id,w=(await req(201,'POST','/api/inventory/warehouses',{code:'PROC-DRAFT',name:'Склад закупки'})).data.warehouse
  const contact=async(name)=>(await req(200,'POST','/api/contacts',{name,company:'Компания '+name,email:'secret@example.test',phone:'+12345678',notes:'SECRET_NOTE'})).data
  const supplierA=await contact('Поставщик A'),supplierB=await contact('Поставщик B'),client=await contact('SECRET_CLIENT')
  const job=(await req(200,'POST','/api/jobs',{contact_id:client.id,title:'SECRET_ORDER'})).data
  const d=(await req(201,'POST','/api/production-demands/job/'+job.id,{variant_id,quantity_minor:5000,source:'purchased',purpose:'SECRET_PURPOSE',request_id:randomUUID()})).data.demand
  const otherDemand=(await req(201,'POST','/api/production-demands/stock',{variant_id,quantity_minor:3000,source:'purchased',purpose:'Seed purchase supplier',request_id:randomUUID()})).data.demand
  const notPurchased=(await req(201,'POST','/api/production-demands/job/'+job.id,{variant_id,quantity_minor:2000,source:'manufactured',purpose:'Synthetic',request_id:randomUUID()})).data.demand
  const choose=async(c)=>{
   const r=(await req(200,'GET','/api/procurement/suppliers?q='+encodeURIComponent(c.name))).data.rows.find(x=>x.contact_id===c.id)
   return {contact_id:r.contact_id,selection_sha256:r.selection_sha256,confirmed:true}
  }
  const seed=async(c)=>(await req(201,'POST',legacy+'/'+otherDemand.uid,{request_id:randomUUID(),warehouse_id:w.id,quantity_minor:500,supplier:await choose(c)})).data.order
  assert.equal((await req(200,'GET',suppliers,undefined,a.cookie)).data.total,0)
  const seedA=await seed(supplierA),seedB=await seed(supplierB)
  const protectedTables=['inventory_positions','inventory_documents','inventory_movements','production_demands','production_demand_events','picking_tasks','production_tasks','production_execution_plans','jobs','estimates','invoices','payments','contacts','purchase_orders','po_lines','email_log','messages','webhook_deliveries','procurement_receipt_evidence']
  const changes=['procurement_orders','procurement_events','procurement_counterparties','procurement_custom_draft_proofs']
  const take=tables=>Object.fromEntries(tables.map(t=>[t,f.db.prepare('SELECT * FROM '+t).all()]))

  const browserLogin=async(email,theme='dark',mobile=true)=>{const p=await make(null,mobile,'ru',theme);await p.context().route(f.server.base+'/',async route=>{assert(appRequestAllowed(route.request().url(),f.server.base));const response=await route.fetch({maxRedirects:0});assert.equal(response.status(),302);assert.equal(response.headers().location,'/custom-workspace');await route.fulfill({response})});await p.goto(f.server.base+'/login');await p.locator('#f-email').fill(email);await p.locator('#f-password').fill(password);await p.locator('button[type=submit]').click();await p.locator('#custom-desk .desk-nav').waitFor();return p}
  const custom=await browserLogin(a.email);const open=async(p,row)=>{await p.locator('[data-tab=procurement]').click();await p.locator('[data-proc-open="'+row.uid+'"]').click();await p.locator('[data-proc-create]').waitFor()}
  await open(custom,d);await custom.locator('[data-proc-create]').click();const draft=custom.locator('[data-proc-draft-form]'),supplier=draft.locator('[data-proc-selection=supplier]'),warehouse=draft.locator('[data-proc-selection=warehouse]'),submit=draft.locator('[type=submit]')
  await supplier.waitFor();await warehouse.waitFor();assert.equal(await supplier.locator('option').count(),3);assert.equal(await supplier.locator('option').filter({hasText:'SECRET_CLIENT'}).count(),0)
  async function fill(supplierKey,amount='1'){await supplier.selectOption(supplierKey);await warehouse.selectOption(String(w.id));await draft.locator('[name=amount]').fill(amount);await draft.locator('[name=confirmed]').check();assert(await submit.isEnabled())}
  await fill(seedA.uid)
  await draft.locator('[data-proc-cancel]').click();await draft.locator('[data-proc-cancel-keep]').click();assert.equal(await supplier.inputValue(),seedA.uid);assert.equal(await warehouse.inputValue(),String(w.id));assert.equal(await draft.locator('[name=amount]').inputValue(),'1')
  await req(200,'PUT','/api/contacts/'+supplierA.id,{name:'Изменённый поставщик A'})
  const before=take(protectedTables);const priorDrafts=take(changes)
  await submit.click();await custom.getByText('Данные изменились. Черновик не создан. Выберите актуальные склад и поставщика заново, проверьте количество и подтвердите.',{exact:true}).waitFor();await supplier.waitFor();assert.equal(await supplier.locator('option').count(),2);assert.equal(await draft.locator('[name=amount]').inputValue(),'1');assert(!(await draft.locator('[name=confirmed]').isChecked()));assert.deepEqual(take(changes),priorDrafts);await fill(seedB.uid,'1,25');await draft.scrollIntoViewIfNeeded();await shot(custom,'procurement-create-mobile-dark')
  let frozen=null,replay=null;const endpoint=f.server.base+path(d)
  await custom.context().route(endpoint,async route=>{if(route.request().method()!=='POST'){await route.fallback();return}frozen=route.request().postDataJSON();const response=await route.fetch({maxRedirects:0});assert.equal(response.status(),201);await route.fulfill({status:504,contentType:'application/json',body:'{}'})},{times:1})
  await submit.click();await custom.locator('[data-proc-retry]').waitFor();assert.equal(frozen.quantity_minor,1250);assert.equal(f.db.prepare('SELECT count(*) n FROM procurement_custom_draft_proofs').get().n,1)
  await shot(custom,'procurement-create-pending-mobile-dark')
  custom.once('dialog',d=>d.accept());await custom.reload();await custom.locator('[data-proc-retry]').waitFor()
  assert.equal(f.db.prepare('SELECT count(*) n FROM procurement_custom_draft_proofs').get().n,1)
  await custom.context().route(endpoint,async route=>{if(route.request().method()!=='POST'){await route.fallback();return}replay=route.request().postDataJSON();const response=await route.fetch({maxRedirects:0});assert.equal(response.status(),200);await route.fulfill({response})},{times:1})
  await custom.locator('[data-proc-retry]').click();await custom.getByText('Запись закупки сохранена. Текущий статус: Черновик',{exact:true}).waitFor();assert.deepEqual(replay,frozen);assert.equal(f.db.prepare('SELECT count(*) n FROM procurement_custom_draft_proofs').get().n,1);assert.deepEqual(take(protectedTables),before)
  assert.equal(await custom.evaluate(()=>sessionStorage.getItem('eskiz-custom-procurement-draft-pending-v1')),null)
  const readonly=await browserLogin(viewer.email,'light',false);await readonly.locator('[data-proc-open="'+d.uid+'"]').click();await readonly.locator('[data-proc-order-card]').first().waitFor();assert.equal(await readonly.locator('[data-proc-create]').count(),0)
  const noRead=await browserLogin(missing.email,'light',false);assert.equal(await noRead.locator('[data-tab=procurement]').count(),0)
  const en=await browserLogin(a.email,'light',false);await en.locator('[data-tab=profile]').click();await en.locator('[data-preferences] [name=language]').selectOption('en');await en.locator('[data-preferences] [name=theme]').selectOption('light');await en.locator('[data-preferences] [type=submit]').click();await en.waitForFunction(()=>document.documentElement.lang==='en');await open(en,d);await en.locator('[data-proc-create]').click();await en.locator('[data-proc-selection=supplier]').waitFor();await en.getByText('Previously reviewed supplier',{exact:true}).first().waitFor();await shot(en,'procurement-create-desktop-light')
  await req(200,'PATCH','/api/custom-access/roles/'+a.role.id,{revision:a.role.revision,name:a.role.name,grants:[read]});await en.locator('[data-proc-refresh]').click();await en.getByText('Your access changed. Sign in again or contact your administrator.',{exact:true}).waitFor()
  assert.deepEqual(take(protectedTables),before)
  for(const p of [custom,en,readonly,noRead])assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2))
  for(const {iso,errors} of contexts){await iso.waitForIdle();assert.deepEqual(errors,[])}assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
  console.log('PASS actual procurement draft permission and prerequisite, supplier check, stale, exact lost ack replay, no duplicate, readonly, RU/EN, revoke, no stock/finance changes')
}finally{for(const {context,iso} of contexts){await iso.close();await context.close()}await browser.close();await f.close()}
