/** Synthetic browser smoke, no external traffic. */
import assert from 'node:assert/strict'
import {mkdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {isolateBrowser,redact} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools','node_modules','playwright','index.mjs')).href)
const f=await makeStatsFixture();let browser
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

 await f.expect(201,'/production/departments',{code:'sew-team',name:'Швейный цех',route_department_id:'sewing'},f.manager.cookie)
 await f.expect(201,'/production/departments',{code:'print-team',name:'Print team',route_department_id:'printing'},f.manager.cookie)
 const {d,e}=await f.release(f.variant.id,5)
 const ru=await context(f.manager.cookie,'ru',false),p=ru.p
 await p.goto(f.server.base+'/#/production-rules');await p.locator('.rr-config > summary').click();await p.locator('.rr-departments summary').click()
 await p.locator('[data-rr-action=dept-roster][data-rr-target=sew-team]').click()
 const form=p.locator('#department-roster-form'),root=p.locator('#department-roster-root')
 await form.locator('[data-roster-search]').fill('stats-worker')
 await form.locator('input[type=checkbox][value="'+f.worker.id+'"]').check()
 await form.locator('[name=reason]').fill('Работа в швейном цехе')
 await form.locator('button[type=submit]').click()
 await root.getByText('Состав сохранён. Назначения и роли не изменились.').waitFor()
 await root.locator('details summary').click();await root.locator('[data-roster-history] input').fill('1');await root.locator('[data-roster-history] button').click()
 await root.getByText('История версии 1').waitFor();assert.match(await root.locator('[data-roster-history-result]').innerText(),/stats-worker/)
 await p.locator('.modal [data-close]').first().click()
 await p.goto(f.server.base+'/#/production-execution/'+d.uid)
 const select=p.locator('[data-ex-assign="'+e.tasks[0].task_id+'"] select')
 await select.locator('optgroup[label="Сотрудники этого цеха"] option[value="'+f.worker.id+'"]').waitFor({state:'attached'})
 await select.locator('optgroup[label="Другие активные сотрудники"] option[value="'+f.other.id+'"]').waitFor({state:'attached'})
 await select.selectOption(String(f.other.id));await p.locator('[data-ex-assign="'+e.tasks[0].task_id+'"] button').click()
 await p.waitForFunction(({id,worker})=>document.querySelector('[data-ex-assign="'+id+'"] select')?.value===String(worker),{id:e.tasks[0].task_id,worker:f.other.id})
 await ru.end()
 const en=await context(f.manager.cookie,'en',true),m=en.p
 await m.goto(f.server.base+'/#/production-rules');await m.locator('.rr-config > summary').click();await m.locator('.rr-departments summary').click()
 await m.locator('[data-rr-action=dept-roster][data-rr-target=print-team]').click()
 const mf=m.locator('#department-roster-form'),mr=m.locator('#department-roster-root')
 await mf.locator('input[type=checkbox][value="'+f.worker.id+'"]').check();await mf.locator('[name=reason]').fill('Second department')
 assert(await m.locator('.modal').evaluate(el=>el.scrollWidth<=el.clientWidth+2),'Roster overflows mobile')
 await mf.locator('button[type=submit]').click();await mr.getByText('Team saved. Current assignments and access roles have not changed.').waitFor()
 await en.end()
 const staff=await context(f.worker.cookie,'en',true)
 await staff.p.goto(f.server.base+'/#/production-rules');await staff.p.locator('[role=alert]').waitFor();assert.equal(await staff.p.locator('[data-rr-action=dept-roster]').count(),0);await staff.end()
 console.log('Department roster Chromium: RU search/audit and assignment hints, other employee selectable, EN mobile multi-department, staff denied; no external traffic.')
}catch(e){console.error(redact(e.stack||e,f.secrets));process.exitCode=1}
finally{await browser?.close();await f.close()}
