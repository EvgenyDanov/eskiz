import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {join} from 'node:path'
import {mkdirSync} from 'node:fs'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {isolateBrowser} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE).href)
const f=await makeStatsFixture(),browser=await chromium.launch({executablePath:process.env.PSC_CHROMIUM_PATH||undefined,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']})
const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},contexts=[],shots=process.env.PSC_COMPANY_ACCESS_SCREENSHOTS
if(shots)mkdirSync(shots,{recursive:true})
const make=async(cookie,mobile,lang,theme)=>{
 const context=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,locale:lang==='ru'?'ru-RU':'en-GB',serviceWorkers:'block',colorScheme:theme})
 const iso=await isolateBrowser(context,f.server.base,evidence),page=await context.newPage(),errors=[];contexts.push({context,iso,errors});page.on('pageerror',err=>errors.push(err.message))
 await context.addCookies([{name:'psc_session',value:cookie.match(/psc_session=([^;]+)/)[1],url:f.server.base,httpOnly:true,sameSite:'Lax'}])
 await context.addInitScript(({lang,theme})=>{localStorage.setItem('eskiz-interface-language',lang);localStorage.setItem('psc-theme',theme)},{lang,theme});return page
}
const shot=async(p,n)=>{if(shots)await p.screenshot({path:join(shots,n+'.png'),animations:'disabled'})}
try{
 const dept=async(code,route_department_id)=>(await f.expect(201,'/production/departments',{code,name:'Department '+code,...(route_department_id?{route_department_id}:{})})).department
 const sales=await dept('SALE'),sew=await dept('SEW','sewing')
 const grants=Object.entries({'sales.orders.read':'department','sales.contacts.read':'department','sales.orders.create':'own','production.tasks.read':'department','production.tasks.specification.read':'own','finance.invoices.read':'all','warehouse.cells.read':'all'}).map(([id,scope])=>({id,scope}))
 const role=(await f.expect(201,'/custom-access/roles',{name:'Mixed fixture',grants})).role
 const patch=async(url,body)=>{const r=await fetch(f.server.base+'/api'+url,{method:'PATCH',headers:{Cookie:f.owner,'Content-Type':'application/json'},body:JSON.stringify(body)});assert.equal(r.status,200);return r.json()}
 await patch('/custom-access/roles/'+role.id+'/workspace',{revision:0,role_revision:role.revision,order:role.workspace_layout.order,hidden:['warehouse.cells.read'],start:'sales.orders.read'})
 const before=await f.expect(200,'/custom-access'),beforeMembers=(await f.expect(200,'/members')).members
 for(const [mobile,lang,theme] of [[false,'ru','light'],[true,'en','dark']]){
  const p=await make(f.owner,mobile,lang,theme),requests=[]
  p.on('request',r=>{if(r.url().includes('/api/custom-access/staff-assessment/'))requests.push({method:r.method(),url:r.url()})})
  await p.goto(f.server.base+'/#/team')
  await p.locator('[data-staff-assessment="'+f.worker.id+'"]').click()
  const modal=p.getByRole('dialog'),root=modal.locator('[data-staff-comparison]')
  await root.locator(':scope > summary').click()
  const select=root.locator('[data-compare-role]'),run=root.locator('[data-compare-run]')
  await select.waitFor();assert(await run.isDisabled())
  await select.selectOption(role.id);await run.click()
  const result=root.locator('[data-comparison-result]');await result.waitFor()
  assert.match(await result.innerText(),lang==='ru'?/Только предварительный просмотр/:/Preview only/)
  assert.equal(await result.locator('[data-comparison-menu="finance.invoices.read"]').count(),1)
  assert.equal(await result.locator('[data-comparison-menu="sales.orders.read"]').count(),0)
  assert.equal(await result.locator('[data-comparison-menu="production.tasks.read"]').count(),0)
  assert.equal(await result.locator('[data-comparison-menu="warehouse.cells.read"]:visible').count(),0)
  assert.equal(await result.locator('[data-comparison-grant="warehouse.cells.read"]:visible').count(),1)
  assert.match(await result.locator('[data-comparison-grant="production.tasks.read"]').innerText(),lang==='ru'?/связью с производственным маршрутом/:/production route mapping/)
  assert.match(await result.locator('[data-comparison-grant="sales.orders.read"]').innerText(),lang==='ru'?/действующий отдел/:/active department/)
  const depts=root.locator('[data-compare-depts]');await depts.locator(':scope > summary').click()
  await root.locator('[data-dept-code="SALE"]').check();assert.equal(await result.count(),0)
  await run.click();await result.waitFor()
  assert.equal(await result.locator('[data-comparison-menu="sales.orders.read"]:visible').count(),1)
  assert.equal(await result.locator('[data-comparison-menu="production.tasks.read"]').count(),0)
  assert.match(await result.locator('[data-comparison-grant="sales.orders.create"]').innerText(),lang==='ru'?/сопутствующее право/:/supporting permission/)
  await root.locator('[data-compare-dept-search]').fill('SEW')
  assert.equal(await root.locator('[data-dept-code="SALE"]:visible').count(),0)
  await root.locator('[data-dept-code="SEW"]').check();assert.equal(await result.count(),0)
  assert.equal(await root.locator('[data-compare-dept-count]').innerText(),'· 2')
  await root.locator('[data-compare-dept-search]').fill('')
  assert(await root.locator('[data-dept-code="SALE"]').isChecked())
  await depts.locator(':scope > summary').click();await run.click();await result.waitFor()
  assert.equal(await result.locator('[data-comparison-menu="sales.orders.read"]:visible').count(),1)
  assert.equal(await result.locator('[data-comparison-menu="production.tasks.read"]:visible').count(),1)
  assert.equal(await result.locator('[data-comparison-menu="profile"]:visible').count(),1)
  assert.match(await result.locator('[data-comparison-menu="sales.orders.read"]').innerText(),lang==='ru'?/Открывается первым/:/Opens first/)
  assert.match(await result.locator('[data-comparison-grant="production.tasks.specification.read"]').innerText(),lang==='ru'?/сопутствующее право/:/supporting permission/)
  assert.match(await result.innerText(),lang==='ru'?/Прежние назначения не перенесутся автоматически/:/Nothing carries over/)
  assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2))
  assert(await modal.evaluate(e=>e.scrollWidth<=e.clientWidth+2))
  await result.scrollIntoViewIfNeeded();await shot(p,'role-comparison-'+lang+'-'+theme)
  assert.equal(requests.filter(r=>r.url.includes('/role-preview')).length,3);assert(requests.every(r=>r.method==='GET'))
  assert.match(requests.at(-1).url,/department_selection=SALE%401%2CSEW%401/)
  await modal.locator('.modal-f [data-close]').click()
  assert.equal(await modal.count(),0)
 }
 assert.deepEqual(await f.expect(200,'/custom-access'),before)
 assert.deepEqual((await f.expect(200,'/members')).members,beforeMembers)
 // A stale saved role revision is refused; previous projection is not retained.
 const p=await make(f.owner,false,'ru','light');await p.goto(f.server.base+'/#/team');await p.locator('[data-staff-assessment="'+f.other.id+'"]').click()
 const root=p.locator('[data-staff-comparison]');await root.locator(':scope > summary').click()
 await root.locator('[data-compare-role]').selectOption(role.id)
 await root.locator('[data-compare-run]').click();await root.locator('[data-comparison-result]').waitFor()
 await patch('/custom-access/roles/'+role.id,{revision:role.revision,name:'Renamed role',grants})
 await root.locator('[data-compare-run]').click();await root.getByRole('alert').getByText(/Аккаунт, роль или отделы изменились/).waitFor()
 assert.equal(await root.locator('[data-comparison-result]').count(),0)
 for(const {iso,errors} of contexts){await iso.waitForIdle();assert.deepEqual(errors,[])}
 // Stale role GET is an expected HTTP 409, not a network failure.
 assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
 console.log('PASS actual RU/light desktop and EN/dark mobile, none/unmapped/mapped scope, hidden vs effective, stale refusal, retained department choice, read-only')
}finally{for(const {context,iso} of contexts){await iso.close();await context.close()}await browser.close();await f.close()}
