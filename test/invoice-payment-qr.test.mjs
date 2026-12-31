import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {paymentQrForSnapshot,currentPaymentSnapshot,savedPayableQr,qrPaymentSvg} from '../lib/invoice-payment-qr.mjs'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'

const seller={type:'company',tax_label:'vat',name:'ООО «Демонстрационная фабрика»',address:'г. Пример',inn:'1111111111',kpp:'111111111',bank:'Пример банка',bik:'111111111',bank_account:'11111111111111111111',bank_corr:'22222222222222222222'}
const sample=()=>({invoice:{id:5,date:'2027-01-15 12:00:00',due_date:'2027-01-25',number:'ДЕМО-5',currency:'RUB',currency_source:'recorded',tax_mode:'included',tax_rate:5,subtotal:300,tax:15,total:315},seller:{value:{...seller}},buyer:{contact_id:2},template:{value:{layout:'modern',bank:true,payment_qr:true}}})
const parts=payload=>Object.fromEntries(payload.split('|').slice(1).map(pair=>[pair.slice(0,pair.indexOf('=')),pair.slice(pair.indexOf('=')+1)]))

test('ST00012 transfer fields use exact supplier and included VAT, Sum integer kopecks; no truncation, substitutions or malformed values',()=>{
 const s=sample(),q=paymentQrForSnapshot(s);assert.equal(q.status,'ready');assert.equal(q.payload,'ST00012|Name='+seller.name+'|PersonalAcc='+seller.bank_account+'|BankName='+seller.bank+'|BIC='+seller.bik+'|CorrespAcc='+seller.bank_corr+'|PayeeINN='+seller.inn+'|KPP='+seller.kpp+'|Purpose=Оплата по счёту № ДЕМО-5 от 15.01.2027. В том числе НДС 5% 15,00 руб.|Sum=31500');assert.equal(q.amount_minor,31500)
 s.payment_qr=q;assert.deepEqual(savedPayableQr(s),q);assert.equal(savedPayableQr(s,{voided:true}),null);assert.equal(savedPayableQr({...s,payment_qr:{...q,payload:q.payload+'0'}}),null)
 const none=sample();none.invoice={...none.invoice,tax_mode:'none',tax_rate:0,subtotal:315,tax:0};assert.match(paymentQrForSnapshot(none).purpose,/Без НДС\.$/)
 const generic=sample();generic.seller.value.tax_label='tax';assert.match(paymentQrForSnapshot(generic).purpose,/В том числе налог 5% 15,00 руб\./);assert.doesNotMatch(paymentQrForSnapshot(generic).purpose,/НДС/)
 const ip=sample();ip.seller.value={...ip.seller.value,type:'entrepreneur',inn:'111111111111',kpp:''};assert(!Object.hasOwn(parts(paymentQrForSnapshot(ip).payload),'KPP'))
 const edge=sample();edge.seller.value.bank='Я'.repeat(45);assert.equal(paymentQrForSnapshot(edge).status,'ready');assert.equal(parts(paymentQrForSnapshot(edge).payload).BankName,edge.seller.value.bank)
 for(const [key,v] of [['bank','Я'.repeat(46)],['name','А'.repeat(161)],['name','ООО | Пример'],['bank','A=B'],['name','ООО\u202eПример'],['bank','Пример\u000aбанка'],['bank',' Пример банка'],['bank_account','1111111111111111111'],['bank_account','00000000000000000000'],['bik','11111111'],['bank_corr','1111111111111111111'],['inn','111111111'],['kpp','11111111']]){const x=sample();x.seller.value[key]=v;assert.equal(paymentQrForSnapshot(x).status,'unavailable',key+': '+v)}
 for(const [key,v] of [['currency','USD'],['currency_source','configured_at_save'],['number','bad|id'],['number','bad=5'],['number','A'.repeat(160)],['date','2027-02-31'],['total',315.001],['tax_mode','recorded'],['tax_rate',5.123]]){const x=sample();x.invoice[key]=v;assert.equal(paymentQrForSnapshot(x).status,'unavailable',key)}
 const noBank=sample();noBank.template.value.bank=false;assert.equal(paymentQrForSnapshot(noBank).status,'unavailable')
 const noFlag=sample();delete noFlag.template.value.payment_qr;assert.equal(paymentQrForSnapshot(noFlag).status,'disabled');assert.equal(savedPayableQr(noFlag),null)
 // The data symbol is rounded only at exposed convex corners; the finder corner is kept square.
 const svg=qrPaymentSvg(q.payload);assert.match(svg,/M4 4h1v1h-1z/);assert.match(svg,/Q/);assert.match(svg,/fill="#fff"/);assert.doesNotMatch(svg,/ST00012|Демонстрационная фабрика/)
})

