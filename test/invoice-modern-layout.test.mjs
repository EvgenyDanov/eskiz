import test from 'node:test'
import assert from 'node:assert/strict'
import {rublesInWords,renderModernInvoice} from '../lib/invoice-print-modern.mjs'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'

test('Russian RUB amount words use exact recorded kopecks, genders and plural forms',()=>{
 for(const [v,words] of [[0,'Ноль рублей 00 копеек'],[1.01,'Один рубль 01 копейка'],[2.02,'Два рубля 02 копейки'],[11.11,'Одиннадцать рублей 11 копеек'],[21.21,'Двадцать один рубль 21 копейка'],[22.24,'Двадцать два рубля 24 копейки'],[1001.01,'Одна тысяча один рубль 01 копейка'],[2002.02,'Две тысячи два рубля 02 копейки'],[11111.15,'Одиннадцать тысяч сто одиннадцать рублей 15 копеек'],[2000001.09,'Два миллиона один рубль 09 копеек'],[2001001001.01,'Два миллиарда один миллион одна тысяча один рубль 01 копейка'],[33001.38,'Тридцать три тысячи один рубль 38 копеек'],[0.1+0.2,'Ноль рублей 30 копеек']])assert.equal(rublesInWords(v,'RUB'),words,String(v))
 for(const bad of [NaN,Infinity,-1,0.001,1.005,1e11,'100'])assert.equal(rublesInWords(bad,'RUB'),null)
 assert.equal(rublesInWords(100,'USD'),null)
})

test('modern renderer uses included-tax gross rows and actual recorded net and VAT without recharging',()=>{
 const invoice={number:'EXAMPLE',date:'2027-01-15',due_date:'2027-01-25',basis:'Основание <script>',rows:[{description:'Пример',qty:1,unit:'шт.',price:105,amount:105}],subtotal:100,tax:5,total:105,currency:'RUB',tax_mode:'included',tax_rate:5}
 const t={layout:'modern',columns:['number','description','qty','unit','price','amount'],note:'{{invoice.number}}',bank:false,signatures:false,address:true,logo:false}
 const h=renderModernInvoice({invoice,template:{value:t},seller:{value:{name:'Продавец',tax_label:'vat'}},buyer:{name:'Покупатель'}})
 assert.match(h,/Цена с НДС/);assert.match(h,/Сумма с НДС/);assert.match(h,/В том числе НДС 5%/);assert.match(h,/105,00/);assert.match(h,/100,00/);assert.match(h,/5,00/);assert.match(h,/Сто пять рублей 00 копеек/);assert.match(h,/Основание &lt;script&gt;/)
 assert.doesNotMatch(h,/<script>.*Основание/)
})

test('built-in v2 modern default; v1 historical output is retained, no template or accounting mutation',{timeout:120000},async()=>{
 const f=await makeStatsFixture()
 try{
  const c=Number(f.db.prepare("INSERT INTO contacts(name,company) VALUES('Synthetic Buyer','Покупатель')").run().lastInsertRowid)
  const est=Number(f.db.prepare("INSERT INTO estimates(contact_id,estimate_number,items,subtotal,tax,total,tax_rate) VALUES(?,'LAYOUT-EST',?,1000,200,1200,20)").run(c,JSON.stringify([{description:'Синтетическая позиция',qty:10,unit_price:100}])).lastInsertRowid)
  const id=Number(f.db.prepare("INSERT INTO invoices(contact_id,estimate_id,invoice_number,amount_due,due_date) VALUES(?,?,'LAYOUT-INV',1200,'2027-01-01')").run(c,est).lastInsertRowid)
  f.db.prepare("INSERT INTO settings(key,value) VALUES('currency','RUB') ON CONFLICT(key) DO UPDATE SET value='RUB'").run()
  const seller={type:'company',tax_label:'vat',name:'ООО «Синтетический поставщик»',address:'Адрес',inn:'1111111111',kpp:'123456789',bank:'Пример банка',bik:'123456789',bank_account:'12345678901234567890',bank_corr:'09876543210987654321'}
  const sv=await f.expect(200,'/document-forms/sellers',{expected_version:0,value:seller},f.manager.cookie)
  const d=await f.expect(200,'/document-forms',undefined,f.manager.cookie);assert.equal(d.templates[0].version,2);assert.equal(d.templates[0].value.layout,'modern')
  const path='/invoices/'+id+'/print-forms',base={seller_id:sv.id,seller_version:1,template_id:'ru-invoice'}
  const old=await f.expect(200,path,{...base,template_version:1},f.manager.cookie)
  const print=form=>fetch(f.server.base+'/api'+path+'/'+form.id+'/print',{headers:{Cookie:f.manager.cookie}})
  const p1=await print(old),oldHtml=await p1.text();assert.equal(p1.status,200);assert.doesNotMatch(oldHtml,/data-invoice-layout="modern"|document-print\.js/);assert.doesNotMatch(p1.headers.get('content-security-policy'),/script-src/)
  const fresh=await f.expect(200,path,{...base,template_version:2},f.manager.cookie);assert.notEqual(fresh.id,old.id)
  const p2=await print(fresh),modern=await p2.text();assert.match(modern,/data-invoice-layout="modern"/);assert.match(modern,/К оплате/);assert.match(modern,/Одна тысяча двести рублей 00 копеек/);assert.match(p2.headers.get('content-security-policy'),/script-src 'self'/)
  assert.equal(await (await print(old)).text(),oldHtml)
  assert.equal((await f.expect(200,path,{...base,template_version:1},f.manager.cookie)).id,old.id)
  for(const version of [1,2]){const r=await fetch(f.server.base+'/api/document-forms/templates/ru-invoice/'+version+'/preview',{headers:{Cookie:f.manager.cookie}});assert.equal(r.status,200);const h=await r.text();assert.match(h,/ДЕМО/);assert.doesNotMatch(h,/Синтетический поставщик/);if(version===2){assert.equal((h.match(/<tr>/g)||[]).length,6);assert.match(h,/Тридцать три тысячи один рубль 38 копеек/)}}
  const value={name:'Мой современный',note:'{{invoice.basis}}',columns:['number','description','qty','unit','price','amount'],logo:false,bank:true,address:true,signatures:true,layout:'modern'}
  await f.expect(400,'/document-forms/templates',{expected_version:0,value:{...value,layout:'<script>'}},f.manager.cookie)
  const custom=await f.expect(200,'/document-forms/templates',{expected_version:0,value},f.manager.cookie);assert.equal(custom.value.layout,'modern')
  await f.expect(200,'/document-forms/templates',{id:custom.id,expected_version:1,value:{...value,layout:'classic'}},f.manager.cookie)
  await f.restart();assert.equal(await (await print(old)).text(),oldHtml);assert.equal(await (await print(fresh)).text(),modern)
  assert.equal(f.db.prepare('SELECT amount_due FROM invoices WHERE id=?').get(id).amount_due,1200)
  assert.equal(f.db.prepare('SELECT count(*) n FROM payments WHERE invoice_id=?').get(id).n,0)
 }finally{await f.close()}
})
