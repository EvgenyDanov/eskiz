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
 const password='Synthetic-Handoff-Receive-59',read={id:'handling.handoffs.read',scope:'own'},receive={id:'handling.handoffs.receive',scope:'own'},legacy='/api/handling-custody/commands'
 const owner=await make(f.owner,false,'ru','light');await owner.goto(f.server.base+'/#/team/roles');await owner.locator('[data-ca-role-new]').click()
 const form=owner.locator('#ca-role-form');await form.locator('[name=name]').fill('Приёмка UI');const permission=form.locator('[data-capability="handling.handoffs.receive"]');assert.deepEqual(await permission.locator('option').evaluateAll(x=>x.map(e=>e.value)),['','own']);await permission.selectOption('own');await form.locator('[data-handoff-prerequisite]:visible').waitFor();await form.locator('[data-capability="handling.handoffs.read"]').selectOption('own');assert.equal(await form.locator('[data-handoff-prerequisite]:visible').count(),0);await shot(owner,'handoff-role');await form.locator('[type=submit]').click();await owner.locator('[data-ca-role]').filter({hasText:'Приёмка UI'}).waitFor()
 const role=(await f.expect(200,'/custom-access')).roles.find(r=>r.name==='Приёмка UI')
 const mkRole=async (name,grants)=>(await f.expect(201,'/custom-access/roles',{name,grants})).role
 const account=async(name,r)=>{const email=name+'@example.test';return {...(await f.expect(201,'/custom-access/accounts',{name,email,password,role_id:r.id,department_codes:[]})).account,email}}
 const a=await account('handoff-a-ui',role),roleB=await mkRole('Приёмка B UI',[read,receive]),b=await account('handoff-b-ui',roleB),viewer=await account('handoff-viewer-ui',await mkRole('Просмотр UI',[read]))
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

 const protectedTables=['inventory_positions','inventory_documents','inventory_movements','handling_events','handling_commands','handling_units','jobs','estimates','invoices','payments','production_demands','sales_order_responsibility']
 const snap=()=>Object.fromEntries(protectedTables.map(t=>[t,f.db.prepare('SELECT * FROM '+t).all()])),before=snap(),events=()=>f.db.prepare('SELECT count(*) n FROM handling_custody_events').get().n
 const dispatchEndpoint=f.server.base+'/api/custom-access/handling-handoffs/dispatch'
 async function dispatch(unit,account,location,{loseAck=false,multiPage=false}={}){
  await owner.goto(f.server.base+'/#/handling-units/'+unit);await owner.locator('#hu-refresh').click();await owner.locator('[data-custody-kind=dispatch]').click();const modal=owner.locator('#custody-form'),send=owner.locator('button[form=custody-form]')
  await modal.locator('#custody-location option[value="'+location.id+'"]').waitFor({state:'attached'});if(multiPage){assert(await modal.locator('#custody-loc-next').isVisible());await modal.locator('#custody-loc-next').click();await modal.locator('#custody-location-paging').getByText(/2 из 2/).waitFor();await modal.locator('#custody-loc-prev').click();await modal.locator('#custody-location option[value="'+location.id+'"]').waitFor({state:'attached'})}else{assert.equal(await modal.locator('#custody-location-controls:visible').count(),0);assert.equal(await modal.locator('#custody-location-paging:visible').count(),0)}await modal.locator('#custody-location').selectOption(String(location.id));await modal.locator('#custody-receiver').selectOption('custom:'+account.id);assert.equal(await modal.locator('#custody-receiver option[value="custom:'+viewer.id+'"]').count(),0)
  await modal.locator('#custody-reason').fill('Synthetic physical dispatch');assert(await send.isDisabled());await modal.locator('#custody-custom-confirm').check();await shot(owner,multiPage?'handoff-owner-dispatch-multi-page':'handoff-owner-dispatch')
  if(loseAck){
   let frozen=null;await owner.context().route(dispatchEndpoint,async route=>{frozen=route.request().postDataJSON();const r=await route.fetch({maxRedirects:0});assert.equal(r.status(),201);await route.fulfill({status:504,contentType:'application/json',body:'{}'})},{times:1})
   await send.click();await send.getByText('Повторить тот же запрос',{exact:true}).waitFor();assert.equal(frozen.receiver_id,account.id);assert.equal(frozen.physical_confirmed,true);const n=events()
   await owner.context().route(dispatchEndpoint,async route=>{assert.deepEqual(route.request().postDataJSON(),frozen);const r=await route.fetch({maxRedirects:0});assert.equal(r.status(),200);await route.fulfill({response:r})},{times:1});await send.click();await modal.waitFor({state:'detached'});assert.equal(events(),n)
  }else{await send.click();await modal.waitFor({state:'detached'})}
  await owner.locator('[data-custody-kind=return]').waitFor()
  return f.db.prepare("SELECT id FROM handling_custody_events WHERE unit_id=? AND kind='dispatch' ORDER BY id DESC LIMIT 1").get(unit).id
 }
 const id=await dispatch(u,a,y,{loseAck:true}),n=events()
 const login=async(email,{theme='dark',mobile=true,qr=null}={})=>{const p=await make(null,mobile,'ru',theme);await p.context().route(f.server.base+'/',async route=>{assert(appRequestAllowed(route.request().url(),f.server.base));const response=await route.fetch({maxRedirects:0});if(response.status()===302)assert.equal(response.headers().location,'/custom-workspace');else assert.equal(response.status(),200);await route.fulfill({response})});await p.goto(f.server.base+(qr?'/#/handling-units/'+qr:'/login'));await p.locator('#f-email').fill(email);await p.locator('#f-password').fill(password);await p.locator('button[type=submit]').click();await p.locator('#custom-desk .desk-nav').waitFor();return p}
 const custom=await login(a.email,{qr:u});assert.deepEqual(await custom.locator('[data-tab]').evaluateAll(x=>x.map(e=>e.dataset.tab)),['my-handoffs','profile']);const receiveForm=custom.locator('[data-handoff-form]');await receiveForm.waitFor();assert.equal(events(),n);assert.equal(await custom.getByText(/SECRET/).count(),0);await shot(custom,'handoff-qr-mobile-dark')
 const endpoint=f.server.base+'/api/custom-workspace/my-handoffs/'+id+'/receive'
 await receiveForm.locator('[name=amount]').fill('4');await receiveForm.locator('[name=reason]').fill('Synthetic receipt');await receiveForm.locator('[name=physical]').check();await receiveForm.locator('[type=submit]').click();await receiveForm.getByText('Фактическое количество не совпадает с переданным. Приёмка не записана. Обратитесь к руководителю.',{exact:true}).waitFor();assert.equal(events(),n)
 await receiveForm.locator('[name=amount]').fill('5');await shot(custom,'handoff-confirm-mobile-dark')
 let frozen=null;await custom.context().route(endpoint,async route=>{frozen=route.request().postDataJSON();const r=await route.fetch({maxRedirects:0});assert.equal(r.status(),201);await route.fulfill({status:504,contentType:'application/json',body:'{}'})},{times:1});await receiveForm.locator('[type=submit]').click();await custom.locator('[data-handoff-retry]').waitFor();assert.equal(events(),n+1)
 const stored=await custom.evaluate(()=>JSON.parse(sessionStorage.getItem('eskiz-custom-handoff-pending-v1')));assert.deepEqual(stored.body,frozen)
 custom.once('dialog',d=>d.accept());await custom.reload();await custom.locator('#custom-desk .desk-nav').waitFor();await custom.locator('[data-handoff-retry]').waitFor()
 let replay=null;await custom.context().route(endpoint,async route=>{replay=route.request().postDataJSON();const r=await route.fetch({maxRedirects:0});assert.equal(r.status(),200);await route.fulfill({response:r})},{times:1});await custom.locator('[data-handoff-retry]').click();await custom.getByText('Приёмка подтверждена.',{exact:true}).waitFor();assert.deepEqual(replay,frozen);assert.equal(events(),n+1);assert.equal(await custom.evaluate(()=>sessionStorage.getItem('eskiz-custom-handoff-pending-v1')),null);assert.deepEqual(snap(),before)
 // The same container is dispatched again, to a different exact recipient. Former
 // recipient's QR only opens own historical receipt; never shows B's new transfer.
 for(let i=0;i<25;i++)await loc(w.id,'Z'+String(i).padStart(2,'0'))
 const secondId=await dispatch(u,b,x,{multiPage:true})
 await custom.locator('[data-tab=my-handoffs]').click();await custom.locator('[data-handoff-scan] [name=ref]').fill(f.server.base+'/#/handling-units/'+u);await custom.locator('[data-handoff-scan] [type=submit]').click();await custom.getByText('Принята',{exact:true}).waitFor();assert.equal(await custom.locator('[data-handoff-form]').count(),0)
 assert.notEqual(id,secondId)
 const second=await login(b.email,{theme:'light',mobile:false,qr:u});await second.locator('[data-handoff-form]').waitFor();await shot(second,'handoff-receiver-desktop-light')
 const readOnly=await login(viewer.email,{theme:'light',mobile:false,qr:u});await readOnly.getByText('Для этой тары доступная вам передача не найдена.',{exact:true}).waitFor();assert.equal(await readOnly.locator('[data-handoff-form]').count(),0)
 await req(200,'PATCH','/api/custom-access/roles/'+roleB.id,{revision:roleB.revision,name:roleB.name,grants:[read]});await second.locator('[data-handoff-refresh]').click();await second.getByText('Доступ изменился. Войдите заново или обратитесь к администратору.',{exact:true}).waitFor()
 const readB=await login(b.email,{theme:'light',mobile:false,qr:u});await readB.getByText('Только просмотр назначенных передач.',{exact:true}).waitFor();assert.equal(await readB.locator('[data-handoff-form]').count(),0)
 await owner.locator('[data-custody-kind=return]').click();await owner.locator('#custody-actual').fill('5');await owner.locator('#custody-confirm-reason').fill('Synthetic physical return');await owner.locator('button[form=custody-form]').click();await owner.locator('#custody-form').waitFor({state:'detached'});await readB.locator('[data-handoff-refresh]').click();await readB.getByText('Возвращена отправителю',{exact:true}).waitFor();await shot(readB,'handoff-returned-readonly')
 assert.deepEqual(snap(),before)
 for(const p of [custom,second,readOnly,readB])assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2))
 for(const {iso,errors} of contexts){await iso.waitForIdle();assert.deepEqual(errors,[])}assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
 console.log('PASS owner custody dispatch, explicit confirmation and exact replay; scoped QR login, whole manifest discrepancy, receipt lost ack/reload replay; historical isolation, revoke/read only, physical return, no stock effects')
}finally{for(const {context,iso} of contexts){await iso.close();await context.close()}await browser.close();await f.close()}
