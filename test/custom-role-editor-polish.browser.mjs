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
 const before=(await f.expect(200,'/custom-access')).roles
 const owner=await make(f.owner,false,'ru','light');await owner.goto(f.server.base+'/#/team/roles');await owner.locator('[data-ca-role-new]').click()
 const form=owner.locator('#ca-role-form'),search=form.locator('[data-permission-search]'),assigned=form.locator('[data-permission-assigned-only]'),toggle=form.locator('[data-permission-toggle]')
 assert.match(await form.locator('[data-ca-save-status]').innerText(),/ещё не сохранена/);assert(await form.locator('[type=submit]').isDisabled())
 const expectedCount=(await f.expect(200,'/custom-access')).capabilities.length
 assert.equal(await form.locator('[data-capability]').count(),expectedCount)
 assert.equal(await form.locator('[data-capability]').evaluateAll(x=>x.filter(s=>s.value).length),0)
 assert.match(await form.locator('[data-permission-count]').innerText(),new RegExp('Назначено: 0 · Доступно: '+expectedCount))
 await form.locator('[name=name]').fill('Роль с фильтрами UI')
 assert.match(await form.locator('[data-ca-save-status]').innerText(),/несохранённые изменения/)
 const writes=[];owner.on('request',r=>{if(r.url().includes('/api/custom-access/roles')&&r.method()!=='GET')writes.push(r.method())})
 await search.fill('закуп');await form.locator('[data-capability="procurement.requests.read"]').waitFor();await form.locator('[data-capability="procurement.requests.read"]').selectOption('all')
 assert.equal(await form.locator('[data-capability="warehouse.cells.read"]:visible').count(),0)
 await search.fill('текущих позиций тз');const preview=form.locator('[data-capability="sales.specifications.preview"]');await preview.selectOption('own')
 await form.locator('[data-spec-preview-prerequisite]:visible').waitFor();assert.equal(await owner.locator('[data-preview-cap="sales.orders.read"]').count(),0)
 await assigned.check();assert.equal(await form.locator('[data-capability="sales.orders.read"]:visible').count(),0);await search.fill('');assert.equal(await form.locator('[data-capability]:visible').count(),2)
 await toggle.click();assert.equal(await form.locator('[data-capability]:visible').count(),0);assert.equal(await preview.inputValue(),'own')
 await toggle.click();assert.equal(await form.locator('[data-capability]:visible').count(),2)
 await assigned.uncheck();await search.fill('неизвестное-разрешение-XYZ');await form.locator('[data-permission-no-match]:visible').waitFor();assert.equal(await form.locator('[data-capability]:visible').count(),0)
 await search.fill('');await form.locator('[data-capability="sales.orders.read"]').selectOption('own');await form.locator('[data-capability="sales.specifications.read"]').selectOption('own');assert.equal(await form.locator('[data-spec-preview-prerequisite]:visible').count(),0)
 assert.equal(await owner.locator('[data-preview-cap="sales.orders.read"]').count(),1);assert.equal(await owner.locator('[data-preview-cap="procurement.requests.read"]').count(),1)
 await assigned.check();assert.equal(await form.locator('[data-capability]:visible').count(),4);await form.locator('[data-permission-count]').scrollIntoViewIfNeeded();await shot(owner,'roles-filtered-desktop-light')
 await search.fill('закуп');assert.equal(await form.locator('[data-capability]:visible').count(),1);assert.deepEqual(writes,[]);assert.deepEqual((await f.expect(200,'/custom-access')).roles,before)
 let release,arrive
 const pending=new Promise(r=>release=r),arrived=new Promise(r=>arrive=r)
 const pattern='**/api/custom-access/roles'
 await owner.route(pattern,async route=>{if(route.request().method()!=='POST')return route.fallback();arrive();await pending;await route.fallback()})
 await form.locator('[type=submit]').click();await arrived
 try{
  assert.match(await form.locator('[data-ca-save-status]').innerText(),/Сохранение/)
  assert.equal(await form.locator('[name=name]').isDisabled(),true)
  assert.equal(await form.locator('[data-capability="procurement.requests.read"]').isDisabled(),true)
  assert.equal(await owner.locator('[data-ca-role-new]').isDisabled(),true)
 }finally{release()}
 await owner.locator('[data-ca-role]').filter({hasText:'Роль с фильтрами UI'}).waitFor();await owner.unroute(pattern)
 assert.match(await owner.locator('[data-ca-save-status]').innerText(),/Нет несохранённых изменений/);assert(await owner.locator('#ca-role-form [type=submit]').isDisabled())
 const data=await f.expect(200,'/custom-access'),role=data.roles.find(r=>r.name==='Роль с фильтрами UI')
 assert.deepEqual(role.grants.map(g=>g.id+':'+g.scope).sort(),['procurement.requests.read:all','sales.orders.read:own','sales.specifications.preview:own','sales.specifications.read:own'])
 assert.deepEqual(writes,['POST'])
 const unused=(await f.expect(201,'/custom-access/roles',{name:'Архивная роль',grants:[]})).role
 const res=await fetch(f.server.base+'/api/custom-access/roles/'+unused.id,{method:'PATCH',headers:{'Content-Type':'application/json',Cookie:f.owner},body:JSON.stringify({revision:unused.revision,archived:true})});assert.equal(res.status,200)
 const mobile=await make(f.owner,true,'en','dark');await mobile.goto(f.server.base+'/#/team/roles')
 const archived=mobile.locator('[data-ca-role]').filter({hasText:'Архивная роль'});await archived.waitFor();assert(await archived.isDisabled())
 await mobile.locator('[data-ca-role]').filter({hasText:'Роль с фильтрами UI'}).click();const mf=mobile.locator('#ca-role-form')
 await mf.getByText('Find a permission',{exact:true}).waitFor();assert.match(await mf.locator('[data-ca-save-status]').innerText(),/No unsaved changes/);await mf.locator('[data-permission-assigned-only]').check();await mf.locator('[data-permission-count]').scrollIntoViewIfNeeded();await shot(mobile,'roles-assigned-mobile-dark')
 assert.equal(await mf.locator('[data-capability]:visible').count(),4)
 await mf.locator('[data-permission-search]').fill('current specification');await mf.locator('[data-capability="sales.specifications.preview"]').waitFor();assert.equal(await mf.locator('[data-capability]:visible').count(),1)
 await mf.locator('[data-permission-toggle]').click();assert.equal(await mf.locator('[data-capability]:visible').count(),0)
 await mf.locator('[data-permission-search]').fill('');await mf.locator('[data-permission-assigned-only]').uncheck();assert.equal(await mf.locator('[data-capability="sales.specifications.preview"]').inputValue(),'own')
 assert.equal(await mf.locator('[data-capability="procurement.requests.read"]').inputValue(),'all')
 for(const p of [owner,mobile])assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2))
 assert.deepEqual((await f.expect(200,'/custom-access')).roles.find(r=>r.id===role.id).grants,role.grants)
 for(const {iso,errors} of contexts){await iso.waitForIdle();assert.deepEqual(errors,[])}assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
 console.log('PASS actual role UX filters, collapse and retained draft, dependency warnings, exact save while filtered, archived disabled, RU/EN mobile and desktop')
}finally{for(const {context,iso} of contexts){await iso.close();await context.close()}await browser.close();await f.close()}
