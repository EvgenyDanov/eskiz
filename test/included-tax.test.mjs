import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {includedTaxTotals,includedLineGross} from '../public/js/shared/included-tax.js'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
const cents=x=>Math.round(x*100)

test('included tax is calculated once at gross total, with deterministic cent allocation',()=>{
 const invoice=includedTaxTotals([{qty:1,unit_price:91729.56},{qty:2,unit_price:317.29}],5)
 assert.deepEqual([invoice.total,invoice.tax,invoice.subtotal],[92364.14,4398.29,87965.85])
 assert.equal(includedLineGross({qty:0.5,unit_price:0.01}),0.01)
 assert.equal(includedLineGross({qty:1.005,unit_price:1}),1.01)
 const tiny=includedTaxTotals(Array.from({length:3},()=>({qty:1,unit_price:0.04})),5)
 assert.deepEqual(tiny.lines.map(i=>i.tax_amount),[0.01,0,0]);assert.equal(tiny.total,0.12);assert.equal(tiny.tax,0.01)
 const zero=includedTaxTotals([{qty:1,unit_price:0},{qty:1,unit_price:0.1}],5)
 assert.equal(zero.lines[0].tax_amount,0)
 for(const invalid of [0,101,-1,5.123,NaN])assert.throws(()=>includedTaxTotals([{qty:1,unit_price:100}],invalid))
 for(const invalid of [{qty:0,unit_price:1},{qty:1,unit_price:0.001},{qty:1.0001,unit_price:1},{qty:100000,unit_price:100000000}])assert.throws(()=>includedTaxTotals([invalid],5))
 // Deliberately cover zero tax after rounding, half-up ties, fractional qualities and high rate.
 let state=1701;const next=n=>(state=(1664525*state+1013904223)>>>0)%n
 for(let n=0;n<1000;n++){
  const rows=Array.from({length:1+next(25)},()=>({qty:(1+next(100000))/1000,unit_price:(1+next(1000000))/100})),rate=(1+next(10000))/100
  const v=includedTaxTotals(rows,rate),v2=includedTaxTotals(rows,rate);assert.deepEqual(v,v2)
  const totals=['gross_amount','net_amount','tax_amount'].map(k=>v.lines.reduce((a,r)=>a+cents(r[k]),0))
  assert.deepEqual(totals,[cents(v.total),cents(v.subtotal),cents(v.tax)])
  assert.equal(totals[0],totals[1]+totals[2]);assert.equal(totals[2],Math.round(totals[0]*rate/(100+rate)))
  assert.ok(v.lines.every((r,i)=>cents(r.gross_amount)===cents(includedLineGross(rows[i]))&&cents(r.gross_amount)===cents(r.net_amount)+cents(r.tax_amount)&&r.tax_amount>=0&&r.net_amount>=0))
 }
})

