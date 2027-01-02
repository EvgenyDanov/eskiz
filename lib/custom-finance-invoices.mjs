import {all,get,tx,todayIso,EFFECTIVE_STATUS_SQL} from './db.mjs'
import {isCurrencyCode} from '../public/js/shared/format.js'

const base='/api/custom-workspace/finance/invoices'
const exact=new RegExp('^'+base+'/[1-9][0-9]{0,15}$')
export const customFinanceInvoicePath=(method,path)=>method==='GET'&&(path===base||exact.test(path))
const fail=(code,status=400)=>{throw Object.assign(Error(code),{code,status})}
const invalid=()=>fail('custom_finance_invoice_invalid')
const integer=n=>Number.isSafeInteger(n)&&n>0
const canonicalNumber=v=>typeof v==='string'&&/^INV-[0-9]{1,15}$/.test(v)?v:null
const jobNumber=v=>typeof v==='string'&&/^JOB-[0-9]{1,15}$/.test(v)?v:null
const knownStatus=v=>['void','unpaid','overdue','partial','paid'].includes(v)?v:null
const currencyOk=v=>typeof v==='string'&&isCurrencyCode(v)&&new Intl.NumberFormat('en',{style:'currency',currency:v}).resolvedOptions().maximumFractionDigits===2
const cents=v=>{
 if(typeof v!=='number'||!Number.isFinite(v))return null
 const n=Math.round(v*100)
 return Number.isSafeInteger(n)&&Math.abs(v*100-n)<0.000001?n:null
}
const safeDate=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v?v:null
const safeTimestamp=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z?$/.test(v)&&safeDate(v.slice(0,10))&&Number.isFinite(Date.parse(v))?v:null
const positiveText=(v,max)=>typeof v==='string'&&v.trim()&&v.length<=max&&!/[\u0000-\u001f\u007f]/.test(v)
const json=(v,max)=>{
 if(typeof v!=='string'||v.length>max)return null
 try{const x=JSON.parse(v);return x&&typeof x==='object'&&!Array.isArray(x)?x:null}catch{return null}
}
const MAX_LEDGER_ROWS=1000
const unknown=reason=>({state:reason,net:null,basis:null,rows:null})
const bounded=(sql,...args)=>all(sql+' LIMIT ?',...args,MAX_LEDGER_ROWS+1)
const sum=(values)=>{
 let n=0
 for(const value of values){if(!Number.isSafeInteger(value)||!Number.isSafeInteger(n+value))return null;n+=value}
 return n
}
const canonicalSql="substr(i.invoice_number,1,4)='INV-' AND length(i.invoice_number) BETWEEN 5 AND 19 AND substr(i.invoice_number,5) NOT GLOB '*[^0-9]*' AND instr(i.invoice_number,char(0))=0"
const selectedFields=`i.id,CASE WHEN ${canonicalSql} THEN i.invoice_number END invoice_number,i.status recorded_status,i.estimate_id,i.contact_id,
 CASE WHEN length(i.direct_commercial)>1000000 THEN '{}' ELSE i.direct_commercial END direct_commercial,
 CASE WHEN length(i.credit_base)>10000 THEN '{}' ELSE i.credit_base END credit_base,
 i.amount_due,i.amount_paid,CASE WHEN coalesce(i.payment_review,'')='' THEN 0 ELSE 1 END review_required,i.created_at,i.due_date,i.paid_at,i.voided_at,${EFFECTIVE_STATUS_SQL} effective_status`

