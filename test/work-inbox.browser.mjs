/** Synthetic browser smoke, no external traffic. */
import assert from 'node:assert/strict'
import {mkdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {makeWorkInboxFixture} from './helpers/work-inbox-fixture.mjs'
import {isolateBrowser,redact} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools','node_modules','playwright','index.mjs')).href)
const f=await makeWorkInboxFixture();let browser
const shotDir=process.env.PSC_PACE_SCREENSHOTS;if(shotDir)mkdirSync(shotDir,{recursive:true})
try{
 browser=await chromium.launch(process.env.PSC_CHROMIUM_PATH?{headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false}:{channel:'chrome',headless:true,chromiumSandbox:true})
 async function context(cookie,lang,mobile){
  const c=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'})
  const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},isolation=await isolateBrowser(c,f.server.base,evidence)
  const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(String(e.message||e)))
  const token=cookie.match(/psc_session=([^;]+)/)[1]
  await c.addCookies([{name:'psc_session',value:token,url:f.server.base,httpOnly:true,sameSite:'Lax'}])
  await p.addInitScript(lang=>localStorage.setItem('eskiz-interface-language',lang),lang)
  return {p,async end(){await isolation.waitForIdle();await isolation.close();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[]);await c.close()}}
 }

 const ru=await context(f.worker.cookie,'ru',false),p=ru.p
 await p.goto(f.server.base+'/#/')
 const inbox=p.locator('#home-work-inbox')
 await inbox.getByText('Моя текущая работа',{exact:true}).waitFor()
 const route=inbox.locator('[data-work-kind=route]'),pick=inbox.locator('[data-work-kind=picking]'),handoff=inbox.locator('[data-work-kind=handoff]'),transfer=inbox.locator('[data-work-kind=transfer]')
 await route.getByText('Ожидает предыдущих этапов').waitFor()
 await route.getByText('Можно выполнять').waitFor()
 await pick.getByText('Можно выполнять').waitFor()
 await handoff.getByText('Ожидает фактической приёмки').waitFor()
 await transfer.getByText('Ожидает фактической приёмки').waitFor()
 assert.equal(await inbox.locator('a[href="#/handling-transfers/'+f.handoff.id+'"]').count(),1)
 await route.locator('a[href="#/production-execution/'+f.route.d.uid+'?task='+f.cut.task_id+'"]').click()
 await p.locator('[data-ex-task-id="'+f.cut.task_id+'"]').waitFor()
 await p.goto(f.server.base+'/#/');await pick.locator('a[href="#/warehouse-picks/'+f.picking.uid+'"]').waitFor()
 await f.post('/picking/tasks/'+f.picking.uid+'/commands',{kind:'reassign',revision:f.picking.revision,assigned_id:f.other.id,reason:'Shift changed'})
 await inbox.locator('[data-work-refresh]').click()
 await pick.getByText('Нет текущей работы').waitFor()
 await ru.end()
 const en=await context(f.other.cookie,'en',true),m=en.p
 await m.goto(f.server.base+'/#/');const mi=m.locator('#home-work-inbox')
 await mi.getByText('My current work',{exact:true}).waitFor()
 await mi.locator('[data-work-kind=picking] a[href="#/warehouse-picks/'+f.picking.uid+'"]').waitFor()
 await mi.locator('[data-work-kind=handoff]').getByText('No current work').waitFor()
 assert.equal(await mi.locator('[data-work-kind=transfer] a[href="#/warehouse-transfers/'+f.transfer.uid+'"]').count(),0)
 assert(await mi.evaluate(el=>el.scrollWidth<=el.clientWidth+2),'Personal inbox overflows mobile')
 await en.end()
 const manager=await context(f.manager.cookie,'en',false),v=manager.p
 await v.goto(f.server.base+'/#/');const own=v.locator('#home-work-inbox')
 await own.locator('[data-work-kind=route] a[href*="'+f.managed.d.uid+'"]').waitFor()
 assert.equal(await own.locator('[data-work-kind=route] a[href*="'+f.route.d.uid+'"]').count(),0)
 await manager.end()
 console.log('Personal work inbox Chromium: RU staff current work, exact route link and refresh after reassignment; EN mobile other staff and own manager; no external traffic.')
}catch(e){console.error(redact(e.stack||e,f.secrets));process.exitCode=1}
finally{await browser?.close();await f.close()}
