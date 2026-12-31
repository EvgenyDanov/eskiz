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
 const password='Synthetic-Picking-Read-59'
 const owner=await make(f.owner,false,'ru','light');await owner.goto(f.server.base+'/#/team/roles');await owner.locator('[data-ca-role-new]').click()
 const form=owner.locator('#ca-role-form');await form.locator('[name=name]').fill('Просмотр отбора UI');const grant=form.locator('[data-capability="warehouse.picking.read"]');assert.deepEqual(await grant.locator('option').evaluateAll(x=>x.map(e=>e.value)),['','all']);await grant.selectOption('all');await shot(owner,'picking-role-owner');await form.locator('[type=submit]').click();await owner.locator('[data-ca-role]').filter({hasText:'Просмотр отбора UI'}).waitFor()
 const role=(await f.expect(200,'/custom-access')).roles.find(r=>r.name==='Просмотр отбора UI')
 const mkRole=async (name,grants)=>(await f.expect(201,'/custom-access/roles',{name,grants})).role
 const account=async(name,r)=>{const email=name+'@example.test';return {...(await f.expect(201,'/custom-access/accounts',{name,email,password,role_id:r.id,department_codes:[]})).account,email}}
 const viewer=await account('picking-viewer-ui',role),withCells=await account('picking-with-cells-ui',await mkRole('Picking and cells UI',[{id:'warehouse.picking.read',scope:'all'},{id:'warehouse.cells.read',scope:'all'}]))
  const warehouse=async(code)=>(await req(201,'POST','/api/inventory/warehouses',{code,name:'Склад '+code})).data.warehouse
  const w=await warehouse('PICK-A'),w2=await warehouse('PICK-B')
  const cell=async(code,warehouse_id)=>(await req(201,'POST','/api/storage/locations',{kind:'bin',name:code,code,warehouse_id,parent_uid:null})).data.location
  const a=await cell('A1',w.id),b=await cell('A2',w.id),c=await cell('B1',w2.id)
  const variant_id=f.variant.id
  await req(201,'POST','/api/inventory/documents',{kind:'opening',reason:'Synthetic',request_id:randomUUID(),lines:[{warehouse_id:w.id,variant_id,quantity_minor:30,revision:0},{warehouse_id:w2.id,variant_id,quantity_minor:10,revision:0}]})
  for(const [bin,q] of [[a,10],[b,10],[c,10]])await req(201,'POST','/api/storage/commands',{request_id:randomUUID(),kind:'place',variant_id,quantity_minor:q,to_uid:bin.uid,to_revision:0})
  const buyer=(await req(200,'POST','/api/contacts',{name:'SECRET CUSTOMER',email:'secret@example.test'})).data
  const createJob=async()=>(await req(200,'POST','/api/jobs',{contact_id:buyer.id,title:'SECRET DESIGN',notes:'SECRET CUSTOMER NOTE'})).data
  const j=await createJob(),j2=await createJob()
  const demand=async(job,quantity_minor)=>(await req(201,'POST','/api/production-demands/job/'+job.id,{request_id:randomUUID(),variant_id,quantity_minor,source:'from_stock',purpose:'SECRET DEMAND PURPOSE'})).data.demand
  const d=await demand(j,10),d2=await demand(j2,5)
  const reserve=(d,w,assigned_id,requested_minor,lines)=>req(201,'POST','/api/picking/tasks',{request_id:randomUUID(),demand_uid:d.uid,warehouse_id:w.id,assigned_id,requested_minor,allow_partial:true,reason:'SECRET RESERVATION REASON',lines:lines.map(([location_uid,quantity_minor])=>({location_uid,quantity_minor,stock_revision:1}))})
  const t=(await reserve(d,w,f.worker.id,10,[[a.uid,5],[b.uid,3]])).data.task
  const t2=(await reserve(d2,w2,f.other.id,5,[[c.uid,5]])).data.task

 const login=async(email,theme='dark',mobile=true)=>{const p=await make(null,mobile,'ru',theme);await p.context().route(f.server.base+'/',async route=>{assert(appRequestAllowed(route.request().url(),f.server.base));const response=await route.fetch({maxRedirects:0});assert.equal(response.status(),302);assert.equal(response.headers().location,'/custom-workspace');await route.fulfill({response})});await p.goto(f.server.base+'/login');await p.locator('#f-email').fill(email);await p.locator('#f-password').fill(password);await p.locator('button[type=submit]').click();await p.locator('#custom-desk .desk-nav').waitFor();return p}
 const protectedTables=['picking_tasks','picking_lines','picking_commands','picking_line_results','picking_materializations','picking_receipts','inventory_positions','inventory_documents','inventory_movements','storage_current','storage_events','handling_units','handling_events','jobs','estimates','invoices','payments','activities']
 const snap=()=>Object.fromEntries(protectedTables.map(t=>[t,f.db.prepare('SELECT * FROM '+t).all()]))
 const custom=await login(viewer.email);const writes=[];custom.on('request',r=>{if(r.url().includes('/api/custom-workspace/')&&r.method()!=='GET')writes.push(r.url())})
 assert.deepEqual(await custom.locator('[data-tab]').evaluateAll(x=>x.map(e=>e.dataset.tab)),['picking','profile'])
 const open=async(p,row)=>{await p.locator('[data-tab=picking]').click();await p.locator('[data-picking-open="'+row.uid+'"]').click();await p.getByRole('heading',{name:'Карточка заявки на отбор',exact:true}).waitFor();await p.locator('.desk-picking-line').first().waitFor()}
 const values=async(p)=>p.locator('.desk-picking-metrics').first().locator('dd').allTextContents()
 const nums=async(p)=> (await values(p)).map(x=>Number(x.split(/\s/)[0]))
 const before=snap();await custom.locator('[data-picking-open]').first().waitFor();assert.equal(await custom.locator('[data-picking-open]').count(),2);await shot(custom,'picking-open-mobile-dark')
 await open(custom,t);assert.deepEqual(await nums(custom),[10,8,0,2,0]);assert.equal(await custom.locator('[data-picking-cell]').count(),0);assert.equal(await custom.getByText(a.path,{exact:true}).count(),1);assert.equal(await custom.getByText(/SECRET/).count(),0);assert.deepEqual(snap(),before)
 const legacyLine=t.lines.find(l=>l.location_uid===a.uid)
 await req(201,'POST','/api/picking/tasks/'+t.uid+'/commands',{request_id:randomUUID(),kind:'pick',revision:t.revision,line_uid:legacyLine.uid,line_revision:legacyLine.revision,stock_revision:legacyLine.stock_revision,quantity_minor:4,reason:'Synthetic pick'},f.worker.cookie)
 const partial=snap();await custom.locator('[data-picking-refresh]').click();await custom.getByText('Тара при отборе:',{exact:true}).waitFor();assert.deepEqual(await nums(custom),[10,3,4,3,0]);assert.deepEqual(snap(),partial);await shot(custom,'picking-partial-mobile-dark')
 await req(201,'POST','/api/production-demands/'+d.uid+'/cancel',{request_id:randomUUID(),revision:1,reason:'Synthetic cancel'})
 await custom.locator('[data-picking-refresh]').click();await custom.getByText('Исходная потребность больше не активна. Заявка остаётся открытой до снятия оставшегося резерва.',{exact:true}).waitFor();assert.deepEqual(await nums(custom),[10,3,4,3,0]);await shot(custom,'picking-inactive-mobile-dark')
 const state=(await req(200,'GET','/api/picking/tasks/'+t.uid)).data.task
 await req(201,'POST','/api/picking/tasks/'+t.uid+'/commands',{request_id:randomUUID(),kind:'release',revision:state.revision,reason:'Synthetic release'})
 const final=snap();await custom.locator('[data-picking-refresh]').click();await custom.getByText('Закрыта',{exact:true}).waitFor();assert.deepEqual(await nums(custom),[10,0,4,3,3])
 await custom.locator('[data-picking-back]').click();await custom.locator('[data-picking-open="'+t2.uid+'"]').waitFor();assert.equal(await custom.locator('[data-picking-open="'+t.uid+'"]').count(),0)
 await custom.locator('[data-picking-filter=closed]').click();await custom.locator('[data-picking-open="'+t.uid+'"]').waitFor();assert.equal(await custom.locator('[data-picking-open="'+t2.uid+'"]').count(),0);await shot(custom,'picking-closed-mobile-dark')
 const desktop=await login(withCells.email,'light',false);await open(desktop,t2);assert.equal(await desktop.locator('[data-picking-cell]').count(),1);await shot(desktop,'picking-detail-desktop-light');await desktop.locator('[data-picking-cell]').click();await desktop.getByRole('heading',{name:'Содержимое ячейки',exact:true}).waitFor();assert.deepEqual(snap(),final)
 assert.deepEqual(writes,[])
 await req(200,'PATCH','/api/custom-access/roles/'+role.id,{revision:role.revision,name:role.name,grants:[]})
 await custom.locator('[data-picking-refresh]').click();await custom.getByText('Доступ изменился. Войдите заново или обратитесь к администратору.',{exact:true}).waitFor();assert.equal(await custom.locator('[data-picking-open]').count(),0);assert.deepEqual(snap(),final)
 for(const p of [custom,desktop])assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2))
 for(const {iso,errors} of contexts){await iso.waitForIdle();assert.deepEqual(errors,[])}assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
 console.log('PASS warehouse picking actual UI: permission, open and closed filters, partial quantities and addresses, inactive source warning, gated cell link, revoke and zero viewer writes')
}finally{for(const {context,iso} of contexts){await iso.close();await context.close()}await browser.close();await f.close()}