test('included direct invoice reconciles report, public invoice, payment and credit on actual HTTP', {timeout:180000}, async()=>{
 const f=await makeStatsFixture();try{
 const {db,req,expect,manager,worker,foreign}=f
 db.prepare("INSERT INTO settings(key,value) VALUES('currency','RUB') ON CONFLICT(key) DO UPDATE SET value='RUB'").run()
 const buyer=Number(db.prepare("INSERT INTO contacts(name,email) VALUES('Синтетический покупатель','vat-fixture@example.test')").run().lastInsertRowid)
 const idempotent=randomUUID(),body={request_id:idempotent,contact_id:buyer,currency:'RUB',tax_mode:'included',tax_rate:5,basis:'Синтетическое основание',due_date:f.today,verified:true,items:[{description:'Тестовая позиция А',qty:1,unit:'piece',unit_price:91729.56},{description:'Тестовая позиция Б',qty:2,unit:'piece',unit_price:317.29}]}
 const count=t=>db.prepare(`SELECT count(*) n FROM ${t}`).get().n,counts=Object.fromEntries(['jobs','estimates','payments','email_log','invoices'].map(t=>[t,count(t)]))
 const report=()=>expect(200,`/reports?from=${f.today}&to=${f.today}`,undefined,manager.cookie)
 const baseline=(await report()).sales_tax.at(-1),summary0=(await report()).summary
 await expect(403,'/invoices',body,worker.cookie);await expect(404,'/invoices',body,foreign.cookie)
 for(const patch of [{tax_rate:0},{tax_rate:5.123},{tax_rate:-1},{tax_rate:null},{tax_mode:'included',items:[{description:'Bad',unit:'piece',qty:1.5,unit_price:100}]}])await expect(400,'/invoices',{...body,...patch,request_id:randomUUID()},manager.cookie)
 db.prepare('UPDATE contacts SET tax_exempt=1 WHERE id=?').run(buyer);await expect(400,'/invoices',body,manager.cookie);db.prepare('UPDATE contacts SET tax_exempt=0 WHERE id=?').run(buyer)
 const made=await expect(201,'/invoices',body,manager.cookie);assert.deepEqual(await expect(201,'/invoices',body,manager.cookie),made);await expect(409,'/invoices',{...body,tax_rate:7},manager.cookie)
 for(const [t,n] of Object.entries(counts))assert.equal(count(t),n+(t==='invoices'?1:0),t)
 const read=()=>expect(200,`/invoices/${made.id}`,undefined,manager.cookie)
 const i=await read(),source=JSON.parse(i.direct_commercial);assert.equal(source.version,2);assert.equal(i.amount_due,92364.14);assert.equal(i.amount_paid,0);assert.equal(i.subtotal,87965.85);assert.equal(i.tax,4398.29);assert.equal(i.estimate_id,null)
 assert.deepEqual(i.items.map(it=>it.gross_amount),[91729.56,634.58]);assert.deepEqual(i.items.map(it=>it.unit_price),[91729.56,317.29]);assert.equal(i.items.reduce((n,it)=>n+cents(it.net_amount),0),8796585);assert.equal(i.items.reduce((n,it)=>n+cents(it.tax_amount),0),439829)
 const after=(await report()).sales_tax.at(-1),summary1=(await report()).summary
 assert.equal(cents(after.tax)-cents(baseline.tax),439829);assert.equal(cents(after.sales)-cents(baseline.sales),8796585);assert.equal(cents(after.taxable_sales)-cents(baseline.taxable_sales),8796585);assert.equal(cents(summary1.invoiced)-cents(summary0.invoiced),9236414)
 const page=await fetch(f.server.base+i.pay_link);assert.equal(page.status,200);const html=await page.text();assert.match(html,/Тестовая позиция А/);assert.match(html,/Тестовая позиция Б/);assert.match(html,/Цена с НДС|Rate incl. tax/);assert.match(html,/В том числе НДС|Tax included/)
 const exportXero=await fetch(f.server.base+`/api/xero/invoices.csv?from=${f.today}&to=${f.today}`,{headers:{Cookie:manager.cookie}});assert.equal(exportXero.status,410);assert.equal((await exportXero.json()).code,'optional_module_disabled')
 await expect(200,`/invoices/${made.id}/payments`,{amount:10000,method:'cash'},manager.cookie)
 const ref=await expect(200,`/invoices/${made.id}/credit-reference`,undefined,manager.cookie);assert.deepEqual(ref.remaining,{subtotal:87965.85,tax:4398.29,tax_known:true})
 await expect(200,`/invoices/${made.id}/credits`,{reference:ref.reference,subtotal:1000,tax:50,reason:'Синтетическая корректировка'},manager.cookie)
 const credited=await read();assert.equal(credited.amount_due,91314.14);assert.equal(credited.amount_paid,10000);assert.deepEqual(JSON.parse(credited.direct_commercial),source)
 assert.equal((await fetch(f.server.base+i.pay_link)).status,409)
 await expect(200,`/invoices/${made.id}/payment-review`,{note:'Сверка'},manager.cookie)
 const repaired=await fetch(f.server.base+i.pay_link);assert.equal(repaired.status,200);assert.match(await repaired.text(),/Синтетическая корректировка/)
 const reduced=(await report()).sales_tax.at(-1);assert.equal(cents(reduced.tax)-cents(baseline.tax),434829);assert.equal(cents(reduced.sales)-cents(baseline.sales),8696585)
 await expect(200,`/invoices/${made.id}/credits/${ref.reference}/cancel`,{reason:'Отмена теста'},manager.cookie);const restored=await read();assert.equal(restored.amount_due,92364.14);assert.equal(restored.amount_paid,10000)
 // An included-tax order invoice does not produce a new job or quote. Exact quantity and a
 // verified commercial name are distinct from the original production title.
 const job=Number(db.prepare("INSERT INTO jobs(contact_id,job_number,title,status,stage,line_sizes,sizes) VALUES(?,'JOB-SYNTHETIC-GROSS','Synthetic order','active','new',?,?)").run(buyer,JSON.stringify([{description:'Synthetic sewing A',sizes:{M:2},decoration:'Screen Print'},{description:'Synthetic sewing B',sizes:{L:1},decoration:'Embroidery'}]),'{"M":2,"L":1}').lastInsertRowid)
 const order=await expect(200,`/invoices/new/order/${job}`,undefined,manager.cookie),beforeJobs=count('jobs'),beforeEst=count('estimates')
 const decoration=async()=>Object.fromEntries((await report()).sales_by_decoration.map(r=>[r.decoration,cents(r.sales)]))
 const beforeDecoration=await decoration()
 const linked=await expect(201,'/invoices',{request_id:randomUUID(),job_id:job,base:order.base,contact_id:buyer,currency:'RUB',tax_mode:'included',tax_rate:5,basis:'Synthetic linked',due_date:f.today,verified:true,prices:[0.04,0.04],descriptions:['Synthetic customer line A','Synthetic customer line B']},manager.cookie)
 assert.equal(count('jobs'),beforeJobs);assert.equal(count('estimates'),beforeEst);assert.equal(db.prepare('SELECT invoice_id FROM jobs WHERE id=?').get(job).invoice_id,linked.id)
 const linkedSource=JSON.parse(db.prepare('SELECT direct_commercial FROM invoices WHERE id=?').get(linked.id).direct_commercial)
 assert.equal(linkedSource.total,0.12);assert.equal(linkedSource.tax,0.01);assert.deepEqual(linkedSource.items.map(it=>it.qty),[2,1]);assert.equal(linkedSource.items[0].source_description,'Synthetic sewing A')
 const afterDecoration=await decoration();assert.equal((afterDecoration['Screen Print']||0)-(beforeDecoration['Screen Print']||0),7);assert.equal((afterDecoration.Embroidery||0)-(beforeDecoration.Embroidery||0),4)
 const linkedRef=await expect(200,`/invoices/${linked.id}/credit-reference`,undefined,manager.cookie)
 await expect(200,`/invoices/${linked.id}/credits`,{reference:linkedRef.reference,subtotal:0.1,tax:0.01,reason:'Synthetic remainder allocation'},manager.cookie)
 const afterRemainder=await decoration();assert.equal((afterRemainder['Screen Print']||0)-(beforeDecoration['Screen Print']||0),1);assert.equal((afterRemainder.Embroidery||0)-(beforeDecoration.Embroidery||0),0)
 assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0)
 }finally{await f.close()}
})
