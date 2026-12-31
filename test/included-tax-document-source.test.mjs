import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'

test('print snapshot accepts exact gross-priced lines, retains net/tax and rejects a conflicting allocation', {timeout:180000}, async()=>{
 const f=await makeStatsFixture();try{
 const {db,expect,manager}=f
 db.prepare("INSERT INTO settings(key,value) VALUES('currency','RUB') ON CONFLICT(key) DO UPDATE SET value='RUB'").run()
 const buyer=Number(db.prepare("INSERT INTO contacts(name) VALUES('Синтетический покупатель для счёта')").run().lastInsertRowid)
 const body={request_id:randomUUID(),contact_id:buyer,currency:'RUB',tax_mode:'included',tax_rate:7,basis:'Синтетическая проверка формы',due_date:f.today,verified:true,items:[{description:'Тестовая услуга А',qty:1.005,unit:'hour',unit_price:1},{description:'Тестовая услуга Б',qty:3,unit:'piece',unit_price:77.09}]}
 const invoice=await expect(201,'/invoices',body,manager.cookie)
 const d=JSON.parse(db.prepare('SELECT direct_commercial FROM invoices WHERE id=?').get(invoice.id).direct_commercial)
 assert.deepEqual(d.items.map(it=>it.gross_amount),[1.01,231.27]);assert.equal(d.total,232.28)
 const supplier=await expect(200,'/document-forms/sellers',{expected_version:0,value:{type:'company',tax_label:'vat',name:'ООО «Синтетический поставщик»',address:'Пример',inn:'1111111111',kpp:'111111111',bank:'Пример банка',bik:'111111111',bank_account:'11111111111111111111',bank_corr:'22222222222222222222'}},manager.cookie)
 const formPath=`/invoices/${invoice.id}/print-forms`,preview=await expect(200,formPath,undefined,manager.cookie);assert.equal(preview.can_create,true,preview.issue)
 const params={seller_id:supplier.id,seller_version:supplier.version,template_id:'ru-invoice',template_version:1},form=await expect(200,formPath,params,manager.cookie)
 const snapshot=JSON.parse(db.prepare('SELECT snapshot FROM invoice_print_forms WHERE id=?').get(form.id).snapshot).invoice
 assert.equal(snapshot.tax_mode,'included');assert.equal(snapshot.subtotal,d.subtotal);assert.equal(snapshot.tax,d.tax);assert.equal(snapshot.total,d.total)
 assert.deepEqual(snapshot.rows.map(r=>[r.price,r.amount,r.net_amount,r.tax_amount]),d.items.map(it=>[it.unit_price,it.gross_amount,it.net_amount,it.tax_amount]))
 assert.equal(snapshot.rows[0].extra,false);assert.equal(snapshot.rows[0].price,1);assert.equal(snapshot.rows[0].amount,1.01)
 const tampered={...d,items:d.items.map((it,n)=>n?it:{...it,tax_amount:it.tax_amount+0.01})}
 const bad=Number(db.prepare("INSERT INTO invoices(invoice_number,contact_id,status,amount_due,direct_commercial) VALUES('SYNTHETIC-TAMPER',?,'unpaid',?,?)").run(buyer,d.total,JSON.stringify(tampered)).lastInsertRowid)
 const rejected=await expect(200,`/invoices/${bad}/print-forms`,undefined,manager.cookie);assert.equal(rejected.can_create,false)
 await expect(409,`/invoices/${bad}/print-forms`,params,manager.cookie)
 assert.equal(db.prepare('SELECT count(*) n FROM invoice_print_forms WHERE invoice_id=?').get(bad).n,0)
 }finally{await f.close()}
})
