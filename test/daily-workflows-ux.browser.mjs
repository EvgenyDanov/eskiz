/** Real owner/manager mobile/desktop board and stock UX, synthetic local server only. */
import assert from 'node:assert/strict'
import {mkdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {isolateBrowser,redact} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools/node_modules/playwright/index.mjs')).href)
const f=await makeStatsFixture();let browser
try{
 const contact=await f.expect(200,'/contacts',{name:'Клиент Север'})
 const a=await f.expect(200,'/jobs',{contact_id:contact.id,title:'Тестовая Футболка Алена'})
 const b=await f.expect(200,'/jobs',{contact_id:contact.id,title:'Другое изделие'})
 const wh=(await f.expect(201,'/inventory/warehouses',{code:'DAILY-WH',name:'Склад теста'})).warehouse
 const v=(await f.expect(201,'/inventory/items/'+f.variant.item_id+'/variants',{sku:'UX-EXACT-L',parameters:{size:'L'}})).variant
 for(const [x,n] of [[v,7],[f.variant,8]])await f.expect(201,'/inventory/documents',{kind:'opening',request_id:randomUUID(),reason:'Синтетический остаток',lines:[{warehouse_id:wh.id,variant_id:x.id,quantity_minor:n,revision:0}]})
 const snap=()=>JSON.stringify(['jobs','inventory_documents','inventory_positions'].map(t=>f.db.prepare('SELECT * FROM '+t).all()))
 const before=snap()
 browser=await chromium.launch({headless:true,executablePath:process.env.PSC_CHROMIUM_PATH||process.env.PSC_CHROMIUM_EXECUTABLE,chromiumSandbox:false})
 const managerLogin=await fetch(f.server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'stats-manager@example.test',password:f.secrets[1]})});assert.equal(managerLogin.status,200)
 const managerCookie=managerLogin.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
 for(const [role,cookie,mobile,language,theme] of [['owner',f.owner,false,'ru','light'],['manager',managerCookie,true,'en','dark'],['staff',f.worker.cookie,true,'ru','dark']]){
  const context=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:950},isMobile:mobile,hasTouch:mobile,colorScheme:theme,serviceWorkers:'block'}),evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},isolation=await isolateBrowser(context,f.server.base,evidence),page=await context.newPage(),errors=[]
  page.on('pageerror',e=>errors.push(String(e.message||e)))
  await context.addCookies([{name:'psc_session',value:cookie.match(/psc_session=([^;]+)/)[1],url:f.server.base,httpOnly:true,sameSite:'Lax'}])
  await context.addInitScript(({language,theme})=>{localStorage.setItem('eskiz-interface-language',language);localStorage.setItem('psc-theme',theme)},{language,theme})
  await page.goto(f.server.base+'/#/board');await page.locator('#board-search').waitFor()
  if(await page.locator('html').getAttribute('data-theme')!==theme){await page.locator('#theme-toggle').click();await page.waitForFunction(t=>document.documentElement.dataset.theme===t,theme)}
  const search=page.locator('#board-search');await search.fill('футболка алёна');await page.locator('.jcard').filter({hasText:'Тестовая Футболка Алена'}).waitFor();assert.equal(await page.locator('.jcard').count(),1)
  await page.locator('[data-mode=list]').click();await page.locator('.board-row-link').waitFor();assert.equal(await page.locator('.board-row-link').count(),1);assert.equal(await page.locator('.board-row-link').getAttribute('href'),'#/work-order/job/'+a.id)
  assert.equal(await page.locator('[data-mode=list]').getAttribute('aria-pressed'),'true')
  await search.fill('no-such-order');assert.equal(await page.locator('.board-row-link').count(),0)
  await page.locator('#board-reset').click();await page.locator('.board-row-link').filter({hasText:'Другое изделие'}).waitFor();assert.equal(await page.locator('#board-search').inputValue(),'')
  if(mobile){const box=await page.locator('[data-mode=list]').evaluate(e=>{const r=e.getBoundingClientRect();return {width:r.width,height:r.height,left:r.left,right:r.right,innerWidth,display:getComputedStyle(e.parentElement.parentElement).display,minHeight:getComputedStyle(e).minHeight,chain:[e,e.parentElement,e.parentElement.parentElement,e.parentElement.parentElement.parentElement,e.closest('#view'),e.closest('.main')].map(x=>({cls:x.className,w:x.getBoundingClientRect().width,scroll:x.scrollWidth,cssW:getComputedStyle(x).width,minW:getComputedStyle(x).minWidth,maxW:getComputedStyle(x).maxWidth}))}});assert(box.height>=48&&box.left>=0&&box.right<=box.innerWidth,JSON.stringify(box))}
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'board list overflows')
  if(process.env.PSC_UX_SCREENSHOTS){mkdirSync(process.env.PSC_UX_SCREENSHOTS,{recursive:true});await page.screenshot({path:join(process.env.PSC_UX_SCREENSHOTS,'board-'+role+'.png')})}
  await page.goto(f.server.base+'/#/inventory');await page.locator('#inv-search input').waitFor()
  await page.locator('#inv-search input').fill('ux-exact');await page.locator('#inv-search button[type=submit]').click()
  await page.locator('.inv-list').getByText(/UX-EXACT-L/).waitFor();assert.equal(await page.locator('.inv-list .inv-row').count(),1);assert.match(await page.locator('.inv-result-count').last().innerText(),/1/)
  assert.equal(await page.locator('.inv-list').getByText(/PRIVATE-STATS-SKU/).count(),0)
  await page.locator('#inv-tab-journal').click();await page.locator('.inv-list').getByText(/UX-EXACT-L/).waitFor();assert.equal(await page.locator('[data-document-id]').count(),1)
  if(role==='staff')assert.equal(await page.locator('[data-action=reverse]').count(),0)
  await page.locator('.inv-search-tools [data-action=clear]').click();await page.locator('.inv-list').getByText(/PRIVATE-STATS-SKU/).waitFor();assert.equal(await page.locator('#inv-search input').inputValue(),'')
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'inventory overflows')
  if(process.env.PSC_UX_SCREENSHOTS)await page.screenshot({path:join(process.env.PSC_UX_SCREENSHOTS,'stock-'+role+'.png')})
  await isolation.waitForIdle();await isolation.close();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[]);await context.close()
 }
 assert.equal(snap(),before)
 console.log('Daily UX actual local API: owner desktop light RU, manager mobile dark EN, staff mobile RU; order search/list/reset, exact stock/journal and no physical changes.')
}catch(e){console.error(redact(e.stack||e,f.secrets));process.exitCode=1}finally{await browser?.close();await f.close()}
