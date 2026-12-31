import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {mkdtempSync,writeFileSync,mkdirSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {spawnSync} from 'node:child_process'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {isolateBrowser} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE).href)
const f=await makeStatsFixture(),browser=await chromium.launch({executablePath:process.env.PSC_CHROMIUM_PATH||undefined,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']})
const temp=mkdtempSync(join(tmpdir(),'eskiz-invoice-layout-')),out=process.env.PSC_INVOICE_LAYOUT_SCREENSHOTS||temp
mkdirSync(out,{recursive:true})
function pages(pdf){return (pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)||[]).length}
function verifyPdf(pdf,name,count){assert.equal(pdf.subarray(0,4).toString(),'%PDF');assert(pdf.length>12000);const file=join(out,name+'.pdf');writeFileSync(file,pdf);if(count)assert.equal(pages(pdf),count,name+' page count');if(process.env.PSC_PDFINFO){const r=spawnSync(process.env.PSC_PDFINFO,[file],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/Page size:\s+59[45](?:\.\d+)? x 84[12](?:\.\d+)? pts \(A4\)/)}return file}
try{
 const c=Number(f.db.prepare("INSERT INTO contacts(name,company) VALUES('Synthetic Buyer','Покупатель')").run().lastInsertRowid)
 const items=Array.from({length:60},(_,n)=>({description:'Синтетическая позиция '+String(n+1).padStart(2,'0')+' — индивидуальное изготовление продукции по согласованному макету',qty:1,unit_price:100}))
 const est=Number(f.db.prepare("INSERT INTO estimates(contact_id,estimate_number,items,subtotal,tax,total,tax_rate) VALUES(?,'LONG-EST',?,6000,0,6000,0)").run(c,JSON.stringify(items)).lastInsertRowid)
 const id=Number(f.db.prepare("INSERT INTO invoices(contact_id,estimate_id,invoice_number,amount_due,due_date) VALUES(?,?,'LONG-INV',6000,'2027-01-01')").run(c,est).lastInsertRowid)
 f.db.prepare("INSERT INTO settings(key,value) VALUES('currency','RUB') ON CONFLICT(key) DO UPDATE SET value='RUB'").run()
 const seller=await f.expect(200,'/document-forms/sellers',{expected_version:0,value:{type:'company',tax_label:'vat',name:'ООО «Демонстрационная фабрика»',address:'г. Пример, ул. Тестовая, д. 1',inn:'1111111111',kpp:'123456789',bank:'Пример банка',bik:'123456789',bank_account:'12345678901234567890',bank_corr:'09876543210987654321'}},f.manager.cookie)
 const long=await f.expect(200,'/invoices/'+id+'/print-forms',{seller_id:seller.id,seller_version:1,template_id:'ru-invoice',template_version:2},f.manager.cookie)
 for(const [viewport,profile] of [[{width:1440,height:1000},'desktop'],[{width:768,height:960},'tablet'],[{width:390,height:844},'mobile']]){
  const ctx=await browser.newContext({viewport,isMobile:profile==='mobile',hasTouch:profile!=='desktop',serviceWorkers:'block'}),evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},isolation=await isolateBrowser(ctx,f.server.base,evidence)
  const page=await ctx.newPage(),errors=[];page.on('pageerror',err=>errors.push(err.message))
  await ctx.addCookies([{name:'psc_session',value:f.manager.cookie.split('=')[1],url:f.server.base,httpOnly:true,sameSite:'Lax'}])
  await ctx.grantPermissions(['clipboard-write','clipboard-read'],{origin:f.server.base})
  await page.addInitScript(()=>{window.print=()=>{window.__printClicked=true}})
  await page.goto(f.server.base+'/api/document-forms/templates/ru-invoice/2/preview');await page.locator('[data-invoice-layout=modern]').waitFor()
  assert.match(await page.locator('.pay-amount').innerText(),/33\s001,38/);assert.equal(await page.locator('.items tbody tr').count(),5)
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'horizontal overflow '+profile)
  assert(await page.locator('.items').evaluate(el=>el.scrollWidth<=el.clientWidth+1),'table overflow '+profile)
  assert.equal(await page.locator('.pay-summary').count(),1)
  await page.screenshot({path:join(out,'modern-'+profile+'.png'),fullPage:true,animations:'disabled'})
  await page.locator('[data-copy-invoice-bank]').click();await page.getByText('Реквизиты скопированы.',{exact:true}).waitFor();const copy=await page.evaluate(()=>navigator.clipboard.readText());assert.match(copy,/Расчётный счёт: 00000000000000000000/)
  await page.locator('[data-invoice-print]').click();assert.equal(await page.evaluate(()=>window.__printClicked),true)
  if(profile==='desktop'){
   const pdf=await page.pdf({preferCSSPageSize:true,printBackground:true});verifyPdf(pdf,'modern-a4',1)
   if(process.env.PSC_PDFTOTEXT){const r=spawnSync(process.env.PSC_PDFTOTEXT,[join(out,'modern-a4.pdf'),'-'],{encoding:'utf8'});assert.equal(r.status,0);assert.match(r.stdout,/Тридцать три тысячи один рубль/);assert.match(r.stdout,/Подготовка контрольного образца/);assert.doesNotMatch(r.stdout,/Копировать реквизиты|Сохранённая печатная форма/)}
   await page.goto(f.server.base+'/api/document-forms/templates/ru-invoice/1/preview');assert.equal(await page.locator('[data-invoice-layout=modern]').count(),0);assert.equal(await page.locator('script').count(),0);await page.screenshot({path:join(out,'classic-desktop.png'),fullPage:true,animations:'disabled'});verifyPdf(await page.pdf({preferCSSPageSize:true,printBackground:true}),'classic-a4',1)
   await page.goto(f.server.base+'/api/invoices/'+id+'/print-forms/'+long.id+'/print');assert.equal(await page.locator('.items tbody tr').count(),60)
   const longer=await page.pdf({preferCSSPageSize:true,printBackground:true});assert(pages(longer)>1&&pages(longer)<8);verifyPdf(longer,'modern-long-a4')
   if(process.env.PSC_PDFTOTEXT){const r=spawnSync(process.env.PSC_PDFTOTEXT,[join(out,'modern-long-a4.pdf'),'-'],{encoding:'utf8'});assert.equal(r.status,0);assert.match(r.stdout,/Синтетическая позиция 01/);assert.match(r.stdout,/Синтетическая позиция 60/);assert((r.stdout.match(/Наименование товара/g)||[]).length>=2,'headers repeat on pages')}
  }
  await isolation.waitForIdle();assert.deepEqual(errors,[]);assert.deepEqual(evidence.blockedRequests,[]);assert.deepEqual(evidence.networkErrors,[])
  console.log('PASS',profile,'modern preview, copy bank, print controls, layout and PDF');await isolation.close();await ctx.close()
 }
}finally{await browser.close();await f.close();rmSync(temp,{recursive:true,force:true})}
