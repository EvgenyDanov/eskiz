import {randomUUID} from 'node:crypto'
export async function makeCustomerRelease(f,{number,amount=100,paid=0,invoice=true}){
 const contact=Number(f.db.prepare('INSERT INTO contacts(name) VALUES(?)').run('Fixture '+number).lastInsertRowid)
 const line={description:'Custom shirt',sku:'PRIVATE-STATS-SKU',sizes:{M:5},qty:5,unit_price:amount/5}
 const estimate=Number(f.db.prepare("INSERT INTO estimates(contact_id,estimate_number,status,items,subtotal,tax,total) VALUES(?,?,'approved',?,?,0,?)").run(contact,'EST-'+number,JSON.stringify([line]),amount,amount).lastInsertRowid)
 const invoiceId=invoice?Number(f.db.prepare("INSERT INTO invoices(estimate_id,contact_id,invoice_number,status,amount_due,amount_paid) VALUES(?,?,?,?,?,?)").run(estimate,contact,'INV-'+number,paid===amount?'paid':paid?'partial':'unpaid',amount,paid).lastInsertRowid):null
 if(paid&&invoiceId)f.db.prepare("INSERT INTO payments(invoice_id,amount,method,note) VALUES(?,?,'bank_transfer','Private bank note')").run(invoiceId,paid)
 const job=Number(f.db.prepare("INSERT INTO jobs(contact_id,estimate_id,invoice_id,job_number,title,status,stage,line_sizes,sizes) VALUES(?,?,?,?,?,'active','production',?,?)").run(contact,estimate,invoiceId,'JOB-'+number,'Fixture '+number,JSON.stringify([line]),JSON.stringify({M:5})).lastInsertRowid)
 const d=(await f.expect(201,'/production-demands/job/'+job,{request_id:randomUUID(),variant_id:f.variant.id,quantity_minor:5,source:'manufactured',purpose:'Fixture'})).demand
 const sp='/order-workspace/job/'+job+'/spec-revisions',list=await f.expect(200,sp)
 const rev=(await f.expect(200,sp,{base_id:list.latest_id,source_hash:list.source_hash,request_id:randomUUID()})).revision
 await f.expect(200,sp+'/'+rev.id+'/events',{action:'submit',expected_status:'draft',hash:rev.hash,request_id:randomUUID()})
 await f.expect(200,sp+'/'+rev.id+'/events',{action:'approve',expected_status:'submitted',hash:rev.hash,request_id:randomUUID(),source:'email',client_name:'Fixture client',client_at:new Date().toISOString(),evidence:'Approved fixture'})
 return {job,estimate,invoiceId,d,rev,path:'/production-demands/'+d.uid+'/execution',inputs:{ruleset_revision:1,facts:{},spec_revision_id:rev.id,position_index:0}}
}
export function attachProcessorReceipt(f,x,{amount=100,refund=0,currency='RUB'}={}){
 const ref='fixture-'+randomUUID(),transaction='cs_'+randomUUID(),receipt=randomUUID(),id=x.invoiceId
 f.db.prepare("INSERT INTO payment_attempts(reference,provider,invoice_id,estimate_id,amount_cents,currency,kind,is_test,status,created_at,paid_at,transaction_id) VALUES(?,?,?,?,?,?,?,0,'paid',?,?,?)").run(ref,'stripe',id,x.estimate,amount*100,currency,'balance','2026-01-01 10:00:00','2026-01-01 10:00:00',transaction)
 f.db.prepare("INSERT INTO payment_collection_receipts(id,reference,provider,account_id,is_test,transaction_id,invoice_id,estimate_id,amount_cents,currency,state,created_at,updated_at) VALUES(?,?,'stripe','fixture-account',0,?,?,?,?,?,'applied',?,?)").run(receipt,ref,transaction,id,x.estimate,amount*100,currency,'2026-01-01 10:00:00','2026-01-01 10:00:00')
 f.db.prepare("INSERT INTO payments(invoice_id,amount,method,note,stripe_session) VALUES(?,?,'card','Fixture receipt',?)").run(id,amount,transaction)
 if(refund){
  const reversal='re_'+randomUUID()
  f.db.prepare("INSERT INTO payment_reversals(provider,provider_id,kind,attempt_ref,invoice_id,amount_cents,status,applied_cents,is_test,revision,created_at,updated_at) VALUES('stripe',?,'refund',?,?,?,'succeeded',?,0,1,?,?)").run(reversal,ref,id,refund*100,refund*100,'2026-01-01 11:00:00','2026-01-01 11:00:00')
  f.db.prepare("INSERT INTO payments(invoice_id,amount,method,note,stripe_session) VALUES(?,?,'card','Fixture refund',?)").run(id,-refund,'reversal:stripe:'+reversal+':1')
 }
 const net=f.db.prepare('SELECT SUM(amount) net FROM payments WHERE invoice_id=?').get(id).net
 f.db.prepare("UPDATE invoices SET amount_paid=?,status=CASE WHEN amount_due=? THEN 'paid' ELSE 'partial' END,payment_review='' WHERE id=?").run(net,net,id)
}
export const attestation=r=>({verified:true,evidence_sha256:r.evidence_sha256,currency:r.currency,note:'Reviewed source records'})
