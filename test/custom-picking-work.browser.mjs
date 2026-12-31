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
 const password='Synthetic-Picking-Work-59',grant={id:'warehouse.picking.work',scope:'own'}
 const owner=await make(f.owner,false,'ru','light');await owner.goto(f.server.base+'/#/team/roles');await owner.locator('[data-ca-role-new]').click()
 const form=owner.locator('#ca-role-form');await form.locator('[name=name]').fill('Кладовщик UI');const permission=form.locator('[data-capability="warehouse.picking.work"]');assert.deepEqual(await permission.locator('option').evaluateAll(x=>x.map(e=>e.value)),['','own']);await permission.selectOption('own');await form.locator('[type=submit]').click();await owner.locator('[data-ca-role]').filter({hasText:'Кладовщик UI'}).waitFor()
 const role=(await f.expect(200,'/custom-access')).roles.find(r=>r.name==='Кладовщик UI')
 const mkRole=async (name,grants)=>(await f.expect(201,'/custom-access/roles',{name,grants})).role
 const account=async(name,r)=>{const email=name+'@example.test';return {...(await f.expect(201,'/custom-access/accounts',{name,email,password,role_id:r.id,department_codes:[]})).account,email}}
 const a=await account('pick-work-a-ui',role),role2=await mkRole('Picker B UI',[grant]),b=await account('pick-work-b-ui',role2),viewer=await account('pick-work-viewer-ui',await mkRole('Viewer UI',[{id:'warehouse.picking.read',scope:'all'}]))
  const w=(await req(201,'POST','/api/inventory/warehouses',{code:'PICK-WORK',name:'Склад отбора'})).data.warehouse
  const cell=async(code)=>(await req(201,'POST','/api/storage/locations',{kind:'bin',name:code,code,warehouse_id:w.id,parent_uid:null})).data.location
  const x=await cell('X1'),y=await cell('X2'),z=await cell('X3'),variant_id=f.variant.id
  await req(201,'POST','/api/inventory/documents',{kind:'opening',reason:'Synthetic',request_id:randomUUID(),lines:[{warehouse_id:w.id,variant_id,quantity_minor:30,revision:0}]})
  for(const bin of [x,y,z])await req(201,'POST','/api/storage/commands',{request_id:randomUUID(),kind:'place',variant_id,quantity_minor:10,to_uid:bin.uid,to_revision:0})
  const buyer=(await req(200,'POST','/api/contacts',{name:'SECRET CUSTOMER',email:'secret@example.test'})).data
  const job=async()=>(await req(200,'POST','/api/jobs',{contact_id:buyer.id,title:'SECRET DESIGN',notes:'SECRET CUSTOMER NOTE'})).data
  const reserve=async(j,requested_minor,lines)=>{
   const d=(await req(201,'POST','/api/production-demands/job/'+j.id,{request_id:randomUUID(),variant_id,quantity_minor:requested_minor,source:'from_stock',purpose:'SECRET DEMAND PURPOSE'})).data.demand
   return (await req(201,'POST','/api/picking/tasks',{request_id:randomUUID(),demand_uid:d.uid,warehouse_id:w.id,assigned_id:f.worker.id,requested_minor,allow_partial:false,reason:'SECRET RESERVATION',lines:lines.map(([location_uid,quantity_minor])=>({location_uid,quantity_minor,stock_revision:1}))})).data.task
  }
  const t=await reserve(await job(),8,[[x.uid,5],[y.uid,3]]),t2=await reserve(await job(),5,[[z.uid,5]])

 const login=async(email,theme='dark',mobile=true)=>{const p=await make(null,mobile,'ru',theme);await p.context().route(f.server.base+'/',async route=>{assert(appRequestAllowed(route.request().url(),f.server.base));const response=await route.fetch({maxRedirects:0});assert.equal(response.status(),302);assert.equal(response.headers().location,'/custom-workspace');await route.fulfill({response})});await p.goto(f.server.base+'/login');await p.locator('#f-email').fill(email);await p.locator('#f-password').fill(password);await p.locator('button[type=submit]').click();await p.locator('#custom-desk .desk-nav').waitFor();return p}
 const custom=await login(a.email);await custom.getByText('Нет доступных записей.',{exact:true}).waitFor();assert.deepEqual(await custom.locator('[data-tab]').evaluateAll(x=>x.map(e=>e.dataset.tab)),['my-picking','profile'])
 const assign=async(task,account,{checkDialogs=false,lostAck=false}={})=>{
  await owner.goto(f.server.base+'/#/team/roles/picking');await owner.locator('a[href="#/team/roles/picking/'+task.uid+'"]').click();const assignmentForm=owner.locator('[data-pick-owner-form]')
  await assignmentForm.locator('[name=member_id]').selectOption(String(account.id));assert.equal(await assignmentForm.locator('[name=member_id] option[value="'+viewer.id+'"]').count(),0);await assignmentForm.locator('[name=reason]').fill('Synthetic assignment')
  const dialogTitle='Отменить ввод или прекратить проверку неподтверждённого запроса?'
  const cancel=async()=>{await owner.getByText(dialogTitle,{exact:true}).waitFor();await owner.locator('button[data-close]').filter({hasText:'Отмена'}).click();await owner.getByText(dialogTitle,{exact:true}).waitFor({state:'detached'})}
  if(checkDialogs){
   await assignmentForm.locator('[data-pick-owner-refresh]').click();await cancel();assert.equal(await assignmentForm.locator('[name=reason]').inputValue(),'Synthetic assignment');assert.equal(await assignmentForm.locator('[name=member_id]').inputValue(),String(account.id))
   await assignmentForm.locator('[data-pick-owner-refresh]').click();await owner.getByText(dialogTitle,{exact:true}).waitFor();await owner.locator('#yes').click();await assignmentForm.locator('[name=member_id]').waitFor();assert.equal(await assignmentForm.locator('[name=reason]').inputValue(),'')
   await assignmentForm.locator('[name=member_id]').selectOption(String(account.id));await assignmentForm.locator('[name=reason]').fill('Synthetic assignment')
  }
  await shot(owner,'picking-work-owner-assignment')
  if(lostAck){
   const path=f.server.base+'/api/custom-access/picking/tasks/'+task.uid+'/assignment'
   await owner.context().route(path,async route=>{if(route.request().method()!=='POST'){await route.fallback();return}const r=await route.fetch({maxRedirects:0});assert.equal(r.status(),201);await route.fulfill({status:504,contentType:'application/json',body:'{}'})},{times:1})
   await assignmentForm.locator('[type=submit]').click();await owner.locator('[data-pick-owner-retry]').waitFor()
   const count=()=>f.db.prepare('SELECT count(*) n FROM picking_custom_assignment_proofs WHERE task_uid=?').get(task.uid).n,committed=count()
   await owner.locator('[data-pick-owner-discard]').click();await cancel();assert.equal(await owner.locator('[data-pick-owner-retry]').count(),1);assert.equal(count(),committed)
   await owner.locator('[data-pick-owner-discard]').click();await owner.getByText(dialogTitle,{exact:true}).waitFor();await owner.locator('#yes').click();await assignmentForm.waitFor();assert.equal(await owner.locator('[data-pick-owner-retry]').count(),0);assert.equal(count(),committed);return
  }
  await assignmentForm.locator('[type=submit]').click();await owner.getByText('Назначение подтверждено.',{exact:true}).waitFor()
 }
 await assign(t,a,{checkDialogs:true});await assign(t2,a,{lostAck:true})
 const open=async(p,row)=>{await p.locator('[data-tab=my-picking]').click();await p.locator('[data-picking-open="'+row.uid+'"]').click();await p.locator('.desk-picking-line').first().waitFor()}
 await open(custom,t);assert.equal(await custom.getByText(/SECRET/).count(),0)
 const protectedTables=['inventory_positions','inventory_documents','inventory_movements','jobs','estimates','invoices','payments','production_demands','sales_order_responsibility']
 const snap=()=>Object.fromEntries(protectedTables.map(t=>[t,f.db.prepare('SELECT * FROM '+t).all()])),before=snap(),endpoint=f.server.base+'/api/custom-workspace/my-picking/tasks/'+t.uid+'/commands'
 const line=custom.locator('[data-pick-line]').first();await line.click();let pickForm=custom.locator('.desk-pick-form');await pickForm.locator('[name=amount]').fill('4');await pickForm.locator('[name=reason]').fill('Synthetic partial pick');await pickForm.locator('[name=physical]').check()
 // Explicit container selection is mandatory.
 await pickForm.locator('[type=submit]').click();await pickForm.getByText('Проверьте количество, причину, подтверждение и выбранную тару.',{exact:true}).waitFor();await pickForm.locator('[name=pack]').selectOption('new');await shot(custom,'picking-work-confirm-mobile-dark')
 let frozen=null
 await custom.context().route(endpoint,async route=>{assert(appRequestAllowed(route.request().url(),f.server.base));frozen=route.request().postDataJSON();const r=await route.fetch({maxRedirects:0});assert.equal(r.status(),201);await route.fulfill({status:504,contentType:'application/json',body:'{}'})},{times:1})
 await pickForm.locator('[type=submit]').click();await custom.locator('[data-pick-retry]').waitFor();assert.equal(frozen.new_container,true);assert.equal(frozen.quantity_minor,4)
 const stored=await custom.evaluate(()=>JSON.parse(sessionStorage.getItem('eskiz-custom-picking-pending-v1')));assert.deepEqual(stored.body,frozen)
 custom.once('dialog',d=>d.accept());await custom.reload();await custom.locator('#custom-desk .desk-nav').waitFor();await custom.locator('[data-pick-retry]').waitFor()
 let replay=null;await custom.context().route(endpoint,async route=>{replay=route.request().postDataJSON();const r=await route.fetch({maxRedirects:0});assert.equal(r.status(),200);await route.fulfill({response:r})},{times:1})
 await custom.locator('[data-pick-retry]').click();await custom.getByText('Отбор подтверждён.',{exact:true}).waitFor();assert.deepEqual(replay,frozen);assert.equal(await custom.evaluate(()=>sessionStorage.getItem('eskiz-custom-picking-pending-v1')),null)
 await custom.locator('[data-pick-line]').click();pickForm=custom.locator('.desk-pick-form');await pickForm.locator('[name=amount]').fill('3');await pickForm.locator('[name=reason]').fill('Synthetic complete pick');await pickForm.locator('[name=physical]').check();const existing=await pickForm.locator('[name=pack] option').last().getAttribute('value');assert.notEqual(existing,'new');await pickForm.locator('[name=pack]').selectOption(existing);await pickForm.locator('[type=submit]').click();await custom.getByText('Закрыта',{exact:true}).waitFor();assert.equal(f.db.prepare('SELECT quantity_minor FROM handling_current WHERE id=?').get(existing).quantity_minor,7);assert.deepEqual(snap(),before)
 await open(custom,t2);await custom.locator('[data-pick-line]').click();await custom.locator('.desk-pick-form [name=amount]').fill('0');await custom.locator('.desk-pick-form [name=reason]').fill('Synthetic shortage')
 await assign(t2,b);await custom.locator('.desk-pick-form [name=physical]').check();await custom.locator('.desk-pick-form [type=submit]').click();await custom.getByText('Доступ к этой записи не предоставлен.',{exact:true}).waitFor()
 const second=await login(b.email,'light',false);await open(second,t2);await second.locator('[data-pick-line]').click();const sf=second.locator('.desk-pick-form');await sf.locator('[name=amount]').fill('0');await sf.locator('[name=reason]').fill('Synthetic confirmed shortage');await sf.locator('[name=physical]').check();assert.equal(await sf.locator('[data-pick-pack]:visible').count(),0);await shot(second,'picking-work-shortage-desktop-light');await sf.locator('[type=submit]').click();await second.getByText('Закрыта',{exact:true}).waitFor();assert.deepEqual(snap(),before)
 const read=await login(viewer.email,'light',false);await read.locator('[data-tab=picking]').click();assert.equal(await read.locator('[data-tab=my-picking]').count(),0);await read.locator('[data-picking-filter=closed]').click();await read.locator('[data-picking-open="'+t.uid+'"]').click();await read.locator('.desk-picking-line').first().waitFor();assert.equal(await read.locator('[data-pick-line]').count(),0)
 await req(200,'PATCH','/api/custom-access/roles/'+role2.id,{revision:role2.revision,name:role2.name,grants:[]});await second.locator('[data-picking-refresh]').click();await second.getByText('Доступ изменился. Войдите заново или обратитесь к администратору.',{exact:true}).waitFor()
 for(const p of [custom,second,read])assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2))
 for(const {iso,errors} of contexts){await iso.waitForIdle();assert.deepEqual(errors,[])}assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
 console.log('PASS picking work actual owner assign, explicit container, loss acknowledgement and exact replay, existing container, reassignment, shortage zero, readonly no controls, revoke, no physical stock writes')
}finally{for(const {context,iso} of contexts){await iso.close();await context.close()}await browser.close();await f.close()}
