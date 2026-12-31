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
 await context.addInitScript(({lang,theme})=>{localStorage.setItem('eskiz-interface-language',lang);localStorage.setItem('psc-theme',theme)},{lang,theme})
 return page
}
const shot=async(p,n)=>{if(shots)await p.screenshot({path:join(shots,n+'.png'),animations:'disabled'})}
try{
 const before=(await f.expect(200,'/members')).members
 for(const [mobile,lang,theme] of [[false,'ru','light'],[true,'en','dark']]){
  const p=await make(f.owner,mobile,lang,theme),requests=[]
  p.on('request',r=>{if(r.url().includes('/api/custom-access/staff-assessment/'))requests.push(r.method())})
  await p.goto(f.server.base+'/#/team')
  const b=p.locator('[data-staff-assessment="'+f.other.id+'"]');await b.waitFor()
  assert.equal(await b.innerText(),lang==='ru'?'Проверить перед сменой роли':'Check before role migration')
  assert.equal(await p.locator('[data-staff-assessment="'+f.manager.id+'"]').count(),0)
  await b.click()
  const modal=p.getByRole('dialog'),heading=lang==='ru'?'Проверка перед сменой роли':'Role migration checklist'
  await modal.getByRole('heading',{name:heading}).waitFor()
  await modal.getByText(lang==='ru'?'Смена роли существующего аккаунта пока недоступна.':'Migration is not available yet.',{exact:true}).waitFor()
  assert.equal(await modal.locator('[data-assessment-count=route_pending]').innerText(),'2')
  assert.equal(await modal.locator('[data-assessment-count=route_unverified]').innerText(),'0')
  assert.match(await modal.innerText(),lang==='ru'?/Даже все нулевые значения не означают готовность/:/Even all zero counts do not establish readiness/)
  assert.equal(await modal.locator('input,select,[type=submit]').count(),0)
  assert.equal(await modal.locator('.migration-group').count(),3)
  assert.equal(await modal.locator('.migration-group[open]').count(),1)
  assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2))
  assert(await modal.evaluate(e=>e.scrollWidth<=e.clientWidth+2))
  await shot(p,'assessment-'+lang+'-'+theme)
  await modal.locator('[data-assessment-refresh]').click()
  await modal.locator('[data-assessment-count=route_pending]').waitFor()
  assert.deepEqual(requests,['GET','GET'])
  await modal.locator('.modal-f [data-close]').click()
  assert.equal(await modal.count(),0)
  assert.equal(await b.evaluate(e=>document.activeElement===e),true)
 }
 const manager=await make(f.manager.cookie,true,'ru','light');await manager.goto(f.server.base+'/#/team');await manager.locator('#team-search').waitFor()
 assert.equal(await manager.locator('[data-staff-assessment]').count(),0)
 const after=(await f.expect(200,'/members')).members
 assert.deepEqual(after,before)
 for(const {iso,errors} of contexts){await iso.waitForIdle();assert.deepEqual(errors,[])}assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
 console.log('PASS actual owner checklist RU/light desktop and EN/dark mobile, focus, GET-only refresh, no manager button or account mutation')
}finally{for(const {context,iso} of contexts){await iso.close();await context.close()}await browser.close();await f.close()}
