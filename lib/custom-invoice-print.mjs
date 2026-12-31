// Restricted access to ONE current exact payment-invoice form, no legacy forms API,
// no general seller/bank/contact lists for employees. Owner approval is per role.
import {createHash,createHmac,randomBytes} from 'node:crypto'
import {get,getDb,run,tx,now} from './db.mjs'
import {getCounterpartyDetails} from './contact-counterparty-import.mjs'
import {orderForInvoicePrint} from './custom-sales-orders.mjs'
import {buyerForInvoiceOrder} from './custom-invoice-issue.mjs'
import {invoicePrintChoices,currentInvoicePrintSelection,prepareScopedInvoicePrint,saveScopedInvoicePrint,renderScopedInvoicePrint} from './document-forms.mjs'

const route='/api/custom-workspace/orders/:uid/invoice-print'
const exactPath=/^\/api\/custom-workspace\/orders\/[a-f0-9]{32}\/invoice-print$/
const uuidPattern='[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}'
const exactPrint=new RegExp('^/api/custom-workspace/orders/[a-f0-9]{32}/invoice-print/'+uuidPattern+'/print$')
const uuid=v=>typeof v==='string'&&new RegExp('^'+uuidPattern+'$').test(v)
const uid=v=>typeof v==='string'&&/^[a-f0-9]{32}$/.test(v)
const opaque=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)
const pos=v=>Number.isSafeInteger(v)&&v>0
const strict=(b,keys)=>b&&typeof b==='object'&&!Array.isArray(b)&&Object.keys(b).length===keys.length&&keys.every(k=>Object.hasOwn(b,k))
const fail=(code,status=400)=>{throw Object.assign(Error(code),{code,status})}
const invalid=()=>fail('custom_invoice_print_invalid')
const blocked=()=>fail('custom_invoice_print_unavailable',409)
const stale=()=>fail('custom_invoice_print_stale',409)
const secret=randomBytes(32)
const sign=v=>createHmac('sha256',secret).update(JSON.stringify(v)).digest('hex')
const digest=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex')
export const customInvoicePrintPath=(method,path)=>['GET','POST'].includes(method)&&exactPath.test(path)||method==='GET'&&(exactPrint.test(path)||path==='/js/document-print.js')
const ownerBase='/api/custom-access/roles/:role/invoice-print-policy'
const required=['finance.invoices.print','sales.orders.read','sales.contacts.read']
const policy=role=>get('SELECT * FROM custom_invoice_print_policy_events WHERE role_id=? ORDER BY revision DESC LIMIT 1',role)
const selection=p=>({seller_id:p.seller_id,seller_version:p.seller_version,template_id:p.template_id,template_version:p.template_version})
const activePolicy=(p,v)=>!!p&&p.role_revision===v&&!!p.seller_id
function choicesFor(p,v){
 if(!activePolicy(p,v))return null
 try{return currentInvoicePrintSelection(selection(p))}catch(e){if([404,409].includes(e.status))return null;throw e}
}
function canonicalInvoice(id,buyer){
 const j=get('SELECT id,job_number,invoice_id,estimate_id,contact_id,status FROM jobs WHERE id=?',id)
 if(!j||!pos(j.invoice_id)||j.estimate_id!==null||j.contact_id!==buyer.id||j.status!=='active')blocked()
 const i=get('SELECT * FROM invoices WHERE id=? AND contact_id=? AND estimate_id IS NULL',j.invoice_id,buyer.id)
 if(!i||!/^INV-[0-9]{1,15}$/.test(i.invoice_number)||!['unpaid','overdue'].includes(i.status)||i.amount_paid!==0||i.paid_at!==null||i.payment_review||i.credit_base||
  typeof i.direct_commercial!=='string'||i.direct_commercial.length>1000000||get('SELECT 1 FROM jobs WHERE invoice_id=? AND id<>? LIMIT 1',i.id,id)||
  ['payments','payment_attempts','payment_collection_receipts','payment_reversals','invoice_credits'].some(t=>get('SELECT 1 FROM '+t+' WHERE invoice_id=? LIMIT 1',i.id)))blocked()
 let s;try{s=JSON.parse(i.direct_commercial)}catch{blocked()}
 if(s.job_id!==j.id||s.job_number!==j.job_number||!/^JOB-[0-9]{1,15}$/.test(j.job_number)||!['none','exclusive','included'].includes(s.tax_mode)||!Number.isFinite(s.total)||s.total!==i.amount_due)blocked()
 return {j,i}
}
const label=x=>String(x??'').replace(/[\x00-\x1f\x7f]/g,' ').slice(0,240)
const historicalPolicy=(p,v)=>p?{revision:p.revision,role_revision:p.role_revision,...selection(p),active:!!choicesFor(p,v)}:null
export function registerCustomInvoicePrintRoutes(app,{access,wrap,securedMember,freshWorker,effectiveWorkspaceAccess,owner,freshOwner}){
 const ownerCommand=write=>owner((req,res)=>{
  const role=req.params.role,tenant=req.tenant.id,actor=req.member.id
  if(!uuid(role)||Object.keys(req.query).length)invalid()
  const result=access.withSalesOwnerAccess(tenant,actor,()=>freshOwner(req),()=>tx(()=>{
   const r=access.previewRole(tenant,role)
   if(!r.grants.some(g=>g.id==='finance.invoices.print'&&g.scope==='own'))fail('custom_access_forbidden',403)
   const prev=policy(role)
   if(write){
    const b=req.body
    if(!strict(b,['revision','role_revision','seller_id','seller_version','template_id','template_version','confirmed'])||!Number.isSafeInteger(b.revision)||b.revision<0||!pos(b.role_revision)||b.confirmed!==true)invalid()
    if(b.revision!==(prev?.revision??0)||b.role_revision!==r.revision)stale()
    const revoke=[b.seller_id,b.seller_version,b.template_id,b.template_version].every(x=>x===null)
    if(!revoke){
     if(!required.every(id=>r.grants.some(g=>g.id===id))||!uuid(b.seller_id)||!pos(b.seller_version)||!(b.template_id==='ru-invoice'||uuid(b.template_id))||!pos(b.template_version))invalid()
     currentInvoicePrintSelection(selection(b))
    }
    run('INSERT INTO custom_invoice_print_policy_events VALUES(?,?,?,?,?,?,?,?,?)',role,b.revision+1,b.role_revision,b.seller_id,b.seller_version,b.template_id,b.template_version,actor,now())
   }
   return {role_id:role,role_revision:r.revision,policy:historicalPolicy(policy(role),r.revision),choices:invoicePrintChoices()}
  }))
  res.json(result)
 })
 app.get(ownerBase,ownerCommand(false));app.put(ownerBase,ownerCommand(true))
 const command=kind=>wrap(req=>req.role==='custom'&&securedMember(req),(req,res)=>{
  const tenant=req.tenant.id,member=req.member.id,orderUid=req.params.uid
  if(!uid(orderUid)||Object.keys(req.query).length||kind==='print'&&!uuid(req.params.form))invalid()
  const read=kind==='read'
  const outcome=access.withFinanceInvoicePrintAccess(tenant,member,()=>freshWorker(req),(_a,author)=>tx(()=>{
   const a=effectiveWorkspaceAccess(access,tenant,member);if(!a)fail('custom_access_forbidden',403)
   const id=orderForInvoicePrint(access,tenant,member,a,orderUid),buyer=buyerForInvoiceOrder(access,tenant,member,a,id)
   const authority=access.priceProposalAuthorityVersion(tenant,member)
   if(!authority||authority[0]!==author)fail('custom_access_forbidden',403)
   const p=policy(authority[2]),selected=choicesFor(p,authority[3])
   if(!selected){if(read)return {state:'policy_required'};stale()}
   let found,prepared
   try{found=canonicalInvoice(id,buyer);prepared=prepareScopedInvoicePrint(found.i.id,selection(p))}
   catch(e){if(![404,409].includes(e.status))throw e;if(read)return {state:'invoice_unavailable'};stale()}
   const {i}=found,s=prepared.prepared.snapshot,minor=Math.round(s.invoice.total*100)
   if(!Number.isSafeInteger(minor)||minor<=0||Math.abs(s.invoice.total*100-minor)>0.00001||!(/^[A-Z]{3}$/.test(s.invoice.currency)))blocked()
   // Approval covers the actual selected versions, exact current invoice, and
   // order/buyer authority. Counterparty legal detail snapshot is read only here.
   const versions=get('SELECT revision,permanently_closed FROM custom_sales_order_draft_versions WHERE order_uid=?',orderUid)
   const contactVersion=get('SELECT revision FROM custom_invoice_proposal_contact_versions WHERE contact_uid=?',buyer.contact_uid)
   const responsibility=get('SELECT * FROM sales_order_responsibility WHERE order_uid=?',orderUid)
   const legal=getCounterpartyDetails(getDb(),buyer.id)
   const proof=sign([tenant,member,authority,orderUid,p,found.j,i,versions,contactVersion,responsibility,buyer,digest(legal),prepared.prepared.fingerprint])
   if(read)return {state:'ready',source:{invoice_number:i.invoice_number,currency:s.invoice.currency,precision:2,total_minor:minor,due_date:s.invoice.due_date,buyer_name:label(s.buyer.name),seller_name:label(s.seller.value.name),seller_version:s.seller.version,template_name:label(s.template.value.name),template_version:s.template.version,
      payment_qr_ready:s.payment_qr?.status==='ready'},preview:proof,form_uid:prepared.existing?.id??null}
   if(kind==='print')return {html:renderScopedInvoicePrint(i.id,selection(p),req.params.form)}
   if(!strict(req.body,['preview','confirmed'])||!opaque(req.body.preview)||req.body.confirmed!==true)invalid()
   if(req.body.preview!==proof)stale()
   const saved=saveScopedInvoicePrint(i.id,selection(p),member,prepared.prepared.fingerprint)
   if(!uuid(saved.id))blocked()
   return {form_uid:saved.id,replayed:saved.duplicate===true}
  }))
  if(kind==='print'){
   const h=outcome.html
   res.set('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; frame-ancestors 'self'; form-action 'none'"+(h.modern?"; script-src 'self'":""))
   return res.type('html').send(h.markup)
  }
  res.status(kind==='write'&&!outcome.replayed?201:200).json({order_uid:orderUid,...outcome})
 })
 app.get(route,command('read'));app.post(route,command('write'));app.get(route+'/:form/print',command('print'))
}
