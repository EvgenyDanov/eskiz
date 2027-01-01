import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {join} from 'node:path'
import {mkdirSync} from 'node:fs'
import {makeIdentityFixture} from './helpers/order-identity-fixture.mjs'
import {isolateBrowser} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE).href)
const f=await makeIdentityFixture(),browser=await chromium.launch({executablePath:process.env.PSC_CHROMIUM_PATH||undefined,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']})
const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},contexts=[],shots=process.env.PSC_CREATE_MENU_SCREENSHOTS
if(shots)mkdirSync(shots,{recursive:true})
const tables=['jobs','estimates','invoices','contacts','inventory_items','inventory_documents','production_demands','warehouse_transfer_tasks','quarantine_reports']
const snapshot=()=>JSON.stringify(tables.map(t=>[t,f.db.prepare('SELECT count(*) n FROM '+t).get().n]))
const baseline=snapshot()
const make=async(cookie,mobile,lang,theme)=>{
 const context=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,locale:lang==='ru'?'ru-RU':'en-GB',serviceWorkers:'block',colorScheme:theme})
 const iso=await isolateBrowser(context,f.server.base,evidence),page=await context.newPage(),errors=[];contexts.push({context,iso,errors});page.on('pageerror',e=>errors.push(e.message))
 await context.addCookies([{name:'psc_session',value:cookie.match(/psc_session=([^;]+)/)[1],url:f.server.base,httpOnly:true,sameSite:'Lax'}])
 await context.addInitScript(({lang,theme})=>{localStorage.setItem('eskiz-interface-language',lang);localStorage.setItem('psc-theme',theme)},{lang,theme})
 return page
}
const keys=p=>p.locator('.create-dialog [data-create-action]').evaluateAll(nodes=>nodes.map(x=>x.dataset.createAction))
const open=async p=>{await p.locator('#new-trigger').click();await p.locator('.create-dialog').waitFor();return p.locator('.create-dialog')}
const choose=async(p,key,selector)=>{const modal=await open(p),link=modal.locator('[data-create-action="'+key+'"]');if(!await link.isVisible())await link.locator('xpath=ancestor::details').locator('summary').click();await link.click();await p.locator(selector).waitFor({state:'visible'});assert.equal(await p.locator('.create-dialog').count(),0)}
const close=async p=>{await p.keyboard.press('Escape');await p.locator('[role=dialog]').waitFor({state:'detached'})}
const shot=async(p,n)=>{if(shots)await p.screenshot({path:join(shots,n+'.png'),animations:'disabled'})}
try{
 for(const [role,cookie,mobile,lang,theme] of [['owner',f.owner,false,'ru','light'],['manager',f.manager,true,'ru','dark'],['staff',f.staff,true,'en','light']]){
  const p=await make(cookie,mobile,lang,theme)
  await p.goto(f.server.base+'/#/');await p.locator('.daily-workspace').waitFor()
  const modal=await open(p),allowed=role==='staff'?['newjob','customer','defect','estimate']:['newjob','invoice','customer','catalog','transfer','defect','replenish','estimate']
  assert.deepEqual(await keys(p),allowed);assert.equal(await modal.locator('details[open]').count(),0)
  assert.equal(await modal.locator('a:visible').count(),role==='staff'?2:3)
  assert.equal(await modal.locator('[data-create-action=newjob]').evaluate(e=>e===document.activeElement),true)
  assert.equal(await modal.locator('h3').innerText(),lang==='ru'?'Создать':'Create')
  assert(await modal.evaluate(e=>e.scrollWidth<=e.clientWidth+1&&e.clientWidth<=480))
  assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2))
  assert.equal(await p.locator('html').getAttribute('data-theme'),theme)
  await shot(p,role+'-'+theme+'-home')
  // Focus traverse to a collapsed group, using only Tab and Enter.
  let found=false
  for(let i=0;i<15;i++){await p.keyboard.press('Tab');if(await p.evaluate(()=>document.activeElement?.matches('.create-more summary'))){found=true;break}}
  assert(found,'keyboard can reach collapsed group');await p.keyboard.press('Enter');assert.equal(await modal.locator('details[open]').count(),1)
  await close(p);assert.equal(await p.locator('#new-trigger').evaluate(e=>e===document.activeElement),true)
  // Actual entry forms, not just static route names. Cancel all without mutation.
  await choose(p,'newjob','#order-create')
  if(role==='owner'){
   const title=p.locator('#order-create [name=title]');await title.fill('Synthetic unsaved UI draft')
   const current=await open(p);await current.locator('[data-create-action=newjob]').click();assert.equal(await p.locator('.create-dialog').count(),0);assert.equal(await title.inputValue(),'Synthetic unsaved UI draft')
   const menu=await open(p);await menu.locator('[data-create-group=quotes] summary').click();await menu.locator('[data-create-action=estimate]').click();await p.getByRole('dialog').getByRole('button',{name:'Выйти со страницы'}).waitFor()
   await p.getByRole('dialog').getByRole('button',{name:'Отмена',exact:true}).click();assert.equal(await title.inputValue(),'Synthetic unsaved UI draft')
   const again=await open(p);await again.locator('[data-create-group=quotes] summary').click();await again.locator('[data-create-action=estimate]').click();await p.getByRole('dialog').getByRole('button',{name:'Выйти со страницы'}).click();await p.locator('#g-picker').waitFor()
  }else await choose(p,'estimate','#g-picker')
  if(role!=='staff')await choose(p,'invoice','#di-order')
  await choose(p,'customer','#customer-more');await close(p)
  if(role!=='staff'){
   await choose(p,'catalog','#cat-dialog-form');assert.equal(await p.locator('#cat-dialog-form [name=product_type]').locator('option[value=service]').count(),1);await close(p)
   // Direct entry is consumed so refresh or another filter never reopens it.
   assert.equal(new URL(p.url()).hash,'#/catalog')
   await choose(p,'transfer','#wt-form');await close(p)
   await choose(p,'replenish','#pd-form');assert.equal(await p.locator('#pd-source option[value=manufactured]').count(),1);assert.equal(await p.locator('#pd-source option[value=purchased]').count(),1);await close(p)
  }
  await choose(p,'defect','#q-form');await close(p)
  await p.goto(f.server.base+'/#/inventory');await p.locator('.inventory').waitFor()
  const ops=await open(p);assert.equal(await ops.locator('[data-create-group=operations]').evaluate(el=>el.open),true)
  assert.equal(await ops.locator('[data-create-action=defect]').isVisible(),true);assert.equal(await ops.locator('[data-create-action=transfer]').count(),role==='staff'?0:1)
  assert(!/mockup|follow-up|automatic|store|messages/i.test(await ops.innerText()))
  await shot(p,role+'-'+theme+'-warehouse');await close(p)
 }
 assert.equal(snapshot(),baseline,'opening or cancelling all create forms does not create records')
 for(const {iso,errors} of contexts){await iso.waitForIdle();assert.deepEqual(errors,[])}
 assert.deepEqual(evidence.blockedRequests,[]);assert.deepEqual(evidence.networkErrors,[])
 console.log('PASS owner RU desktop light, manager RU mobile dark, staff EN mobile light: compact create actions, role filters, keyboard/focus, real entry forms, dirty guard, contextual warehouse, no writes')
}finally{for(const {context,iso} of contexts){await iso.close();await context.close()}await browser.close();await f.close()}
