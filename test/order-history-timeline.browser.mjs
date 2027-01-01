/** Synthetic browser fixture for order history; no production records or external requests. */
import assert from 'node:assert/strict'
import {mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {pathToFileURL} from 'node:url'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {isolateBrowser,redact} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools/node_modules/playwright/index.mjs')).href)
const f=await makeStatsFixture({PSC_TIMEZONE:'Europe/Moscow'})
const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]}
let browser
try {
  f.db.prepare('INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)').run('locale','ru-RU')
  f.db.prepare('INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)').run('timezone','Europe/Moscow')
  const c=await f.expect(200,'/contacts',{name:'Студия Маяк'}),j=await f.expect(200,'/jobs',{contact_id:c.id,title:'Футболки для команды'})
  const prod=f.db.prepare('INSERT INTO production_events(job_id,actor,action,detail,created_at) VALUES(?,?,?,?,?)')
  prod.run(j.id,'Анна','workflow.added','{}','2026-12-29 08:15:00')
  prod.run(j.id,'Михаил','task.complete','{}','2026-12-29 21:15:00')
  prod.run(j.id,'Анна','schedule.changed','{}','2026-12-30 06:20:00')
  prod.run(j.id,'<PRIVATE_ACTOR>','<img src=x onerror=alert(1)>','{}','2026-12-30 06:35:00')
  f.db.prepare('INSERT INTO shipping_scopes(scope,revision) VALUES(?,1)').run('job:'+j.id)
  const ship=f.db.prepare("INSERT INTO shipping_records(scope,job_id,kind,carrier,tracking_number,status,created_at) VALUES(?,?,?,?,?,'recorded',?)").run('job:'+j.id,j.id,'carrier','Служба доставки','TEST-2026','2026-12-30 09:00:00')
  f.db.prepare("INSERT INTO shipping_events(shipment_id,actor,action,after_json,created_at) VALUES(?,?,?,'{}',?)").run(Number(ship.lastInsertRowid),'Анна','record','2026-12-30 09:00:00')
  browser=await chromium.launch({headless:true,executablePath:process.env.PSC_CHROMIUM_PATH||process.env.PSC_CHROMIUM_EXECUTABLE,chromiumSandbox:false})
  const url=f.server.base+'/#/work-order/job/'+j.id+'?tab=documents'
  for(const [name,width,theme,language,cookie] of [['desktop-light',1440,'light','ru',f.owner],['desktop-dark',1440,'dark','ru',f.owner],['mobile-light',390,'light','ru',f.owner],['mobile-dark',360,'dark','en',f.worker.cookie]]) {
    const ctx=await browser.newContext({viewport:{width,height:900},colorScheme:theme,serviceWorkers:'block'}),guard=await isolateBrowser(ctx,f.server.base,evidence)
    try{
      await ctx.addCookies(cookie.split('; ').map(s=>{const i=s.indexOf('=');return {name:s.slice(0,i),value:s.slice(i+1),url:f.server.base}}))
      await ctx.addInitScript(({theme,language})=>{localStorage.setItem('eskiz-interface-language',language);localStorage.setItem('psc-theme',theme)}, {theme,language})
      const p=await ctx.newPage(),errors=[];p.on('pageerror',e=>errors.push(String(e.message||e)))
      await p.goto(url);await p.locator('#ow-panel-documents:not([hidden])').waitFor()
      if(await p.locator('html').getAttribute('data-theme')!==theme){await p.locator('#theme-toggle').click();await p.locator('html[data-theme="'+theme+'"]').waitFor()}
      const panel=p.locator('#ow-panel-documents'),tabs=p.locator('.ow-tabs')
      await panel.getByText('Анна',{exact:false}).first().waitFor()
      await tabs.scrollIntoViewIfNeeded()
      if(process.env.ESKIZ_TIMELINE_SCREENSHOTS){mkdirSync(process.env.ESKIZ_TIMELINE_SCREENSHOTS,{recursive:true});await p.screenshot({path:join(process.env.ESKIZ_TIMELINE_SCREENSHOTS,name+'.png'),fullPage:true})}
      if(!process.env.ESKIZ_TIMELINE_BASELINE) {
        assert.equal(await panel.locator('.ow-history-event').count(),5)
        assert.equal(await panel.locator('.ow-history-date').count(),2)
        assert.equal(await panel.locator('img[src=x]').count(),0)
        const times=await panel.locator('.ow-history-time').allTextContents()
        assert(times.every(Boolean))
        assert.equal(await panel.locator('.ow-history-event').first().getByText(language==='ru'?'Регистрация':'record',{exact:false}).count(),1)
        assert.deepEqual(times,['12:00','09:35','09:20','00:15','11:15'])
        assert.deepEqual(await panel.locator('.ow-history-date').allTextContents(),['30.12.2026','29.12.2026'])
        assert.match(await panel.locator('.ow-history-event').nth(2).innerText(),language==='ru'?/Сроки изменены/:/Schedule changed/)
        const layout=await panel.locator('.ow-documents-layout').evaluate(e=>{const [l,r]=e.children;return {l:l.getBoundingClientRect().toJSON(),r:r.getBoundingClientRect().toJSON()}})
        if(width>=1300){assert(Math.abs(layout.l.top-layout.r.top)<2);assert(layout.l.right<layout.r.left)}
        else{assert(layout.r.top>=layout.l.bottom);assert.equal(layout.l.x,layout.r.x)}
        assert(await p.locator('.ow').evaluate(e=>e.scrollWidth<=e.clientWidth+2))
        assert(await tabs.evaluate(e=>e.scrollWidth<=e.clientWidth+2))
        if(width<600)assert(await tabs.locator('button').evaluateAll(bs=>bs.every(b=>b.getBoundingClientRect().height>=44)))
        if(cookie===f.worker.cookie){assert(!await panel.locator('[data-legacy-primary-drafts]').isVisible());assert.equal(await p.locator('#ow-tab-finance').count(),0);assert.equal(await p.locator('#ow-tab-purchasing').count(),0)}
        await p.locator('#ow-tab-documents').focus();await p.locator('#ow-tab-documents').press('Home');assert.equal(await p.locator('#ow-tab-overview').getAttribute('aria-selected'),'true')
        await p.locator('#ow-tab-overview').press('End');assert.equal(await p.locator('#ow-tab-documents').getAttribute('aria-selected'),'true')
      }
      assert.equal(errors.length,0,errors.join(';'));await guard.waitForIdle({quietMs:500,timeoutMs:10000});console.log(name,'OK')
    } finally {await guard.close();await ctx.close()}
  }
  assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
}catch(e){console.error(redact(e.stack||e,f.secrets));process.exitCode=1}
finally{await browser?.close();await f.close()}
