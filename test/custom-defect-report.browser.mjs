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
 const password='Synthetic-Defect-Report-59',read={id:'handling.handoffs.read',scope:'own'},receive={id:'handling.handoffs.receive',scope:'own'},reportGrant={id:'warehouse.defects.report',scope:'own'}
 const owner=await make(f.owner,false,'ru','light');await owner.goto(f.server.base+'/#/team/roles');await owner.locator('[data-ca-role-new]').click()
 const roleForm=owner.locator('#ca-role-form');await roleForm.locator('[name=name]').fill('Сообщение о браке UI');const permission=roleForm.locator('[data-capability="warehouse.defects.report"]');assert.deepEqual(await permission.locator('option').evaluateAll(x=>x.map(e=>e.value)),['','own']);await permission.selectOption('own');await roleForm.locator('[data-own-report-prerequisite]:visible').waitFor();await roleForm.locator('[data-capability="handling.handoffs.read"]').selectOption('own');await roleForm.locator('[data-capability="handling.handoffs.receive"]').selectOption('own');assert.equal(await roleForm.locator('[data-own-report-prerequisite]:visible').count(),0);await shot(owner,'own-defect-role');await roleForm.locator('[type=submit]').click();await owner.locator('[data-ca-role]').filter({hasText:'Сообщение о браке UI'}).waitFor()
 const role=(await f.expect(200,'/custom-access')).roles.find(r=>r.name==='Сообщение о браке UI')
 const mkRole=async (name,grants)=>(await f.expect(201,'/custom-access/roles',{name,grants})).role
 const account=async(name,r)=>{const email=name+'@example.test';const a=(await f.expect(201,'/custom-access/accounts',{name,email,password,role_id:r.id,department_codes:[]})).account;const login=await req(200,'POST','/api/auth/login',{email,password},'');return {...a,email,cookie:login.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]}}
 const a=await account('report-a-ui',role),b=await account('report-b-ui',await mkRole('Другой получатель UI',[read,receive,reportGrant])),viewer=await account('report-viewer-ui',await mkRole('Без сообщения UI',[read,receive])),keeper=await account('report-keeper-ui',await mkRole('Кладовщик UI',[{id:'warehouse.defects.read',scope:'all'},{id:'warehouse.defects.accept',scope:'all'}]))
  const base='/api/custom-workspace/my-handoffs',ownerBase='/api/custom-access/handling-handoffs',legacy='/api/handling-custody/commands'
  const warehouse=async(code)=>(await req(201,'POST','/api/inventory/warehouses',{code,name:'Склад '+code})).data.warehouse
  const w=await warehouse('HANDOFF-A'),w2=await warehouse('HANDOFF-B'),variant_id=f.variant.id
  await req(201,'POST','/api/inventory/documents',{kind:'opening',reason:'Synthetic',request_id:randomUUID(),lines:[{warehouse_id:w.id,variant_id,quantity_minor:30,revision:0}]})
  const loc=async(warehouse_id,code)=>(await req(201,'POST','/api/handling-custody/locations',{warehouse_id,code,name:code+' address',request_id:randomUUID()})).data.location
  const x=await loc(w.id,'CUT'),y=await loc(w.id,'PRINT'),z=await loc(w2.id,'OTHER')
  const buyer=(await req(200,'POST','/api/contacts',{name:'SECRET CUSTOMER',email:'secret@example.test'})).data
  const createUnit=async()=>{
   const job=(await req(200,'POST','/api/jobs',{contact_id:buyer.id,title:'SECRET DESIGN',notes:'SECRET CUSTOMER NOTE'})).data
   const d=(await req(201,'POST','/api/production-demands/job/'+job.id,{request_id:randomUUID(),variant_id,quantity_minor:5,source:'from_stock',purpose:'SECRET DEMAND PURPOSE'})).data.demand
   const unit=(await req(201,'POST','/api/handling-commands',{request_id:randomUUID(),kind:'create',reason:'Synthetic',demand_uid:d.uid,warehouse_id:w.id})).data.units[0]
   await req(201,'POST','/api/handling-commands',{request_id:randomUUID(),kind:'pack',reason:'Synthetic',unit_id:unit.id,revision:1,quantity_minor:5})
   await req(201,'POST',legacy,{kind:'place',request_id:randomUUID(),unit_id:unit.id,stock_revision:2,custody_revision:0,to_location_id:x.id,reason:'Synthetic initial position'})
   return unit.id
  }

  const u=await createUnit(),u2=await createUnit(),u3=await createUnit()
  const send=(unit_id,receiver_id,extra={})=>({request_id:randomUUID(),unit_id,stock_revision:2,custody_revision:1,to_location_id:y.id,receiver_id,reason:'Передача',physical_confirmed:true,...extra})
  const protectedTables=['inventory_positions','inventory_documents','inventory_movements','handling_events','handling_commands','handling_units','jobs','estimates','invoices','payments','production_demands','picking_tasks']
  const take=tables=>Object.fromEntries(tables.map(t=>[t,f.db.prepare('SELECT * FROM '+t).all()]))

 const login=async(email,{theme='dark',mobile=true,qr=null}={})=>{const p=await make(null,mobile,'ru',theme);await p.context().route(f.server.base+'/',async route=>{assert(appRequestAllowed(route.request().url(),f.server.base));const response=await route.fetch({maxRedirects:0});if(response.status()===302)assert.equal(response.headers().location,'/custom-workspace');else assert.equal(response.status(),200);await route.fulfill({response})});await p.goto(f.server.base+(qr?'/#/handling-units/'+qr:'/login'));await p.locator('#f-email').fill(email);await p.locator('#f-password').fill(password);await p.locator('button[type=submit]').click();await p.locator('#custom-desk .desk-nav').waitFor();return p}
 const t=(await req(201,'POST',ownerBase+'/dispatch',send(u,a.id))).data.transfer
 const custom=await login(a.email,{qr:u});assert.deepEqual(await custom.locator('[data-tab]').evaluateAll(x=>x.map(e=>e.dataset.tab)),['my-handoffs','profile']);const receiveForm=custom.locator('[data-handoff-form]');await receiveForm.waitFor();assert.equal(await custom.locator('[data-own-defect-box],[data-own-report-add]').count(),0)
 await receiveForm.locator('[name=amount]').fill('5');await receiveForm.locator('[name=reason]').fill('Synthetic receipt');await receiveForm.locator('[name=physical]').check();await receiveForm.locator('[type=submit]').click();const box=custom.locator('[data-own-defect-box]');await box.locator('[data-own-report-add]').waitFor()
 const val=async(key)=>Number((await box.locator('[data-own-report-count="'+key+'"]').innerText()).split(/\s/)[0]);assert.equal(await val('available_minor'),5)
 const before=take(protectedTables),reports=()=>f.db.prepare('SELECT count(*) n FROM quarantine_reports').get().n,start=reports(),endpoint=f.server.base+base+'/'+t.id+'/defects'
 await box.locator('[data-own-report-add]').click();const reportForm=box.locator('[data-own-report-form]');await reportForm.locator('[name=amount]').fill('6');await reportForm.locator('[name=reason]').fill('Synthetic fabric damage');await reportForm.locator('[name=physical]').check();await reportForm.locator('[type=submit]').click();await reportForm.getByText('Проверьте количество, описание и подтверждение.',{exact:true}).waitFor();assert.equal(reports(),start)
 await reportForm.locator('[name=amount]').fill('2');await shot(custom,'own-defect-report-mobile-dark');let frozen=null
 await custom.context().route(endpoint,async route=>{if(route.request().method()!=='POST'){await route.fallback();return}frozen=route.request().postDataJSON();const r=await route.fetch({maxRedirects:0});assert.equal(r.status(),201);await route.fulfill({status:504,contentType:'application/json',body:'{}'})},{times:1})
 await reportForm.locator('[type=submit]').click();await box.locator('[data-own-report-retry]').waitFor();assert.equal(reports(),start+1);assert.equal(frozen.custody_revision,3);assert.equal(frozen.quantity_minor,2)
 const stored=await custom.evaluate(()=>JSON.parse(sessionStorage.getItem('eskiz-custom-own-defect-report-pending-v1')));assert.deepEqual(stored.body,frozen)
 custom.once('dialog',d=>d.accept());await custom.reload();await custom.locator('#custom-desk .desk-nav').waitFor();await box.locator('[data-own-report-retry]').waitFor()
 let replay=null;await custom.context().route(endpoint,async route=>{if(route.request().method()!=='POST'){await route.fallback();return}replay=route.request().postDataJSON();const r=await route.fetch({maxRedirects:0});assert.equal(r.status(),200);await route.fulfill({response:r})},{times:1})
 await box.locator('[data-own-report-retry]').click();await box.getByText('Сообщение о браке зарегистрировано.',{exact:true}).waitFor();assert.deepEqual(replay,frozen);assert.equal(reports(),start+1);assert.equal(await val('available_minor'),3);assert.equal(await custom.evaluate(()=>sessionStorage.getItem('eskiz-custom-own-defect-report-pending-v1')),null);assert.deepEqual(take(protectedTables),before)
 // Fill an apparently available quantity, then another exact own request makes it stale.
 await box.locator('[data-own-report-add]').click();await reportForm.locator('[name=amount]').fill('3');await reportForm.locator('[name=reason]').fill('Synthetic competing report');await reportForm.locator('[name=physical]').check()
 const second=(await req(201,'POST',base+'/'+t.id+'/defects',{...frozen,request_id:randomUUID(),quantity_minor:3},a.cookie)).data.report
 await reportForm.locator('[type=submit]').click();await box.getByText('Тара или ожидающее количество изменились. Проверьте обновлённые данные.',{exact:true}).waitFor();assert.equal(await val('available_minor'),0);assert.equal(await box.locator('[data-own-report-form],[data-own-report-add]').count(),0);assert.equal(reports(),start+2);assert.deepEqual(take(protectedTables),before)
 const first=(await req(200,'GET',base+'/'+t.id+'/defects',undefined,a.cookie)).data.rows.find(x=>x.reported_minor===2)
 const clerk=await login(keeper.email,{theme:'light',mobile:false});const openDefect=async(r)=>{await clerk.locator('[data-tab=defects]').click();await clerk.locator('[data-defect-open="'+r.uid+'"]').click();await clerk.getByRole('heading',{name:'Карточка сообщения о браке',exact:true}).waitFor()}
 await openDefect(first);const accept=clerk.locator('[data-defect-form]');await accept.waitFor();await clerk.getByText('Можно принять брак только из этой неизменённой тары. Другие адреса и тары недоступны.',{exact:true}).waitFor();assert.equal(await accept.locator('[name=source] option').count(),2);assert.equal(await accept.locator('[name=source] optgroup[label="Тара"]').count(),1);await shot(clerk,'own-defect-pinned-desktop-light')
 await accept.locator('[name=source]').selectOption(await accept.locator('[name=source] option').last().getAttribute('value'));await accept.locator('[name=amount]').fill('2');await accept.locator('[name=reason]').fill('Synthetic pinned acceptance');await accept.locator('[name=physical]').check();await accept.locator('[type=submit]').click();await clerk.getByText('Брак принят и изолирован.',{exact:true}).waitFor()
 await openDefect(second);await clerk.getByText('Исходная тара изменилась. Приёмка по этому сообщению недоступна; требуется ручной разбор. Нельзя выбрать другой источник.',{exact:true}).waitFor();assert.equal(await clerk.locator('[data-defect-form]').count(),0);await shot(clerk,'own-defect-pinned-blocked')
 // Existing owner dialog also explicitly exposes the fixed source, not alternatives.
 await owner.goto(f.server.base+'/#/quarantine/'+second.uid);await owner.locator('[data-q-action=accept]').click();await owner.getByText('Исходная тара изменилась. Приёмка недоступна до ручного разбора; другой источник выбрать нельзя.',{exact:true}).waitFor()
 await custom.locator('[data-handoff-refresh]').click();await box.getByText('Тара или её содержимое изменились после приёмки. Новое сообщение недоступно; требуется ручной разбор с кладовщиком.',{exact:true}).waitFor();assert.equal(await box.locator('[data-own-report-add]').count(),0)
 // Another unit moves after receipt; its old receiver can see history but cannot report.
 const t2=(await req(201,'POST',ownerBase+'/dispatch',send(u2,a.id))).data.transfer
 await req(201,'POST',base+'/'+t2.id+'/receive',{request_id:randomUUID(),stock_revision:t2.stock_revision,custody_revision:t2.custody_revision,quantity_minor:t2.quantity_minor,reason:'Synthetic',physical_confirmed:true},a.cookie)
 await req(201,'POST',ownerBase+'/dispatch',send(u2,b.id,{custody_revision:3,to_location_id:x.id}))
 await custom.locator('[data-tab=my-handoffs]').click();await custom.locator('[data-handoff-scan] [name=ref]').fill(f.server.base+'/#/handling-units/'+u2);await custom.locator('[data-handoff-scan] [type=submit]').click();await box.getByText('Тара или её содержимое изменились после приёмки. Новое сообщение недоступно; требуется ручной разбор с кладовщиком.',{exact:true}).waitFor()
 const t3=(await req(201,'POST',ownerBase+'/dispatch',send(u3,viewer.id))).data.transfer
 await req(201,'POST',base+'/'+t3.id+'/receive',{request_id:randomUUID(),stock_revision:t3.stock_revision,custody_revision:t3.custody_revision,quantity_minor:t3.quantity_minor,reason:'Synthetic',physical_confirmed:true},viewer.cookie)
 const noReport=await login(viewer.email,{theme:'light',mobile:false,qr:u3});await noReport.getByText('Принята',{exact:true}).waitFor();assert.equal(await noReport.locator('[data-own-defect-box]').count(),0)
 const wrong=await login(b.email,{theme:'light',mobile:false,qr:u});await wrong.getByText('Для этой тары доступная вам передача не найдена.',{exact:true}).waitFor();assert.equal(await wrong.locator('[data-own-defect-box]').count(),0)
 await req(200,'PATCH','/api/custom-access/roles/'+role.id,{revision:role.revision,name:role.name,grants:[read,receive]});await custom.locator('[data-handoff-refresh]').click();await custom.getByText('Доступ изменился. Войдите заново или обратитесь к администратору.',{exact:true}).waitFor()
 const revoked=await login(a.email,{theme:'light',mobile:false,qr:u});await revoked.getByText('Принята',{exact:true}).waitFor();assert.equal(await revoked.locator('[data-own-defect-box]').count(),0)
 for(const p of [custom,clerk,noReport,wrong,revoked])assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2))
 for(const {iso,errors} of contexts){await iso.waitForIdle();assert.deepEqual(errors,[])}assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
 console.log('PASS own defect report only received current tara, quantity cap/stale and lost ack exact replay, no stock effects, pinned clerk acceptance and blocked after change, moved/wrong/read-only/revoked excluded')
}finally{for(const {context,iso} of contexts){await iso.close();await context.close()}await browser.close();await f.close()}
