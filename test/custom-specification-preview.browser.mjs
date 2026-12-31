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
 const request=async(status,method,path,body,cookie=f.owner)=>{const r=await fetch(f.server.base+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)})});assert.equal(r.status,status,method+' '+path);return {data:await r.json(),headers:r.headers}}
 const password='Synthetic-Scoped-Specification-27',read=scope=>({id:'sales.orders.read',scope}),spec=scope=>({id:'sales.specifications.read',scope}),preview=scope=>({id:'sales.specifications.preview',scope})
 for(const code of ['SPEC-A','SPEC-B'])await f.expect(201,'/production/departments',{code,name:code})
 const owner=await make(f.owner,false,'ru','light');await owner.goto(f.server.base+'/#/team/roles');await owner.locator('[data-ca-role-new]').click()
 const roleForm=owner.locator('#ca-role-form');await roleForm.locator('[name=name]').fill('История ТЗ UI');const permission=roleForm.locator('[data-capability="sales.specifications.read"]');assert.deepEqual(new Set(await permission.locator('option').evaluateAll(x=>x.map(e=>e.value))),new Set(['','own','department','all']));const previewPermission=roleForm.locator('[data-capability="sales.specifications.preview"]');await previewPermission.selectOption('all');await roleForm.locator('[data-spec-preview-prerequisite]:visible').waitFor();await permission.selectOption('all');await roleForm.locator('[data-spec-prerequisite]:visible').waitFor();await roleForm.locator('[data-capability="sales.orders.read"]').selectOption('own');assert.equal(await roleForm.locator('[data-spec-prerequisite]:visible').count(),0);assert.equal(await roleForm.locator('[data-spec-preview-prerequisite]:visible').count(),0);await shot(owner,'spec-role');await roleForm.locator('[type=submit]').click();await owner.locator('[data-ca-role]').filter({hasText:'История ТЗ UI'}).waitFor()
 const role=(await f.expect(200,'/custom-access')).roles.find(r=>r.name==='История ТЗ UI')
 const mkRole=async (name,grants)=>(await f.expect(201,'/custom-access/roles',{name,grants})).role
 const account=async(name,r,depts=[])=>{const email=name+'@example.test';return {account:(await f.expect(201,'/custom-access/accounts',{name,email,password,role_id:r.id,department_codes:depts})).account,email,role:r}}
 const own=await account('spec-own-ui',role,['SPEC-A']),dep=await account('spec-dep-ui',await mkRole('Отдел UI',[read('all'),spec('department'),preview('all')]),['SPEC-A']),narrow=await account('spec-narrow-ui',await mkRole('Свои UI',[read('department'),spec('all'),preview('own')]),['SPEC-A']),all=await account('spec-all-ui',await mkRole('Все UI',[read('all'),spec('all'),preview('all')])),noPreview=await account('spec-no-preview-ui',await mkRole('Только история UI',[read('all'),spec('all')])),noSpec=await account('spec-no-grant-ui',await mkRole('Без ТЗ UI',[read('all')]))
  const contact=(await request(200,'POST','/api/contacts',{name:'SECRET_CLIENT_NAME',email:'SECRET_CLIENT@example.test'})).data
  const structured=async()=> (await request(201,'POST','/api/jobs/create/structured',{request_id:randomUUID(),contact_id:contact.id,title:'SECRET_TITLE',notes:'SECRET_NOTES',
   line_sizes:[{catalog_variant_id:f.variant.id,sku:f.variant.sku||'PRIVATE-STATS-SKU',sizes:{M:3,L:2},decoration:'DTF'}]})).data
  const a=await structured(),b=await structured(),c=await structured(),empty=await structured(),old=(await request(200,'POST','/api/jobs',{contact_id:contact.id,title:'SECRET_LEGACY',quantities:'M: 4'})).data
  const uid=j=>f.db.prepare('SELECT order_uid FROM sales_order_identities WHERE job_id=?').get(j.id).order_uid
  const assign=async(j,member_id,department_code,revision=0)=>request(200,'PATCH','/api/custom-access/orders/'+uid(j)+'/responsibility',{revision,member_id,department_code})
  await assign(a,own.account.id,'SPEC-A');await assign(b,narrow.account.id,'SPEC-A');await assign(c,null,'SPEC-B');await assign(empty,own.account.id,'SPEC-A');await assign(old,own.account.id,'SPEC-A')
  const legacy=j=>'/api/order-workspace/job/'+j.id+'/spec-revisions',base=j=>'/api/custom-workspace/orders/'+uid(j)+'/specifications'
  const capture=async(j)=>{
   const preview=(await request(200,'GET',legacy(j))).data
   return (await request(200,'POST',legacy(j),{base_id:preview.latest_id,source_hash:preview.source_hash,request_id:randomUUID(),note:'SECRET_CAPTURE_NOTE'})).data.revision
  }
  const decide=async(j,v,action)=>{
   const path=legacy(j)+'/'+v.id+'/events'
   await request(200,'POST',path,{action:'submit',expected_status:'draft',hash:v.hash,request_id:randomUUID()})
   return (await request(200,'POST',path,{action,expected_status:'submitted',hash:v.hash,request_id:randomUUID(),source:'email',client_name:'SECRET_CLIENT_NAME',client_at:new Date().toISOString(),evidence:'SECRET_CLIENT_EVIDENCE'})).data
  }
  const first=await capture(a);await decide(a,first,'approve')
  const recorded=await capture(b);await decide(b,recorded,'approve');await capture(c)
  // Ordinary old editor can still modify the live order without altering an
  // immutable saved snapshot. Capture another version through the real API.
  const source=f.db.prepare('SELECT line_sizes FROM jobs WHERE id=?').get(a.id)
  const lines=JSON.parse(source.line_sizes)
  // Fixture simulates legacy/custom labels and embedded text without exposing
  // them through the scoped projection. Capture itself is the canonical API.
  lines[0].sizes={M:4,SECRET_LABEL:1};lines[0].detail='SECRET_LINE_DETAIL'
  lines.push({description:'SECRET_DESCRIPTION',sku:'SECRET_UNBOUND_SKU',sizes:{L:2},detail:'SECRET_DETAIL'})
  f.db.prepare('UPDATE jobs SET line_sizes=?,notes=? WHERE id=?').run(JSON.stringify(lines),'SECRET_CHANGED_NOTE',a.id)
  const second=await capture(a);await decide(a,second,'reject')

 // Capture a new draft that changes only hidden notes; scoped diff must be empty.
 f.db.prepare('UPDATE jobs SET notes=? WHERE id=?').run('SECRET_HIDDEN_ONLY_UPDATE',a.id)
 const third=await capture(a);assert.equal(third.number,3)
 f.db.prepare('UPDATE jobs SET notes=? WHERE id=?').run('SECRET_AFTER_DRAFT',a.id)
 const protectedTables=['jobs','estimates','invoices','payments','contacts','production_demands','production_tasks','production_execution_plans','inventory_positions','spec_revision_scopes','spec_revisions','spec_revision_events']
 const snap=()=>Object.fromEntries(protectedTables.map(t=>[t,f.db.prepare('SELECT * FROM '+t).all()])),before=snap()
 const login=async(email,theme='dark',mobile=true,lang='ru')=>{const p=await make(null,mobile,lang,theme);await p.context().route(f.server.base+'/',async route=>{assert(appRequestAllowed(route.request().url(),f.server.base));const response=await route.fetch({maxRedirects:0});assert.equal(response.status(),302);assert.equal(response.headers().location,'/custom-workspace');await route.fulfill({response})});await p.goto(f.server.base+'/login');await p.locator('#f-email').fill(email);await p.locator('#f-password').fill(password);await p.locator('button[type=submit]').click();await p.locator('#custom-desk .desk-nav').waitFor();return p}
 const custom=await login(own.email);assert.deepEqual(await custom.locator('[data-tab]').evaluateAll(x=>x.map(e=>e.dataset.tab)),['orders','profile'])
 const open=async(p,row)=>{await p.locator('[data-tab=orders]').click();await p.locator('[data-order-open="'+uid(row)+'"]').click();await p.locator('[data-order-back]').waitFor()}
 await custom.locator('[data-order-open]').first().waitFor();assert.equal(await custom.locator('[data-order-open="'+uid(b)+'"]').count(),0)
 await open(custom,a);const history=custom.locator('[data-spec-history]');await history.locator('[data-spec-open="3"]').waitFor();assert.equal(await history.locator('[data-spec-open]').count(),3)
 const writes=[];const clickPreview=async(p)=>{if(!p.__previewObserved){p.__previewObserved=true;p.on('request',r=>{if(r.url().includes('/specifications')&&r.method()!=='GET')writes.push(r.method()+' '+r.url())})}await p.locator('[data-spec-preview]').click();await p.locator('[data-spec-back]').waitFor()}
 await clickPreview(custom);await history.getByText('Текущие позиции — видимая часть',{exact:true}).waitFor();await history.getByText('В доступных данных изменений не видно. Это не подтверждает полное совпадение ТЗ.',{exact:true}).waitFor();assert.equal(await history.locator('.desk-spec-diff').count(),0);assert.match(await history.innerText(),/Версия 3/);assert.equal(await custom.getByText(/SECRET/).count(),0);await shot(custom,'preview-mobile-dark')
 await open(custom,empty);await clickPreview(custom);await history.getByText('Сохранённых версий пока нет. Сравнить текущие позиции не с чем.',{exact:true}).waitFor()
 await open(custom,old);await clickPreview(custom);await history.getByText('В старом заказе нет структурированных позиций для сравнения.',{exact:true}).waitFor()
 assert.deepEqual(snap(),before)
 const current=JSON.parse(f.db.prepare('SELECT line_sizes FROM jobs WHERE id=?').get(a.id).line_sizes);current[0].sizes={M:7};f.db.prepare('UPDATE jobs SET line_sizes=? WHERE id=?').run(JSON.stringify(current),a.id)
 const afterChange=snap()
 await open(custom,a);await clickPreview(custom);await history.locator('.desk-spec-diff').waitFor();await history.locator('.desk-spec-diff').scrollIntoViewIfNeeded();await shot(custom,'preview-diff-mobile-dark')
 const departmental=await login(dep.email,'light',false);await open(departmental,b);await clickPreview(departmental);await departmental.getByText('Текущие позиции — видимая часть',{exact:true}).waitFor();await departmental.locator('[data-spec-history]').getByText('Согласование зафиксировано',{exact:true}).waitFor();await open(departmental,c);await departmental.locator('[data-spec-history]').waitFor({state:'detached'})
 const exact=await login(narrow.email,'light',false);await open(exact,a);await clickPreview(exact);await exact.getByText('Просмотр текущих позиций этого заказа вам недоступен.',{exact:true}).waitFor();await exact.locator('[data-spec-back]').click();await exact.locator('[data-spec-open]').first().waitFor();assert.equal(await exact.locator('[data-spec-preview]').count(),0);await open(exact,b);await clickPreview(exact);await exact.getByText('Текущие позиции — видимая часть',{exact:true}).waitFor()
 const everything=await login(all.email,'light',false,'en');await everything.locator('[data-tab=profile]').click();await everything.locator('[data-preferences] [name=language]').selectOption('en');await everything.locator('[data-preferences] [type=submit]').click();await everything.waitForFunction(()=>document.documentElement.lang==='en');await open(everything,c);await clickPreview(everything);await everything.getByText('Current items — visible portion',{exact:true}).waitFor();await open(everything,a);await clickPreview(everything);await everything.locator('.desk-spec-diff').waitFor();await everything.locator('.desk-spec-diff').scrollIntoViewIfNeeded();await shot(everything,'preview-diff-desktop-light')
 const reader=await login(noSpec.email,'light',false);await open(reader,a);assert.equal(await reader.locator('[data-spec-history]').count(),0)
 const historyOnly=await login(noPreview.email,'light',false);await open(historyOnly,a);await historyOnly.locator('[data-spec-open]').first().waitFor();assert.equal(await historyOnly.locator('[data-spec-preview]').count(),0)
 assert.deepEqual(snap(),afterChange);assert.deepEqual(writes,[])
 await assign(a,null,'SPEC-B',1)
 await open(departmental,a);await departmental.locator('[data-spec-history]').waitFor({state:'detached'})
 await request(200,'PATCH','/api/custom-access/roles/'+all.role.id,{revision:all.role.revision,name:all.role.name,grants:[read('all'),spec('all')]});await everything.locator('[data-order-refresh]').click();await everything.getByText('Your access changed. Sign in again or contact your administrator.',{exact:true}).waitFor()
 for(const p of [custom,departmental,exact,everything,reader,historyOnly])assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2))
 for(const {iso,errors} of contexts){await iso.waitForIdle();assert.deepEqual(errors,[])}assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
 console.log('PASS actual preview triple scope intersection, owner controls, no baseline, legacy, hidden-only, visible diff, RU/EN, revocation, no writes')
}finally{for(const {context,iso} of contexts){await iso.close();await context.close()}await browser.close();await f.close()}
