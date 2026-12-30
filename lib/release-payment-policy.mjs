// Optional policy for NEW customer-order route releases. No financial mutation or automatic release.
import {createHash} from 'node:crypto'
import {all,get,run,now,tx} from './db.mjs'
import {isCurrencyCode} from '../public/js/shared/format.js'
const fail=(status,code,message)=>{throw Object.assign(Error(message),{status,code,expose:true})}
const invalid=()=>fail(400,'execution_payment_policy_invalid','Invalid route release policy or currency attestation.')
const keys=(o,allowed)=>{if(!o||typeof o!=='object'||Array.isArray(o)||Object.keys(o).some(k=>!allowed.includes(k)))invalid()}
const text=(v,max=500)=>typeof v==='string'&&v.trim()===v&&v.length>0&&v.length<=max&&!/[\u0000-\u001f\u007f]/.test(v)
const integer=n=>Number.isSafeInteger(n)&&n>0
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const cents=n=>{
 if(typeof n!=='number'||!Number.isFinite(n))return null
 const v=Math.round(n*100)
 return Number.isSafeInteger(v)&&Math.abs(n*100-v)<0.000001?v:null
}
const LIMIT=1000
const bounded=(sql,...params)=>{
 const rows=all(sql+' LIMIT ?',...params,LIMIT+1)
 if(rows.length>LIMIT)throw Object.assign(Error('Payment evidence limit'),{paymentCode:'execution_payment_ledger'})
 return rows
}
const block=code=>{throw Object.assign(Error(code),{paymentCode:code})}
const sum=(values)=>values.reduce((a,b)=>{if(!Number.isSafeInteger(a+b))block('execution_payment_ledger');return a+b},0)
const currencyOk=c=>typeof c==='string'&&/^[A-Z]{3}$/.test(c)&&isCurrencyCode(c)&&new Intl.NumberFormat('en',{style:'currency',currency:c}).resolvedOptions().maximumFractionDigits===2
export function initReleasePaymentPolicySchema(db){
 db.exec(`CREATE TABLE IF NOT EXISTS release_payment_policy_versions(
 revision INTEGER PRIMARY KEY CHECK(revision>0), mode TEXT NOT NULL CHECK(mode IN('manual','full_payment')),
 reason TEXT NOT NULL,actor_id INTEGER,actor TEXT NOT NULL,created_at TEXT NOT NULL
 ) STRICT;
 CREATE TRIGGER IF NOT EXISTS release_payment_policy_no_update BEFORE UPDATE ON release_payment_policy_versions
 BEGIN SELECT RAISE(ABORT,'Release payment policy versions are immutable'); END;
 CREATE TRIGGER IF NOT EXISTS release_payment_policy_no_delete BEFORE DELETE ON release_payment_policy_versions
 BEGIN SELECT RAISE(ABORT,'Release payment policy versions are immutable'); END;
 CREATE TABLE IF NOT EXISTS release_payment_currency_revision(id INTEGER PRIMARY KEY CHECK(id=1),revision INTEGER NOT NULL CHECK(revision>=0)) STRICT;
 INSERT OR IGNORE INTO release_payment_currency_revision(id,revision) VALUES(1,0);
 CREATE TRIGGER IF NOT EXISTS release_payment_currency_insert AFTER INSERT ON settings WHEN NEW.key='currency'
 BEGIN UPDATE release_payment_currency_revision SET revision=revision+1 WHERE id=1; END;
 CREATE TRIGGER IF NOT EXISTS release_payment_currency_update AFTER UPDATE ON settings WHEN (OLD.key='currency' OR NEW.key='currency') AND (OLD.value IS NOT NEW.value OR OLD.key IS NOT NEW.key)
 BEGIN UPDATE release_payment_currency_revision SET revision=revision+1 WHERE id=1; END;
 CREATE TRIGGER IF NOT EXISTS release_payment_currency_delete AFTER DELETE ON settings WHEN OLD.key='currency'
 BEGIN UPDATE release_payment_currency_revision SET revision=revision+1 WHERE id=1; END;`)
}
export const releasePaymentPolicy=()=>get('SELECT * FROM release_payment_policy_versions ORDER BY revision DESC LIMIT 1')??{revision:0,mode:'manual'}
export function saveReleasePaymentPolicy(input,actor){
 keys(input,['mode','expected_revision','reason'])
 if(!['manual','full_payment'].includes(input.mode)||!Number.isSafeInteger(input.expected_revision)||input.expected_revision<0||!text(input.reason))invalid()
 return tx(()=>{
  const p=releasePaymentPolicy()
  if(p.revision!==input.expected_revision)fail(409,'execution_payment_policy_stale','Release policy changed. Reload before saving.')
  run('INSERT INTO release_payment_policy_versions(revision,mode,reason,actor_id,actor,created_at) VALUES(?,?,?,?,?,?)',p.revision+1,input.mode,input.reason,Number.isSafeInteger(actor?.id)?actor.id:null,String(actor?.name||'Manager'),now())
  return releasePaymentPolicy()
 })
}
const receiptLedgerId=r=>r.provider==='authorize_net'?'anet_'+r.transaction_id:r.transaction_id
function strictEvidence(d,rev,policy){
 const job=get('SELECT id,estimate_id,invoice_id,contact_id FROM jobs WHERE id=?',d.job_id)
 if(!job||!integer(job.invoice_id)||!integer(job.estimate_id)||!integer(job.contact_id))block('execution_payment_invoice')
 const inv=get('SELECT * FROM invoices WHERE id=?',job.invoice_id),est=get('SELECT id,contact_id,commercial_revision,total FROM estimates WHERE id=?',job.estimate_id)
 if(!inv||!est||inv.status==='void'||inv.voided_at||inv.estimate_id!==job.estimate_id||inv.contact_id!==job.contact_id||est.contact_id!==job.contact_id||!text(inv.invoice_number,120))block('execution_payment_invoice')
 if(get('SELECT 1 FROM jobs WHERE id<>? AND (invoice_id=? OR estimate_id=?) LIMIT 1',job.id,inv.id,est.id)||get("SELECT 1 FROM invoices WHERE id<>? AND estimate_id=? AND COALESCE(status,'')!='void' LIMIT 1",inv.id,est.id))block('execution_payment_shared')
 const currency=get("SELECT value FROM settings WHERE key='currency'")?.value,commercial=rev?.snapshot?.commercial
 if(!currencyOk(currency)||commercial?.currency!==currency||commercial.estimate_id!==est.id||commercial.commercial_revision!==(est.commercial_revision??0))block('execution_payment_currency')
 const due=cents(inv.amount_due)
 // Credits/revised claims require a separately reconciled source; do not infer which approved order they cover.
 if(due===null||due<=0||cents(est.total)!==due||cents(commercial.total)!==due||inv.credit_base||get('SELECT 1 FROM invoice_credits WHERE invoice_id=? LIMIT 1',inv.id))block('execution_payment_invoice')
 if(String(inv.payment_review??'')!=='')block('execution_payment_review')
 if(get(`SELECT 1 FROM payment_attempts a LEFT JOIN payment_collections c ON c.reference=a.reference
 WHERE (a.invoice_id=? OR a.estimate_id=? OR a.invoice_id IN(SELECT id FROM invoices WHERE estimate_id=?))
 AND ((c.reference IS NOT NULL AND c.closed_at IS NULL) OR (c.reference IS NULL AND a.status='pending')) LIMIT 1`,inv.id,est.id,est.id))block('execution_payment_review')
 const currencyRevision=get('SELECT revision FROM release_payment_currency_revision WHERE id=1').revision
 const stateRevision=get('SELECT revision FROM payment_collection_versions WHERE resource_key=?','i:'+inv.id)?.revision??0
 if(get('SELECT 1 FROM payments WHERE invoice_id=? AND (length(note)>10000 OR length(stripe_session)>200 OR length(method)>100) LIMIT 1',inv.id))block('execution_payment_ledger')
 const payments=bounded('SELECT id,amount,method,note,stripe_session,created_at FROM payments WHERE invoice_id=? ORDER BY id',inv.id)
 const receipts=bounded('SELECT id,reference,provider,transaction_id,invoice_id,estimate_id,amount_cents,currency,is_test,state,created_at,updated_at FROM payment_collection_receipts WHERE invoice_id=? OR estimate_id=? ORDER BY id',inv.id,est.id)
 const attempts=bounded('SELECT reference,provider,invoice_id,estimate_id,store_order_id,amount_cents,currency,is_test,status,transaction_id,paid_at FROM payment_attempts WHERE invoice_id=? OR estimate_id=? ORDER BY reference',inv.id,est.id)
 const reversals=bounded('SELECT provider,provider_id,kind,attempt_ref,invoice_id,amount_cents,status,applied_cents,is_test,revision,updated_at FROM payment_reversals WHERE invoice_id=? ORDER BY provider,provider_id',inv.id)
 if([...receipts,...attempts,...reversals].some(r=>![0,1].includes(r.is_test)))block('execution_payment_ledger')
 const byAttempt=new Map(attempts.map(a=>[a.reference,a])),liveReceipts=receipts.filter(r=>!r.is_test),paidReceipts=new Map()
 const goodAttempt=(a,r)=>a&&!a.is_test&&a.status==='paid'&&a.invoice_id===inv.id&&!a.store_order_id&&(!a.estimate_id||a.estimate_id===est.id)&&a.provider===r.provider&&a.currency===currency&&a.amount_cents===r.amount_cents&&a.transaction_id===r.transaction_id
 for(const r of liveReceipts){
  if(!['applied','reviewed'].includes(r.state)||r.invoice_id!==inv.id||r.estimate_id&&r.estimate_id!==est.id)block('execution_payment_review')
  if(r.currency!==currency)block('execution_payment_currency')
  if(!['stripe','stripe_connect','authorize_net'].includes(r.provider)||!integer(r.amount_cents)||!text(r.transaction_id,200)||!goodAttempt(byAttempt.get(r.reference),r))block('execution_payment_ledger')
  const k=receiptLedgerId(r);if(paidReceipts.has(k))block('execution_payment_ledger');paidReceipts.set(k,r)
 }
 for(const a of attempts.filter(a=>!a.is_test&&a.status==='paid')){
  if(a.currency!==currency)block('execution_payment_currency')
  if(!liveReceipts.some(r=>r.reference===a.reference))block('execution_payment_ledger')
 }
 const reversalMap=new Map(),reversalTotals=new Map(),reversalRevisions=new Map(),reversedByAttempt=new Map()
 for(const r of reversals){
  if(r.is_test)continue
  if(!['stripe','authorize_net'].includes(r.provider)||!['refund','void'].includes(r.kind)||!integer(r.amount_cents)||!integer(r.revision)||!Number.isSafeInteger(r.applied_cents)||r.applied_cents<0||r.applied_cents>r.amount_cents)block('execution_payment_ledger')
  const success=r.status==='succeeded'||r.status==='refundSettledSuccessfully'||(r.kind==='void'&&r.status==='voided')
  if(!success&&!['failed','canceled','cancelled','voided','declined','settlementError'].includes(r.status))block('execution_payment_review')
  if(r.applied_cents!==(success?r.amount_cents:0))block('execution_payment_review')
  const a=byAttempt.get(r.attempt_ref)
  if(!a||a.currency!==currency||a.provider!==r.provider||!liveReceipts.some(x=>x.reference===a.reference)||r.amount_cents>a.amount_cents)block('execution_payment_ledger')
  const total=sum([reversedByAttempt.get(a.reference)||0,r.applied_cents])
  if(total>a.amount_cents)block('execution_payment_ledger');reversedByAttempt.set(a.reference,total)
  reversalMap.set(r.provider+':'+r.provider_id,r)
 }
 const seen=new Set(),matchedReceipts=new Set(),values=[];let manualCount=0
 for(const p of payments){
  const n=cents(p.amount);if(n===null||n===0)block('execution_payment_ledger');values.push(n)
  const ref=p.stripe_session
  if(ref===null||ref===''){
   // An untagged manual/bank row has no immutable currency. Its denomination must be explicitly
   // attested against this exact snapshot; negative untagged rows have no traceable reversal.
   if(n<0)block('execution_payment_ledger');manualCount++;continue
  }
  if(typeof ref!=='string'||seen.has(ref))block('execution_payment_ledger');seen.add(ref)
  if(ref.startsWith('reversal:')){
   const m=/^reversal:(stripe|authorize_net):([A-Za-z0-9_-]+):([1-9]\d*)$/.exec(ref)
   if(!m)block('execution_payment_ledger')
   const k=m[1]+':'+m[2],r=reversalMap.get(k)
   if(!r||!integer(Number(m[3]))||Number(m[3])>r.revision||Math.abs(n)>r.amount_cents)block('execution_payment_ledger')
   const cumulative=sum([reversalTotals.get(k)||0,n]),revision=Number(m[3])
   if(cumulative>0||cumulative< -r.amount_cents||revision<=(reversalRevisions.get(k)||0))block('execution_payment_ledger')
   reversalTotals.set(k,cumulative);reversalRevisions.set(k,revision);continue
  }
  const receipt=paidReceipts.get(ref)
  if(!receipt||receipt.amount_cents!==n)block('execution_payment_ledger')
  matchedReceipts.add(ref)
 }
 if(matchedReceipts.size!==paidReceipts.size||[...reversalMap].some(([k,r])=>(reversalTotals.get(k)||0)!==-r.applied_cents))block('execution_payment_ledger')
 const net=sum(values)
 if(cents(inv.amount_paid)!==net)block('execution_payment_ledger')
 if(net!==due||inv.status!=='paid')throw Object.assign(Error('Incomplete or ambiguous full payment'),{paymentCode:'execution_payment_full',details:{invoice_id:inv.id,invoice_number:inv.invoice_number,currency,due_cents:due,net_cents:net}})
 const evidence_sha256=hash({policy:policy.revision,job,invoice:{id:inv.id,invoice_number:inv.invoice_number,estimate_id:inv.estimate_id,contact_id:inv.contact_id,status:inv.status,amount_due:due,amount_paid:net,payment_review:inv.payment_review,created_at:inv.created_at,paid_at:inv.paid_at,recipient_revision:inv.recipient_revision},est,currency,spec:{id:rev.id,hash:rev.hash},currencyRevision,stateRevision,payments,receipts,attempts,reversals})
 return {mode:policy.mode,policy_revision:policy.revision,status:manualCount?'attestation_required':'eligible',invoice_id:inv.id,invoice_number:inv.invoice_number,currency,due_cents:due,net_cents:net,manual_count:manualCount,processor_count:matchedReceipts.size,evidence_sha256}
}
export function paymentReviewForRelease(d,rev){
 if(d.kind!=='job')return null
 const policy=releasePaymentPolicy()
 if(policy.mode==='manual')return {mode:'manual',policy_revision:policy.revision,status:'manual'}
 try{return strictEvidence(d,rev,policy)}
 catch(e){if(!e.paymentCode)throw e;const job=get('SELECT invoice_id FROM jobs WHERE id=?',d.job_id);return {mode:policy.mode,policy_revision:policy.revision,status:'blocked',code:e.paymentCode,...(integer(job?.invoice_id)&&get('SELECT id FROM invoices WHERE id=?',job.invoice_id)?{invoice_id:job.invoice_id}:{}),...e.details}}
}
export function releasePaymentProof(d,rev,attestation,actor){
 const review=paymentReviewForRelease(d,rev)
 if(!review||review.mode==='manual'){
  if(attestation!==undefined)fail(409,'execution_payment_policy_stale','Release policy changed. Review again.')
  return review
 }
 if(review.status==='blocked')fail(409,review.code,'The recorded payment does not meet the release policy.')
 if(review.status==='attestation_required'){
  if(attestation===undefined)fail(409,'execution_payment_attestation','Confirm the denomination of the exact reviewed ledger.')
  keys(attestation,['evidence_sha256','currency','verified','note'])
  if(attestation.evidence_sha256!==review.evidence_sha256||attestation.currency!==review.currency)fail(409,'execution_payment_stale','The recorded ledger or policy changed. Review again.')
  if(attestation.verified!==true||!text(attestation.note)||!integer(actor?.id))invalid()
  return {...review,status:'recorded_with_attestation',attestation:{currency:review.currency,actor_id:actor.id,actor:String(actor.name||'Manager'),note:attestation.note}}
 }
 if(attestation!==undefined)fail(409,'execution_payment_stale','Payment evidence changed. Review again.')
 return {...review,status:'recorded_processor_evidence'}
}
