/** Synthetic before/after audit of actual order entry points and permission-aware UI.
 * Set PSC_AUDIT_REPO to another clean checkout for baseline screenshots.
 */
import assert from 'node:assert/strict'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {mkdirSync} from 'node:fs'
import {pathToFileURL,fileURLToPath} from 'node:url'
const repo=process.env.PSC_AUDIT_REPO||fileURLToPath(new URL('../..',import.meta.url))
const {makeStatsFixture}=await import(pathToFileURL(join(repo,'test/helpers/production-stats-fixture.mjs')).href)
const {isolateBrowser,redact}=await import(pathToFileURL(join(repo,'test/browser/isolation.mjs')).href)
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools/node_modules/playwright/index.mjs')).href)
const out=resolve(process.env.PSC_ORDER_AUDIT_SCREENSHOTS||join(tmpdir(),'eskiz-order-structure'))
mkdirSync(out,{recursive:true})
const f=await makeStatsFixture();let browser
try{
 const sample=f.db.prepare('SELECT id FROM jobs ORDER BY id LIMIT 1').get().id
 const empty=Number(f.db.prepare("INSERT INTO jobs(job_number,title,status,stage) VALUES('J-UX-EMPTY','Синтетический заказ без позиций','active','new')").run().lastInsertRowid)
 browser=await chromium.launch(process.env.PSC_CHROMIUM_PATH?{headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false}:{channel:'chrome',headless:true,chromiumSandbox:true})
 let screens=0
 for(const [role,cookie,w,lang,theme] of [['owner',f.owner,1440,'ru','light'],['manager',f.manager.cookie,390,'en','dark'],['staff',f.worker.cookie,390,'ru','light']]){
  const context=await browser.newContext({viewport:{width:w,height:w<600?844:980},isMobile:w<600,hasTouch:w<600,serviceWorkers:'block',colorScheme:theme,locale:lang==='ru'?'ru-RU':'en-US'})
  const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},guard=await isolateBrowser(context,f.server.base,evidence)
  const p=await context.newPage(),errors=[];p.on('pageerror',e=>errors.push(String(e.message||e)))
  await context.addCookies([{name:'psc_session',value:cookie.match(/psc_session=([^;]+)/)[1],url:f.server.base,httpOnly:true,sameSite:'Lax'}])
  await p.addInitScript(({lang,theme})=>{localStorage.setItem('eskiz-interface-language',lang);localStorage.setItem('psc-theme',theme)},{lang,theme})
  const routes=[['home','/','.daily-workspace'],['workspace-filled','/work-order/job/'+sample,'.ow'],['workspace-empty','/work-order/job/'+empty,'.ow'],['job-detail','/jobs/'+sample,'#stage']]
  if(role!=='staff')routes.push(['dashboard','/dashboard','.kpis'],['sales-board','/orders','#board'],['production-board','/board','#board'])
  for(const [name,path,ready] of routes){
   await p.goto(f.server.base+'/#'+path);await p.locator(ready).first().waitFor()
   await p.waitForTimeout(140)
   assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),role+' '+name+': horizontal overflow')
   await p.screenshot({path:join(out,role+'-'+name+'.png'),animations:'disabled',fullPage:true});screens++
   if(process.env.PSC_STRUCTURE_ASSERTS&&name==='home'){
    assert.equal(await p.locator('.daily-workspace a[href]').count()>0,true)
    if(role==='staff')assert.equal(await p.locator('.home-overview').evaluate(x=>x.open),false)
    else assert.equal(await p.locator('.home-priority #hm-need').count(),1)
   }
   if(process.env.PSC_STRUCTURE_ASSERTS&&name.startsWith('workspace')){
    assert.equal(await p.locator('.ow-hero .ow-hero-details').count(),1)
    assert.equal(await p.locator('.ow-tabs [aria-selected=true]').count(),1)
    const tab=p.locator('.ow-tabs [aria-selected=true]');await tab.focus();await p.keyboard.press('ArrowRight')
    assert.notEqual(await p.locator('.ow-tabs [aria-selected=true]').getAttribute('id'),'ow-tab-overview')
    if(role==='staff')assert.equal(await p.locator('#ow-tab-finance').count(),0)
   }
   if(process.env.PSC_STRUCTURE_ASSERTS&&name==='sales-board'){
    const cards=p.locator('#board .jcard');const total=await cards.count();assert(total>0)
    const input=p.locator('#ob-search');await input.fill('ABSENT-UX-CODE-76443')
    assert.equal(await cards.count(),0);assert.equal(await p.locator('#ob-clear').isEnabled(),true)
    await p.locator('#ob-clear').click();assert.equal(await cards.count(),total)
    const code=await cards.first().locator('.jc-num').innerText();await input.fill(code);assert(await cards.count()>0)
    await cards.first().focus();await p.keyboard.press('Enter');await p.locator('#ob-stage').waitFor()
    await p.keyboard.press('Escape');await p.getByRole('dialog').waitFor({state:'detached'})
    await p.locator('#ob-clear').click()
   }
   if(process.env.PSC_STRUCTURE_ASSERTS&&name==='production-board'){
    assert.equal(await p.locator('label[for=bassign]').count(),1)
    if(await p.locator('#bstatus').count())assert.equal(await p.locator('label[for=bstatus]').count(),1)
   }
   if(process.env.PSC_STRUCTURE_ASSERTS&&name==='dashboard'){
    assert(await p.locator('.dashboard-record-link').count()>0)
    await p.locator('.dashboard-record-link').first().focus()
    await p.keyboard.press('Enter');await p.waitForURL(/#\/(jobs|invoices)\/\d+/)
   }
   if(process.env.PSC_STRUCTURE_ASSERTS&&name==='job-detail'){
    const order=await p.locator('#view').evaluate(root=>({facts:[...root.querySelectorAll('.job-detail-facts')].length,art:!!root.querySelector('#art-list'),precedence:!!(root.querySelector('.job-detail-facts')?.compareDocumentPosition(root.querySelector('#art-list'))&Node.DOCUMENT_POSITION_FOLLOWING)}))
    assert.deepEqual(order,{facts:1,art:true,precedence:true})
    await p.locator('#edit').click();await p.locator('.order-header-edit').waitFor()
    assert.equal(await p.locator('#job-customer').isDisabled(),true)
    await p.screenshot({path:join(out,role+'-job-header-edit.png'),animations:'disabled'});screens++
    await p.keyboard.press('Escape');await p.locator('.order-header-edit').waitFor({state:'detached'})
   }
  }
  await guard.waitForIdle();await guard.close();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[]);await context.close()
 }
 console.log('PASS order structure audit:',screens,'screens, owner/manager/staff, RU/EN, light/dark, desktop/mobile, filled/empty orders, scoped routes',out)
}catch(e){console.error(redact(e.stack||e,f.secrets));process.exitCode=1}
finally{await browser?.close();await f.close()}
