// Internal proposed line prices only. No invoice issuance, approved total, tax,
// buyer/seller legal claims, payment requirement or financial write service.
import {createHash,createHmac,randomBytes} from 'node:crypto'
import {all,get,run,tx,now} from './db.mjs'
import {readUntouchedCustomOrderDraft} from './custom-sales-draft.mjs'
import {orderForInvoicePriceProposal} from './custom-sales-orders.mjs'
import {isCurrencyCode} from '../public/js/shared/format.js'
import {SIZES} from '../public/js/shared/pricing.js'

const base='/api/custom-workspace/orders/:uid/price-proposals'
const ownerBase='/api/custom-access/orders/:uid/price-proposals'
const ownPath=/^\/api\/custom-workspace\/orders\/[a-f0-9]{32}\/price-proposals$/
export const customPriceProposalPath=(method,path)=>['GET','POST'].includes(method)&&ownPath.test(path)
const fail=(code,status=400)=>{throw Object.assign(Error(code),{code,status})}
const invalid=()=>fail('custom_price_proposal_invalid')
const blocked=()=>fail('custom_price_proposal_source_unavailable',409)
const stale=()=>fail('custom_price_proposal_stale',409)
const digest=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex')
const previewSecret=randomBytes(32) // an opaque preview is valid only in this serving process
const uid=x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x)
const requestId=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x)
const strict=(b,keys)=>b&&typeof b==='object'&&!Array.isArray(b)&&Object.keys(b).length===keys.length&&keys.every(k=>Object.hasOwn(b,k))
const safeSku=x=>typeof x==='string'&&x.length>0&&x.length<=100&&!/[\x00-\x1f\x7f]/.test(x)
const pos=x=>Number.isSafeInteger(x)&&x>0
const currencyOk=x=>typeof x==='string'&&isCurrencyCode(x)&&new Intl.NumberFormat('en',{style:'currency',currency:x}).resolvedOptions().maximumFractionDigits===2
const amount=x=>Number.isSafeInteger(x)&&x>=0&&x<=10000000000 // minor units; at most 100,000,000 absolute
const totalOk=x=>Number.isSafeInteger(x)&&x>0&&x<=100000000000
const sum=xs=>xs.reduce((a,b)=>a+b,0)

