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
 const req=async(status,method,path,body,cookie=f.owner)=>{const r=await fetch(f.server.base+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)})});assert.equal(r.status,status,method+' '+path);return {data:await r.json(),headers:r.headers}}
 const password='Synthetic-Defect-Replacement-59',read={id:'warehouse.defects.read',scope:'all'},replace={id:'warehouse.defects.replacement.request',scope:'all'}
 const owner=await make(f.owner,false,'ru','light');await owner.goto(f.server.base+'/#/team/roles');await owner.locator('[data-ca-role-new]').click()
 const roleForm=owner.locator('#ca-role-form');await roleForm.locator('[name=name]').fill('Замена брака UI');const permission=roleForm.locator('[data-capability="warehouse.defects.replacement.request"]');assert.deepEqual(await permission.locator('option').evaluateAll(x=>x.map(e=>e.value)),['','all']);await permission.selectOption('all');await roleForm.locator('[data-replacement-prerequisite]:visible').waitFor();await roleForm.locator('[data-capability="warehouse.defects.read"]').selectOption('all');assert.equal(await roleForm.locator('[data-replacement-prerequisite]:visible').count(),0);await shot(owner,'replacement-role');await roleForm.locator('[type=submit]').click();await owner.locator('[data-ca-role]').filter({hasText:'Замена брака UI'}).waitFor()
 const role=(await f.expect(200,'/custom-access')).roles.find(r=>r.name==='Замена брака UI')
 const mkRole=async (name,grants)=>(await f.expect(201,'/custom-access/roles',{name,grants})).role
 const account=async(name,r)=>{const email=name+'@example.test';return {...(await f.expect(201,'/custom-access/accounts',{name,email,password,role_id:r.id,department_codes:[]})).account,email}}
 const a=await account('replacement-a-ui',role),viewer=await account('replacement-viewer-ui',await mkRole('Приёмка без замены UI',[read,{id:'warehouse.defects.accept',scope:'all'}]))
  const w=(await req(201,'POST','/api/inventory/warehouses',{code:'REPL-W',name:'Склад'})).data.warehouse,variant_id=f.variant.id
  await req(201,'POST','/api/inventory/documents',{kind:'opening',reason:'Synthetic',request_id:randomUUID(),lines:[{warehouse_id:w.id,variant_id,quantity_minor:50,revision:0}]})
  const cell=(await req(201,'POST','/api/storage/locations',{kind:'bin',name:'A1',code:'A1',warehouse_id:w.id,parent_uid:null})).data.location
  await req(201,'POST','/api/storage/commands',{request_id:randomUUID(),kind:'place',variant_id,quantity_minor:10,to_uid:cell.uid,to_revision:0})
  const buyer=(await req(200,'POST','/api/contacts',{name:'SECRET CUSTOMER',email:'secret@example.test'})).data
  const makeDemand=async()=>{
   const job=(await req(200,'POST','/api/jobs',{contact_id:buyer.id,title:'SECRET DESIGN',notes:'SECRET CUSTOMER NOTE'})).data
   const d=(await req(201,'POST','/api/production-demands/job/'+job.id,{request_id:randomUUID(),variant_id,quantity_minor:10,source:'from_stock',purpose:'SECRET DEMAND PURPOSE'})).data.demand
   const unit=(await req(201,'POST','/api/handling-commands',{request_id:randomUUID(),kind:'create',reason:'Synthetic',demand_uid:d.uid,warehouse_id:w.id})).data.units[0]
   const packed=(await req(201,'POST','/api/handling-commands',{request_id:randomUUID(),kind:'pack',reason:'Synthetic',unit_id:unit.id,revision:1,quantity_minor:8})).data.units[0]
   return {d,job,unit:packed}
  }
  const legacy='/api/quarantine/reports',base='/api/custom-workspace/defects/reports'
  const report=async(d,quantity_minor=4)=>(await req(201,'POST',legacy,{request_id:randomUUID(),warehouse_id:w.id,variant_id,quantity_minor,reason:'SECRET DEFECT NOTE',demand_uid:d.uid},f.worker.cookie)).data.report
  const accept=async(r,u)=>(await req(201,'POST',legacy+'/'+r.uid+'/commands',{request_id:randomUUID(),kind:'accept',revision:r.revision,reason:'Physical acceptance',source_kind:'handling',source_uid:u.id,source_revision:u.revision,custody_revision:0})).data.report
  const first=await makeDemand(),second=await makeDemand(),third=await makeDemand()
  const pending=await report(first.d),path=r=>base+'/'+r.uid+'/replacements'

 const login=async(email,theme='dark',mobile=true)=>{const p=await make(null,mobile,'ru',theme);await p.context().route(f.server.base+'/',async route=>{assert(appRequestAllowed(route.request().url(),f.server.base));const response=await route.fetch({maxRedirects:0});assert.equal(response.status(),302);assert.equal(response.headers().location,'/custom-workspace');await route.fulfill({response})});await p.goto(f.server.base+'/login');await p.locator('#f-email').fill(email);await p.locator('#f-password').fill(password);await p.locator('button[type=submit]').click();await p.locator('#custom-desk .desk-nav').waitFor();return p}
 const custom=await login(a.email);assert.deepEqual(await custom.locator('[data-tab]').evaluateAll(x=>x.map(e=>e.dataset.tab)),['defects','profile'])
 const open=async(p,row,status='reported')=>{await p.locator('[data-tab=defects]').click();if(status!=='reported')await p.locator('[data-defect-filter]').selectOption(status);await p.locator('[data-defect-open="'+row.uid+'"]').click();await p.getByRole('heading',{name:'Карточка сообщения о браке',exact:true}).waitFor()}
 const box=custom.locator('[data-replacement-box]'),form=box.locator('[data-replacement-form]'),count=()=>f.db.prepare('SELECT count(*) n FROM production_demands').get().n
 const value=async(key)=>Number((await box.locator('[data-replacement-count="'+key+'"]').innerText()).split(/\s/)[0])
 await open(custom,pending);await box.getByText('Брак ещё не принят в изоляцию.',{exact:true}).waitFor();assert.equal(await form.count(),0);assert.equal(await custom.locator('[data-defect-form]').count(),0)
 const r=await accept(pending,first.unit),r2=await accept(await report(second.d),second.unit),r3=await accept(await report(third.d),third.unit),unassigned=await report(first.d,1)
 await req(201,'POST',legacy+'/'+unassigned.uid+'/commands',{request_id:randomUUID(),kind:'accept',revision:1,reason:'Unassigned',source_kind:'unassigned',source_revision:1})
 await open(custom,unassigned,'quarantine');await box.getByText('Нет подтверждённой связи с исходной потребностью через принятую тару.',{exact:true}).waitFor();assert.equal(await form.count(),0)
 await open(custom,r,'quarantine');await form.waitFor();assert.equal(await value('available_minor'),4);assert.equal(await custom.getByText(/SECRET/).count(),0)
 await form.locator('[name=amount]').fill('2');await form.locator('[name=source]').selectOption('purchased');await form.locator('[name=reason]').fill('Synthetic linked replacement');await form.locator('[name=confirmed]').check()
 // Owner action changes immutable evidence while returning net reserved stock to zero.
 const task=(await req(201,'POST','/api/picking/tasks',{request_id:randomUUID(),demand_uid:first.d.uid,warehouse_id:w.id,assigned_id:f.worker.id,requested_minor:1,allow_partial:false,reason:'Synthetic reserve',lines:[{location_uid:cell.uid,quantity_minor:1,stock_revision:1}]})).data.task
 await req(201,'POST','/api/picking/tasks/'+task.uid+'/commands',{kind:'release',revision:task.revision,request_id:randomUUID(),reason:'Synthetic release'})
 const protectedTables=['inventory_positions','inventory_documents','inventory_movements','handling_events','storage_events','quarantine_commands','quarantine_receipts','quarantine_custom_accept_proofs','jobs','estimates','invoices','payments','production_execution_plans','production_execution_tasks','procurement_orders','picking_tasks','picking_commands']
 const snap=()=>Object.fromEntries(protectedTables.map(t=>[t,f.db.prepare('SELECT * FROM '+t).all()])),before=snap(),n=count()
 await form.locator('[type=submit]').click();await box.getByText('Данные изменились. Проверьте обновлённое доступное количество и подтвердите заявку заново.',{exact:true}).waitFor();assert.equal(count(),n);assert.equal(await form.locator('[name=amount]').inputValue(),'2');assert.equal(await form.locator('[name=source]').inputValue(),'purchased');assert.equal(await form.locator('[name=confirmed]').isChecked(),false);assert.equal(await value('available_minor'),4);await shot(custom,'replacement-stale-mobile-dark')
 await form.locator('label').filter({hasText:'Подтверждаю создание связанной потребности'}).click();assert.equal(await form.locator('[name=confirmed]').isChecked(),true);assert(await form.locator('[name=confirmed]').evaluate(e=>e.getBoundingClientRect().width>=18));await shot(custom,'replacement-form-mobile-dark');const endpoint=f.server.base+path(r);let frozen=null
 await custom.context().route(endpoint,async route=>{if(route.request().method()!=='POST'){await route.fallback();return}frozen=route.request().postDataJSON();const response=await route.fetch({maxRedirects:0});assert.equal(response.status(),201);await route.fulfill({status:504,contentType:'application/json',body:'{}'})},{times:1})
 await form.locator('[type=submit]').click();await box.locator('[data-replacement-retry]').waitFor();assert.equal(count(),n+1)
 const stored=await custom.evaluate(()=>JSON.parse(sessionStorage.getItem('eskiz-custom-replacement-pending-v1')));assert.deepEqual(stored.body,frozen)
 custom.once('dialog',d=>d.accept());await custom.reload();await custom.locator('#custom-desk .desk-nav').waitFor();await box.locator('[data-replacement-retry]').waitFor()
 let replay=null;await custom.context().route(endpoint,async route=>{if(route.request().method()!=='POST'){await route.fallback();return}replay=route.request().postDataJSON();const response=await route.fetch({maxRedirects:0});assert.equal(response.status(),200);await route.fulfill({response})},{times:1})
 await box.locator('[data-replacement-retry]').click();await box.getByText('Связанная потребность на замену создана.',{exact:true}).waitFor();assert.deepEqual(replay,frozen);assert.equal(count(),n+1);assert.deepEqual(snap(),before);assert.equal(await value('available_minor'),2);assert.equal(await custom.evaluate(()=>sessionStorage.getItem('eskiz-custom-replacement-pending-v1')),null)
 const linked=f.db.prepare('SELECT d.uid,d.source FROM quarantine_replacements q JOIN production_demands d ON d.id=q.replacement_demand_id').get();assert.equal(linked.source,'purchased')
 await req(201,'POST','/api/production-demands/'+linked.uid+'/cancel',{request_id:randomUUID(),revision:1,reason:'Synthetic cancel replacement'})
 await req(201,'POST',legacy+'/'+r.uid+'/commands',{request_id:randomUUID(),kind:'release',revision:r.revision,quantity_minor:3,reason:'Goods fit again'})
 await custom.locator('[data-defect-refresh]').click();await box.getByText('Недостаточно реально изолированного и ещё не распределённого брака. Возвращённые в годные изделия не учитываются.',{exact:true}).waitFor();assert.equal(await value('available_minor'),0);assert.equal(await value('quarantined_minor'),1);assert.equal(await value('replaced_minor'),2);assert.equal(await form.count(),0);await shot(custom,'replacement-released-mobile-dark')
 await req(201,'POST','/api/production-demands/'+third.d.uid+'/cancel',{request_id:randomUUID(),revision:1,reason:'Synthetic cancelled original'})
 await open(custom,r3,'quarantine');await box.getByText('Исходная потребность отсутствует или больше не активна.',{exact:true}).waitFor();assert.equal(await form.count(),0)
 const readOnly=await login(viewer.email,'light',false);await open(readOnly,r2,'quarantine');assert.equal(await readOnly.locator('[data-replacement-box],[data-replacement-form]').count(),0)
 const desktop=await login(a.email,'light',false);await open(desktop,r2,'quarantine');await desktop.locator('[data-replacement-form]').waitFor();await shot(desktop,'replacement-desktop-light')
 await req(200,'PATCH','/api/custom-access/roles/'+role.id,{revision:role.revision,name:role.name,grants:[read]});await desktop.locator('[data-defect-refresh]').click();await desktop.getByText('Доступ изменился. Войдите заново или обратитесь к администратору.',{exact:true}).waitFor();assert.equal(count(),n+1)
 const revoked=await login(a.email,'light',false);await open(revoked,r2,'quarantine');await revoked.getByText('Только просмотр сообщений о браке.',{exact:true}).waitFor();assert.equal(await revoked.locator('[data-replacement-box]').count(),0)
 for(const p of [custom,desktop,readOnly,revoked])assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2))
 for(const {iso,errors} of contexts){await iso.waitForIdle();assert.deepEqual(errors,[])}assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
 console.log('PASS actual replacement permission, no acceptance controls, blocked pre-accept/unlinked, stale review preserved and reconfirmation, lost ack/reload exact replay, current isolated quantity cap after release, inactive demand and revoke, no stock/finance/procurement/route effects')
}finally{for(const {context,iso} of contexts){await iso.close();await context.close()}await browser.close();await f.close()}
