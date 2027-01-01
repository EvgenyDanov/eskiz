// Real contact history and CSV mapping preview, synthetic demo only (never import).
import assert from 'node:assert/strict'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {isolateBrowser} from './browser/isolation.mjs'
import {pathToFileURL} from 'node:url'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE))
const f=await makeStatsFixture();let browser
try{
 browser=await chromium.launch({executablePath:process.env.PSC_CHROMIUM_PATH,headless:true,chromiumSandbox:false})
 const countBefore=f.db.prepare('select count(*) n from contacts').get().n, jobsBefore=f.db.prepare('select count(*) n from jobs').get().n
 for(const [language,width] of [['ru',1440],['ru',390],['en',1440]]){
  const context=await browser.newContext({viewport:{width,height:900},isMobile:width<500,hasTouch:width<500,locale:language==='ru'?'ru-RU':'en-GB',serviceWorkers:'block'}),evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},iso=await isolateBrowser(context,f.server.base,evidence),p=await context.newPage(),errors=[]
  p.on('pageerror',e=>errors.push(String(e.message)))
  await context.addCookies([{name:'psc_session',value:f.owner.match(/psc_session=([^;]+)/)[1],url:f.server.base,httpOnly:true,sameSite:'Lax'}]);await context.addInitScript(language=>{localStorage.setItem('eskiz-interface-language',language);localStorage.setItem('psc-theme','dark')},language)
  const idle=()=>iso.waitForIdle({quietMs:350,timeoutMs:10000}),ru=language==='ru'
  try{
   await p.goto(f.server.base+'/#/contacts/1');await p.locator('.contact-business tr[data-go^="/jobs/"]').first().waitFor();await idle()
   const statuses=await p.locator('.contact-business tr[data-go^="/jobs/"] .tag').allTextContents()
   assert.deepEqual(new Set(statuses),new Set(ru?['Отгрузка','Производство']:['Shipping','Production']))
   if(process.env.PSC_LOCALE_SCREENSHOT)await p.locator('.contact-business tr[data-go^="/jobs/"]').first().scrollIntoViewIfNeeded().then(()=>p.screenshot({path:`${process.env.PSC_LOCALE_SCREENSHOT}/contact-status-${language}-${width}.png`,animations:'disabled'}))
   await p.goto(f.server.base+'/#/contacts');await p.locator('#import-c').waitFor({state:'attached'});await p.locator('#import-c').evaluate(b=>b.closest('details').open=true);await p.locator('#import-c').click();await p.locator('#csv-text').fill('name,email,company,billing city\nЛокаль теста,locale-contact@example.test,Тест,Москва');await p.locator('#csv-preview').click();await p.locator('#csv-out table').waitFor();await idle()
   await p.locator('.modal details').first().evaluate(e=>e.open=true)
   const labels=await p.locator('.modal label[for^="csv-map-"]').allTextContents();const selected=await p.locator('.modal select[id^="csv-map-"]').first().locator('option:checked').innerText()
   assert.match(selected,/name/)
   assert(labels.includes(ru?'Имя / ФИО':'Full name'));assert(labels.includes(ru?'Город (платёжный адрес)':'Billing city'));assert.match(await p.locator('#csv-out').innerText(),ru?/Обнаруженные столбцы:.*Имя \/ ФИО.*Электронная почта/:/Detected columns:.*Full name.*Email/);assert.equal(labels.length,23);if(ru)assert(labels.every(x=>/[А-Яа-яЁё]/.test(x)));assert.equal(await p.locator('#csv-preset').inputValue(),'generic');assert.equal(await p.locator('#csv-preset option[value=generic]').innerText(),ru?'Обычный CSV':'Generic CSV')
   if(process.env.PSC_LOCALE_SCREENSHOT)await p.locator('.modal label[for^="csv-map-"]').first().scrollIntoViewIfNeeded().then(()=>p.screenshot({path:`${process.env.PSC_LOCALE_SCREENSHOT}/contact-mapping-${language}-${width}.png`,animations:'disabled'}))
   await p.keyboard.press('Escape');await p.locator('.modal').waitFor({state:'detached'});await p.locator('#import-o').evaluate(b=>b.closest('details').open=true);await p.locator('#import-o').click();await p.locator('#ocsv-text').fill('customer,email,invoice #,date,status,total,amount paid\nЛокаль теста,locale-order@example.test,LOCALE-TEST-1,2027-01-01,paid,500,500');await p.locator('#ocsv-preview').click();await p.locator('#ocsv-out table').waitFor();await idle();await p.locator('.modal details').first().evaluate(e=>e.open=true)
   const orderLabels=await p.locator('.modal label[for^="ocsv-map-"]').allTextContents()
   assert(orderLabels.includes(ru?'Номер заказа / счёта':'Order / invoice number'));assert(orderLabels.includes(ru?'Оплачено':'Amount paid'));assert(orderLabels.includes(ru?'Остаток к оплате':'Balance due'));assert.equal(orderLabels.length,19);if(ru)assert(orderLabels.every(x=>/[А-Яа-яЁё]/.test(x)))
   if(process.env.PSC_LOCALE_SCREENSHOT)await p.locator('.modal label[for^="ocsv-map-"]').first().scrollIntoViewIfNeeded().then(()=>p.screenshot({path:`${process.env.PSC_LOCALE_SCREENSHOT}/order-mapping-${language}-${width}.png`,animations:'disabled'}))
   await p.keyboard.press('Escape');await p.locator('.modal').waitFor({state:'detached'});assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
  }finally{await iso.close();await context.close()}
 }
 assert.equal(f.db.prepare('select count(*) n from contacts').get().n,countBefore);assert.equal(f.db.prepare('select count(*) n from jobs').get().n,jobsBefore)
 console.log('Contact status and CSV preview: no user data or technical mapping keys changed')
}finally{await browser?.close();await f.close()}
