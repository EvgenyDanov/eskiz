/** Synthetic RU/EN browser smoke for physical resource registry. */
import assert from 'node:assert/strict'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {isolateBrowser,redact} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools','node_modules','playwright','index.mjs')).href)
const f=await makeStatsFixture();let browser
try{
 browser=await chromium.launch(process.env.PSC_CHROMIUM_PATH?{headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false}:{channel:'chrome',headless:true,chromiumSandbox:true})
 const d=(await f.expect(201,'/production/departments',{code:'resource-demo',name:'Цех печати'},f.manager.cookie)).department
 async function context(cookie,lang,mobile){
  const c=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'})
  const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},isolation=await isolateBrowser(c,f.server.base,evidence)
  const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(String(e.message||e)))
  await c.addCookies([{name:'psc_session',value:cookie.match(/psc_session=([^;]+)/)[1],url:f.server.base,httpOnly:true,sameSite:'Lax'}])
  await p.addInitScript(lang=>localStorage.setItem('eskiz-interface-language',lang),lang)
  return {p,async end(){await isolation.waitForIdle();await isolation.close();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[]);await c.close()}}
 }
 const open=async p=>{await p.goto(f.server.base+'/#/production-rules');await p.locator('.rr-config > summary').click();await p.locator('.rr-departments summary').click();await p.locator('[data-rr-action=dept-resources][data-rr-target=resource-demo]').click();await p.locator('.rr-resource-add').waitFor()}
 const ru=await context(f.manager.cookie,'ru',false),p=ru.p;await open(p)
 const root=p.locator('#department-resource-root'),form=root.locator('[data-action=create]')
 const labelAssociations=async container=>assert(await container.evaluate(node=>{const labels=[...node.querySelectorAll('label.rr-field')];return labels.length>0&&labels.every(l=>l.htmlFor&&l.control?.id===l.htmlFor)&&new Set(labels.map(l=>l.htmlFor)).size===labels.length}),'Every displayed resource label must point to a unique real input')
 await labelAssociations(root)
 await form.locator('[name=code]').fill('press-1');await form.locator('[name=name]').fill('Станок 1');await form.locator('[name=reason]').fill('Проверено в цехе')
 assert(await form.evaluate(el=>el.checkValidity()),'Valid resource form rejected by browser')
 const response=p.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/resources'))
 await form.locator('button').click();assert.equal((await response).status(),201)
 await root.getByText('Ресурс сохранён. Маршруты, нормативы и расписание не изменились.').waitFor()
 await labelAssociations(root)
 await root.locator('.rr-resource-row details summary').filter({hasText:'Переименовать'}).click()
 const rename=root.locator('[data-action=rename]');await rename.locator('[name=name]').fill('Термопресс 1');await rename.locator('[name=reason]').fill('Уточнили название');await rename.locator('button').click()
 await root.locator('h4').filter({hasText:'Термопресс 1'}).waitFor()
 await root.locator('[data-resource-history] summary').click();await root.locator('[data-history-body]').getByText('Станок 1',{exact:false}).waitFor();assert.match(await root.locator('[data-history-body]').innerText(),/Проверено в цехе/)
 await root.locator('.rr-resource-row details summary').filter({hasText:'Архивировать ресурс'}).click();const archive=root.locator('[data-action=archive]');await archive.locator('[name=reason]').fill('Вывели из эксплуатации');await archive.locator('button').click()
 await root.locator('h4').getByText('В архиве',{exact:true}).waitFor();assert.equal(await root.locator('[data-action=rename]').count(),0)
 await p.locator('.modal [data-close]').first().click();await p.locator('[data-rr-action=dept-archive][data-rr-target=resource-demo]').waitFor()
 await ru.end()
 const en=await context(f.manager.cookie,'en',true),m=en.p;await open(m)
 const mr=m.locator('#department-resource-root');assert.match(await mr.innerText(),/does not calculate capacity/);assert.match(await mr.locator('h4').innerText(),/Archived/)
 await mr.locator('.rr-resource-add summary').click();const mf=mr.locator('[data-action=create]');await mf.locator('[name=code]').fill('workplace-2');await mf.locator('[name=name]').fill('Workplace 2');await mf.locator('[name=kind]').selectOption('workplace');await mf.locator('[name=reason]').fill('Verified workplace')
 assert(await m.locator('.modal').evaluate(el=>el.scrollWidth<=el.clientWidth+2),'Resource modal overflows mobile')
 await mf.locator('button').click();await mr.locator('h4').filter({hasText:'Workplace 2'}).waitFor();assert.equal((await f.expect(200,'/production/departments/'+d.code+'/resources')).resources.find(x=>x.code==='workplace-2').kind,'workplace');await en.end()
 const staff=await context(f.worker.cookie,'en',true);await staff.p.goto(f.server.base+'/#/production-rules');await staff.p.locator('[role=alert]').waitFor();assert.equal(await staff.p.locator('[data-rr-action=dept-resources]').count(),0);await staff.end()
 console.log('Physical resource registry Chromium: RU create/rename/history/archive, EN mobile workplace, cross-screen archive guard, staff denied; no external traffic.')
}catch(e){console.error(redact(e.stack||e,f.secrets));process.exitCode=1}
finally{await browser?.close();await f.close()}
