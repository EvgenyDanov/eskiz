import test from 'node:test'
import assert from 'node:assert/strict'
import {makeIdentityFixture} from './helpers/order-identity-fixture.mjs'

test('unanswered quotes stay behind committed orders and payments in the bounded daily queue', {timeout:120000}, async()=>{
 const f=await makeIdentityFixture()
 try{
  // Discard only the statuses of unrelated disposable demo records, not user data.
  f.db.exec("UPDATE jobs SET status='complete',stage='complete'; UPDATE invoices SET status='void'; UPDATE estimates SET status='draft'; UPDATE messages SET read=1")
  const invoices=[], jobs=[], quotes=[]
  for(let i=0;i<6;i++)invoices.push(Number(f.db.prepare("INSERT INTO invoices(contact_id,invoice_number,status,amount_due,amount_paid,due_date) VALUES(?,?,'unpaid',1000,0,date('now','-3 days'))").run(f.contact,'TODAY-PRIO-I-'+i).lastInsertRowid))
  for(let i=0;i<5;i++)jobs.push(Number(f.db.prepare("INSERT INTO jobs(contact_id,job_number,title,status,stage,due_date) VALUES(?,?,?,'active','production',date('now','-1 day'))").run(f.contact,'TODAY-PRIO-J-'+i,'Synthetic committed order '+i).lastInsertRowid))
  const approved=Number(f.db.prepare("INSERT INTO estimates(contact_id,estimate_number,status,subtotal,tax,total,approved_at) VALUES(?,'TODAY-PRIO-APPROVED','approved',500,0,500,datetime('now'))").run(f.contact).lastInsertRowid)
  for(let i=0;i<4;i++)quotes.push(Number(f.db.prepare("INSERT INTO estimates(contact_id,estimate_number,status,subtotal,tax,total,sent_at,created_at) VALUES(?,?,'sent',50000,0,50000,datetime('now','-6 day'),datetime('now','-6 day'))").run(f.contact,'TODAY-PRIO-Q-'+i).lastInsertRowid))
  const required=new Set([...invoices.map(id=>'#/invoices/'+id),...jobs.map(id=>'#/jobs/'+id),'#/estimates/'+approved])
  for(const cookie of [f.owner,f.manager,f.staff]){
   const d=await f.expect(200,'/api/today',undefined,cookie)
   assert.equal(d.actions.length,12)
   assert.equal(d.total,16)
   assert.deepEqual(new Set(d.actions.map(a=>a.href)),required,'all committed jobs, outstanding balances and the approved quote survive truncation')
   assert.equal(d.actions.filter(a=>a.kind==='followup').length,0)
   assert.equal(d.actions.find(a=>a.href==='#/estimates/'+approved)?.kind,'bill','approved customer commitment stays actionable')
  }
  // With room, optional quotes remain visible at the end of the daily queue.
  f.db.prepare("UPDATE invoices SET status='paid',amount_paid=amount_due WHERE id=?").run(invoices[0])
  for(const id of jobs.slice(0,2))f.db.prepare("UPDATE jobs SET status='complete',stage='complete' WHERE id=?").run(id)
  for(const cookie of [f.owner,f.manager,f.staff]){
   const d=await f.expect(200,'/api/today',undefined,cookie)
   assert.equal(d.actions.length,12)
   assert.equal(d.total,13)
   assert.equal(d.actions.slice(0,9).filter(a=>a.kind==='followup').length,0)
   assert(d.actions.slice(9).every(a=>a.kind==='followup'))
   const followups=await f.expect(200,'/api/followups',undefined,cookie)
   assert.deepEqual(new Set(followups.stale.map(a=>a.id)),new Set(quotes),'full unanswered-quote list is not lost')
  }
 }finally{await f.close()}
})
