import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {isolateBrowser} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE).href)
const f=await makeStatsFixture();let browser
const included=process.env.PSC_TEST_INCLUDED==='1'
try{
 const {db,server,manager,worker}=f
 const buyer=Number(db.prepare("INSERT INTO contacts(name,email) VALUES('Тестовый покупатель','invoice-browser@example.test')").run().lastInsertRowid)
 db.prepare("INSERT INTO settings(key,value) VALUES('currency','RUB'),('locale','ru-RU') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run()
 const seller={type:'company',tax_label:'vat',name:'ООО «Демонстрация»',address:'Пример адреса',inn:'1111111111',kpp:'123456789',bank:'Пример банка',bik:'123456789',bank_account:'12345678901234567890',bank_corr:'09876543210987654321'}
 await f.expect(200,'/document-forms/sellers',{expected_version:0,value:seller},manager.cookie)
 const job=Number(db.prepare("INSERT INTO jobs(contact_id,job_number,title,status,stage,line_sizes,sizes) VALUES(?,'JOB-BROWSER-DI','Тестовый заказ','active','new',?,?)").run(buyer,JSON.stringify([{description:'Футболка с печатью',sizes:{M:3,L:2}}]),'{"M":3,"L":2}').lastInsertRowid)
 browser=await chromium.launch({headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false})
 async function open(who,mobile,lang){
  const context=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:920},isMobile:mobile,hasTouch:mobile,locale:'ru-RU',serviceWorkers:'block'}),evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},isolation=await isolateBrowser(context,server.base,evidence),page=await context.newPage(),errors=[]
  page.on('pageerror',e=>errors.push(String(e.message||e)))
  await context.addCookies([{name:'psc_session',value:who.cookie.split('=')[1],url:server.base,httpOnly:true,sameSite:'Lax'}])
  await context.addInitScript(lang=>localStorage.setItem('eskiz-interface-language',lang),lang)
  return {page,async end(){await isolation.waitForIdle();await isolation.close();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[]);await context.close()}}
 }

 const d=await open(manager,false,'ru'),p=d.page
 await p.goto(server.base+'/#/invoices/new?job='+job);await p.locator('#di-form').waitFor()
 await p.locator('[data-desc]').fill('Футболка с логотипом');await p.locator('[data-price]').fill('450');await p.locator('#di-mode').selectOption(included?'included':'none');if(included)await p.locator('#di-rate').fill('5')
 await p.locator('#di-confirm').check()
 await p.locator('#view').getByRole('link',{name:'Отмена',exact:true}).click()
 await p.getByText('Покинуть страницу без сохранения счёта?',{exact:true}).waitFor()
 await p.locator('.modal-f [data-close]').click()
 assert.equal(await p.locator('[data-price]').inputValue(),'450')
 assert.equal(await p.locator('#di-confirm').isChecked(),true)
 assert.match(await p.locator('#di-date-preview').innerText(),/\d{2}\.\d{2}\.\d{4}/)
 if(process.env.PSC_FORM_SCREENSHOTS){await p.evaluate(()=>scrollTo(0,0));await p.screenshot({path:process.env.PSC_FORM_SCREENSHOTS+'/direct-invoice-create.png'});await p.locator('#di-total').scrollIntoViewIfNeeded();await p.screenshot({path:process.env.PSC_FORM_SCREENSHOTS+'/direct-invoice-totals.png'})}
 let attempts=0
 await p.route('**/api/invoices',async route=>{
  if(route.request().method()!=='POST')return route.continue()
  attempts++;if(attempts===1){const real=await route.fetch();assert.equal(real.status(),201);return route.fulfill({status:502,contentType:'application/json',body:JSON.stringify({error:'Synthetic lost acknowledgment'})})}
  return route.continue()
 })
 await p.locator('#di-save').click();await p.locator('#di-error').waitFor({state:'visible'})
 assert.equal(db.prepare('SELECT count(*) n FROM invoices WHERE direct_commercial IS NOT NULL').get().n,1)
 await p.locator('#di-save').click();await p.waitForURL(/#\/invoices\/\d+$/)
 assert.equal(attempts,2);assert.equal(db.prepare('SELECT count(*) n FROM invoices WHERE direct_commercial IS NOT NULL').get().n,1);await p.getByText('Футболка с логотипом',{exact:true}).waitFor()
 const href=await p.locator('a[href$="/print-forms"]').getAttribute('href')
 assert.equal(await p.locator('a[href$="/print-forms"]').count(),1)
 await p.locator('a[href="'+href+'"]').click();await p.locator('#new-print-form').waitFor()
 await p.locator('#new-print-form button').click();await p.locator('a[href*="/print-forms/"][target="_blank"]').waitFor()
 const url=await p.locator('a[href*="/print-forms/"][target="_blank"]').first().getAttribute('href')
 const print=await p.context().newPage();await print.goto(server.base+url)
 assert.match(await print.locator('h1').innerText(),/Счёт на оплату №/)
 assert.match(await print.locator('body').innerText(),/Футболка с логотипом/);assert.equal(await print.locator('[data-invoice-layout="modern"]').count(),1);assert.match(await print.locator('body').innerText(),included?/В том числе НДС 5%/:/Без НДС/);if(included){assert.match(await print.locator('body').innerText(),/107,14/);assert.match(await print.locator('body').innerText(),/2\s142,86/);assert.match(await print.locator('tbody').innerText(),/2\s250,00/)}
 assert.match(await print.locator('.total').innerText(),/2\s250,00/)
 if(process.env.PSC_FORM_SCREENSHOTS)await print.screenshot({path:process.env.PSC_FORM_SCREENSHOTS+'/direct-invoice-print.png',fullPage:true})
 const pdf=await print.pdf({format:'A4',printBackground:true});assert.equal(pdf.subarray(0,4).toString(),'%PDF');assert(pdf.length>12000)
 await d.end()
 console.log('PASS actual order invoice UI → modern Russian form → A4 PDF, one action, no external traffic, '+(included?'included VAT':'no VAT'))
} finally {await browser?.close();await f.close()}
