// Actual Chromium + the ESKIZ server + local synthetic signed catalog and PayKeeper.
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {makePaykeeperConfigFixture} from './helpers/paykeeper-config-fixture.mjs'
import {isolateBrowser} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE).href)
let f,browser,iso
const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]}
try{
 f=await makePaykeeperConfigFixture()
 const cat='/modules/catalog',p=await f.expect(200,cat,{action:'refresh',confirmed:true})
 await new Promise(r=>setTimeout(r,350));await f.expect(200,cat,{action:'install',confirmed:true,id:'paykeeper',version:'1.0.0',revision:0,sequence:p.sequence})
 browser=await chromium.launch({executablePath:process.env.PSC_CHROMIUM_PATH||undefined,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']})
 const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,locale:'ru-RU',serviceWorkers:'block',colorScheme:'dark'})
 iso=await isolateBrowser(ctx,f.server.base,evidence);const page=await ctx.newPage(),errors=[];page.on('pageerror',err=>errors.push(err.message))
 await ctx.addCookies([{name:'psc_session',value:f.owner.match(/psc_session=([^;]+)/)[1],url:f.server.base,httpOnly:true,sameSite:'Lax'}]);await ctx.addInitScript(()=>{localStorage.setItem('eskiz-interface-language','ru');localStorage.setItem('psc-theme','dark')})
 await page.goto(f.server.base+'/#/settings');{const moduleLink=page.locator('.settings-jumps a[href="#/modules"]');await moduleLink.waitFor({state:'attached'});if(!await moduleLink.isVisible())await page.locator('.settings-related summary').click();await moduleLink.click()}
 await page.locator('[data-mod-action=install]').click();await page.locator('#modal-root #yes').click()
 const form=page.locator('[data-paykeeper-config-form]');await form.waitFor()
 await form.locator('[name=merchant_origin]').fill('https://fixture.server.paykeeper.ru')
 await form.locator('[name=merchant_login]').fill('test-user');await form.locator('[name=merchant_password]').fill('test-password');await form.locator('[name=notification_secret]').fill('browser-notification-secret-123456');await form.locator('[name=fiscal]').check();await form.locator('[name=current_password]').fill(f.secrets[1])
 await form.locator('[data-paykeeper-config-save]').click()
 await page.getByText('Реквизиты сохранены. Логин, пароль и секрет не показываются; при изменении введите их заново.',{exact:true}).waitFor()
 assert.equal(f.mock().calls.length,0);assert.equal(await form.locator('[name=merchant_login]').inputValue(),'');assert.equal(await form.locator('[name=merchant_password]').inputValue(),'');assert.equal(await form.locator('[name=notification_secret]').inputValue(),'');assert.equal(await form.locator('[name=current_password]').inputValue(),'')
 assert.equal(await page.locator('[data-mod-action=disable]').count(),0)
 await page.locator('[data-mod-action=test]').click();await page.getByText('Подключение подтверждено.',{exact:true}).waitFor()
 await page.locator('[data-mod-action=enable]').click();await page.locator('#modal-root #yes').click();await page.locator('[data-mod-action=disable]').waitFor()
 assert.equal(f.mock().calls.length,2);assert.equal(await form.count(),0)
 await page.locator('[data-mod-action=disable]').click();await page.locator('#modal-root #yes').click()
 await form.waitFor();await form.locator('[name=current_password]').fill(f.secrets[1]);await form.locator('[data-paykeeper-config-clear]').click();await page.locator('#modal-root #yes').click()
 await page.getByText('Реквизиты ещё не сохранены.',{exact:true}).waitFor();assert.equal(f.mock().calls.length,2)
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));await iso.waitForIdle()
 assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
 console.log('PASS real Chromium: owner configures, tests, enables, disables, clears PayKeeper on mobile, no credential readback and no payment creation')
}finally{await iso?.close();await browser?.close();await f?.close()}
