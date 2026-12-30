/** Synthetic real Chromium: change policy, review partial and full recorded payment, release, staff privacy. */
import assert from 'node:assert/strict'
import {mkdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {makeCustomerRelease} from './helpers/release-payment-fixture.mjs'
import {isolateBrowser,redact} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools','node_modules','playwright','index.mjs')).href)
const f=await makeStatsFixture();let browser
const shotDir=process.env.PSC_RELEASE_PAYMENT_SCREENSHOTS;if(shotDir)mkdirSync(shotDir,{recursive:true})
try{
 for(const [key,value] of [['locale','ru-RU'],['currency','RUB'],['timezone','Europe/Moscow']])f.db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key,value)
 const x=await makeCustomerRelease(f,{number:'BROWSER',paid:40})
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
 const ru=await context(f.manager.cookie,'ru',false),p=ru.p
 await p.goto(f.server.base+'/#/production-rules')
 await p.locator('.rr-config > summary').click();await p.locator('.rr-payment-policy summary').click()
 const field=k=>p.locator('[data-payment-policy-field="'+k+'"]')
 assert.equal(await field('mode').inputValue(),'manual')
 await field('mode').selectOption('full_payment');await field('reason').fill('После согласования ТЗ и оплаты')
 const policySave=p.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/release-payment-policy'))
 await p.locator('[data-rr-action="payment-policy-save"]').click();assert.equal((await policySave).status(),201)
 await p.getByText('Условие оплаты сохранено. Существующие маршруты не изменены.').waitFor()
 if(shotDir)await p.locator('.rr-payment-policy').screenshot({path:join(shotDir,'release-policy.png'),animations:'disabled'})
 await p.goto(f.server.base+'/#/production-execution/'+x.d.uid)
 await p.locator('.ex-payment [role="alert"]').waitFor()
 assert.match(await p.locator('.ex-payment').innerText(),/оплачен не полностью/)
 assert.equal(await p.locator('#ex-preview button[type="submit"]').isDisabled(),true)
 assert.match(await p.locator('.ex-payment').innerText(),/40,00/)
 f.db.prepare("INSERT INTO payments(invoice_id,amount,method,note) VALUES(?,60,'bank_transfer','Synthetic transfer')").run(x.invoiceId)
 f.db.prepare("UPDATE invoices SET amount_paid=100,status='paid' WHERE id=?").run(x.invoiceId)
 await p.locator('#ex-refresh').click()
 await p.locator('#ex-payment-verify').waitFor()
 assert.equal(await p.locator('#ex-payment-verify').isChecked(),false)
 await p.locator('#ex-payment-verify').check();await p.locator('#ex-payment-note').fill('Сверил валюту исходных документов')
 assert.equal(await p.locator('#ex-position').inputValue(),'0')
 await p.locator('#ex-preview button[type="submit"]').click();await p.locator('#ex-release').waitFor()
 assert.match(await p.locator('#ex-review .ex-payment').innerText(),/не проверка банка/)
 assert.equal(await p.locator('#ex-verify').isChecked(),false)
 if(shotDir)await p.locator('#ex-review .ex-payment').screenshot({path:join(shotDir,'release-review.png'),animations:'disabled'})
 await p.locator('#ex-release-note').fill('Отдельное подтверждение запуска');await p.locator('#ex-verify').check()
 const released=p.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/execution'))
 await p.locator('#ex-release button').click();await p.locator('.modal-bg #yes').click();assert.equal((await released).status(),201)
 await p.getByText('Подтверждение оплаты на момент запуска (не текущий баланс)').waitFor()
 await ru.end()
 const execution=await f.expect(200,x.path,undefined,f.manager.cookie)
 await f.expect(201,x.path+'/tasks/'+execution.tasks[0].task_id,{request_id:randomUUID(),action:'assign',assigned_id:f.worker.id,revision:0},f.manager.cookie)
 const en=await context(f.manager.cookie,'en',true)
 await en.p.goto(f.server.base+'/#/production-execution/'+x.d.uid)
 await en.p.getByText('Payment evidence at release (not current balance)').waitFor()
 assert.match(await en.p.locator('.ex-payment').innerText(),/not bank verification/)
 assert(await en.p.locator('.ex-page').evaluate(el=>el.scrollWidth<=el.clientWidth+2),'EN mobile payment proof overflows')
 if(shotDir)await en.p.locator('.ex-payment').screenshot({path:join(shotDir,'release-mobile.png'),animations:'disabled'})
 await en.end()
 const staff=await context(f.worker.cookie,'en',true)
 await staff.p.goto(f.server.base+'/#/production-execution/'+x.d.uid)
 await staff.p.locator('.ex-task').first().waitFor()
 assert.equal(await staff.p.locator('.ex-payment').count(),0)
 assert(!((await staff.p.locator('#view').innerText()).includes('INV-BROWSER')))
 await staff.p.goto(f.server.base+'/#/production-rules');await staff.p.locator('.rr-card [role="alert"]').waitFor()
 assert.equal(await staff.p.locator('.rr-payment-policy').count(),0)
 await staff.end()
 console.log('Release payment browser: RU policy change, partial invoice blocked, refresh and exact manual currency attestation, separate release, EN mobile historical proof, staff no data or policy, no external traffic.')
}catch(e){console.error(redact(e.stack||e,f.secrets));process.exitCode=1}
finally{await browser?.close();await f.close()}
