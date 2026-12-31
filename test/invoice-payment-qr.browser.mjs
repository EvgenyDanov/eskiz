import assert from 'node:assert/strict'
import {pathToFileURL,fileURLToPath} from 'node:url'
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {spawnSync} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {isolateBrowser} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE).href)
const f=await makeStatsFixture(),browser=await chromium.launch({executablePath:process.env.PSC_CHROMIUM_PATH||undefined,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']})
const temp=mkdtempSync(join(tmpdir(),'eskiz-payqr-')),out=process.env.PSC_PAYMENT_QR_SCREENSHOTS||temp
mkdirSync(out,{recursive:true})
function run(cmd,args){const r=spawnSync(cmd,args,{encoding:'utf8'});assert.equal(r.status,0,r.stderr);return r.stdout}
function decode(file){return JSON.parse(run(process.env.PSC_PAYMENT_QR_ZBAR,[fileURLToPath(new URL('./helpers/decode-order-qr.py',import.meta.url)),file]))}
try{
 f.db.prepare("INSERT INTO settings(key,value) VALUES('currency','RUB') ON CONFLICT(key) DO UPDATE SET value='RUB'").run()
 const buyer=Number(f.db.prepare("INSERT INTO contacts(name,company) VALUES('Synthetic Buyer','ООО «Демонстрационный покупатель»')").run().lastInsertRowid)
 const inv=await f.expect(201,'/invoices',{request_id:randomUUID(),contact_id:buyer,currency:'RUB',tax_mode:'included',tax_rate:5,basis:'Синтетический заказ · проверка QR',due_date:f.today,verified:true,items:[
  {description:'Футболка классическая, белая',qty:30,unit:'piece',unit_price:483},{description:'Нанесение логотипа методом ДТФ',qty:50,unit:'service',unit_price:189},{description:'Индивидуальная упаковка изделия',qty:60,unit:'piece',unit_price:36.75},{description:'Подготовка макета к производству',qty:2,unit:'service',unit_price:945},{description:'Подготовка контрольного образца',qty:1,unit:'service',unit_price:840.42}]},f.manager.cookie)
 const s=await f.expect(200,'/document-forms/sellers',{expected_version:0,value:{type:'company',tax_label:'vat',name:'ООО «Фабрика ДЕМО»',address:'г. Пример, ул. Синтетическая, 1',inn:'1111111111',kpp:'111111111',bank:'Пример банка',bik:'111111111',bank_account:'11111111111111111111',bank_corr:'22222222222222222222',director:'Пример И. И.',accountant:'Пример А. А.'}},f.manager.cookie)
 let formId,expected
 for(const [viewport,profile] of [[{width:1440,height:1000},'desktop'],[{width:768,height:960},'tablet'],[{width:390,height:844},'mobile']]){
  const ctx=await browser.newContext({viewport,isMobile:profile==='mobile',hasTouch:profile!=='desktop',serviceWorkers:'block'}),evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},isolation=await isolateBrowser(ctx,f.server.base,evidence)
  const page=await ctx.newPage(),errors=[];page.on('pageerror',err=>errors.push(err.message))
  await ctx.addCookies([{name:'psc_session',value:f.manager.cookie.split('=')[1],url:f.server.base,httpOnly:true,sameSite:'Lax'}])
  await page.addInitScript(()=>localStorage.setItem('eskiz-interface-language','ru'))
  if(!formId){
   await page.goto(f.server.base+'/#/invoices/'+inv.id+'/print-forms')
   await page.locator('#payment-qr-check').getByText(/QR для оплаты будет добавлен/).waitFor()
   assert.match(await page.locator('#payment-qr-check').innerText(),/В том числе НДС 5%/)
   await page.locator('#new-print-form button[type=submit]').click();await page.locator('a[href*="/print-forms/"][target="_blank"]').waitFor()
   const row=f.db.prepare('SELECT id,snapshot FROM invoice_print_forms WHERE invoice_id=?').get(inv.id);formId=row.id;const snap=JSON.parse(row.snapshot);expected=snap.payment_qr.payload;assert(expected.startsWith('ST00012|'));assert(expected.endsWith('|Sum=2887542'));assert.equal(snap.payment_qr.amount_minor,2887542)
  }
  await page.goto(f.server.base+'/api/invoices/'+inv.id+'/print-forms/'+formId+'/print');const qr=page.locator('[data-invoice-payment-qr]');await qr.waitFor();await page.waitForFunction(()=>document.querySelector('[data-invoice-payment-qr]')?.naturalWidth>0)
  assert.match(await page.locator('.pay-amount').innerText(),/28\s875,42/);assert.match(await page.locator('.items thead').innerText(),/Цена с НДС/);assert.match(await page.locator('.bank-grid').innerText(),/В том числе НДС 5% 1375,02 руб\./)
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'horizontal overflow '+profile)
  assert(await qr.evaluate(el=>el.getBoundingClientRect().width>=110),'QR too small '+profile)
  await page.screenshot({path:join(out,'payment-qr-'+profile+'.png'),fullPage:true,animations:'disabled'})
  const screenQR=join(temp,'qr-'+profile+'.png');await qr.screenshot({path:screenQR});if(process.env.PSC_PAYMENT_QR_ZBAR)assert.equal(decode(screenQR),expected,'on-screen rounded QR '+profile)
  if(profile==='desktop'){
   const pdf=await page.pdf({preferCSSPageSize:true,printBackground:true}),filename=join(out,'payment-qr-a4.pdf');writeFileSync(filename,pdf);assert.equal((pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)||[]).length,1,'five rows plus actual payment QR should fit A4')
   if(process.env.PSC_PAYMENT_QR_PDFTOPPM){const raster=join(out,'payment-qr-a4');run(process.env.PSC_PAYMENT_QR_PDFTOPPM,['-r','150','-png','-singlefile',filename,raster]);if(process.env.PSC_PAYMENT_QR_ZBAR){assert.equal(decode(raster+'.png'),expected,'full A4 raster decoded exact payload');const jpg=join(out,'payment-qr-downscaled.jpg');run(process.env.PSC_PAYMENT_QR_ZBAR,['-c','from PIL import Image; import sys; i=Image.open(sys.argv[1]).convert("RGB"); i.resize((int(i.width*.7),int(i.height*.7)),Image.Resampling.LANCZOS).save(sys.argv[2],quality=82)',raster+'.png',jpg]);assert.equal(decode(jpg),expected,'downscaled JPEG A4 decoded exact payload')}}
   await page.goto(f.server.base+'/api/document-forms/templates/ru-invoice/2/preview');await page.locator('[data-invoice-payment-qr]').waitFor();await page.waitForFunction(()=>document.querySelector('[data-invoice-payment-qr]')?.naturalWidth>0);await page.locator('[data-invoice-payment-qr]').screenshot({path:join(temp,'demo-qr.png')});if(process.env.PSC_PAYMENT_QR_ZBAR){const demo=decode(join(temp,'demo-qr.png'));assert.match(demo,/ЭТО НЕ ПЛАТЁЖНЫЙ QR/);assert(!demo.startsWith('ST00012'))}await page.screenshot({path:join(out,'payment-qr-demo.png'),fullPage:true,animations:'disabled'})
  }
  await isolation.waitForIdle();assert.deepEqual(errors,[]);assert.deepEqual(evidence.blockedRequests,[]);assert.deepEqual(evidence.networkErrors,[])
  console.log('PASS',profile,'real saved QR, amount and purpose, browser geometry, independent decoder');await isolation.close();await ctx.close()
 }
}finally{await browser.close();await f.close();rmSync(temp,{recursive:true,force:true})}
