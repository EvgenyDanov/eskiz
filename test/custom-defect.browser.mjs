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
 const password='Synthetic-Defect-Accept-59',read={id:'warehouse.defects.read',scope:'all'},acceptGrant={id:'warehouse.defects.accept',scope:'all'},legacy='/api/quarantine/reports'
 const owner=await make(f.owner,false,'ru','light');await owner.goto(f.server.base+'/#/team/roles');await owner.locator('[data-ca-role-new]').click()
 const roleForm=owner.locator('#ca-role-form');await roleForm.locator('[name=name]').fill('Приёмка брака UI');const permission=roleForm.locator('[data-capability="warehouse.defects.accept"]');assert.deepEqual(await permission.locator('option').evaluateAll(x=>x.map(e=>e.value)),['','all']);await permission.selectOption('all');await roleForm.locator('[data-defect-prerequisite]:visible').waitFor();await roleForm.locator('[data-capability="warehouse.defects.read"]').selectOption('all');assert.equal(await roleForm.locator('[data-defect-prerequisite]:visible').count(),0);await shot(owner,'defect-role');await roleForm.locator('[type=submit]').click();await owner.locator('[data-ca-role]').filter({hasText:'Приёмка брака UI'}).waitFor()
 const role=(await f.expect(200,'/custom-access')).roles.find(r=>r.name==='Приёмка брака UI')
 const mkRole=async (name,grants)=>(await f.expect(201,'/custom-access/roles',{name,grants})).role
 const account=async(name,r)=>{const email=name+'@example.test';return {...(await f.expect(201,'/custom-access/accounts',{name,email,password,role_id:r.id,department_codes:[]})).account,email}}
 const a=await account('defect-a-ui',role),viewer=await account('defect-viewer-ui',await mkRole('Только просмотр UI',[read]))
  const warehouse=async(code)=>(await req(201,'POST','/api/inventory/warehouses',{code,name:'Склад '+code})).data.warehouse
  const w=await warehouse('DEFECT-W'),w2=await warehouse('DEFECT-OTHER'),variant_id=f.variant.id
  await req(201,'POST','/api/inventory/documents',{kind:'opening',reason:'Synthetic',request_id:randomUUID(),lines:[{warehouse_id:w.id,variant_id,quantity_minor:30,revision:0},{warehouse_id:w2.id,variant_id,quantity_minor:5,revision:0}]})
  const cell=async(code,warehouse_id)=>(await req(201,'POST','/api/storage/locations',{kind:'bin',name:code,code,warehouse_id,parent_uid:null})).data.location
  const x=await cell('A1',w.id),y=await cell('B1',w2.id)
  for(const [bin,q] of [[x,10],[y,5]])await req(201,'POST','/api/storage/commands',{request_id:randomUUID(),kind:'place',variant_id,quantity_minor:q,to_uid:bin.uid,to_revision:0})
  const buyer=(await req(200,'POST','/api/contacts',{name:'SECRET CUSTOMER',email:'secret@example.test'})).data
  const job=async()=>(await req(200,'POST','/api/jobs',{contact_id:buyer.id,title:'SECRET DESIGN',notes:'SECRET CUSTOMER NOTE'})).data
  const demand=async(j,quantity_minor)=>(await req(201,'POST','/api/production-demands/job/'+j.id,{request_id:randomUUID(),variant_id,quantity_minor,source:'from_stock',purpose:'SECRET DEMAND PURPOSE'})).data.demand
  const d=await demand(await job(),5),d2=await demand(await job(),8)
  const hu=(await req(201,'POST','/api/handling-commands',{request_id:randomUUID(),kind:'create',reason:'Synthetic',demand_uid:d.uid,warehouse_id:w.id})).data.units[0]
  await req(201,'POST','/api/handling-commands',{request_id:randomUUID(),kind:'pack',reason:'Synthetic',unit_id:hu.id,revision:1,quantity_minor:4})
  const reservation=(await req(201,'POST','/api/picking/tasks',{request_id:randomUUID(),demand_uid:d2.uid,warehouse_id:w.id,assigned_id:f.worker.id,requested_minor:8,allow_partial:false,reason:'Synthetic reserve',lines:[{location_uid:x.uid,quantity_minor:8,stock_revision:1}]})).data.task
  const report=async(quantity_minor,demand_uid=null,warehouse_id=w.id)=>(await req(201,'POST',legacy,{request_id:randomUUID(),warehouse_id,variant_id,quantity_minor,reason:'SECRET DEFECT NOTE',...(demand_uid?{demand_uid}:{})},f.worker.cookie)).data.report
  const cellReport=await report(2),badCell=await report(3),unitReport=await report(2,d.uid),looseReport=await report(3),otherWarehouse=await report(1,null,w2.id)

 const protectedTables=['inventory_positions','inventory_documents','inventory_movements','jobs','estimates','invoices','payments','production_demands','quarantine_replacements','quarantine_scrap_links','picking_tasks','picking_commands','picking_line_results']
 const snap=()=>Object.fromEntries(protectedTables.map(t=>[t,f.db.prepare('SELECT * FROM '+t).all()])),before=snap(),commands=()=>f.db.prepare('SELECT count(*) n FROM quarantine_commands').get().n
 const login=async(email,theme='dark',mobile=true)=>{const p=await make(null,mobile,'ru',theme);await p.context().route(f.server.base+'/',async route=>{assert(appRequestAllowed(route.request().url(),f.server.base));const response=await route.fetch({maxRedirects:0});assert.equal(response.status(),302);assert.equal(response.headers().location,'/custom-workspace');await route.fulfill({response})});await p.goto(f.server.base+'/login');await p.locator('#f-email').fill(email);await p.locator('#f-password').fill(password);await p.locator('button[type=submit]').click();await p.locator('#custom-desk .desk-nav').waitFor();return p}
 const custom=await login(a.email);assert.deepEqual(await custom.locator('[data-tab]').evaluateAll(x=>x.map(e=>e.dataset.tab)),['defects','profile'])
 const open=async(p,row)=>{await p.locator('[data-tab=defects]').click();await p.locator('[data-defect-open="'+row.uid+'"]').click();await p.getByRole('heading',{name:'Карточка сообщения о браке',exact:true}).waitFor()}
 const form=custom.locator('[data-defect-form]'),choose=async(f,label)=>{const option=f.locator('[name=source] option').filter({hasText:label});await option.waitFor({state:'attached'});await f.locator('[name=source]').selectOption(await option.getAttribute('value'))}
 await open(custom,badCell);await form.waitFor();const blocked=form.locator('[name=source] option').filter({hasText:x.path});assert.equal(await blocked.evaluate(e=>e.disabled),true);assert.match(await blocked.textContent(),/2\s*шт\./);await custom.getByText('Резерв уже занят другими операциями; из него принять брак нельзя.',{exact:true}).waitFor();assert.equal(await custom.getByText(/SECRET/).count(),0)
 await open(custom,cellReport);await choose(form,x.path);await form.locator('[name=amount]').fill('1');await form.locator('[name=reason]').fill('Synthetic physical acceptance');await form.locator('[name=physical]').check();const start=commands()
 await form.locator('[type=submit]').click();await form.getByText('Количество не совпадает с сообщением о браке. Приёмка не записана.',{exact:true}).waitFor();assert.equal(commands(),start)
 await form.locator('[name=amount]').fill('2');await shot(custom,'defect-cell-mobile-dark')
 const endpoint=f.server.base+'/api/custom-workspace/defects/reports/'+cellReport.uid+'/accept';let frozen=null
 await custom.context().route(endpoint,async route=>{frozen=route.request().postDataJSON();const r=await route.fetch({maxRedirects:0});assert.equal(r.status(),201);await route.fulfill({status:504,contentType:'application/json',body:'{}'})},{times:1});await form.locator('[type=submit]').click();await custom.locator('[data-defect-retry]').waitFor();assert.equal(frozen.source_uid,x.uid);assert.equal(frozen.quantity_minor,2);assert.equal(commands(),start+1)
 const stored=await custom.evaluate(()=>JSON.parse(sessionStorage.getItem('eskiz-custom-defect-pending-v1')));assert.deepEqual(stored.body,frozen)
 custom.once('dialog',d=>d.accept());await custom.reload();await custom.locator('#custom-desk .desk-nav').waitFor();await custom.locator('[data-defect-retry]').waitFor()
 let replay=null;await custom.context().route(endpoint,async route=>{replay=route.request().postDataJSON();const r=await route.fetch({maxRedirects:0});assert.equal(r.status(),200);await route.fulfill({response:r})},{times:1});await custom.locator('[data-defect-retry]').click();await custom.getByText('Брак принят и изолирован.',{exact:true}).waitFor();assert.deepEqual(replay,frozen);assert.equal(commands(),start+1);assert.equal(await custom.evaluate(()=>sessionStorage.getItem('eskiz-custom-defect-pending-v1')),null);assert.deepEqual(snap(),before)
 assert.equal(f.db.prepare('SELECT quantity_minor FROM storage_current WHERE location_uid=? AND variant_id=?').get(x.uid,variant_id).quantity_minor,8)
 const loc=async(code)=>(await req(201,'POST','/api/handling-custody/locations',{warehouse_id:w.id,code,name:code+' address',request_id:randomUUID()})).data.location
 const l1=await loc('FLOOR'),l2=await loc('REVIEW'),custody='/api/handling-custody/commands'
 await req(201,'POST',custody,{kind:'place',request_id:randomUUID(),unit_id:hu.id,stock_revision:2,custody_revision:0,to_location_id:l1.id,reason:'Synthetic'})
 const sent=(await req(201,'POST',custody,{kind:'dispatch',request_id:randomUUID(),unit_id:hu.id,stock_revision:2,custody_revision:1,to_location_id:l2.id,receiver_id:f.worker.id,reason:'Synthetic'})).data.transfer
 await open(custom,unitReport);await form.waitFor();await custom.getByText('Сначала необходимо подтвердить приёмку тары. Брак из неё пока не доступен для изоляции.',{exact:true}).waitFor();assert.equal(await form.locator('[name=source] optgroup[label="Тара"]').count(),0);await shot(custom,'defect-blocked-container')
 await req(201,'POST',custody,{kind:'receive',request_id:randomUUID(),dispatch_id:sent.id,custody_revision:sent.custody_revision,quantity_minor:sent.quantity_minor,reason:'Confirmed receipt'},f.worker.cookie)
 await custom.locator('[data-defect-refresh]').click();await choose(form,hu.display_code);await form.locator('[name=amount]').fill('2');await form.locator('[name=reason]').fill('Synthetic container acceptance');await form.locator('[name=physical]').check();await form.locator('[type=submit]').click();await custom.getByText('Брак принят и изолирован.',{exact:true}).waitFor();assert.equal(f.db.prepare('SELECT quantity_minor FROM handling_current WHERE id=?').get(hu.id).quantity_minor,2)
 const desktop=await login(viewer.email,'light',false);await open(desktop,looseReport);await desktop.getByText('Только просмотр сообщений о браке.',{exact:true}).waitFor();assert.equal(await desktop.locator('[data-defect-form],[data-defect-sources]').count(),0);await shot(desktop,'defect-readonly-desktop-light')
 await open(custom,looseReport);await form.waitFor();await choose(form,'На складе без адреса');await form.locator('[name=amount]').fill('3');await form.locator('[name=reason]').fill('Synthetic loose acceptance');await form.locator('[name=physical]').check();await form.locator('[type=submit]').click();await custom.getByText('Брак принят и изолирован.',{exact:true}).waitFor()
 assert.deepEqual(snap(),before)
 await req(200,'PATCH','/api/custom-access/roles/'+role.id,{revision:role.revision,name:role.name,grants:[read]});await custom.locator('[data-defect-refresh]').click();await custom.getByText('Доступ изменился. Войдите заново или обратитесь к администратору.',{exact:true}).waitFor()
 const revoked=await login(a.email,'light',false);await open(revoked,badCell);await revoked.getByText('Только просмотр сообщений о браке.',{exact:true}).waitFor();assert.equal(await revoked.locator('[data-defect-form]').count(),0)
 for(const p of [custom,desktop,revoked])assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2))
 for(const {iso,errors} of contexts){await iso.waitForIdle();assert.deepEqual(errors,[])}assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
 console.log('PASS actual defect read/accept permissions, reserved source blocked, discrepancy rejected, cell lost ack/reload exact replay, in-transit container blocked then accepted, unassigned accepted, read-only and revoked, no physical debit/replacement')
}finally{for(const {context,iso} of contexts){await iso.close();await context.close()}await browser.close();await f.close()}
