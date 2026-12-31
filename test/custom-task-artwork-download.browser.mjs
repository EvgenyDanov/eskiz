import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {readFileSync} from 'node:fs'
import {makeArtworkFixture} from './helpers/task-artwork-review-fixture.mjs'
import {isolateBrowser,appRequestAllowed} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE).href)
const f=await makeArtworkFixture(),browser=await chromium.launch({executablePath:process.env.PSC_CHROMIUM_PATH||undefined,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']})
const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},contexts=[]
async function make(cookie,lang,mobile){
 const context=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,locale:lang==='ru'?'ru-RU':'en-GB',serviceWorkers:'block',colorScheme:mobile?'dark':'light',acceptDownloads:true})
 const iso=await isolateBrowser(context,f.server.base,evidence),page=await context.newPage(),errors=[]
 contexts.push({context,iso,errors});page.on('pageerror',err=>errors.push(err.message))
 if(cookie)await context.addCookies([{name:'psc_session',value:cookie.match(/psc_session=([^;]+)/)[1],url:f.server.base,httpOnly:true,sameSite:'Lax'}])
 await context.addInitScript(({lang,mobile})=>{localStorage.setItem('eskiz-interface-language',lang);localStorage.setItem('psc-theme',mobile?'dark':'light')},{lang,mobile})
 return page
}
try{
 const owner=await make(f.owner,'ru',false)
 await owner.goto(f.server.base+'/#/team/roles')
 await owner.locator('[data-ca-role]').filter({hasText:'Synthetic Artwork Worker'}).click()
 const form=owner.locator('#ca-role-form'),permission=form.locator('[data-capability="production.tasks.artwork.read"]'),spec=form.locator('[data-capability="production.tasks.specification.read"]')
 assert.deepEqual(await permission.locator('option').evaluateAll(a=>a.map(e=>e.value)),['','own'])
 await spec.selectOption('');await permission.selectOption('own');await form.locator('[data-task-artwork-prerequisite]:visible').waitFor()
 await spec.selectOption('own');assert.equal(await form.locator('[data-task-artwork-prerequisite]:visible').count(),0)
 await form.locator('[type=submit]').click()
 await owner.waitForFunction(()=>document.querySelector('[data-capability="production.tasks.artwork.read"]')?.value==='own'&&!document.querySelector('[data-ca-role-error]:not([hidden])'))
 // Confirm actual persisted grant, not only local selection.
 for(let i=0;i<30;i++){const r=(await f.get('/custom-access')).roles.find(r=>r.id===f.role.id);if(r.grants.some(g=>g.id==='production.tasks.artwork.read'))break;if(i===29)throw Error('Grant not saved');await new Promise(r=>setTimeout(r,100))}
 await owner.goto(f.server.base+'/#/production-execution/'+f.d.uid)
 const panel=owner.locator('[data-ex-artwork="'+f.e.tasks[0].task_id+'"]');await panel.locator('summary').first().click();const bind=panel.locator('[data-art-bind]')
 await bind.waitFor();await bind.locator('[name=file]').first().check();await bind.locator('[name=reviewed]').check();await bind.locator('[name=reason]').fill('Проверен конкретный производственный файл');await bind.locator('button[type=submit]').click()
 await panel.getByText('Привязка актуальна для сотрудника с соответствующими правами.',{exact:true}).waitFor()
 const staff=await make(null,'ru',true)
 await staff.context().route(f.server.base+'/',async route=>{assert(appRequestAllowed(route.request().url(),f.server.base));const response=await route.fetch({maxRedirects:0});assert.equal(response.status(),302);assert.equal(response.headers().location,'/custom-workspace');await route.fulfill({response})})
 await staff.goto(f.server.base+'/login');await staff.locator('#f-email').fill(f.actor.email);await staff.locator('#f-password').fill(f.pass);await staff.locator('button[type=submit]').click()
 await staff.locator('#custom-desk .desk-nav').waitFor()
 assert.deepEqual(await staff.locator('[data-tab]').evaluateAll(x=>x.map(e=>e.dataset.tab)),['my-tasks','profile'])
 const open=async()=>{await staff.locator('[data-tab=my-tasks]').click();await staff.locator('[data-work-open="'+f.d.uid+'"]').click();await staff.locator('[data-work-back]').waitFor()}
 await open()
 const task=staff.locator('[data-work-task="'+f.e.tasks[0].task_id+'"]')
 const content=task.locator('[data-work-artwork-content]'),button=task.locator('[data-work-artwork-open]')
 await button.click();await content.getByText('Макет 1',{exact:false}).waitFor();assert.equal(await content.locator('[data-work-artwork-file]').count(),1)
 assert.equal(await content.getByText(/cut\.eps|sew\.eps|original\.svg|Synthetic Buyer/).count(),0)
 const done=staff.waitForEvent('download');await content.locator('[data-work-artwork-file]').click();const downloaded=await done
 assert.equal(downloaded.suggestedFilename(),'artwork-1.eps');assert.deepEqual(readFileSync(await downloaded.path()),f.cut)
 // English mode really renders the same restricted file UI.
 await staff.locator('[data-tab=profile]').click();await staff.locator('[data-preferences] [name=language]').selectOption('en');await staff.locator('[data-preferences] [type=submit]').click()
 await staff.waitForFunction(()=>document.documentElement.lang==='en')
 await open();await button.click();await content.getByText('Artwork 1',{exact:false}).waitFor()
 const revoke=panel.locator('[data-art-revoke]');await revoke.locator('[name=reason]').fill('Отзываю допуск');await revoke.locator('button[type=submit]').click()
 await panel.getByText('Скачивание пока недоступно для этой записи: требуется новая проверка или поддерживаемая локальная файловая система.',{exact:true}).waitFor()
 // Stale displayed button cannot yield another download after owner revocation.
 await content.locator('[data-work-artwork-file]').click()
 await content.getByText('Verified files are unavailable. Refresh the task or contact your manager.',{exact:true}).waitFor();assert.equal(await content.locator('[data-work-artwork-file]').count(),0)
 assert(await staff.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2))
 for(const {iso,errors} of contexts){await iso.waitForIdle();assert.deepEqual(errors,[])}
 assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
 console.log('PASS actual owner role prerequisite and binding, genuine worker mobile RU→EN, exact browser download bytes and neutral name, stale button blocked after owner revoke')
}finally{for(const {context,iso} of contexts){await iso.close();await context.close()}await browser.close();await f.close()}
