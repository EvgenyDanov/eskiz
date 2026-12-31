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
 const password='Synthetic-Order-Draft-59'
 const req=async(method,path,body,cookie=f.owner,status=200)=>{const r=await fetch(f.server.base+path,{method,headers:{Cookie:cookie,'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});assert.equal(r.status,status,method+' '+path);return {data:await r.json(),headers:r.headers}}
 await f.expect(201,'/production/departments',{code:'DRAFT-A',name:'Продажи A'})
 await f.expect(201,'/production/departments',{code:'DRAFT-B',name:'Продажи B'})
 const owner=await make(f.owner,false,'ru','light');await owner.goto(f.server.base+'/#/team/roles');await owner.locator('[data-ca-role-new]').click()
 const editor=owner.locator('#ca-role-form');await editor.locator('[name=name]').fill('Редактор черновика UI');await editor.locator('[data-capability="sales.orders.edit"]').selectOption('all');await editor.locator('[data-draft-header-prerequisite]:visible').waitFor()
 await editor.locator('[data-capability="sales.orders.read"]').selectOption('own');assert.equal(await editor.locator('[data-draft-header-prerequisite]:visible').count(),0)
 await editor.locator('[data-capability="sales.orders.create"]').selectOption('own');await editor.locator('[data-capability="sales.contacts.read"]').selectOption('all');await shot(owner,'draft-header-role');await editor.locator('[type=submit]').click();await owner.locator('[data-ca-role]').filter({hasText:'Редактор черновика UI'}).waitFor()
 const role=(await f.expect(200,'/custom-access')).roles.find(r=>r.name==='Редактор черновика UI')
 const mkRole=async (name,grants)=>(await f.expect(201,'/custom-access/roles',{name,grants})).role
 const account=async(name,r,department_codes=[])=>{const email=name+'@example.test';const a=(await f.expect(201,'/custom-access/accounts',{name,email,password,role_id:r.id,department_codes})).account;const login=await req('POST','/api/auth/login',{email,password},'');return {...a,email,cookie:login.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]}}
 const a=await account('draft-creator-ui',role,['DRAFT-A']),dept=await account('draft-dept-ui',await mkRole('Department editor UI',[{id:'sales.orders.read',scope:'all'},{id:'sales.orders.edit',scope:'department'}]),['DRAFT-A']),viewer=await account('draft-viewer-ui',await mkRole('Viewer UI',[{id:'sales.orders.read',scope:'all'}]))
 const buyer=(await req('POST','/api/contacts',{name:'Synthetic customer'})).data,contact_uid=f.db.prepare('SELECT contact_uid FROM sales_contact_identities WHERE contact_id=?').get(buyer.id).contact_uid
 const base='/api/custom-workspace/orders'
 const create=async title=>{const order=(await req('POST',base,{request_id:randomUUID(),contact_uid,title,due_date:'2027-01-10',notes:'Synthetic original notes',line_sizes:[{catalog_variant_id:f.variant.id,sku:'PRIVATE-STATS-SKU',sizes:{M:3},decoration:'DTF'}]},a.cookie,201)).data.order;return {uid:order.order_uid,id:f.db.prepare('SELECT job_id FROM sales_order_identities WHERE order_uid=?').get(order.order_uid).job_id}}
 const main=await create('Synthetic editable draft'),spec=await create('Synthetic spec draft'),workflow=await create('Synthetic workflow draft'),other=await create('Synthetic department denied')
 for(const [row,department_code] of [[main,'DRAFT-A'],[other,'DRAFT-B']])await req('PATCH','/api/custom-access/orders/'+row.uid+'/responsibility',{revision:1,member_id:department_code==='DRAFT-A'?a.id:null,department_code})
 const login=async(email,theme='dark',mobile=true)=>{const p=await make(null,mobile,'ru',theme);await p.context().route(f.server.base+'/',async route=>{assert(appRequestAllowed(route.request().url(),f.server.base));const response=await route.fetch({maxRedirects:0});assert.equal(response.status(),302);assert.equal(response.headers().location,'/custom-workspace');await route.fulfill({response})});await p.goto(f.server.base+'/login');await p.locator('#f-email').fill(email);await p.locator('#f-password').fill(password);await p.locator('button[type=submit]').click();await p.locator('#custom-desk .desk-nav').waitFor();return p}
 const open=async(p,row)=>{await p.locator('[data-tab=orders]').click();await p.locator('[data-order-open="'+row.uid+'"]').click();await p.getByRole('heading',{name:'Карточка заказа',exact:true}).waitFor()}
 const custom=await login(a.email);await open(custom,main);await custom.getByText('Synthetic editable draft',{exact:true}).waitFor();await shot(custom,'draft-header-mobile-dark')
 const manager=await login(dept.email,'light',false);await open(manager,main);await manager.locator('[data-draft-edit]').click()
 await custom.locator('[data-draft-edit]').click();const form=custom.locator('[data-draft-header-form]');assert.deepEqual(await form.locator('input,textarea').evaluateAll(x=>x.map(e=>e.name)),['title','due_date','notes'])
 const tables=['estimates','invoices','payments','inventory_documents','inventory_movements','production_jobs','production_tasks','production_demands','spec_revisions','order_code_identities','sales_order_responsibility','custom_sales_order_creations','structured_job_create_receipts','email_log','messages']
 const snap=()=>Object.fromEntries(tables.map(t=>[t,f.db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()])),before=snap(),prior=f.db.prepare('SELECT * FROM jobs WHERE id=?').get(main.id)
 await form.locator('[name=title]').fill('Synthetic changed draft');await form.locator('[name=due_date]').fill('2027-01-15');await form.locator('[name=notes]').fill('Synthetic changed notes');assert.equal(await form.locator('[data-draft-local-date]').innerText(),'15.01.2027');await shot(custom,'draft-header-edit-mobile-dark')
 await form.locator('[type=submit]').click();await custom.getByText('Данные черновика сохранены.',{exact:true}).waitFor();await custom.getByText('Synthetic changed draft',{exact:true}).waitFor()
 const after=f.db.prepare('SELECT * FROM jobs WHERE id=?').get(main.id);assert.equal(after.title,'Synthetic changed draft');for(const k of Object.keys(prior))if(!['title','due_date','notes','updated_at'].includes(k))assert.deepEqual(after[k],prior[k]);assert.deepEqual(snap(),before)
 const otherForm=manager.locator('[data-draft-header-form]');await otherForm.locator('[name=notes]').fill('Synthetic stale attempt');await otherForm.locator('[type=submit]').click();await otherForm.locator('[data-draft-reload]:visible').waitFor();assert.equal(await otherForm.locator('[name=notes]').inputValue(),'Synthetic stale attempt');assert(await otherForm.locator('[type=submit]').isDisabled());assert.deepEqual(f.db.prepare('SELECT * FROM jobs WHERE id=?').get(main.id),after)
 await shot(manager,'draft-header-stale-desktop');manager.once('dialog',d=>d.accept());await otherForm.locator('[data-draft-reload]').click();await manager.getByText('Synthetic changed notes',{exact:true}).waitFor();await shot(manager,'draft-header-desktop-light')
 await open(manager,other);await manager.locator('[data-order-draft-header]').waitFor({state:'detached'});assert.equal(await manager.getByText('Synthetic department denied',{exact:true}).count(),0)
 const reader=await login(viewer.email,'light',false);await open(reader,main);assert.equal(await reader.locator('[data-order-draft-header],[data-draft-edit]').count(),0);assert.equal(await reader.getByText('Synthetic changed draft',{exact:true}).count(),0)
 // A newly-created spec closes the current editor; failed save clears raw data.
 await open(custom,spec);await custom.locator('[data-draft-edit]').click();await form.locator('[name=notes]').fill('Synthetic blocked edit')
 const path='/api/order-workspace/job/'+spec.id+'/spec-revisions',source=(await req('GET',path)).data;await req('POST',path,{base_id:source.latest_id,source_hash:source.source_hash,request_id:randomUUID()})
 const closedBefore=snap();await form.locator('[type=submit]').click();await custom.getByText('Редактирование черновика недоступно после согласования или появления связанных процессов.',{exact:true}).waitFor();assert.equal(await custom.getByText('Synthetic spec draft',{exact:true}).count(),0);assert.equal(await custom.locator('[data-draft-header-form]').count(),0);assert.deepEqual(snap(),closedBefore)
 const template=f.db.prepare('SELECT id FROM production_templates WHERE archived=0 LIMIT 1').get().id;await req('POST','/api/production/jobs/'+workflow.id+'/workflow',{revision:0,template_ids:[template]})
 await open(custom,workflow);await custom.getByText('Редактирование черновика недоступно после согласования или появления связанных процессов.',{exact:true}).waitFor();assert.equal(await custom.getByText('Synthetic workflow draft',{exact:true}).count(),0)
 await shot(custom,'draft-header-blocked');await req('PATCH','/api/custom-access/roles/'+role.id,{revision:role.revision,name:role.name,grants:role.grants.filter(g=>g.id!=='sales.orders.edit')})
 await custom.locator('[data-order-refresh]').click();await custom.getByText('Доступ изменился. Войдите заново или обратитесь к администратору.',{exact:true}).waitFor();assert.equal(await custom.locator('[data-draft-edit]').count(),0)
 for(const p of [custom,manager,reader])assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2))
 for(const {iso,errors} of contexts){await iso.waitForIdle();assert.deepEqual(errors,[])}assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
 console.log('PASS role scope prerequisites, real draft edit, independent stale browser edits, exact denied department, readonly DTO, spec/workflow closed, revoke and no unrelated writes')
}finally{for(const {context,iso} of contexts){await iso.close();await context.close()}await browser.close();await f.close()}
