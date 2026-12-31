import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'

test('direct invoices use immutable commercial terms, exact job binding, tenant roles and the real money ledger', async()=>{
 const f=await makeStatsFixture();try{
 const {db,req,expect,manager,worker,foreign}=f
 const count=t=>db.prepare(`SELECT count(*) n FROM ${t}`).get().n
 const cfg=(await expect(200,'/settings',undefined,manager.cookie)).settings
 const id=Number(db.prepare("INSERT INTO contacts(name,email) VALUES('Synthetic invoice buyer','invoice-buyer@example.test')").run().lastInsertRowid)
 const body={request_id:randomUUID(),contact_id:id,currency:cfg.currency,tax_mode:'exclusive',tax_rate:10,basis:'Test agreement',due_date:f.today,verified:true,items:[{description:'Synthetic 12 shirts',qty:12,unit:'piece',unit_price:100},{description:'Synthetic service',qty:1.5,unit:'hour',unit_price:40}]}
 const baseline=Object.fromEntries(['estimates','jobs','invoices','payments','email_log','inventory_documents','production_execution_plans'].map(t=>[t,count(t)]))
 await expect(403,'/invoices',body,worker.cookie)
 await expect(404,'/invoices',body,foreign.cookie)
 for(const bad of [{verified:false},{currency:'ZZZ'},{tax_rate:null},{tax_mode:'mixed'},{tax_rate:0},{due_date:'2026-02-31'},{items:[{description:'bad',qty:1.5,unit:'piece',unit_price:100}]},{items:[{description:'bad',qty:1,unit:'piece',unit_price:0}]},{items:[{description:'bad',qty:1,unit:'piece',unit_price:100.001}]}]){
  const r=await req('/invoices',{...body,...bad,request_id:randomUUID()},manager.cookie);assert.ok([400,409].includes(r.status),JSON.stringify(r.body))
 }
 assert.equal(count('invoices'),baseline.invoices)
 // The fixture uses UTC dates, but the report groups invoices by the shop's local date.
 // Include adjacent shop dates and sum all months, including the New Year boundary.
 const tomorrow=new Date(Date.parse(f.today+'T00:00:00Z')+86400000).toISOString().slice(0,10)
 const reportTax=async()=> (await expect(200,`/reports?from=${f.yesterday}&to=${tomorrow}`,undefined,manager.cookie)).sales_tax.reduce((sum,m)=>sum+m.tax,0)
 const before=await reportTax()
 const issued=await expect(201,'/invoices',body,manager.cookie)
 assert.deepEqual(await expect(201,'/invoices',body,manager.cookie),issued)
 await expect(409,'/invoices',{...body,basis:'Changed'},manager.cookie)
 for(const [t,n] of Object.entries(baseline))assert.equal(count(t),n+(t==='invoices'?1:0),t)
 const row=db.prepare('SELECT * FROM invoices WHERE id=?').get(issued.id),snap=JSON.parse(row.direct_commercial)
 assert.equal(row.estimate_id,null);assert.equal(row.amount_due,1386);assert.equal(row.amount_paid,0)
 assert.equal(snap.subtotal,1260);assert.equal(snap.tax,126);assert.equal(snap.total,1386);assert.equal(snap.items[1].unit,'hour')
 assert.throws(()=>db.prepare('UPDATE invoices SET direct_commercial=? WHERE id=?').run('{}',issued.id),/immutable/)
 const detail=await expect(200,`/invoices/${issued.id}`,undefined,manager.cookie)
 assert.equal(detail.items.length,2);assert.equal(detail.subtotal,1260);assert.equal(detail.tax,126)
 const fetchDoc=async(path,cookie)=>fetch(f.server.base+path,{headers:cookie?{Cookie:cookie}:{}})
 const pdf=await fetchDoc(`/api/invoices/${issued.id}/pdf`,manager.cookie);assert.equal(pdf.status,409);assert.equal((await pdf.json()).code,'direct_invoice_print_form');
 const legacyId=db.prepare('SELECT id FROM invoices WHERE direct_commercial IS NULL LIMIT 1').get().id
 const legacyPdf=await fetchDoc(`/api/invoices/${legacyId}/pdf`,manager.cookie);assert.equal(legacyPdf.status,200);assert.equal(Buffer.from(await legacyPdf.arrayBuffer()).subarray(0,4).toString(),'%PDF')
 const publicInvoice=await fetchDoc(detail.pay_link);assert.equal(publicInvoice.status,200);const html=await publicInvoice.text();for(const x of ['Synthetic 12 shirts','Synthetic service','Test agreement'])assert.ok(html.includes(x),x)
 const after=await reportTax()
 assert.equal(after-before,126)
 const payment=await req(`/invoices/${issued.id}/payments`,{amount:200,method:'cash'},manager.cookie);assert.equal(payment.status,200,JSON.stringify(payment.body))
 let state=await expect(200,`/invoices/${issued.id}`,undefined,manager.cookie);assert.equal(state.amount_paid,200);assert.equal(state.amount_due,1386)
 const reference=(await expect(200,`/invoices/${issued.id}/credit-reference`,undefined,manager.cookie)).reference
 await expect(200,`/invoices/${issued.id}/credits`,{reference,subtotal:100,tax:10,reason:'Synthetic price correction'},manager.cookie)
 state=await expect(200,`/invoices/${issued.id}`,undefined,manager.cookie);assert.equal(state.amount_paid,200);assert.equal(state.amount_due,1276);assert.equal(state.credit_base.tax,126);assert.equal(state.items[0].description,'Synthetic 12 shirts')
 assert.equal(JSON.stringify(JSON.parse(state.direct_commercial)),JSON.stringify(snap))
 const reviewPage=await fetchDoc(detail.pay_link);assert.equal(reviewPage.status,409)
 await expect(200,`/invoices/${issued.id}/payment-review`,{note:'Reviewed synthetic correction'},manager.cookie)
 const creditPage=await fetchDoc(detail.pay_link);assert.equal(creditPage.status,200);assert.ok((await creditPage.text()).includes('Synthetic price correction'))
 const exportXero=await fetchDoc(`/api/xero/invoices.csv?from=${f.today}&to=${f.today}`,manager.cookie);assert.equal(exportXero.status,410);assert.equal((await exportXero.json()).code,'optional_module_disabled')
 const currencyChange=await fetch(f.server.base+'/api/settings',{method:'PUT',headers:{Cookie:manager.cookie,'Content-Type':'application/json'},body:JSON.stringify({currency:cfg.currency==='RUB'?'USD':'RUB',confirm_currency_change:true})});assert.equal(currencyChange.status,409)
 // The existing job alone gets a commercial document; no invented estimate or duplicate job.
 const job=Number(db.prepare("INSERT INTO jobs(contact_id,job_number,title,status,stage,line_sizes,sizes) VALUES(?,'JOB-DIRECT-TEST','Synthetic custom order','active','new',?,?)").run(id,JSON.stringify([{description:'Manual custom hoodie',sizes:{M:2,L:3},color:'blue'},{description:'Manual custom bag',sizes:{OS:2}}]),'{"M":2,"L":3,"OS":2}').lastInsertRowid)
 const path=`/invoices/new/order/${job}`
 await expect(403,path,undefined,worker.cookie);await expect(404,path,undefined,foreign.cookie)
 let preview=await expect(200,path,undefined,manager.cookie)
 assert.deepEqual(preview.rows.map(r=>r.quantity),[5,2]);assert.equal(preview.contact_id,id)
 const jobBody={request_id:randomUUID(),job_id:job,base:preview.base,contact_id:id,currency:cfg.currency,tax_mode:'none',tax_rate:0,basis:'Existing job agreement',due_date:f.today,verified:true,prices:[50,30],descriptions:['Custom hoodie','Custom tote']}
 db.prepare("UPDATE jobs SET title='Edited order' WHERE id=?").run(job)
 await expect(409,'/invoices',jobBody,manager.cookie)
 preview=await expect(200,path,undefined,manager.cookie)
 const priorJobs=count('jobs'),priorEst=count('estimates')
 const jobInvoice=await expect(201,'/invoices',{...jobBody,base:preview.base},manager.cookie)
 assert.equal(count('jobs'),priorJobs);assert.equal(count('estimates'),priorEst)
 assert.equal(db.prepare('SELECT invoice_id FROM jobs WHERE id=?').get(job).invoice_id,jobInvoice.id)
 const jobSnap=JSON.parse(db.prepare('SELECT direct_commercial FROM invoices WHERE id=?').get(jobInvoice.id).direct_commercial)
 assert.equal(jobSnap.total,310);assert.equal(jobSnap.job_id,job);assert.equal(jobSnap.job_number,'JOB-DIRECT-TEST');assert.equal(jobSnap.items[0].qty,5);assert.equal(jobSnap.items[0].source_description,'Manual custom hoodie');assert.equal(jobSnap.items[0].description,'Custom hoodie')
 await expect(409,path,undefined,manager.cookie)
 assert.deepEqual(await expect(201,'/invoices',{...jobBody,base:preview.base},manager.cookie),jobInvoice)
 const amended=await fetch(f.server.base+`/api/invoices/${jobInvoice.id}`,{method:'PUT',headers:{Cookie:manager.cookie,'Content-Type':'application/json'},body:JSON.stringify({due_date:'2030-01-02',po_number:'PO-123',amount_due:1,direct_commercial:'{}'})});assert.equal(amended.status,200);assert.equal((await amended.json()).amount_due,310)
 assert.equal(JSON.parse(db.prepare('SELECT direct_commercial FROM invoices WHERE id=?').get(jobInvoice.id).direct_commercial).total,310)
 await expect(200,`/invoices/${jobInvoice.id}/void`,{reason:'Test void'},manager.cookie)
 assert.equal(db.prepare('SELECT invoice_id FROM jobs WHERE id=?').get(job).invoice_id,null)
 assert.equal(db.prepare('SELECT status FROM invoices WHERE id=?').get(jobInvoice.id).status,'void')
 assert.deepEqual(await expect(201,'/invoices',{...jobBody,base:preview.base},manager.cookie),jobInvoice)
 assert.equal(count('jobs'),priorJobs);assert.equal(count('estimates'),priorEst)
 await expect(409,`/invoices/${jobInvoice.id}/payments`,{amount:10,method:'cash'},manager.cookie)
 const retainedBuyer=Number(db.prepare("INSERT INTO contacts(name) VALUES('Synthetic retained buyer')").run().lastInsertRowid)
 const retained=await expect(201,'/invoices',{...body,request_id:randomUUID(),contact_id:retainedBuyer},manager.cookie)
 await expect(200,`/invoices/${retained.id}/void`,{reason:'History probe'},manager.cookie)
 const retainedDelete=await fetch(f.server.base+`/api/contacts/${retainedBuyer}`,{method:'DELETE',headers:{Cookie:manager.cookie}});assert.equal(retainedDelete.status,409);assert.equal((await retainedDelete.json()).code,'direct_invoice_history_retained')
 assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0)
 }finally{await f.close()}
})
