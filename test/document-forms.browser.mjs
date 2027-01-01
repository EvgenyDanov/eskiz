import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {isolateBrowser} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE).href)
const f=await makeStatsFixture(),browser=await chromium.launch({executablePath:process.env.PSC_CHROMIUM_PATH||undefined,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']})
try{
 const c=Number(f.db.prepare("INSERT INTO contacts(name,company) VALUES('Synthetic Buyer','Покупатель')").run().lastInsertRowid)
 const est=Number(f.db.prepare("INSERT INTO estimates(contact_id,estimate_number,items,subtotal,tax,total,tax_rate) VALUES(?,'BROWSER-EST',?,1000,0,1000,0)").run(c,JSON.stringify([{description:'Печать на футболке',qty:10,unit_price:100}])).lastInsertRowid)
 const id=Number(f.db.prepare("INSERT INTO invoices(contact_id,estimate_id,invoice_number,amount_due,due_date) VALUES(?,?,'BROWSER-INV',1000,'2027-01-01')").run(c,est).lastInsertRowid)
 f.db.prepare("INSERT INTO settings(key,value) VALUES('currency','RUB') ON CONFLICT(key) DO UPDATE SET value='RUB'").run()
 for(const [theme,mobile,lang] of [['dark',false,'ru'],['light',false,'en'],['light',true,'ru']]){
  const ctx=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'}),evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},isolation=await isolateBrowser(ctx,f.server.base,evidence)
  const page=await ctx.newPage(),errors=[]
  page.on('pageerror',err=>errors.push(err.message))
  await ctx.addCookies([{name:'psc_session',value:f.manager.cookie.split('=')[1],url:f.server.base,httpOnly:true,sameSite:'Lax'}])
  await page.addInitScript(({theme,lang})=>{localStorage.setItem('eskiz-interface-language',lang);localStorage.setItem('psc-theme',theme)},{theme,lang})
  await page.goto(f.server.base+'/#/document-forms');await page.locator('#seller-form').waitFor()
  assert.equal(await page.locator('html').getAttribute('data-theme'),theme)
  assert.equal(await page.locator('#page-title').innerText(),lang==='ru'?'Шаблоны и реквизиты':'Templates and company details')
  assert.equal(await page.locator('#seller-form').isVisible(),true);assert.equal(await page.locator('#template-form').isVisible(),false)
  assert.equal(await page.locator('.docf-workspace [id]').evaluateAll(x=>new Set(x.map(y=>y.id)).size===x.length),true)
  await page.locator('#docf-tab-seller').focus();await page.keyboard.press('ArrowRight');assert.equal(await page.locator('#template-form').isVisible(),true);await page.keyboard.press('Home');assert.equal(await page.locator('#seller-form').isVisible(),true)
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'settings horizontal overflow')
  if(process.env.PSC_FORM_SCREENSHOTS)await page.screenshot({path:process.env.PSC_FORM_SCREENSHOTS+'/forms-settings-'+theme+(mobile?'-mobile':'')+'.png',fullPage:true})
  if(theme==='dark'){
   await page.locator('#docf-tab-template').click();await page.locator('#template-form [name=name]').fill('Мой шаблон');await page.locator('#docf-tab-seller').click()
   for(const [k,v] of Object.entries({name:'ООО «Демо»',address:'Адрес',inn:'1111111111',kpp:'123456789',bank:'Пример банка',bik:'123456789',bank_account:'12345678901234567890',bank_corr:'09876543210987654321'}))await page.locator('#seller-form [name='+k+']').fill(v)
   await page.locator('#seller-form button[type=submit]').click();await page.locator('#seller-choice option').nth(1).waitFor({state:'attached'})
   await page.locator('#docf-tab-template').click();assert.equal(await page.locator('#template-form [name=name]').inputValue(),'Мой шаблон')
   await page.locator('#template-form button').click();await page.locator('#template-choice option').nth(2).waitFor({state:'attached'})
  }
  await page.goto(f.server.base+'/#/invoices/'+id);await page.locator('a[href="#/invoices/'+id+'/print-forms"]').click()
  await page.locator('#new-print-form').waitFor()
  await page.locator('#new-print-form button').click();await page.locator('a[href*="/print-forms/"][target="_blank"]').waitFor()
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'invoice forms horizontal overflow')
  if(process.env.PSC_FORM_SCREENSHOTS)await page.screenshot({path:process.env.PSC_FORM_SCREENSHOTS+'/forms-invoice-'+theme+(mobile?'-mobile':'')+'.png',fullPage:true})
  const href=await page.locator('a[href*="/print-forms/"][target="_blank"]').first().getAttribute('href')
  const print=await ctx.newPage();await print.goto(f.server.base+href)
  assert.match(await print.locator('h1').innerText(),/Счёт на оплату № BROWSER-INV/)
  assert.match(await print.locator('.total').innerText(),/1\s000,00/)
  // Browser's actual PDF engine renders an A4 document with Cyrillic.
  if(process.env.PSC_FORM_SCREENSHOTS&&!mobile)await print.screenshot({path:process.env.PSC_FORM_SCREENSHOTS+'/forms-print-'+theme+'.png',fullPage:true})
  const pdf=await print.pdf({format:'A4',printBackground:true})
  assert.equal(pdf.subarray(0,4).toString(),'%PDF')
  assert(pdf.length>12000)
  assert.deepEqual(errors,[]);assert.deepEqual(evidence.blockedRequests,[]);assert.deepEqual(evidence.networkErrors,[])
  console.log('PASS',theme,mobile?'mobile':'desktop','settings, seller template, invoice button, saved form, browser PDF')
  await isolation.close()
 }
}finally{await browser.close();await f.close()}
