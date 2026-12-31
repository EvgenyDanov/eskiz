// Restricted actual issuance of an ordinary invoice (not a tax invoice, payment,
// shipment or EDI act). A reviewed exact own draft and independently readable
// buyer are required. The canonical writer is shared with the legacy manager path.
import {createHash,createHmac,randomBytes} from 'node:crypto'
import {get,run,tx,todayIso} from './db.mjs'
import {directCommercial} from './direct-invoices.mjs'
import {orderForInvoiceIssue} from './custom-sales-orders.mjs'
import {contactForSalesCreate} from './custom-sales-contacts.mjs'
import {readExactInvoiceOrderSource} from './custom-invoice-proposals.mjs'

const route='/api/custom-workspace/orders/:uid/invoice-issue'
const exactPath=/^\/api\/custom-workspace\/orders\/[a-f0-9]{32}\/invoice-issue$/
export const customInvoiceIssuePath=(method,path)=>['GET','POST'].includes(method)&&exactPath.test(path)
const fail=(code,status=400)=>{throw Object.assign(Error(code),{code,status})}
const invalid=()=>fail('custom_invoice_issue_invalid')
const blocked=()=>fail('custom_invoice_issue_unavailable',409)
const stale=()=>fail('custom_invoice_issue_stale',409)
const digest=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex')
const secret=randomBytes(32)
const sign=v=>createHmac('sha256',secret).update(JSON.stringify(v)).digest('hex')
const opaque=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)
const uid=v=>typeof v==='string'&&/^[a-f0-9]{32}$/.test(v)
const requestId=v=>typeof v==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v)
const strict=(b,keys)=>b&&typeof b==='object'&&!Array.isArray(b)&&Object.keys(b).length===keys.length&&keys.every(k=>Object.hasOwn(b,k))
const minor=v=>Number.isSafeInteger(v)&&v>=0&&v<=10000000000
const safeText=(v,max)=>typeof v==='string'&&v.trim().length>0&&v.length<=max&&!/[\x00-\x1f\x7f]/.test(v)
const safeDate=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v
const cents=v=>{const n=Math.round(v*100);if(!Number.isSafeInteger(n)||Math.abs(v*100-n)>0.00001)blocked();return n}
const sameSizes=(a,b)=>a&&b&&Object.keys(a).length===Object.keys(b).length&&Object.keys(a).every(k=>a[k]===b[k])