test('real direct invoice QR is checked without writes, saved atomically, historical old and changed/paid forms never issue or revive it',{timeout:180000},async()=>{
 const f=await makeStatsFixture();try{
 const {db,expect,manager,foreign,worker}=f
 db.prepare("INSERT INTO settings(key,value) VALUES('currency','RUB') ON CONFLICT(key) DO UPDATE SET value='RUB'").run()
 const buyer=Number(db.prepare("INSERT INTO contacts(name) VALUES('Покупатель для теста оплаты')").run().lastInsertRowid)
 const issue=async()=>expect(201,'/invoices',{request_id:randomUUID(),contact_id:buyer,currency:'RUB',tax_mode:'included',tax_rate:5,basis:'Синтетическое основание',due_date:f.today,verified:true,items:[{description:'Тестовая услуга',qty:3,unit:'piece',unit_price:105}]},manager.cookie)
 const inv=await issue(),supplier=await expect(200,'/document-forms/sellers',{expected_version:0,value:seller},manager.cookie),badSupplier=await expect(200,'/document-forms/sellers',{expected_version:0,value:{...seller,name:'Пример | ошибка'}},manager.cookie)
 const path='/invoices/'+inv.id+'/print-forms',body={seller_id:supplier.id,seller_version:1,template_id:'ru-invoice',template_version:2},query=new URLSearchParams(Object.fromEntries(Object.entries(body).map(([k,v])=>[k,String(v)])))
 const check=path+'/qr-check?'+query
 const state=()=>db.prepare('SELECT count(*) n FROM invoice_print_forms WHERE invoice_id=?').get(inv.id).n
 assert.equal(state(),0);const checkRes=await expect(200,check,undefined,manager.cookie);assert.equal(checkRes.status,'ready');assert.equal(checkRes.amount_minor,31500);assert(!Object.hasOwn(checkRes,'payload'));assert.equal(state(),0)
 await expect(403,check,undefined,worker.cookie);await expect(404,check,undefined,foreign.cookie)
 const old=await expect(200,path,{...body,template_version:1},manager.cookie),print=async(form)=>fetch(f.server.base+'/api'+path+'/'+form.id+'/print',{headers:{Cookie:manager.cookie}}),oldHtml=await (await print(old)).text();assert.doesNotMatch(oldHtml,/data-invoice-payment-qr/)
 const form=await expect(200,path,body,manager.cookie);assert.equal(form.payment_qr.status,'ready');const snap=JSON.parse(db.prepare('SELECT snapshot FROM invoice_print_forms WHERE id=?').get(form.id).snapshot),payload=snap.payment_qr.payload;assert.equal(parts(payload).Sum,'31500');assert.match(parts(payload).Purpose,/В том числе НДС 5% 15,00 руб\./)
 assert.equal(parts(payload).Name,seller.name);assert.equal(parts(payload).PersonalAcc,seller.bank_account);assert.equal((await expect(200,path,body,manager.cookie)).id,form.id)
 const rendered=await (await print(form)).text();assert.match(rendered,/data-invoice-payment-qr/);assert.match(rendered,/Назначение платежа/);assert.match(rendered,/В том числе НДС 5% 15,00 руб\./);assert.equal(await (await print(old)).text(),oldHtml)
 assert.equal(currentPaymentSnapshot(snap,db.prepare('SELECT * FROM invoices WHERE id=?').get(inv.id)),true)
 assert.equal(db.prepare('SELECT count(*) n FROM payments WHERE invoice_id=?').get(inv.id).n,0);assert.equal(db.prepare('SELECT amount_due FROM invoices WHERE id=?').get(inv.id).amount_due,315)
 const oldSnap=JSON.parse(db.prepare('SELECT snapshot FROM invoice_print_forms WHERE id=?').get(old.id).snapshot);assert(!Object.hasOwn(oldSnap,'payment_qr'))
 // A previously saved modern custom layout without the QR flag is never backfilled.
 const off=await expect(200,'/document-forms/templates',{expected_version:0,value:{name:'Без QR',layout:'modern',payment_qr:false,logo:false,address:true,bank:true,signatures:true,columns:['number','description','qty','unit','price','amount'],note:'Пример'}},manager.cookie)
 const offForm=await expect(200,path,{...body,template_id:off.id,template_version:1},manager.cookie);assert.doesNotMatch(await (await print(offForm)).text(),/data-invoice-payment-qr/)
 // Invalid supplier keeps a printable form, but shows explicit unavailability.
 const badInv=await issue(),badPath='/invoices/'+badInv.id+'/print-forms',bad=await expect(200,badPath,{...body,seller_id:badSupplier.id},manager.cookie);assert.equal(bad.payment_qr.status,'unavailable');assert.match(bad.payment_qr.reason,/наименование получателя/)
 const badHtml=await fetch(f.server.base+'/api'+badPath+'/'+bad.id+'/print',{headers:{Cookie:manager.cookie}});assert.doesNotMatch(await badHtml.text(),/data-invoice-payment-qr/)
 // A mutable invoice due date invalidates the historical payable symbol without rewriting its payload.
 db.prepare('UPDATE invoices SET due_date=? WHERE id=?').run('2027-04-04',inv.id);assert.equal(currentPaymentSnapshot(snap,db.prepare('SELECT * FROM invoices WHERE id=?').get(inv.id)),false);assert.doesNotMatch(await (await print(form)).text(),/data-invoice-payment-qr/)
 assert.equal(JSON.parse(db.prepare('SELECT snapshot FROM invoice_print_forms WHERE id=?').get(form.id).snapshot).payment_qr.payload,payload)
 const changed=await expect(200,check,undefined,manager.cookie);assert.equal(changed.status,'unavailable')
 db.prepare("UPDATE invoices SET amount_paid=1,status='partial' WHERE id=?").run(inv.id);assert.doesNotMatch(await (await print(form)).text(),/data-invoice-payment-qr/)
 await expect(409,path,body,manager.cookie)
 const legacyEstimate=Number(db.prepare("INSERT INTO estimates(contact_id,estimate_number,items,subtotal,tax,total,tax_rate) VALUES(?,'PAY-QR-LEGACY',?,100,0,100,0)").run(buyer,JSON.stringify([{description:'Legacy row',qty:1,unit_price:100}])).lastInsertRowid),legacy=Number(db.prepare("INSERT INTO invoices(contact_id,estimate_id,invoice_number,amount_due) VALUES(?,?,'PAY-QR-LEGACY',100)").run(buyer,legacyEstimate).lastInsertRowid),legacyForm=await expect(200,'/invoices/'+legacy+'/print-forms',body,manager.cookie);assert.equal(legacyForm.payment_qr.status,'unavailable');assert.match(legacyForm.payment_qr.reason,/явно сохранённой валютой RUB/)
 }finally{await f.close()}
})
