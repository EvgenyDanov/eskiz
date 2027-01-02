/** Actual synthetic desktop/mobile route and theme integration smoke. No live data. */
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {mkdirSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {isolateBrowser,redact} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools','node_modules','playwright','index.mjs')).href)
const f=await makeStatsFixture();let browser
for(const [key,value] of [['locale','ru-RU'],['currency','RUB'],['timezone','Europe/Moscow']])f.db.prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key,value)
try{
 browser=await chromium.launch(process.env.PSC_CHROMIUM_PATH?{headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false}:{channel:'chrome',headless:true,chromiumSandbox:true})
 async function open(cookie,lang,width){
  const context=await browser.newContext({viewport:{width,height:width<761?844:900},isMobile:width<761,hasTouch:width<761,serviceWorkers:'block',colorScheme:'light'})
  const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},isolation=await isolateBrowser(context,f.server.base,evidence)
  const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(String(e.message||e)))
  await context.addCookies([{name:'psc_session',value:cookie.match(/psc_session=([^;]+)/)[1],url:f.server.base,httpOnly:true,sameSite:'Lax'}])
  await page.addInitScript(lang=>{localStorage.setItem('eskiz-interface-language',lang);localStorage.setItem('psc-theme','light')},lang)
  return {page,async end(){await isolation.waitForIdle();await isolation.close();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[]);await context.close()}}
 }
 const owner=await open(f.owner,'ru',1440),p=owner.page
 await p.goto(f.server.base+'/#/inventory');await p.locator('#section-links [aria-current=page]').waitFor()
 const expected=['company','orders','customers','catalog','purchasing','warehouse','production','finance','settings']
 const groupIds=await p.locator('#nav [data-nav-section]').evaluateAll(nodes=>nodes.map(n=>n.dataset.navSection))
 assert.deepEqual(groupIds,expected)
 assert(await p.locator('#nav').evaluate(el=>el.scrollWidth<=el.clientWidth+2),'Desktop primary sections must fit without hidden categories')
 assert.equal(await p.locator('#nav-workspace-select,.nav-workspace').count(),0,'The old workspace menu must not remain')
 assert.equal(await p.locator('#nav [aria-current=true]').getAttribute('data-nav-section'),'warehouse')
 const warehouseLinks=await p.locator('#section-links [data-nav-page]').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('href')))
 assert(warehouseLinks.includes('#/inventory')&&warehouseLinks.includes('#/storage')&&warehouseLinks.includes('#/warehouse-picks')&&!warehouseLinks.includes('#/production'))
 assert.equal(await p.locator('#section-links [href="#/inventory"]').innerText(),'Остатки')
 assert.equal(await p.locator('#section-links .section-more').count(),0,'Desktop warehouse links should fit without More')
 const seen=[]
 for(const id of expected){
  const section=p.locator(`#nav [data-nav-section="${id}"]`),first=(await section.getAttribute('href')).slice(1)
  await section.click()
  await p.waitForFunction(path=>location.hash.replace(/^#/,'').split('?')[0]===path,first)
  await p.waitForFunction(id=>document.querySelector('#nav [aria-current=true]')?.dataset.navSection===id,id)
  const hrefs=await p.locator('#section-links [data-nav-page]').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('href')))
  assert(hrefs.length,`No links shown for ${id}`);assert.equal(new Set(hrefs).size,hrefs.length);seen.push(...hrefs)
 }
 assert.equal(new Set(seen).size,seen.length,'A destination was duplicated across sections')
 for(const route of ['#/board','#/contacts','#/catalog','#/procurement','#/inventory','#/production-execution/mine','#/production-workload','#/team','#/reports','#/handling-groups'])assert(seen.includes(route),`Important destination missing: ${route}`)
 assert(seen.length>=48,'The new navigation unexpectedly removed existing tools')
 // A deep-link activates the exact related page and only its section, even if it is normally in More.
 await p.goto(f.server.base+'/#/production/workflows');await p.waitForFunction(()=>document.querySelector('#section-links [aria-current=page]')?.getAttribute('href')==='#/production/workflows')
 assert.equal(await p.locator('#nav [aria-current=true]').getAttribute('data-nav-section'),'production')
 assert.equal(await p.locator('#section-links [aria-current=page]').isVisible(),true)
 const more=p.locator('#section-links .section-more summary');await more.click();assert.equal(await p.locator('#section-links .section-more').getAttribute('open'),'')
 await p.keyboard.press('Escape');assert.equal(await p.locator('#section-links .section-more').getAttribute('open'),null)
 const job=f.db.prepare('SELECT id FROM jobs ORDER BY id LIMIT 1').get();assert(job)
 await p.goto(f.server.base+'/#/work-order/job/'+job.id);await p.waitForFunction(()=>document.querySelector('#section-links [aria-current=page]')?.getAttribute('href')==='#/board')
 assert.equal(await p.locator('#nav [aria-current=true]').getAttribute('data-nav-section'),'orders')
 for(const selector of ['#theme-toggle','#app-language','#new-trigger','#search-trigger','#profile-link'])assert.equal(await p.locator(selector).isVisible(),true,`${selector} missing`)
 const theme=await p.locator('html').getAttribute('data-theme');await p.locator('#theme-toggle').selectOption(theme==='dark'?'glass':'dark');await p.waitForFunction(previous=>document.documentElement.dataset.theme!==previous,theme)
 assert.equal(await p.locator('#nav [aria-current=true]').getAttribute('data-nav-section'),'orders')
 const nextTheme=await p.locator('html').getAttribute('data-theme');await p.reload();await p.waitForFunction(expected=>document.documentElement.dataset.theme===expected&&!!document.querySelector('#section-links [aria-current=page]'),nextTheme)
 await p.locator('#theme-toggle').selectOption(theme);await p.waitForFunction(previous=>document.documentElement.dataset.theme!==previous,nextTheme)
 if(process.env.PSC_NAV_AUDIT_DIR){mkdirSync(process.env.PSC_NAV_AUDIT_DIR,{recursive:true});await p.screenshot({path:join(process.env.PSC_NAV_AUDIT_DIR,'owner-order-wide.png'),animations:'disabled'})}
 await owner.end()
 const mobile=await open(f.manager.cookie,'en',390),m=mobile.page
 await m.goto(f.server.base+'/#/inventory');await m.waitForFunction(()=>document.querySelector('#section-select')?.value==='warehouse')
 assert.equal(await m.locator('#section-select').isVisible(),true)
 await m.locator('#section-select').selectOption('production');await m.waitForFunction(()=>document.querySelector('#section-select')?.value==='production'&&location.hash==='#/production-execution/mine')
 assert(await m.locator('html').evaluate(el=>el.scrollWidth<=el.clientWidth+2),'Mobile document overflows')
 await m.locator('#section-links .section-more summary').click();const route=m.locator('#section-links [href="#/production-workload"]');await route.click();await m.waitForFunction(()=>location.hash==='#/production-workload'&&document.querySelector('#section-links [aria-current=page]')?.getAttribute('href')==='#/production-workload')
 assert.equal(await m.locator('#section-links [aria-current=page]').getAttribute('href'),'#/production-workload')
 assert.equal(await m.locator('#section-links [aria-current=page]').isVisible(),true)
 assert(await m.locator('html').evaluate(el=>el.scrollWidth<=el.clientWidth+2),'Mobile report overflows')
 if(process.env.PSC_NAV_AUDIT_DIR)await m.screenshot({path:join(process.env.PSC_NAV_AUDIT_DIR,'manager-mobile.png'),animations:'disabled'})
 await mobile.end()
 const staff=await open(f.worker.cookie,'ru',1024),s=staff.page
 await s.goto(f.server.base+'/#/production-execution/mine');await s.locator('#section-links [aria-current=page]').waitFor();assert.equal(await s.locator('#nav [aria-current=true]').getAttribute('data-nav-section'),'production')
 assert.equal(await s.locator('#section-links [href="#/production-workload"]').count(),0)
 await s.locator('#section-select').selectOption('settings');await s.waitForFunction(()=>document.querySelector('#section-select')?.value==='settings')
 assert.equal(await s.locator('#section-links [href="#/team"]').count(),0)
 assert.equal(await s.locator('#section-links [href="#/admin/updates"]').count(),0)
 assert(await s.locator('html').evaluate(el=>el.scrollWidth<=el.clientWidth+2),'1024px document overflows')
 await staff.end()
 console.log('Navigation integration: nine visible sections, unique destinations, direct detail route, More+Escape, persistent theme, RU desktop/EN mobile/staff intermediate, no external traffic.')
}catch(e){console.error(redact(e.stack||e,f.secrets));process.exitCode=1}
finally{await browser?.close();await f.close()}