// A legacy estimate invoice has no immutable original denomination. Neither
// current shop currency nor a later credit/checkout establishes it.
function commercial(inv){
 if(inv.direct_commercial===null)return {source:'legacy',snapshot:null,currency:null,issued:null,credit:null,claim:null,state:'legacy_currency_unknown'}
 const s=json(inv.direct_commercial,1000000)
 if(!s||![1,2].includes(s.version)||inv.estimate_id!==null||!currencyOk(s.currency)||!(s.version===2?s.tax_mode==='included':['none','exclusive'].includes(s.tax_mode))||
 !Array.isArray(s.items)||s.items.length<1||s.items.length>50)return {source:'direct',snapshot:null,currency:null,issued:null,credit:null,claim:null,state:'commercial_source_invalid'}
 const issued=cents(s.total),subtotal=cents(s.subtotal),tax=cents(s.tax),rate=cents(s.tax_rate)
 if(rate===null||rate<0||rate>10000||(s.tax_mode==='none'?(rate!==0||tax!==0):rate===0)||issued===null||issued<=0||subtotal===null||subtotal<0||tax===null||tax<0||sum([subtotal,tax])!==issued)return {source:'direct',snapshot:null,currency:null,issued:null,credit:null,claim:null,state:'commercial_source_invalid'}
 const known={source:'direct',snapshot:s,currency:s.currency,issued,credit:null,claim:null,state:'claim_unreconciled'}
 const credits=bounded('SELECT subtotal_cents,tax_cents,currency,cancelled_at FROM invoice_credits WHERE invoice_id=? ORDER BY created_at,reference',inv.id)
 if(credits.length>MAX_LEDGER_ROWS)return known
 if(inv.credit_base===null&&!credits.length)return cents(inv.amount_due)===issued?{...known,credit:0,claim:issued,state:'verified'}:known
 if(!credits.length)return known
 const b=json(inv.credit_base,10000)
 if(!b||b.currency!==s.currency||b.tax_known!==true||cents(b.amount_due)!==issued||cents(b.subtotal)!==subtotal||cents(b.tax)!==tax||
 credits.some(c=>c.currency!==s.currency||!Number.isSafeInteger(c.subtotal_cents)||c.subtotal_cents<0||!Number.isSafeInteger(c.tax_cents)||c.tax_cents<0||
  c.subtotal_cents+c.tax_cents<=0||c.cancelled_at!==null&&!safeTimestamp(c.cancelled_at)))return known
 const active=credits.filter(c=>c.cancelled_at===null),sub=sum(active.map(c=>c.subtotal_cents)),taxCredit=sum(active.map(c=>c.tax_cents))
 if(sub===null||taxCredit===null||sub>subtotal||taxCredit>tax)return known
 const credit=sum([sub,taxCredit]),claim=credit===null?null:issued-credit
 return claim!==null&&claim>=0&&cents(inv.amount_due)===claim?{...known,credit,claim,state:'verified'}:known
}
// A direct snapshot names the actual source order. Never infer a legacy or
// shared association from contact, estimate, free text or merely one FK.
function directOrderLink(inv,c){
 if(c.source!=='direct'||!c.snapshot)return {job_number:null,order_link:'unverified'}
 const s=c.snapshot
 const linked=get('SELECT count(*) n FROM jobs WHERE invoice_id=?',inv.id).n
 if(s.job_id===null&&s.job_number===null)return {job_number:null,order_link:linked?'unverified':'none'}
 if(!integer(s.job_id)||!jobNumber(s.job_number))return {job_number:null,order_link:'unverified'}
 const j=get(`SELECT j.invoice_id,j.estimate_id,j.job_number FROM jobs j JOIN sales_order_identities oi ON oi.job_id=j.id AND oi.job_number=j.job_number
 WHERE j.id=? AND j.job_number=? AND j.contact_id=?`,s.job_id,s.job_number,inv.contact_id)
 if(!j||j.estimate_id!==null||get('SELECT 1 FROM jobs WHERE invoice_id=? AND id<>? LIMIT 1',inv.id,s.job_id))return {job_number:null,order_link:'unverified'}
 if(inv.recorded_status==='void'&&j.invoice_id!==inv.id)return {job_number:j.job_number,order_link:'historical'}
 if(j.invoice_id===inv.id&&linked===1&&inv.recorded_status!=='void')return {job_number:j.job_number,order_link:'direct'}
 return {job_number:null,order_link:'unverified'}
}