export function readExactInvoiceOrderSource(orderId,orderUid,authority){
 // Share the actual editable-order proof: only a structured custom-created new
 // order, with no business dependencies, no issued commercial document (even
 // a later void), no saved specification, release, production or public code.
 const draft=readUntouchedCustomOrderDraft(orderId,orderUid)
 const j=get(`SELECT j.job_number,j.line_sizes,j.sizes,j.contact_id,c.contact_uid,v.revision contact_revision,
   r.member_uid,r.member_id,r.revision responsibility_revision,r.department_code,d.revision department_revision
  FROM jobs j JOIN sales_contact_identities c ON c.contact_id=j.contact_id
  JOIN custom_invoice_proposal_contact_versions v ON v.contact_uid=c.contact_uid
  JOIN sales_order_responsibility r ON r.order_uid=? LEFT JOIN department_registry d ON d.code=r.department_code AND d.archived=0 WHERE j.id=?`,orderUid,orderId)
 const currency=get("SELECT value FROM settings WHERE key='currency'")?.value
 const currencyRevision=get('SELECT revision FROM custom_invoice_proposal_currency_version WHERE id=1')?.revision
 if(!j||!authority||j.member_uid!==authority[0]||j.department_code!==null&&!pos(j.department_revision)||!currencyOk(currency)||!uid(currencyRevision)||!uid(j.contact_revision)||!uid(j.contact_uid)||!pos(j.member_id)||!requestId(j.member_uid)||!pos(j.responsibility_revision)||!/^JOB-[0-9]{1,15}$/.test(j.job_number)||typeof j.line_sizes!=='string'||j.line_sizes.length>200000||typeof j.sizes!=='string'||j.sizes.length>200000)blocked()
 let raw;try{raw=JSON.parse(j.line_sizes)}catch{blocked()}
 if(!Array.isArray(raw)||!raw.length||raw.length>50)blocked()
 const variants=[]
 const rows=raw.map((r,index)=>{
  if(!r||typeof r!=='object'||Array.isArray(r)||!pos(r.catalog_variant_id)||!safeSku(r.sku)||!r.sizes||typeof r.sizes!=='object'||Array.isArray(r.sizes))blocked()
  const keys=Object.keys(r.sizes)
  if(!keys.length||keys.length>SIZES.length||keys.some(k=>!SIZES.includes(k)||!pos(r.sizes[k])||r.sizes[k]>100000))blocked()
  const sizes=Object.fromEntries(keys.map(k=>[k,r.sizes[k]])),quantity=sum(Object.values(sizes));if(quantity>100000)blocked()
  const v=get(`SELECT v.id,v.sku,v.item_id,v.revision,v.created_at,i.article,i.revision item_revision,i.created_at item_created_at,COALESCE(c.revision,0) catalog_revision
   FROM inventory_variants v JOIN inventory_items i ON i.id=v.item_id LEFT JOIN catalog_item_details c ON c.item_id=i.id
   WHERE v.id=? AND v.sku=? AND v.archived=0 AND i.archived=0 AND i.unit='piece' AND i.precision=0 AND COALESCE(c.product_type,'stock')='stock'`,r.catalog_variant_id,r.sku)
  if(!v)blocked()
  variants.push(v)
  // The explicitly granted scope shows only exact catalog SKU, quantity and
  // standard size grid; not source descriptions, personal data or prior prices.
  return {position:index+1,sku:r.sku,sizes,quantity}
 })
 // Reject inconsistent aggregate counts rather than presenting a partial or
 // conflicting source under the same visible order number.
 let aggregate;try{aggregate=JSON.parse(j.sizes)}catch{blocked()}
 const rolled={};for(const r of rows)for(const [k,n] of Object.entries(r.sizes))rolled[k]=(rolled[k]||0)+n
 if(!aggregate||typeof aggregate!=='object'||Array.isArray(aggregate)||Object.keys(aggregate).length!==Object.keys(rolled).length||Object.keys(rolled).some(k=>aggregate[k]!==rolled[k]))blocked()
 const source_hash=digest([1,orderUid,draft.revision,j,variants,currency,currencyRevision,authority])
 return {order_uid:orderUid,job_number:j.job_number,currency,precision:2,rows,source_hash}
}
function limitedSource(orderId,orderUid,authority){try{return readExactInvoiceOrderSource(orderId,orderUid,authority)}catch(e){if([404,409].includes(e.status))return null;throw e}}
const rowSelect=`SELECT p.*,r.decision,r.created_at reviewed_at FROM custom_invoice_price_proposals p LEFT JOIN custom_invoice_price_reviews r ON r.proposal_uid=p.proposal_uid`
const latestGlobal=orderUid=>get('SELECT proposal_uid FROM custom_invoice_price_proposals WHERE order_uid=? ORDER BY id DESC LIMIT 1',orderUid)?.proposal_uid??null
const latestOwn=(orderUid,author)=>get(rowSelect+' WHERE p.order_uid=? AND p.author_uid=? ORDER BY p.id DESC LIMIT 1',orderUid,author)
function proof(tenant,member,author,src,last){return createHmac('sha256',previewSecret).update(JSON.stringify([tenant,member,author,src.order_uid,src.source_hash,last])).digest('hex')}
const visibleSource=src=>({job_number:src.job_number,currency:src.currency,precision:2,rows:src.rows})
function proposalProjection(row,src,last,owner=false){
 if(!row)return null
 let snapshot;try{snapshot=JSON.parse(row.snapshot)}catch{fail('custom_price_proposal_integrity',409)}
 if(!strict(snapshot,['version','job_number','currency','precision','rows','line_sum_minor'])||snapshot.version!==1||snapshot.precision!==2||!/^JOB-[0-9]{1,15}$/.test(snapshot.job_number)||!currencyOk(snapshot.currency)||!Array.isArray(snapshot.rows)||!snapshot.rows.length||snapshot.rows.length>50||!totalOk(snapshot.line_sum_minor))fail('custom_price_proposal_integrity',409)
 for(const [i,r] of snapshot.rows.entries()){
  if(!strict(r,['position','sku','sizes','quantity','unit_price_minor','line_sum_minor'])||r.position!==i+1||!safeSku(r.sku)||!r.sizes||typeof r.sizes!=='object'||Array.isArray(r.sizes)||!Object.keys(r.sizes).length||Object.keys(r.sizes).some(k=>!SIZES.includes(k)||!pos(r.sizes[k])||r.sizes[k]>100000)||!pos(r.quantity)||r.quantity!==sum(Object.values(r.sizes))||r.quantity>100000||!amount(r.unit_price_minor)||!Number.isSafeInteger(r.line_sum_minor)||r.line_sum_minor!==r.quantity*r.unit_price_minor)fail('custom_price_proposal_integrity',409)
 }
 if(sum(snapshot.rows.map(r=>r.line_sum_minor))!==snapshot.line_sum_minor||![null,'reviewed_internal','returned'].includes(row.decision))fail('custom_price_proposal_integrity',409)
 return {proposal_uid:row.proposal_uid,job_number:snapshot.job_number,currency:snapshot.currency,precision:2,rows:snapshot.rows,line_sum_minor:snapshot.line_sum_minor,
  created_at:row.created_at,decision:row.decision,reviewed_at:row.reviewed_at,
  source_current:row.proposal_uid===last&&!!src&&src.source_hash===row.source_hash,
  ...(owner?{latest:row.proposal_uid===last,author_id:row.author_id,author_name:row.author_name}:{}),issued:false,commercial_approval:false}
}
function bodyInput(b){
 if(!strict(b,['request_id','preview','currency','prices_minor','confirmed'])||!requestId(b.request_id)||typeof b.preview!=='string'||!/^[a-f0-9]{64}$/.test(b.preview)||!currencyOk(b.currency)||!Array.isArray(b.prices_minor)||!b.prices_minor.length||b.prices_minor.length>50||b.prices_minor.some(n=>!amount(n))||b.confirmed!==true)invalid()
 return b
}
export function registerCustomPriceProposalRoutes(app,{access,wrap,securedMember,freshWorker,effectiveWorkspaceAccess,owner,freshOwner,directOrderReview}){
 const handle=write=>wrap(req=>req.role==='custom'&&securedMember(req),(req,res)=>{
  if(Object.keys(req.query).length||!uid(req.params.uid))invalid()
  const tenant=req.tenant.id,member=req.member.id,orderUid=req.params.uid
  const result=access.withFinancePriceProposalAccess(tenant,member,()=>freshWorker(req),(_a,author)=>tx(()=>{
   const a=effectiveWorkspaceAccess(access,tenant,member);if(!a)fail('custom_access_forbidden',403)
   const id=orderForInvoicePriceProposal(access,tenant,member,a,orderUid)
   const src=limitedSource(id,orderUid,access.priceProposalAuthorityVersion(tenant,member)),last=latestGlobal(orderUid)
   if(!write)return {status:200,body:{order_uid:orderUid,source:src?visibleSource(src):null,preview:src?proof(tenant,member,author,src,last):null,
    previous:proposalProjection(latestOwn(orderUid,author),src,last),issued:false,commercial_approval:false}}
   const b=bodyInput(req.body),request_hash=digest(b),prior=get(rowSelect+' WHERE p.author_uid=? AND p.request_id=?',author,b.request_id)
   // Exact retries only. Never disclose somebody else's draft, and a revoked
   // or stale order cannot regain access by replaying an old request body.
   if(prior){
    if(prior.order_uid!==orderUid||prior.request_hash!==request_hash||!src||src.source_hash!==prior.source_hash||prior.proposal_uid!==last)stale()
    return {status:200,body:{order_uid:orderUid,proposal:proposalProjection(prior,src,last),replayed:true}}
   }
   if(!src)blocked()
   if(b.preview!==proof(tenant,member,author,src,last)||b.currency!==src.currency)stale()
   if(b.prices_minor.length!==src.rows.length)invalid()
   if(get('SELECT COUNT(*) n FROM custom_invoice_price_proposals WHERE order_uid=?',orderUid).n>=250)fail('custom_price_proposal_limit',409)
   const rows=src.rows.map((r,i)=>({...r,unit_price_minor:b.prices_minor[i],line_sum_minor:r.quantity*b.prices_minor[i]}))
   const line_sum_minor=sum(rows.map(r=>r.line_sum_minor));if(!totalOk(line_sum_minor))invalid()
   const snapshot={version:1,job_number:src.job_number,currency:src.currency,precision:2,rows,line_sum_minor},proposal_uid=randomBytes(16).toString('hex')
   run('INSERT INTO custom_invoice_price_proposals(proposal_uid,order_uid,author_uid,author_id,author_name,request_id,request_hash,source_hash,snapshot,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)',proposal_uid,orderUid,author,member,String(req.member.name||'').replace(/[\x00-\x1f\x7f]/g,' ').slice(0,250),b.request_id,request_hash,src.source_hash,JSON.stringify(snapshot),now())
   const row=get(rowSelect+' WHERE p.proposal_uid=?',proposal_uid)
   return {status:201,body:{order_uid:orderUid,proposal:proposalProjection(row,src,proposal_uid),replayed:false}}
  }))
  res.status(result.status).json(result.body)
 })
 app.get(base,handle(false));app.post(base,handle(true))
 // Owner review may inspect immutable past proposals but currentness must also
 // include the author's still-valid access and the exact assignment.
 function sourceForAuthor(tenant,orderUid,row){try{
  const a=effectiveWorkspaceAccess(access,tenant,row.author_id)
  if(!a||access.accountIdentity(tenant,row.author_id)!==row.author_uid)return null
  return limitedSource(orderForInvoicePriceProposal(access,tenant,row.author_id,a,orderUid),orderUid,access.priceProposalAuthorityVersion(tenant,row.author_id))
 }catch(e){if([403,404,409].includes(e.status))return null;throw e}}
 const ownerCommand=fn=>owner((req,res)=>{
  const tenant=req.tenant.id,orderUid=req.params.uid
  if(!uid(orderUid))invalid()
  const result=access.withSalesOwnerAccess(tenant,req.member.id,()=>freshOwner(req),()=>tx(()=>{
   if(!get('SELECT 1 FROM sales_order_identities WHERE order_uid=?',orderUid))fail('custom_order_missing',404)
   return fn(req,tenant,orderUid)
  }))
  res.status(result.status||200).json(result.body)
 })
 app.get(ownerBase,ownerCommand((req,tenant,orderUid)=>{
  const q=req.query;if(Object.keys(q).some(k=>k!=='page')||q.page!==undefined&&(typeof q.page!=='string'||!/^[1-9][0-9]{0,3}$/.test(q.page)))invalid()
  const page=Number(q.page||1),last=latestGlobal(orderUid),rows=all(rowSelect+' WHERE p.order_uid=? ORDER BY p.id DESC LIMIT 10 OFFSET ?',orderUid,(page-1)*10),count=get('SELECT COUNT(*) n FROM custom_invoice_price_proposals WHERE order_uid=?',orderUid).n
  // Only latest is a candidate for review as current. Older entries remain
  // explicitly historical; no replay of a prior approved commercial source.
  return {body:{order_uid:orderUid,page,pages:Math.max(1,Math.ceil(count/10)),rows:rows.map(r=>proposalProjection(r,r.proposal_uid===last?sourceForAuthor(tenant,orderUid,r):null,last,true)),issued:false,commercial_approval:false}}
 }))
 // Copying prices is a fresh owner-only read into an existing browser form.
 // Reuse the canonical issuing form's source review; never infer a correspondence
 // by SKU alone or accept prices or tax/legal details supplied in a URL/body.
 app.get(ownerBase+'/:proposal/invoice-preload',ownerCommand((req,tenant,orderUid)=>{
  const q=req.query;if(!uid(req.params.proposal)||!strict(q,['base'])||typeof q.base!=='string'||!/^[a-f0-9]{64}$/.test(q.base))invalid()
  const row=get(rowSelect+' WHERE p.order_uid=? AND p.proposal_uid=?',orderUid,req.params.proposal);if(!row)fail('custom_price_proposal_missing',404)
  const last=latestGlobal(orderUid),src=sourceForAuthor(tenant,orderUid,row)
  if(!src||row.proposal_uid!==last||row.decision!=='reviewed_internal'||src.source_hash!==row.source_hash)stale()
  const stored=proposalProjection(row,src,last,true),id=get('SELECT job_id FROM sales_order_identities WHERE order_uid=?',orderUid)?.job_id
  const review=typeof directOrderReview==='function'?directOrderReview(id):null,form=review?.body
  const sameSizes=(a,b)=>a&&b&&Object.keys(a).length===Object.keys(b).length&&Object.keys(a).every(k=>a[k]===b[k])
  // The canonical review reads the same saved raw lines in the same order;
  // the source hash pins those raw bytes and the exact assignment/version.
  // Recheck every position against the canonical form, not a heuristic match.
  if(review?.status!==200||!form||form.base!==q.base||form.job_id!==id||form.job_number!==stored.job_number||form.currency!==stored.currency||form.digits!==2||form.has_saved_spec!==false||!Array.isArray(form.rows)||form.rows.length!==stored.rows.length||form.rows.some((r,i)=>r.index!==i||stored.rows[i].position!==i+1||r.sku!==stored.rows[i].sku||r.quantity!==stored.rows[i].quantity||!sameSizes(r.sizes,stored.rows[i].sizes)))stale()
  return {body:{order_uid:orderUid,proposal_uid:row.proposal_uid,job_id:id,job_number:form.job_number,base:form.base,currency:stored.currency,precision:2,
   rows:stored.rows.map(r=>({index:r.position-1,sku:r.sku,sizes:r.sizes,quantity:r.quantity,unit_price_minor:r.unit_price_minor})),issued:false,commercial_approval:false}}
 }))
 app.post(ownerBase+'/:proposal/review',ownerCommand((req,tenant,orderUid)=>{
  if(Object.keys(req.query).length||!uid(req.params.proposal)||!strict(req.body,['decision','confirmed'])||!['reviewed_internal','returned'].includes(req.body.decision)||req.body.confirmed!==true)invalid()
  const row=get(rowSelect+' WHERE p.order_uid=? AND p.proposal_uid=?',orderUid,req.params.proposal);if(!row)fail('custom_price_proposal_missing',404)
  const last=latestGlobal(orderUid),src=sourceForAuthor(tenant,orderUid,row)
  if(row.proposal_uid!==last)stale()
  if(row.decision!==null){if(row.decision!==req.body.decision)stale();return {body:{order_uid:orderUid,proposal:proposalProjection(row,src,last,true),replayed:true}}}
  // A stale proposal can only be returned, never marked as currently reviewed.
  if(req.body.decision==='reviewed_internal'&&(!src||src.source_hash!==row.source_hash))stale()
  run('INSERT INTO custom_invoice_price_reviews VALUES(?,?,?,?)',row.proposal_uid,req.member.id,req.body.decision,now())
  return {status:201,body:{order_uid:orderUid,proposal:proposalProjection(get(rowSelect+' WHERE p.proposal_uid=?',row.proposal_uid),src,last,true),replayed:false}}
 }))
}
