import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {attachProcessorReceipt} from './helpers/release-payment-fixture.mjs'

test('Чтение счетов по отдельному финансовому праву показывает только доказанную валюту, сумму и сверенный реестр',{timeout:150000},async()=>{
 const f=await makeStatsFixture({ESKIZ_CUSTOM_ACCESS_PILOT:'1'})
 try{
  const req=async(status,method,path,body,cookie=f.owner,headers={})=>{
   const r=await fetch(f.server.base+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie,...headers},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)})
   const raw=await r.text();let data;try{data=JSON.parse(raw)}catch{data=raw}
   assert.ok([status].flat().includes(r.status),method+' '+path+' '+r.status+' '+raw.slice(0,200));return {status:r.status,data,headers:r.headers}
  }
  const login=async(email,password)=>(await req(200,'POST','/api/auth/login',{email,password},'')).headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
  const password='Synthetic-Finance-Invoice-59'
  const roleUser=async(name,grants,owner=f.owner)=>{
   const role=(await req(201,'POST','/api/custom-access/roles',{name,grants},owner)).data.role,email=name+'@example.test'
   const account=(await req(201,'POST','/api/custom-access/accounts',{name,email,password,role_id:role.id,department_codes:[]},owner)).data.account
   return {role,account,email,cookie:await login(email,password)}
  }
  const grant={id:'finance.invoices.read',scope:'all'},reader=await roleUser('finance-reader',[grant]),other=await roleUser('finance-order-only',[{id:'sales.orders.read',scope:'all'}])
  const foreignOwner=await login('stats-other-owner@example.test',f.secrets[1]),foreign=await roleUser('finance-foreign',[grant],foreignOwner)
  const base='/api/custom-workspace/finance/invoices'
  await req(400,'POST','/api/custom-access/roles',{name:'Недоказанный отдел',grants:[{...grant,scope:'department'}]})
  await req(400,'POST','/api/custom-access/roles',{name:'Недоказанные свои',grants:[{...grant,scope:'own'}]})
  await req(403,'GET',base,undefined,other.cookie);await req(403,'GET',base,undefined,f.manager.cookie)
  const me=(await req(200,'GET','/api/auth/me',undefined,reader.cookie)).data
  assert(me.capabilities.some(g=>g.id===grant.id));assert.equal(me.draft_scope,undefined)
  const cfg=(await req(200,'GET','/api/settings')).data.settings,currency=cfg.currency
  const contact=(await req(200,'POST','/api/contacts',{name:'SECRET_CONTACT',email:'SECRET_EMAIL@example.test',phone:'+12345678',notes:'SECRET_NOTE'})).data
  const issue=async(extra={})=>(await req(201,'POST','/api/invoices',{request_id:randomUUID(),contact_id:contact.id,currency,tax_mode:'none',tax_rate:0,basis:'SECRET_BASIS',due_date:f.today,verified:true,items:[{description:'SECRET_ITEM_DESCRIPTION',qty:5,unit:'piece',unit_price:200}],...extra})).data
  const direct=await issue({tax_mode:'included',tax_rate:5}),manual=await issue(),processor=await issue(),mismatch=await issue(),reviewPending=await issue(),cacheMismatch=await issue(),unknownAttempt=await issue()
  const detailPath=x=>base+'/'+x.id+'?number='+x.invoice_number
  const detail=async(x,user=reader)=>(await req(200,'GET',detailPath(x),undefined,user.cookie)).data
  const initial=await detail(direct)
  assert.equal(initial.invoice.source,'direct');assert.equal(initial.invoice.currency,currency);assert.equal(initial.invoice.precision,2)
  assert.deepEqual([initial.invoice.issued_total_minor,initial.invoice.claim_minor,initial.invoice.credit_minor,initial.invoice.paid_minor,initial.invoice.outstanding_minor],[100000,100000,0,0,100000])
  assert.equal(initial.invoice.status,'unpaid');assert.equal(initial.invoice.recorded_status,'unpaid');assert.equal(initial.invoice.ledger_basis,'no_recorded_payments');assert.deepEqual(initial.payments,[])
  assert.equal(initial.invoice.order_link,'none')
  await req(404,'GET',detailPath(direct),undefined,foreign.cookie);await req(404,'GET',base+'/'+direct.id+'?number='+manual.invoice_number,undefined,reader.cookie)
  await req(400,'GET',base+'/'+direct.id,undefined,reader.cookie)
  await req(200,'POST','/api/invoices/'+manual.id+'/payments',{amount:200,method:'cash',note:'SECRET_MANUAL_NOTE'})
  let m=await detail(manual)
  assert.equal(m.invoice.recorded_status,'partial');assert.equal(m.invoice.status,'unknown');assert.equal(m.invoice.ledger_state,'manual_currency_unknown')
  assert.equal(m.invoice.paid_minor,null);assert.equal(m.invoice.outstanding_minor,null);assert.equal(m.payments,null)
  const creditRef=(await req(200,'GET','/api/invoices/'+direct.id+'/credit-reference')).data.reference
  await req(200,'POST','/api/invoices/'+direct.id+'/credits',{reference:creditRef,subtotal:100,tax:5,reason:'SECRET_CREDIT_REASON'})
  const credit=await detail(direct)
  assert.deepEqual([credit.invoice.issued_total_minor,credit.invoice.credit_minor,credit.invoice.claim_minor],[100000,10500,89500])
  assert.equal(credit.invoice.ledger_state,'review_required');assert.equal(credit.invoice.paid_minor,null)
  await req(200,'POST','/api/invoices/'+direct.id+'/payment-review',{note:'Reviewed synthetic credit'})
  assert.equal((await detail(direct)).invoice.outstanding_minor,89500)
  // Actual direct order issuance with durable source identity.
  const job=(await req(201,'POST','/api/jobs/create/structured',{request_id:randomUUID(),contact_id:contact.id,title:'SECRET_JOB',line_sizes:[{description:'SECRET_CUSTOM_LINE',sizes:{M:5}}]})).data
  const preview=(await req(200,'GET','/api/invoices/new/order/'+job.id)).data
  const jobInv=(await req(201,'POST','/api/invoices',{request_id:randomUUID(),contact_id:contact.id,job_id:job.id,base:preview.base,prices:[100],currency,tax_mode:'none',tax_rate:0,basis:'SECRET_ORDER_BASIS',due_date:f.today,verified:true})).data
  let linked=await detail(jobInv)
  assert.equal(linked.invoice.order_link,'direct');assert.equal(linked.invoice.job_number,job.job_number)
  // Fixture simulates a legacy shared alias; it must never be treated as an
  // exact direct association even for the organization-wide finance reader.
  const unrelated=(await req(200,'POST','/api/jobs',{contact_id:contact.id,title:'SECRET_OTHER_JOB'})).data
  f.db.prepare('UPDATE jobs SET invoice_id=? WHERE id=?').run(jobInv.id,unrelated.id)
  assert.equal((await detail(jobInv)).invoice.order_link,'unverified')
  f.db.prepare('UPDATE jobs SET invoice_id=NULL WHERE id=?').run(unrelated.id)
  await req(200,'POST','/api/invoices/'+jobInv.id+'/void',{reason:'SECRET_VOID_REASON'})
  linked=await detail(jobInv)
  assert.equal(linked.invoice.status,'void');assert.equal(linked.invoice.order_link,'historical');assert.equal(linked.invoice.job_number,job.job_number);assert.equal(linked.invoice.outstanding_minor,null)
  // Ordinary legacy conversion uses no frozen invoice currency, even when
  // its numeric amount happens to match a direct document.
  const est=(await req(200,'POST','/api/estimates',{contact_id:contact.id,items:[{description:'SECRET_LEGACY_LINE',qty:1,unit_price:100}]})).data
  const quote=(await req(200,'GET','/api/estimates/'+est.id)).data
  const converted=(await req(200,'POST','/api/estimates/'+est.id+'/convert',{commercial_revision:quote.commercial_revision})).data
  const legacy=await detail({id:converted.invoice_id,invoice_number:converted.invoice_number})
  assert.equal(legacy.invoice.source,'legacy');assert.equal(legacy.invoice.commercial_state,'legacy_currency_unknown');assert.equal(legacy.invoice.currency,null)
  assert.equal(legacy.invoice.issued_total_minor,null);assert.equal(legacy.invoice.claim_minor,null);assert.equal(legacy.invoice.paid_minor,null);assert.equal(legacy.invoice.outstanding_minor,null)
  assert.equal(legacy.invoice.status,'unknown');assert.equal(legacy.invoice.order_link,'unverified')
  // Independently crafted test evidence follows the canonical receipt/attempt
  // and compensating ledger schema; actual provider is also tested separately.
  attachProcessorReceipt(f,{invoiceId:processor.id,estimate:null},{amount:1000,refund:200,currency})
  const p=await detail(processor)
  assert.equal(p.invoice.ledger_state,'verified');assert.equal(p.invoice.ledger_basis,'matched_processor');assert.equal(p.invoice.paid_minor,80000);assert.equal(p.invoice.outstanding_minor,20000)
  assert.deepEqual(p.payments.map(x=>[x.kind,x.amount_minor]),[['processor_payment',100000],['processor_reversal_adjustment',-20000]])
  attachProcessorReceipt(f,{invoiceId:mismatch.id,estimate:null},{amount:1000,currency:currency==='RUB'?'USD':'RUB'})
  assert.equal((await detail(mismatch)).invoice.ledger_state,'payment_currency_mismatch')
  f.db.prepare("INSERT INTO payment_attempts(reference,provider,invoice_id,amount_cents,currency,kind,created_at) VALUES(?,'stripe',?,10000,?,'balance',?)").run(randomUUID(),reviewPending.id,currency,'2026-01-01 10:00:00')
  assert.equal((await detail(reviewPending)).invoice.ledger_state,'review_required')
  f.db.prepare("UPDATE invoices SET amount_paid=200,status='partial' WHERE id=?").run(cacheMismatch.id)
  assert.equal((await detail(cacheMismatch)).invoice.ledger_state,'ledger_incomplete')
  f.db.prepare("INSERT INTO payment_attempts(reference,provider,invoice_id,amount_cents,currency,kind,status,created_at) VALUES(?,'stripe',?,10000,?,'balance','unknown_legacy_state',?)").run(randomUUID(),unknownAttempt.id,currency,'2026-01-01 10:00:00')
  assert.equal((await detail(unknownAttempt)).invoice.ledger_state,'ledger_incomplete')
  // An old corrupted duplicate transaction on another invoice cannot make
  // either invoice's payment appear reconciled.
  const ref=f.db.prepare('SELECT stripe_session FROM payments WHERE invoice_id=? ORDER BY id LIMIT 1').get(processor.id).stripe_session
  f.db.prepare("INSERT INTO payments(invoice_id,amount,method,stripe_session) VALUES(?,1000,'card',?)").run(cacheMismatch.id,ref)
  assert.equal((await detail(processor)).invoice.ledger_state,'ledger_incomplete')
  f.db.prepare('DELETE FROM payments WHERE invoice_id=? AND stripe_session=?').run(cacheMismatch.id,ref)
  assert.equal((await detail(processor)).invoice.ledger_state,'verified')

  // A raw arbitrary legacy identifier is not surfaced or searchable.
  const badId=Number(f.db.prepare("INSERT INTO invoices(invoice_number,contact_id,status,amount_due) VALUES('SECRET_LEGACY_NUMBER',?,'unpaid',123)").run(contact.id).lastInsertRowid)
  const list=(await req(200,'GET',base,undefined,reader.cookie)).data
  assert.equal(list.rows.find(r=>r.id===badId)?.invoice_number,null)
  assert.equal((await req(200,'GET',base+'?q=SECRET_LEGACY_NUMBER',undefined,reader.cookie)).data.total,0)
  assert.equal((await req(200,'GET',base+'?q='+manual.invoice_number,undefined,reader.cookie)).data.total,1)
  await req(400,'GET',base+'/'+badId+'?number=SECRET_LEGACY_NUMBER',undefined,reader.cookie)
  // Current organization currency cannot relabel a frozen direct invoice.
  f.db.prepare("UPDATE settings SET value=? WHERE key='currency'").run(currency==='RUB'?'USD':'RUB')
  assert.equal((await detail(direct)).invoice.currency,currency)
  const protectedTables=['invoices','payments','invoice_credits','payment_attempts','payment_collections','payment_collection_receipts','payment_reversals','contacts','jobs','estimates','email_log','messages','activities','production_demands','inventory_positions','inventory_documents']
  const take=()=>Object.fromEntries(protectedTables.map(t=>[t,f.db.prepare('SELECT * FROM '+t).all()]))
  const before=take()
  for(const payload of [list,initial,m,credit,linked,legacy,p,await detail(processor)])assert(!/SECRET|stripe_session|transaction_id|provider_id|contact_id|estimate_id|bank_account|pay_link|credit_base|snapshot|reference/.test(JSON.stringify(payload)))
  assert.deepEqual(take(),before)
  assert.match((await req(200,'GET',base,undefined,reader.cookie)).headers.get('cache-control'),/no-store/)
  for(const p of ['/api/invoices','/api/invoices/'+direct.id,'/api/invoices/'+direct.id+'/pdf','/api/contacts','/api/jobs/'+job.id])await req(403,'GET',p,undefined,reader.cookie)
  await req([403,410],'GET','/api/payments/collections',undefined,reader.cookie)
  await req(403,'POST','/api/invoices/'+direct.id+'/payments',{},reader.cookie)
  await req(403,'POST',base,{},reader.cookie)
  assert.deepEqual(take(),before)
  await req(200,'PATCH','/api/custom-access/roles/'+reader.role.id,{revision:reader.role.revision,name:reader.role.name,grants:[]})
  await req(401,'GET',base,undefined,reader.cookie)
  await req(403,'GET',base,undefined,await login(reader.email,password))
  assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(),[])
 }finally{await f.close()}
})