// Conservative local reconciliation: legacy/manual entries without a declaration remain unknown.
// New manager-declared denomination must match the exact stored invoice, payment and amount.
// Processor receipts/reversals retain their independent proof requirements.
// This is NOT a bank or provider balance check and makes no external requests.
function ledger(inv,c){
 if(c.currency===null)return unknown('currency_unknown')
 if(c.state!=='verified')return unknown('claim_unreconciled')
 if(inv.review_required)return unknown('review_required')
 const attempts=bounded(`SELECT a.reference,a.provider,a.invoice_id,a.estimate_id,a.store_order_id,a.amount_cents,a.currency,a.is_test,a.status,a.transaction_id,
 col.reference collection_reference,col.account_id collection_account,col.is_test collection_test,col.closed_at collection_closed,col.state collection_state
 FROM payment_attempts a LEFT JOIN payment_collections col ON col.reference=a.reference WHERE a.invoice_id=? ORDER BY a.reference`,inv.id)
 const receipts=bounded(`SELECT r.reference,r.provider,r.account_id,r.transaction_id,r.invoice_id,r.estimate_id,r.amount_cents,r.currency,r.is_test,r.state
 FROM payment_collection_receipts r WHERE r.invoice_id=? OR r.reference IN(SELECT reference FROM payment_attempts WHERE invoice_id=?) ORDER BY r.id`,inv.id,inv.id)
 const reversals=bounded(`SELECT r.provider,r.provider_id,r.kind,r.attempt_ref,r.invoice_id,r.amount_cents,r.status,r.applied_cents,r.is_test,r.revision
 FROM payment_reversals r WHERE r.invoice_id=? OR r.attempt_ref IN(SELECT reference FROM payment_attempts WHERE invoice_id=?) ORDER BY r.provider,r.provider_id`,inv.id,inv.id)
 const payments=bounded(`SELECT p.id,p.amount,p.stripe_session,p.created_at,d.payment_id declaration_id,d.invoice_id declaration_invoice_id,d.invoice_number declaration_number,d.currency declaration_currency,d.amount_minor declaration_amount,d.declared_by,d.declared_at
 FROM payments p LEFT JOIN manual_payment_denominations d ON d.payment_id=p.id WHERE p.invoice_id=? ORDER BY p.id`,inv.id)
 if([attempts,receipts,reversals,payments].some(a=>a.length>MAX_LEDGER_ROWS))return unknown('ledger_limit')
 if([...attempts,...receipts,...reversals].some(r=>![0,1].includes(r.is_test)))return unknown('ledger_incomplete')
 if(attempts.some(a=>a.collection_reference?a.collection_closed===null:a.status==='pending'))return unknown('review_required')
 if(attempts.some(a=>!['paid','expired','test_paid'].includes(a.status)||(a.status==='paid'&&a.is_test)||(a.status==='test_paid'&&!a.is_test)||
 a.collection_reference&&(a.collection_test!==a.is_test||!safeTimestamp(a.collection_closed)||a.collection_state!==a.status)))return unknown('ledger_incomplete')
 if(receipts.some(r=>r.is_test&&r.state!=='test')||reversals.some(r=>r.is_test&&r.applied_cents!==0))return unknown('ledger_incomplete')
 const liveReceipts=receipts.filter(r=>!r.is_test),byAttempt=new Map(attempts.map(a=>[a.reference,a])),paidReceipts=new Map()
 for(const r of liveReceipts){
  const a=byAttempt.get(r.reference)
  if(!['applied','reviewed'].includes(r.state))return unknown('review_required')
  if(r.currency!==c.currency||a?.currency!==c.currency)return unknown('payment_currency_mismatch')
  if(r.invoice_id!==inv.id||r.estimate_id!==null||!a||a.is_test||a.status!=='paid'||a.invoice_id!==inv.id||a.estimate_id!==null||a.store_order_id!==null||
   !['stripe','stripe_connect','authorize_net'].includes(r.provider)||a.provider!==r.provider||!integer(r.amount_cents)||a.amount_cents!==r.amount_cents||
   !positiveText(r.transaction_id,200)||a.transaction_id!==r.transaction_id||!positiveText(r.account_id,200)||
   a.collection_reference&&(a.collection_account!==r.account_id||!safeTimestamp(a.collection_closed)))return unknown('ledger_incomplete')
  const k=r.provider==='authorize_net'?'anet_'+r.transaction_id:r.transaction_id
  if(paidReceipts.has(k))return unknown('ledger_incomplete')
  paidReceipts.set(k,r)
 }
 for(const a of attempts.filter(a=>!a.is_test&&a.status==='paid')){
  if(a.currency!==c.currency)return unknown('payment_currency_mismatch')
  if(!liveReceipts.some(r=>r.reference===a.reference))return unknown('ledger_incomplete')
 }
 if(attempts.some(a=>(!a.is_test&&a.status==='test_paid')||(a.is_test&&a.status==='paid')))return unknown('ledger_incomplete')
 const reversalMap=new Map(),reversalTotals=new Map(),reversalRevisions=new Map(),reversedByAttempt=new Map()
 for(const r of reversals){
  if(r.is_test)continue
  if(r.invoice_id!==inv.id||!['stripe','authorize_net'].includes(r.provider)||!['refund','void'].includes(r.kind)||!integer(r.amount_cents)||!integer(r.revision)||
   !Number.isSafeInteger(r.applied_cents)||r.applied_cents<0||r.applied_cents>r.amount_cents)return unknown('ledger_incomplete')
  const success=r.status==='succeeded'||r.status==='refundSettledSuccessfully'||(r.kind==='void'&&r.status==='voided')
  if(!success&&!['failed','canceled','cancelled','voided','declined','settlementError'].includes(r.status))return unknown('review_required')
  if(r.applied_cents!==(success?r.amount_cents:0))return unknown('review_required')
  const a=byAttempt.get(r.attempt_ref)
  if(!a||a.currency!==c.currency||a.provider!==r.provider||!liveReceipts.some(x=>x.reference===a.reference)||r.amount_cents>a.amount_cents)return unknown('ledger_incomplete')
  const total=sum([reversedByAttempt.get(a.reference)||0,r.applied_cents])
  if(total===null||total>a.amount_cents)return unknown('ledger_incomplete')
  reversedByAttempt.set(a.reference,total)
  reversalMap.set(r.provider+':'+r.provider_id,r)
 }
 const seen=new Set(),matchedReceipts=new Set(),values=[],rows=[]
 for(const p of payments){
  const n=cents(p.amount),ref=p.stripe_session
  if(n===null||n===0||!safeTimestamp(p.created_at))return unknown('ledger_incomplete')
  if(ref===null||ref===''){
   if(n<0)return unknown('ledger_incomplete')
   if(p.declaration_id===null)return unknown('manual_currency_unknown')
   if(p.declaration_currency!==c.currency)return unknown('payment_currency_mismatch')
   if(p.declaration_id!==p.id||p.declaration_invoice_id!==inv.id||p.declaration_number!==inv.invoice_number||p.declaration_amount!==n||!integer(p.declared_by)||
      p.declared_at!==p.created_at||!safeTimestamp(p.declared_at))return unknown('ledger_incomplete')
   values.push(n);rows.push({kind:'manual_payment',amount_minor:n,created_at:p.created_at});continue
  }
  if(p.declaration_id!==null)return unknown('ledger_incomplete')
  if(typeof ref!=='string'||seen.has(ref)||get('SELECT 1 FROM payments WHERE stripe_session=? AND invoice_id IS NOT ? LIMIT 1',ref,inv.id))return unknown('ledger_incomplete')
  seen.add(ref);values.push(n)
  if(ref.startsWith('reversal:')){
   const m=/^reversal:(stripe|authorize_net):([A-Za-z0-9_-]+):([1-9]\d*)$/.exec(ref)
   if(!m)return unknown('ledger_incomplete')
   const k=m[1]+':'+m[2],r=reversalMap.get(k),revision=Number(m[3])
   if(!r||!integer(revision)||revision>r.revision||Math.abs(n)>r.amount_cents)return unknown('ledger_incomplete')
   const cumulative=sum([reversalTotals.get(k)||0,n])
   if(cumulative===null||cumulative>0||cumulative< -r.amount_cents||revision<=(reversalRevisions.get(k)||0))return unknown('ledger_incomplete')
   reversalTotals.set(k,cumulative);reversalRevisions.set(k,revision)
   rows.push({kind:'processor_reversal_adjustment',amount_minor:n,created_at:p.created_at})
  }else{
   const r=paidReceipts.get(ref)
   if(!r||r.amount_cents!==n)return unknown('ledger_incomplete')
   matchedReceipts.add(ref);rows.push({kind:'processor_payment',amount_minor:n,created_at:p.created_at})
  }
 }
 if(matchedReceipts.size!==paidReceipts.size||[...reversalMap].some(([k,r])=>(reversalTotals.get(k)||0)!==-r.applied_cents))return unknown('ledger_incomplete')
 const net=sum(values)
 if(net===null||net<0||cents(inv.amount_paid)!==net)return unknown('ledger_incomplete')
 const manual=rows.some(r=>r.kind==='manual_payment'),processor=rows.some(r=>r.kind!=='manual_payment')
 return {state:'verified',net,basis:manual?(processor?'mixed_manual_processor':'declared_manual'):rows.length?'matched_processor':'no_recorded_payments',rows}
}
function invoiceProjection(inv,detail=false){
 const c=commercial(inv),p=ledger(inv,c),recorded=knownStatus(inv.recorded_status),due=safeDate(inv.due_date)
 const voided=recorded==='void',documentState=voided?'void':recorded&&(!inv.voided_at)?'active':'unknown'
 const verified=p.state==='verified'&&c.claim!==null
 const status=voided?'void':verified&&documentState==='active'&&(!inv.due_date||due)?knownStatus(inv.effective_status)||'unknown':'unknown'
 const payable=documentState==='active'
 return {invoice:{id:inv.id,invoice_number:canonicalNumber(inv.invoice_number),source:c.source,...directOrderLink(inv,c),
  document_state:documentState,recorded_status:recorded,status,created_at:safeTimestamp(inv.created_at),due_date:due,paid_at:status==='paid'?safeTimestamp(inv.paid_at):null,voided_at:voided?safeTimestamp(inv.voided_at):null,
  currency:c.currency,precision:c.currency?2:null,commercial_state:c.state,issued_total_minor:c.issued,credit_minor:c.credit,claim_minor:c.claim,
  ledger_state:p.state,ledger_basis:p.basis,paid_minor:p.net,outstanding_minor:verified&&payable?Math.max(0,c.claim-p.net):null,overpaid_minor:verified&&payable?Math.max(0,p.net-c.claim):null},
  ...(detail?{payments:p.rows}:{})}
}
function paging(q){
 if(Object.keys(q).some(k=>!['page','q'].includes(k))||q.page!==undefined&&(typeof q.page!=='string'||!/^[1-9][0-9]{0,3}$/.test(q.page))||
 q.q!==undefined&&(typeof q.q!=='string'||q.q.length>80||/[\u0000-\u001f\u007f]/.test(q.q)))invalid()
 return Number(q.page||1)
}
function listInvoices(q){
 const page=paging(q),search=(q.q||'').trim().toLowerCase()
 const where=search?' WHERE ('+canonicalSql+') AND instr(lower(i.invoice_number),?)>0':'',args=search?[search]:[]
 const total=get('SELECT count(*) n FROM invoices i'+where,...args).n
 const at=todayIso(),rows=all('SELECT '+selectedFields+' FROM invoices i'+where+' ORDER BY i.id DESC LIMIT 25 OFFSET ?',at,...args,(page-1)*25)
 return {rows:rows.map(r=>invoiceProjection(r).invoice),page,total,pages:Math.max(1,Math.ceil(total/25))}
}
export function registerCustomFinanceInvoiceRoutes(app,{access,wrap,securedMember,freshWorker}){
 const handle=fn=>wrap(req=>req.role==='custom'&&securedMember(req),(req,res)=>{
  const body=access.withFinanceInvoiceReadAccess(req.tenant.id,req.member.id,()=>freshWorker(req),()=>tx(()=>fn(req)))
  res.json(body)
 })
 app.get(base,handle(req=>listInvoices(req.query)))
 app.get(base+'/:id',handle(req=>{
  const id=Number(req.params.id),q=req.query
  if(!integer(id)||!exact.test(req.path)||Object.keys(q).length!==1||!canonicalNumber(q.number))invalid()
  const row=get('SELECT '+selectedFields+' FROM invoices i WHERE i.id=? AND i.invoice_number=?',todayIso(),id,q.number)
  if(!row)fail('custom_finance_invoice_missing',404)
  return invoiceProjection(row,true)
 }))
}
