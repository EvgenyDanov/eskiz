import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {makeArtworkFixture} from './helpers/task-artwork-review-fixture.mjs'
import {isolateBrowser} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE).href)
const f=await makeArtworkFixture(),browser=await chromium.launch({executablePath:process.env.PSC_CHROMIUM_PATH||undefined,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']})
const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},contexts=[]
async function make(cookie,lang,mobile){
 const context=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,locale:lang==='ru'?'ru-RU':'en-GB',serviceWorkers:'block',colorScheme:mobile?'dark':'light'})
 const iso=await isolateBrowser(context,f.server.base,evidence),page=await context.newPage(),errors=[]
 contexts.push({context,iso,errors});page.on('pageerror',err=>errors.push(err.message))
 await context.addCookies([{name:'psc_session',value:cookie.match(/psc_session=([^;]+)/)[1],url:f.server.base,httpOnly:true,sameSite:'Lax'}])
 await context.addInitScript(({lang,mobile})=>{localStorage.setItem('eskiz-interface-language',lang);localStorage.setItem('psc-theme',mobile?'dark':'light')},{lang,mobile})
 return page
}
try{
 const owner=await make(f.owner,'ru',false),path=f.server.base+'/#/production-execution/'+f.d.uid
 await owner.goto(path)
 const launch=owner.locator('[data-ex-artwork="'+f.e.tasks[0].task_id+'"]');await launch.locator('summary').first().click()
 const content=launch.locator('[data-ex-artwork-content]'),form=content.locator('[data-art-bind]')
 await form.waitFor();assert.equal(await form.locator('[name=file]').count(),2);assert.equal(await form.getByText('cut.eps',{exact:false}).count(),1)
 assert.equal(await form.getByText('unreleased.eps',{exact:false}).count(),0)
 const controls=form.locator('input[name=file]')
 await controls.first().check();await form.locator('[name=reviewed]').check();await form.locator('[name=reason]').fill('Проверил макет в технологической программе');await form.locator('[type=submit]').click()
 const revoke=content.locator('[data-art-revoke]');await revoke.waitFor()
 assert.equal((await f.get(f.reviewPath(0))).history.length,1)
 await content.getByText('История проверки',{exact:true}).click();await content.getByText('Привязка записана',{exact:true}).waitFor()
 const second=owner.locator('[data-ex-artwork="'+f.e.tasks[1].task_id+'"]');await second.locator('summary').first().click();await second.locator('[data-art-bind]').waitFor();assert.equal((await f.get(f.reviewPath(1))).history.length,0)
 const mobile=await make(f.owner,'en',true);await mobile.goto(path)
 const panel=mobile.locator('[data-ex-artwork="'+f.e.tasks[0].task_id+'"]');await panel.locator('summary').first().click();await panel.locator('[data-art-revoke]').waitFor()
 assert.equal(await panel.getByText('Revoke latest binding',{exact:true}).count(),1)
 await panel.locator('[data-art-revoke] [name=reason]').fill('Synthetic reason');await panel.locator('[data-art-revoke] button').click();await panel.getByText('Review history',{exact:true}).waitFor()
 await panel.getByText('Review history',{exact:true}).click();await panel.getByText('Binding revoked',{exact:true}).waitFor()
 assert.equal((await f.get(f.reviewPath(0))).history.length,2)
 const mgr=await make(f.manager.cookie,'ru',false);await mgr.goto(path);await mgr.locator('[data-ex-task-id]').first().waitFor();assert.equal(await mgr.locator('[data-ex-artwork]').count(),0)
 for(const p of [owner,mobile,mgr])assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2))
 for(const {iso,errors} of contexts){await iso.waitForIdle();assert.deepEqual(errors,[])}
 assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
 console.log('PASS owner task artwork binding/revocation actual UI, separate tasks, RU/EN, desktop/mobile, manager denied')
}finally{for(const {context,iso} of contexts){await iso.close();await context.close()}await browser.close();await f.close()}
