/** Synthetic real browser: plan/correct a task in manager route, then view from employee queue and workload. */
import assert from 'node:assert/strict'
import {mkdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {isolateBrowser,redact} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools','node_modules','playwright','index.mjs')).href)
const f=await makeStatsFixture();let browser
const shotDir=process.env.PSC_TASK_PLANNING_SCREENSHOTS;if(shotDir)mkdirSync(shotDir,{recursive:true})
try{
 for(const [key,value] of [['locale','ru-RU'],['timezone','Europe/Zurich']])f.db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key,value)
 const fresh=await f.release(f.variant.id,5),path='/production-demands/'+fresh.d.uid+'/execution',task=fresh.e.tasks.find(t=>t.operation_id==='cut')
 await f.expect(201,path+'/tasks/'+task.task_id,{request_id:randomUUID(),action:'assign',assigned_id:f.worker.id,revision:0},f.manager.cookie)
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
 const href='#/production-execution/'+fresh.d.uid+'?task='+task.task_id
 const ru=await context(f.manager.cookie,'ru',false),p=ru.p
 await p.goto(f.server.base+'/'+href)
 const card=p.locator('[data-ex-task-id="'+task.task_id+'"]')
 await card.locator('.task-plan-editor summary').click()
 const form=card.locator('.task-plan-form'),field=k=>form.locator('[name="'+k+'"]')
 const windowFields=async(start,end)=>{for(const [prefix,value] of [['start',start],['end',end]]){await field(prefix+'_date').fill(value.slice(0,10));await field(prefix+'_time').fill(value.slice(11))}}
 await windowFields('2026-03-29T02:30','2026-03-29T04:00');await field('reason').fill('Пробное окно')
 await form.locator('button[value=set]').click()
 await form.locator('[data-ex-schedule-message]').filter({hasText:'неоднозначно'}).waitFor()
 await windowFields('2026-12-28T08:30','2026-12-28T12:00');await field('reason').fill('Согласовано руководителем')
 const save=p.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/schedule'))
 await form.locator('button[value=set]').click();assert.equal((await save).status(),201)
 await card.locator('.task-planning-summary').filter({hasText:'08:30'}).waitFor()
 assert.match(await card.locator('.task-planning-summary').innerText(),/Europe\/Zurich/)
 await card.locator('.task-plan-editor summary').click();await card.locator('[data-ex-schedule-history]').click()
 await card.locator('.task-plan-history article').waitFor()
 assert.match(await card.locator('.task-plan-history').innerText(),/Согласовано руководителем/)
 if(shotDir)await card.screenshot({path:join(shotDir,'planning-manager-desktop.png'),animations:'disabled'})
 f.db.prepare("UPDATE settings SET value='Europe/Moscow' WHERE key='timezone'").run()
 await p.locator('#ex-refresh').click()
 await card.locator('.task-planning-summary').filter({hasText:'Europe/Zurich'}).waitFor()
 await card.locator('.task-plan-editor summary').click()
 await card.getByText('Сохранённое окно использует другой часовой пояс.',{exact:false}).waitFor()
 assert.equal(await field('start_date').inputValue(),'');assert.equal(await field('start_time').inputValue(),'')
 await windowFields('2026-12-28T09:30','2026-12-28T13:00');await field('start_time').fill('0930');assert.equal(await field('start_time').inputValue(),'09:30');await field('reason').fill('Уточнили время')
 await form.locator('button[value=set]').click()
 await card.locator('.task-planning-summary').filter({hasText:'Europe/Moscow'}).waitFor()
 await ru.end()
 const employee=await context(f.worker.cookie,'en',true),ep=employee.p
 await ep.goto(f.server.base+'/#/production-execution/mine')
 const queueCard=ep.locator('a.ex-queue-task[href="'+href+'"]')
 await queueCard.locator('.task-planning-summary').waitFor()
 assert.match(await queueCard.innerText(),/Planned window/)
 assert(!((await queueCard.innerText()).includes('Уточнили время')))
 if(shotDir)await queueCard.screenshot({path:join(shotDir,'planning-employee-mobile.png'),animations:'disabled'})
 await queueCard.click()
 const employeeCard=ep.locator('[data-ex-task-id="'+task.task_id+'"]')
 await employeeCard.locator('.task-planning-summary').waitFor()
 assert.equal(await employeeCard.locator('.task-plan-editor').count(),0)
 await employeeCard.locator('button[data-ex-action=start]').click()
 await employeeCard.locator('.task-planning-summary').filter({hasText:'Actual open session started'}).waitFor()
 assert(await ep.locator('.ex-page').evaluate(el=>el.scrollWidth<=el.clientWidth+2),'Employee route overflows mobile')
 await employee.end()
 const en=await context(f.manager.cookie,'en',true),mp=en.p
 await mp.goto(f.server.base+'/#/production-workload')
 const workloadCard=mp.locator('.workload-operation').filter({has:mp.locator('a.btn[href="'+href+'"]')})
 await workloadCard.locator('details').filter({has:mp.locator('a.btn[href="'+href+'"]')}).first().locator('summary').click()
 const taskRow=workloadCard.locator('.workload-task').filter({has:mp.locator('a.btn[href="'+href+'"]')})
 await taskRow.locator('.task-planning-summary').waitFor()
 assert.match(await taskRow.innerText(),/Planned window/)
 assert.match(await taskRow.innerText(),/Actual open session started/)
 assert(await mp.locator('.workload-page').evaluate(el=>el.scrollWidth<=el.clientWidth+2),'Workload overflows mobile')
 await taskRow.locator('a.btn[href="'+href+'"]').click()
 const managerCard=mp.locator('[data-ex-task-id="'+task.task_id+'"]')
 await managerCard.locator('.task-planning-summary').waitFor()
 await managerCard.locator('.task-plan-editor summary').click()
 if(shotDir)await managerCard.locator('.task-plan-editor').screenshot({path:join(shotDir,'planning-manager-mobile.png'),animations:'disabled'})
 assert(await mp.locator('.ex-page').evaluate(el=>el.scrollWidth<=el.clientWidth+2),'Manager schedule editor overflows mobile')
 await managerCard.locator('.task-plan-form [name=reason]').fill('Withdraw plan')
 await managerCard.locator('.task-plan-form button[value=clear]').click()
 await managerCard.locator('.task-planning-summary').filter({hasText:'No planned window'}).waitFor()
 assert.match(await managerCard.locator('.task-planning-summary').innerText(),/Actual open session started/)
 await en.end()
 console.log('Task planning browser: RU manager DST rejection, plan/history and timezone correction; EN mobile employee own queue and actual start, manager workload exact task link and clear, no external traffic.')
}catch(e){console.error(redact(e.stack||e,f.secrets));process.exitCode=1}
finally{await browser?.close();await f.close()}