export function buyerForInvoiceOrder(access,tenant,member,a,id){
 const b=get(`SELECT c.id,c.name,c.company,c.tax_exempt,ci.contact_uid,r.revision responsibility_revision,r.department_code,d.revision department_revision
  FROM jobs j JOIN contacts c ON c.id=j.contact_id JOIN sales_contact_identities ci ON ci.contact_id=c.id
  LEFT JOIN sales_contact_responsibility r ON r.contact_uid=ci.contact_uid LEFT JOIN department_registry d ON d.code=r.department_code WHERE j.id=?`,id)
 if(!b||!uid(b.contact_uid))blocked()
 // Always enforce the buyer's own actual contact scope independently of order access.
 if(contactForSalesCreate(access,tenant,member,a,b.contact_uid)!==b.id)blocked()
 return b
}
function source(access,tenant,member,a,id,orderUid,buyer,directOrderReview){
 const authority=access.priceProposalAuthorityVersion(tenant,member)
 const exact=readExactInvoiceOrderSource(id,orderUid,authority)
 const review=directOrderReview(id),r=review?.body
 if(review?.status!==200||!r||r.job_id!==id||r.contact_id!==buyer.id||r.job_number!==exact.job_number||r.currency!==exact.currency||r.digits!==2||
  r.has_saved_spec!==false||!opaque(r.base)||!safeText(buyer.name,250)||buyer.company!=null&&buyer.company!==''&&!safeText(buyer.company,250)||
  !Array.isArray(r.rows)||r.rows.length!==exact.rows.length)blocked()
 const rows=exact.rows.map((v,i)=>{
  const raw=r.rows[i]
  if(raw.index!==i||raw.sku!==v.sku||raw.quantity!==v.quantity||!sameSizes(raw.sizes,v.sizes)||!safeText(raw.description,300))blocked()
  return {...v,description:raw.description}
 })
 const value={job_number:r.job_number,buyer:{name:buyer.name,company:buyer.company||null},currency:r.currency,precision:2,tax_exempt:!!buyer.tax_exempt,earliest_due_date:todayIso(),rows}
 return {value,proof:sign([tenant,member,orderUid,exact.source_hash,r.base,buyer,authority,value.earliest_due_date]),job:r}
}
function termsInput(b,action){
 const common=['action','source','currency','prices_minor','due_date','tax_mode','tax_rate_minor','basis']
 if(!strict(b,action==='issue'?[...common,'request_id','review','confirmed']:common)||!opaque(b.source)||typeof b.currency!=='string'||!/^[A-Z]{3}$/.test(b.currency)||
  !Array.isArray(b.prices_minor)||!b.prices_minor.length||b.prices_minor.length>50||b.prices_minor.some(n=>!minor(n))||
  !safeDate(b.due_date)||!['none','exclusive','included'].includes(b.tax_mode)||!Number.isSafeInteger(b.tax_rate_minor)||b.tax_rate_minor<0||b.tax_rate_minor>10000||
  typeof b.basis!=='string'||b.basis.length>300||/[\x00-\x1f\x7f]/.test(b.basis)||
  action==='issue'&&(!requestId(b.request_id)||!opaque(b.review)||b.confirmed!==true))invalid()
 // Stable ordering, including arrays; do not bind property order as part of retry identity.
 return [b.source,b.currency,b.prices_minor,b.due_date,b.tax_mode,b.tax_rate_minor,b.basis]
}
function calculate(src,b){
 const s=src.value
 if(b.source!==src.proof||b.currency!==s.currency||b.due_date<s.earliest_due_date)stale()
 if(b.prices_minor.length!==s.rows.length)invalid()
 const items=s.rows.map((r,i)=>({description:r.description,source_description:r.description,
  detail:[r.sku,Object.entries(r.sizes).map(([k,n])=>k+': '+n).join(', ')].join(' · '),qty:r.quantity,unit:'piece',unit_price:b.prices_minor[i]/100}))
 let snapshot
 try{snapshot=directCommercial({items,tax_mode:b.tax_mode,tax_rate:b.tax_rate_minor/100,basis:b.basis,currency:s.currency,digits:2,taxExempt:s.tax_exempt,job:src.job})}
 catch{invalid()}
 const subtotal_minor=cents(snapshot.subtotal),tax_minor=cents(snapshot.tax),total_minor=cents(snapshot.total)
 if(total_minor<=0||total_minor>100000000000||subtotal_minor+tax_minor!==total_minor)invalid()
 return {snapshot,summary:{currency:s.currency,precision:2,subtotal_minor,tax_minor,total_minor,due_date:b.due_date,tax_mode:b.tax_mode,tax_rate_minor:b.tax_rate_minor,basis:snapshot.basis}}
}
function receiptProjection(row,id,buyer,author){
 if(!row||row.actor_uid!==author||row.buyer_uid!==buyer.contact_uid)return null
 const inv=get('SELECT invoice_number,contact_id,status,created_at,direct_commercial FROM invoices WHERE id=?',row.invoice_id)
 const j=get('SELECT job_number,invoice_id,estimate_id FROM jobs WHERE id=?',id)
 if(!inv||!j||inv.contact_id!==buyer.id||inv.invoice_number!==row.invoice_number||inv.created_at!==row.invoice_created_at||
  !/^INV-[0-9]{1,15}$/.test(inv.invoice_number)||inv.status==='void'||j.invoice_id!==row.invoice_id||j.estimate_id!==null||typeof inv.direct_commercial!=='string'||
  digest(inv.direct_commercial)!==row.commercial_hash||get('SELECT 1 FROM jobs WHERE invoice_id=? AND id<>? LIMIT 1',row.invoice_id,id))return null
 let s;try{s=JSON.parse(inv.direct_commercial)}catch{blocked()}
 if(s.job_id!==id||s.job_number!==j.job_number||!(/^[A-Z]{3}$/.test(s.currency)))blocked()
 return {invoice_number:inv.invoice_number,job_number:j.job_number,issued_total_minor:cents(s.total),currency:s.currency,precision:2,issued_at:row.invoice_created_at,
  issued_only:true}
}
export function registerCustomInvoiceIssueRoutes(app,{access,wrap,securedMember,freshWorker,effectiveWorkspaceAccess,directOrderReview,recordDirectInvoice}){
 const handle=write=>wrap(req=>req.role==='custom'&&securedMember(req),(req,res)=>{
  const orderUid=req.params.uid,tenant=req.tenant.id,member=req.member.id
  if(Object.keys(req.query).length||!uid(orderUid))invalid()
  const result=access.withFinanceInvoiceIssueAccess(tenant,member,()=>freshWorker(req),(_a,author)=>tx(()=>{
   const a=effectiveWorkspaceAccess(access,tenant,member);if(!a)fail('custom_access_forbidden',403)
   const id=orderForInvoiceIssue(access,tenant,member,a,orderUid)
   const buyer=buyerForInvoiceOrder(access,tenant,member,a,id)
   const previous=get('SELECT * FROM custom_invoice_issue_receipts WHERE order_uid=?',orderUid)
   const receipt=receiptProjection(previous,id,buyer,author)
   if(!write){
    if(previous)return {status:200,body:{order_uid:orderUid,source:null,source_proof:null,issued:receipt}}
    let s;try{s=source(access,tenant,member,a,id,orderUid,buyer,directOrderReview)}catch(e){if(![404,409].includes(e.status))throw e;return {status:200,body:{order_uid:orderUid,source:null,source_proof:null,issued:null}}}
    return {status:200,body:{order_uid:orderUid,source:s.value,source_proof:s.proof,issued:null}}
   }
   const b=req.body,action=b?.action;if(!['preview','issue'].includes(action))invalid()
   const terms=termsInput(b,action)
   if(action==='issue'){
    const request_hash=digest([terms,b.review,b.request_id,b.confirmed])
    const prior=get('SELECT * FROM custom_invoice_issue_receipts WHERE actor_uid=? AND request_id=?',author,b.request_id)
    if(prior){
     if(prior.order_uid!==orderUid||prior.request_hash!==request_hash||!receipt)stale()
     return {status:200,body:{order_uid:orderUid,issued:receipt,replayed:true}}
    }
    if(previous)stale()
   }
   const src=source(access,tenant,member,a,id,orderUid,buyer,directOrderReview)
   const {snapshot,summary}=calculate(src,b)
   const review=sign([src.proof,terms,summary,snapshot])
   if(action==='preview')return {status:200,body:{order_uid:orderUid,review,summary,issued:false}}
   if(b.review!==review)stale()
   // Only the canonical invoice and existing order linkage are written here.
   const c=get('SELECT * FROM contacts WHERE id=?',buyer.id)
   const out=recordDirectInvoice(c,snapshot,src.job,b.due_date,member)
   const stored=get('SELECT created_at,direct_commercial FROM invoices WHERE id=?',out.id)
   if(!stored||stored.direct_commercial!==JSON.stringify(snapshot))blocked()
   run('INSERT INTO custom_invoice_issue_receipts VALUES(?,?,?,?,?,?,?,?,?,?)',orderUid,buyer.contact_uid,author,member,b.request_id,digest([terms,b.review,b.request_id,b.confirmed]),out.id,out.invoice_number,stored.created_at,digest(stored.direct_commercial))
   const issued=receiptProjection(get('SELECT * FROM custom_invoice_issue_receipts WHERE order_uid=?',orderUid),id,buyer,author)
   if(!issued)blocked()
   return {status:201,body:{order_uid:orderUid,issued,replayed:false}}
  }))
  res.status(result.status).json(result.body)
 })
 app.get(route,handle(false));app.post(route,handle(true))
}
