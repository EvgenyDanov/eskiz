/** Synthetic real browser: exact operation norm configuration and history in workload. */
import assert from 'node:assert/strict'
import {mkdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {addWorkloadFixture} from './helpers/production-workload-fixture.mjs'
import {isolateBrowser,redact} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools','node_modules','playwright','index.mjs')).href)
const f=await makeStatsFixture();let browser
const shotDir=process.env.PSC_NORM_SCREENSHOTS;if(shotDir)mkdirSync(shotDir,{recursive:true})
try{
 await addWorkloadFixture(f)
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
 const group=(p,op,v,unit='piece')=>p.locator('.workload-operation').filter({has:p.locator(`[data-norm-identity*='"operation_id":"${op}"'][data-norm-identity*='"ruleset_revision":${v}'][data-norm-identity*='"unit":"${unit}"']`)})
 const ru=await context(f.manager.cookie,'ru',false),p=ru.p
 await p.goto(f.server.base+'/#/production')
 await p.locator('.prod-work-links a[href="#/production-workload"]').click()
 const cut=group(p,'cut',1),sew=group(p,'sew',1)
 await cut.locator('.workload-norm').waitFor()
 assert.match(await cut.locator('.workload-norm').innerText(),/Норматив не задан/)
 await cut.locator('.workload-norm summary').click()
 const form=cut.locator('.workload-norm-form')
 assert.deepEqual(await form.locator('input').evaluateAll(ns=>ns.filter(n=>!n.labels?.length).map(n=>n.name)),[])
 await form.locator('[name=setup]').fill('5')
 await form.locator('[name=per_unit]').fill('3,125')
 await form.locator('[name=reason]').fill('Проверенный ручной норматив')
 const save=p.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/operation-norm'))
 await form.locator('button[value=save]').click();assert.equal((await save).status(),201)
 await cut.locator('.workload-norm strong').filter({hasText:'30 мин'}).waitFor()
 assert.match(await cut.locator('.workload-pace').innerText(),/2,5 мин/)
 assert.match(await group(p,'cut',2).locator('.workload-norm').innerText(),/Норматив не задан/)
 if(shotDir)await cut.screenshot({path:join(shotDir,'norm-current-desktop.png'),animations:'disabled'})
 await sew.locator('.workload-norm summary').click()
 const sewForm=sew.locator('.workload-norm-form')
 await sewForm.locator('[name=setup]').fill('10');await sewForm.locator('[name=per_unit]').fill('2')
 await sewForm.locator('[name=reason]').fill('Норматив пошива')
 await sewForm.locator('button[value=save]').click()
 await sew.locator('.workload-norm strong').filter({hasText:'Неполная оценка'}).waitFor()
 assert.match(await sew.locator('.workload-norm').innerText(),/состояние подготовки неизвестно/)
 await p.locator('.workload-norm-library > summary').click();await p.locator('.workload-norm-library > button').click()
 await p.locator('.workload-norm-library-row').first().waitFor()
 assert.equal(await p.locator('.workload-norm-library-row').count(),2)
 const savedCut=p.locator('.workload-norm-library-row').filter({hasText:'Раскрой'})
 await savedCut.locator('.workload-norm summary').click()
 await savedCut.locator('[data-norm-history]').click();await savedCut.locator('.workload-norm-history li').waitFor()
 assert.match(await savedCut.locator('.workload-norm-history').innerText(),/Проверенный ручной норматив/)
 await savedCut.locator('[name=reason]').fill('Временно отключён')
 await savedCut.locator('button[value=disable]').click()
 await cut.locator('.workload-norm strong').filter({hasText:'Норматив отключён'}).waitFor()
 await cut.locator('.workload-norm summary').click()
 await cut.locator('[data-norm-history]').click();await cut.locator('.workload-norm-history li').nth(1).waitFor()
 assert.equal(await cut.locator('.workload-norm-history li').count(),2)
 await ru.end()
 const en=await context(f.manager.cookie,'en',true)
 await en.p.goto(f.server.base+'/#/production-workload')
 const groupEn=group(en.p,'sew',1)
 await groupEn.locator('.workload-norm strong').filter({hasText:'Incomplete estimate'}).waitFor()
 await groupEn.locator('.workload-norm summary').click()
 assert.match(await groupEn.locator('.workload-norm').innerText(),/setup status unknown/)
 assert(await en.p.locator('.workload-page').evaluate(el=>el.scrollWidth<=el.clientWidth+2),'Norm form overflows on mobile')
 if(shotDir)await groupEn.locator('.workload-norm').screenshot({path:join(shotDir,'norm-mobile.png'),animations:'disabled'})
 await en.end()
 const staff=await context(f.worker.cookie,'en',true)
 await staff.p.goto(f.server.base+'/#/production-workload');await staff.p.getByText('Only managers can view planning.').waitFor()
 assert.equal(await staff.p.locator('.workload-norm').count(),0);await staff.end()
 console.log('Operation norms browser: RU workload setup, exact minutes separate from pace, partial mixed group, saved registry history/disable, EN mobile, staff guard, no external traffic.')
}catch(e){console.error(redact(e.stack||e,f.secrets));process.exitCode=1}
finally{await browser?.close();await f.close()}
