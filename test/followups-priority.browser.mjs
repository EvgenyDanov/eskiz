/** Browses the actual authenticated UI against an isolated synthetic database.
 * Exercises zero/populated reminders, desktop/mobile, both themes, and creation entry points.
 * Email POSTs are intercepted; no external messages are sent. */
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {makeIdentityFixture} from './helpers/order-identity-fixture.mjs'
import {isolateBrowser} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE).href)
const f=await makeIdentityFixture()
const browser=await chromium.launch({executablePath:process.env.PSC_CHROMIUM_PATH||undefined,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']})
const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},screens=process.env.PSC_FOLLOWUPS_SCREENSHOTS
if(screens)mkdirSync(screens,{recursive:true})
const shot=async(p,name)=>{if(screens)await p.screenshot({path:join(screens,name+'.png'),fullPage:true,animations:'disabled'})}
const empty=()=>{
 f.db.exec(`UPDATE invoices SET status='void'; UPDATE estimates SET status='draft'; UPDATE jobs SET status='complete',stage='complete',created_at=datetime('now');`)
}
const populate=()=>{
 const id=f.contact
 const e=Number(f.db.prepare("INSERT INTO estimates(contact_id,estimate_number,status,subtotal,tax,total,sent_at,created_at) VALUES(?,'FU-Q-123','sent',1000,0,1000,datetime('now','-6 day'),datetime('now','-6 day'))").run(id).lastInsertRowid)
 const inv=Number(f.db.prepare("INSERT INTO invoices(contact_id,invoice_number,status,amount_due,amount_paid,due_date) VALUES(?,'FU-I-123','unpaid',5000,1000,date('now','-2 days'))").run(id).lastInsertRowid)
 const future=Number(f.db.prepare("INSERT INTO invoices(contact_id,invoice_number,status,amount_due,amount_paid,due_date) VALUES(?,'FU-I-FUTURE','unpaid',100,0,date('now','+5 days'))").run(id).lastInsertRowid)
 const job=Number(f.db.prepare("INSERT INTO jobs(contact_id,job_number,title,status,stage,due_date,created_at) VALUES(?,'FU-J-123','Худи на заказ · synthetic', 'active','art_approval',date('now','+5 days'),datetime('now','-40 days'))").run(id).lastInsertRowid)
 f.db.prepare("INSERT INTO art_versions(job_id,version,status,filename,mime,sent_at) VALUES(?,2,'sent','synthetic.png','image/png',datetime('now','-3 days'))").run(job)
 return {e,inv,job,future,id}
}
const bounds=async(p,selector)=>{
 const bad=await p.locator(selector).evaluateAll(nodes=>nodes.filter(n=>!!n.getClientRects().length).filter(n=>{const r=n.getBoundingClientRect();return r.left< -2||r.right>innerWidth+2||n.scrollWidth>n.clientWidth+3&&getComputedStyle(n).overflowX==='visible'}).map(n=>n.className||n.tagName))
 assert.deepEqual(bad,[],'visible items fit the viewport')
 assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'no page horizontal overflow')
}
const cancel=async p=>{await p.keyboard.press('Escape');await p.locator('[role=dialog]').waitFor({state:'detached'})}
const cases=[[1440,'ru','dark'],[390,'ru','light'],[360,'en','dark'],[1440,'en','light']]
let ids
try{
 f.db.prepare("INSERT INTO settings (key,value) VALUES('currency','RUB') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run()
 f.db.prepare("INSERT INTO settings (key,value) VALUES('locale','ru-RU') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run()
 empty()
 for(const populated of [false,true]){
  if(populated)ids=populate()
  const data=await f.expect(200,'/api/followups',undefined,f.owner)
  assert.equal(data.overdue.length,populated?1:0)
  assert.equal(data.proofs.length,populated?1:0)
  assert.equal(data.stale.length,populated?1:0)
  if(populated){
   assert.equal(data.overdue[0].id,ids.inv);assert.equal(data.totals.overdue,4000)
   assert(data.reorder.some(c=>c.id===ids.id))
  }else assert.equal(data.reorder.length,0)
  for(const [width,lang,theme] of cases){
   const ctx=await browser.newContext({viewport:{width,height:width<500?844:900},isMobile:width<500,hasTouch:width<500,locale:lang==='ru'?'ru-RU':'en-GB',serviceWorkers:'block',colorScheme:theme})
   const iso=await isolateBrowser(ctx,f.server.base,evidence),p=await ctx.newPage(),errors=[],writes=[]
   try{
    p.on('pageerror',e=>errors.push(e.message))
    await ctx.addCookies([{name:'psc_session',value:f.manager.match(/psc_session=([^;]+)/)[1],url:f.server.base,httpOnly:true,sameSite:'Lax'}])
    await ctx.addInitScript(({lang,theme})=>{localStorage.setItem('eskiz-interface-language',lang);localStorage.setItem('psc-theme',theme)},{lang,theme})
    // Never allow a reminder to leave the synthetic browser.
    await ctx.route(/\/api\/(estimates|invoices)\/\d+\/nudge$/,async route=>{
     assert.equal(route.request().method(),'POST');writes.push({url:new URL(route.request().url()).pathname,body:route.request().postDataJSON()})
     await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({delivered:false})})
    })
    await p.goto(f.server.base+'/#/followups')
    await p.locator('#fu-body').waitFor()
    await iso.waitForIdle({quietMs:300,timeoutMs:10000})
    assert.equal(await p.locator('html').getAttribute('lang'),lang)
    assert.equal(await p.locator('html').getAttribute('data-theme'),theme)
    assert.equal(await p.locator('.fu-kpis .kpi').count(),3)
    assert.deepEqual(await p.locator('.fu-kpis .kpi .lbl').allTextContents(),lang==='ru'?['Просроченная задолженность','Заказы на согласовании','Повторные клиенты']:['Overdue money','Orders awaiting customer approval','Repeat customers'])
    assert.equal(await p.locator('#fu-quotes').evaluate(n=>n.open),false)
    const order=await p.locator('#fu-body').evaluate(n=>[...n.querySelectorAll('.fu-invoices,.fu-proofs,.fu-customers,.fu-quotes')].map(e=>[...e.classList].find(c=>['fu-invoices','fu-proofs','fu-customers','fu-quotes'].includes(c))))
    assert.deepEqual(order,['fu-invoices','fu-proofs','fu-customers','fu-quotes'])
    assert.equal(await p.locator('.fu-overdue-list .fu-item').count(),data.overdue.length)
    assert.equal(await p.locator('.fu-proofs .fu-item').count(),data.proofs.length)
    assert.equal(await p.locator('.fu-customers .fu-item').count(),data.reorder.length)
    assert.equal(await p.locator('.fu-overdue-list').getByText('FU-I-FUTURE').count(),0,'not-yet-due invoice must not be shown as overdue');assert.equal(await p.locator('.fu-upcoming').getByText('FU-I-FUTURE').count(),populated?1:0,'upcoming invoice appears separately')
    await bounds(p,'.fu-kpis .kpi,.fu-panel,.fu-panel .fu-item,.fu-panel .btn,.fu-quotes')
    await shot(p,`${width}-${lang}-${theme}-${populated?'populated':'empty'}`)
    if(!populated){
      for(const selector of ['.fu-invoices','.fu-proofs','.fu-customers'])assert(await p.locator(selector).evaluate(n=>n.getBoundingClientRect().height<180),'empty states are compact')
    }else{
      assert(await p.locator('.fu-invoices a[href="#/invoices/'+ids.inv+'"]').isVisible())
      assert(await p.locator('.fu-proofs a[href="#/jobs/'+ids.job+'"]').isVisible())
      assert(await p.locator('.fu-customers a[href="#/contacts/'+ids.id+'"]').isVisible())
      await p.locator('.fu-invoices [data-nudge-inv]').click()
      await p.locator('[role=dialog]').waitFor()
      assert((await p.locator('[role=dialog]').innerText()).includes(lang==='ru'?'отменить отправку нельзя':'cannot be undone'))
      await cancel(p);assert.equal(writes.length,0)
    }
    await p.locator('#fu-quotes summary').focus();await p.keyboard.press('Enter')
    assert.equal(await p.locator('#fu-quotes').evaluate(n=>n.open),true)
    assert(await p.locator('#fu-quotes a[href="#/estimates"]').isVisible())
    await bounds(p,'.fu-quotes,.fu-quote-body,.fu-quote-body .fu-item,.fu-quote-body .btn')
    if(populated){
      const quote=p.locator('#fu-quotes a[href="#/estimates/'+ids.e+'"]')
      assert(await quote.isVisible(),'existing quote remains available')
      await p.locator('#fu-quotes [data-nudge-est]').click();await p.locator('[role=dialog]').waitFor()
      await p.locator('#yes').click();await iso.waitForIdle({quietMs:800,timeoutMs:10000})
      assert.deepEqual(writes,[{url:'/api/estimates/'+ids.e+'/nudge',body:{recipient_revision:Number(data.stale[0].recipient_revision||0)}}])
      assert.equal(await p.locator('#fu-quotes').evaluate(n=>n.open),true,'refresh preserves open quote disclosure')
    }else assert(await p.locator('#fu-quotes').evaluate(n=>n.getBoundingClientRect().height<200))
    await p.goto(f.server.base+'/#/dashboard')
    await p.locator('.dashboard-work').waitFor();await iso.waitForIdle({quietMs:300,timeoutMs:10000})
    assert.equal(await p.locator('#dashboard-new').getAttribute('href'),'#/do/job')
    assert.equal(await p.locator('.dashboard-sales').evaluate(n=>n.open),false)
    assert.deepEqual(await p.locator('.dashboard-summary .kpi .lbl').allTextContents(),lang==='ru'?['Выручка за месяц','Неоплачено','Активные заказы','Сроки заказов']:['Revenue MTD','Outstanding','Active orders','Orders due soon'])
    await p.locator('.dashboard-sales summary').click();assert(await p.locator('.dashboard-sales a[href="#/estimates"]').isVisible())
    await p.goto(f.server.base+'/#/');await p.locator('.daily-workspace').waitFor();await iso.waitForIdle({quietMs:300,timeoutMs:10000})
    assert.deepEqual(await p.locator('.daily-workspace [data-workspace-action]').evaluateAll(nodes=>nodes.map(n=>n.dataset.workspaceAction)),['/board','/invoices','/contacts','/followups'])
    await p.locator('#new-trigger').click()
    await p.locator('.create-dialog').waitFor()
    assert(await p.locator('[data-create-action=invoice]').isVisible())
    assert.equal(await p.locator('[data-create-action=estimate]').isVisible(),false)
    await p.locator('[data-create-group=quotes] summary').click();assert(await p.locator('[data-create-action=estimate]').isVisible())
    await cancel(p)
    assert.deepEqual(errors,[])
    console.log('PASS',populated?'populated':'empty',width,lang,theme)
   }finally{await iso.close();await ctx.close()}
  }
 }
 assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
}finally{await browser.close();await f.close()}
