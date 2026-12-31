import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {spawnSync} from 'node:child_process'
import {mkdirSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {renderIssuedUpd} from '../lib/primary-document-print.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE).href)
const browser=await chromium.launch({executablePath:process.env.PSC_CHROMIUM_PATH||undefined,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']})
const sign={name:'Проверяемый Сотрудник',position:'Уполномоченное лицо'},none={name:'',position:''}
const fixture=(count,kind,sellerType='entrepreneur')=>{
 const net=357143,tax=17857,total=375000,rows=Array.from({length:count},(_,i)=>({position:i+1,description:'Печать на изделии, тестовая позиция '+String(i+1).padStart(3,'0'),classification:'services',unit:'piece',okei:'796',qty:3,price_minor:119048,net_minor:net,tax_minor:tax,total_minor:total}))
 return{version:1,kind,number:'УПД-2027-000001',document_date:'2027-01-02',transfer_date:'2027-01-02',source_invoice_number:'СЧ-ТЕСТ-1',source_invoice_date:'2027-01-02',order_number:'JOB-1234',currency:'RUB',seller:{name:sellerType==='company'?'ООО «Тест продавца»':'ИП Тестовый Продавец',address:'Тестовый адрес продавца, улица Примерная 1',inn:sellerType==='company'?'1234567890':'123456789012',kpp:sellerType==='company'?'123456789':'',type:sellerType},buyer:{name:'ООО «Тест покупателя»',address:'Тестовый адрес покупателя, улица Примерная 2',inn:'9876543210',kpp:'987654321',type:'company'},rows,subtotal_minor:count*net,tax_minor:count*tax,total_minor:count*total,tax_mode:'included',tax_rate:5,basis:'Счёт на оплату № СЧ-ТЕСТ-1 от 02.01.2027',shipper:'not_applicable',consignee:'not_applicable',seller_signer:sign,accountant_signer:sellerType==='company'?sign:none,transfer_responsible:sign,seller_document_responsible:sign,receipt_responsible:none,buyer_document_responsible:none,ip_registration:sellerType==='entrepreneur'&&kind==='upd1'?'123456789012345 2025-01-01':'',payment_reference:'ПП 1 от 02.01.2027',advance_invoice_reference:'СФ 1 от 02.01.2027',state_contract:'-',transport_reference:'-',buyer_acceptance_date:null}
}
const text=pdf=>{const out=spawnSync('pdftotext',['-layout','-','-'],{input:pdf,encoding:'utf8'});assert.equal(out.status,0,out.stderr);return out.stdout}
try{
 const page=await browser.newPage({viewport:{width:1440,height:1000}});await page.route('**/*',r=>r.abort('blockedbyclient'))
 for(const [count,kind,type] of [[1,'upd1','entrepreneur'],[2,'upd1','entrepreneur'],[42,'upd1','company'],[1,'upd2','company']]){
  const snap=fixture(count,kind,type),html=renderIssuedUpd(snap);assert(!html.includes('ЧЕРНОВИК'));await page.setContent(html,{waitUntil:'domcontentloaded'});await page.locator('[data-upd-form]').waitFor();assert.equal(await page.locator('.signature-line').evaluateAll(xs=>xs.every(x=>!x.textContent.trim())),true)
  const pdf=await page.pdf({preferCSSPageSize:true,printBackground:true}),raw=text(pdf),pages=raw.split('\f').filter(p=>p.trim())
  assert.equal(await page.locator('tbody tr:not(.total)').count(),count)
  assert.match(raw,/УПД-2027-000001/);assert.match(raw,/796/);assert.match(raw,/5%/);assert.match(raw,/3[\s\u00a0]*750,00/)
  assert.match(raw,/ФИО|ф\.и\.о\./i);assert.match(raw,/Ответственный за правильность оформления/);assert.match(raw,/Дата получения/);assert.doesNotMatch(raw,/ЧЕРНОВИК|не отправлен в ЭДО/)
  if(kind==='upd1'){assert.match(raw,/5б/);assert.match(raw,/СФ 1 от 02\.01\.2027/);if(type==='entrepreneur')assert.match(raw,/123456789012345/)}
  if(kind==='upd2'){assert.match(raw,/Статус 2/);assert.doesNotMatch(raw,/Счёт-фактура № УПД-2027/)}
  for(let i=1;i<=count;i++)assert(raw.includes('позиция '+String(i).padStart(3,'0')),'Missing printed row '+i)
  if(process.env.PSC_UPD_PRINT_DIR){mkdirSync(process.env.PSC_UPD_PRINT_DIR,{recursive:true});writeFileSync(join(process.env.PSC_UPD_PRINT_DIR,kind+'-'+count+'.pdf'),pdf);await page.screenshot({path:join(process.env.PSC_UPD_PRINT_DIR,kind+'-'+count+'.png'),fullPage:true,animations:'disabled'})}
  if(count<=2)assert.equal(pages.length,1,'Typical one- or two-line UPD should fit a single landscape A4 page');else assert(pages.length>=2)
  if(count>2)for(const p of pages){assert.match(p,/Статус 1/);assert.match(p,/УПД-2027-000001/)}

  console.log('PASS printable UPD',kind,type,count,'rows',pages.length,'pages')
 }
}finally{await browser.close()}
