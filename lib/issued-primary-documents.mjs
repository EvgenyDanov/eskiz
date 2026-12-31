// Paper-form UPD preparation from an exact, previously issued RUB payment invoice.
// This backend records a human's attested actual transfer for the form only. It never
// implies a signed document, electronic exchange, payment, stock/production posting.
import {createHash,createHmac,randomBytes} from 'node:crypto'
import {get,all,run,tx,now,todayIso} from './db.mjs'
import {optionalSource} from './custom-primary-documents.mjs'
import {orderForPrimaryDocumentIssue} from './custom-sales-orders.mjs'
import {contactForSalesCreate} from './custom-sales-contacts.mjs'
import {paperUpdRows} from './upd-paper-math.mjs'
import {renderIssuedUpd} from './primary-document-print.mjs'

const customBase='/api/custom-workspace/orders/:uid/primary-documents/upd',legacyBase='/api/primary-documents/jobs/:jobId/upd'
const customPattern=/^\/api\/custom-workspace\/orders\/[a-f0-9]{32}\/primary-documents\/upd(?:\/[a-f0-9]{32}\/print)?$/
export const issuedPrimaryDocumentPath=(method,path)=>(method==='GET'&&path==='/custom-workspace/issued-upd.js')||customPattern.test(path)&&(method==='GET'||(method==='POST'&&!path.endsWith('/print')))
const fail=(code,status=400)=>{throw Object.assign(Error(code),{code,status})}
const invalid=()=>fail('custom_upd_invalid')
const unavailable=()=>fail('custom_upd_source_unavailable',409)
const stale=()=>fail('custom_upd_stale',409)
const unsupported=()=>fail('custom_upd_unsupported',409)
const digest=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex')
const bytesHash=v=>createHash('sha256').update(v).digest('hex')
const secret=randomBytes(32)
const uid=v=>typeof v==='string'&&/^[a-f0-9]{32}$/.test(v)
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v)
const positive=v=>Number.isSafeInteger(v)&&v>0
const exact=(b,keys)=>b&&typeof b==='object'&&!Array.isArray(b)&&Object.keys(b).length===keys.length&&keys.every(k=>Object.hasOwn(b,k))
const safe=(v,max=300)=>typeof v==='string'&&v===v.trim()&&v.length>0&&v.length<=max&&!/[\x00-\x1f\x7f]/.test(v)
const validDate=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v
const daysBetween=(a,b)=>(Date.parse(b+'T00:00:00Z')-Date.parse(a+'T00:00:00Z'))/86400000
const formStart='2026-04-01'
const noPost=Object.freeze({posted:false,signed:false,electronic_document:false})
const status='prepared_for_signing'
const paperKinds=['upd1','upd2']
const names=['seller_signer','accountant_signer','transfer_responsible','receipt_responsible','seller_document_responsible','buyer_document_responsible']
const refs=['payment_reference','advance_invoice_reference','state_contract','transport_reference']
const fields=['kind','request_id','preview','confirmed','legal_confirmed','quantities','classifications','transfer_date','buyer_acceptance_date','basis','shipper','consignee',...names,'ip_registration',...refs,'no_special_items_confirmed','numbering_confirmed']
const person=(v,required)=>{if(!exact(v,['name','position']))invalid();if(!required&&v.name===''&&v.position==='')return {name:'',position:''};if(!safe(v.name,160)||!safe(v.position,120))invalid();return {name:v.name,position:v.position}}
const safeRef=v=>safe(v,240)
const quant=v=>typeof v==='number'&&Number.isFinite(v)&&v>0&&v<=100000&&Math.abs(v*1000-Math.round(v*1000))<0.00001
const checkBody=b=>{
 if(!exact(b,fields)||!paperKinds.includes(b.kind)||!uuid(b.request_id)||typeof b.preview!=='string'||!/^[a-f0-9]{64}$/.test(b.preview)||
  !['confirmed','legal_confirmed','no_special_items_confirmed','numbering_confirmed'].every(k=>b[k]===true)||!Array.isArray(b.quantities)||b.quantities.length<1||b.quantities.length>50||!b.quantities.every(quant)||
  !Array.isArray(b.classifications)||b.classifications.length!==b.quantities.length||!b.classifications.every(v=>['goods','services'].includes(v))||!validDate(b.transfer_date)||
  !(b.buyer_acceptance_date===null||validDate(b.buyer_acceptance_date))||!safe(b.basis,300)||!['seller','not_applicable'].includes(b.shipper)||!['buyer','not_applicable'].includes(b.consignee)||
  !refs.every(k=>safeRef(b[k]))||b.state_contract!=='-'||typeof b.ip_registration!=='string'||b.ip_registration.length>26)invalid()
 // Stable canonical request shape independent of JSON object key order.
 return Object.fromEntries(fields.map(k=>[k,names.includes(k)?person(b[k],['seller_signer','transfer_responsible','seller_document_responsible'].includes(k)):b[k]]))
}
const query='SELECT * FROM issued_primary_documents '
function sequenceFor(seller,year){const n=get('SELECT COALESCE(MAX(sequence),0)+1 n FROM issued_primary_documents WHERE seller_inn=? AND document_type=\'upd\' AND document_year=?',seller.inn,year)?.n;if(!positive(n)||n>999999)fail('custom_upd_number_limit',409);return n}
const numberFor=(year,seq)=>`УПД-${year}-${String(seq).padStart(6,'0')}`
const invoiceBasis=p=>`Счёт на оплату № ${p.source_invoice_number} от ${p.source_invoice_date.split('-').reverse().join('.')}`
function sourceFor(src){
 if(!src)return {source:null,reason:'invoice_or_parties'}
 const plan=src.plan
 if(plan.seller.inn===plan.buyer.inn)return {source:null,reason:'invoice_or_parties'}
 const rows=paperUpdRows(plan)
 if(!rows)return {source:null,reason:'tax_or_rounding'}
 const doc=todayIso(),year=Number(doc.slice(0,4)),seq=sequenceFor(plan.seller,year),number=numberFor(year,seq)
 if(!validDate(doc)||doc<formStart||!validDate(plan.source_invoice_date)||plan.source_invoice_date>doc)return {source:null,reason:'date'}
 const min=plan.source_invoice_date>formStart?plan.source_invoice_date:formStart
 const possible=plan.tax_mode==='none'?['upd2']:['upd1','upd2']
 return {source:{...plan,possible,document_date:doc,document_year:year,transfer_date_min:min,transfer_date_max:doc,source_basis:invoiceBasis(plan),next_number:number,numbering_label:'Очередной номер ЭСКИЗ; для статуса 1 подтвердите общий хронологический порядок счетов-фактур продавца, включая авансовые и корректировочные документы'},rows,seq,year,number}
}
const preview=(tenant,actor,authority,uid,src,current)=>createHmac('sha256',secret).update(JSON.stringify([tenant,actor,authority,uid,src.source_hash,current.source.document_date,current.year,current.seq,current.number])).digest('hex')
const display=(r,src)=>({document_uid:r.document_uid,kind:r.kind,number:r.document_number,document_date:r.document_date,transfer_date:r.transfer_date,created_at:r.created_at,status,source_current:!!src&&r.source_hash===src.source_hash,...noPost})
function checkFacts(b,p,paper){
 if(!paper.source.possible.includes(b.kind))unsupported()
 if(b.transfer_date<paper.source.transfer_date_min||b.transfer_date>paper.source.document_date||b.kind==='upd1'&&daysBetween(b.transfer_date,paper.source.document_date)>5)unsupported()
 if(b.buyer_acceptance_date!==null&&(b.buyer_acceptance_date<b.transfer_date||b.buyer_acceptance_date>paper.source.document_date))invalid()
 if(b.quantities.length!==p.rows.length||b.quantities.some((v,i)=>v!==p.rows[i].planned_qty))fail('custom_upd_partial_unsupported',409)
 const goods=b.classifications.includes('goods')
 if(goods&&(b.shipper!=='seller'||b.consignee!=='buyer')||!goods&&(b.shipper!=='not_applicable'||b.consignee!=='not_applicable'))invalid()
 if(b.classifications.some((v,i)=>v==='goods'&&['hour','service'].includes(p.rows[i].unit)))invalid()
 const needAccountant=b.kind==='upd1'&&p.seller.type==='company',needIp=b.kind==='upd1'&&p.seller.type==='entrepreneur'
 if(needAccountant)person(b.accountant_signer,true);else if(b.accountant_signer.name||b.accountant_signer.position)invalid()
 if(needIp){const m=/^(\d{15}) (\d{4}-\d{2}-\d{2})$/.exec(b.ip_registration);if(!m||!/^3/.test(m[1])||Number(BigInt(m[1].slice(0,14))%13n%10n)!==Number(m[1][14])||!validDate(m[2])||m[2]>b.transfer_date||m[1].slice(1,3)!==m[2].slice(2,4))invalid()}
 else if(b.ip_registration!=='')invalid()
 if(b.buyer_acceptance_date!==null){person(b.receipt_responsible,true);person(b.buyer_document_responsible,true)}
 // Status 2 is not a tax invoice, do not claim payment document or advance invoice
 // numbers in its tax-only fields. A payment invoice itself is not a payment fact.
 if(b.kind==='upd2'&&(b.payment_reference!=='-'||b.advance_invoice_reference!=='-'))invalid()
 const basis=b.basis===paper.source.source_basis?b.basis:paper.source.source_basis+' · '+b.basis
 return {version:1,kind:b.kind,number:paper.number,document_date:paper.source.document_date,transfer_date:b.transfer_date,buyer_acceptance_date:b.buyer_acceptance_date,
  order_number:p.order_number,source_invoice_number:p.source_invoice_number,source_invoice_date:p.source_invoice_date,currency:'RUB',seller:p.seller,buyer:p.buyer,
  rows:paper.rows.map((r,i)=>({...r,classification:b.classifications[i]})),subtotal_minor:p.subtotal_minor,tax_minor:p.tax_minor,total_minor:p.total_minor,tax_mode:p.tax_mode,tax_rate:p.tax_rate,
  basis,shipper:b.shipper,consignee:b.consignee,...Object.fromEntries(names.map(k=>[k,b[k]])),ip_registration:b.ip_registration,...Object.fromEntries(refs.map(k=>[k,b[k]])),
  status,transfer_asserted:true,acceptance_asserted:b.buyer_acceptance_date!==null,...noPost}
}
function readSnapshot(r){
 let body;try{body=JSON.parse(r.snapshot)}catch{stale()}
 if(bytesHash(r.snapshot)!==r.snapshot_hash||body?.version!==1||body.kind!==r.kind||body.number!==r.document_number||body.document_date!==r.document_date||body.transfer_date!==r.transfer_date||body.status!==status||Object.keys(noPost).some(k=>body[k]!==false))stale()
 return body
}
function historicSource(r){
 const o=get('SELECT j.id,c.contact_uid FROM sales_order_identities oi JOIN jobs j ON j.id=oi.job_id JOIN sales_contact_identities c ON c.contact_id=j.contact_id WHERE oi.order_uid=?',r.source_order_uid)
 return o?.contact_uid===r.source_contact_uid?optionalSource(o.id,r.source_order_uid):null
}
function sendPrint(res,html){res.set({'Cache-Control':'private, no-store','Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});return res.type('html').send(html)}
export function registerIssuedPrimaryDocumentRoutes(app,{access,wrap,securedMember,freshWorker,freshLegacy,effectiveWorkspaceAccess}){
 function route(custom,write,print=false){return wrap(req=>securedMember(req)&&(custom?req.role==='custom':['owner','manager'].includes(req.role))&&!req.headers.authorization,(req,res)=>{
  if(Object.keys(req.query).length||write&&print)invalid()
  const b=write?checkBody(req.body):null,t=req.tenant.id,m=req.member.id
  function execute(actor,authority,jobId,orderUid,contactUid){
   const src=optionalSource(jobId,orderUid),existing=get(query+'WHERE source_order_uid=?',orderUid)
   // A historic form remains immutable even if a seller version is superseded or
   // invoice corrected; current order and the actual buyer identity are still required.
   if(existing&&existing.source_contact_uid!==contactUid)fail('custom_upd_source_changed',409)
   if(print){
    if(!uid(req.params.document)||!existing||existing.document_uid!==req.params.document)fail('custom_upd_missing',404)
    return {html:renderIssuedUpd(readSnapshot(existing))}
   }
   if(!write){
    if(existing)return {status:200,body:{order_uid:orderUid,source:null,preview:null,rows:[display(existing,src)],...noPost}}
    const paper=sourceFor(src)
    return {status:200,body:{order_uid:orderUid,source:paper.source,preview:paper.source?preview(t,actor,authority,orderUid,src,paper):null,rows:[],reason:paper.reason??null,...noPost}}
   }
   const hash=digest(b),prior=get(query+'WHERE actor_key=? AND request_id=?',actor,b.request_id)
   if(prior){if(prior.source_order_uid!==orderUid||prior.source_contact_uid!==contactUid||prior.request_hash!==hash)stale();return {status:200,body:{order_uid:orderUid,document:display(prior,src),replayed:true,...noPost}}}
   if(existing)fail('custom_upd_already_prepared',409)
   const paper=sourceFor(src);if(!paper.source)unavailable()
   if(b.preview!==preview(t,actor,authority,orderUid,src,paper))stale()
   const snapshot=checkFacts(b,src.plan,paper),raw=JSON.stringify(snapshot),created=now(),document_uid=randomBytes(16).toString('hex')
   run(`INSERT INTO issued_primary_documents(document_uid,source_order_uid,source_contact_uid,source_hash,seller_inn,document_type,document_year,sequence,document_number,kind,document_date,transfer_date,actor_key,actor_id,request_id,request_hash,snapshot,snapshot_hash,created_at) VALUES(?,?,?,?,?,'upd',?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    document_uid,orderUid,contactUid,src.source_hash,src.plan.seller.inn,paper.year,paper.seq,paper.number,b.kind,snapshot.document_date,snapshot.transfer_date,actor,m,b.request_id,hash,raw,bytesHash(raw),created)
   return {status:201,body:{order_uid:orderUid,document:display(get(query+'WHERE document_uid=?',document_uid),src),replayed:false,...noPost}}
  }
  const locate=(jobId,orderUid,actor,authority,checkContact)=>tx(()=>{
   const j=get('SELECT contact_id FROM jobs WHERE id=?',jobId),c=j&&get('SELECT contact_uid FROM sales_contact_identities WHERE contact_id=?',j.contact_id)
   if(!j||!uid(c?.contact_uid))fail('custom_order_missing',404)
   if(checkContact)checkContact(c.contact_uid,j.contact_id)
   return execute(actor,authority,jobId,orderUid,c.contact_uid)
  })
  const result=custom?access.withPrimaryDocumentIssueAccess(t,m,()=>freshWorker(req),(_a,actor)=>{
   const a=effectiveWorkspaceAccess(access,t,m);if(!a||!uid(req.params.uid))fail('custom_access_forbidden',403)
   return tx(()=>{
    const id=orderForPrimaryDocumentIssue(access,t,m,a,req.params.uid),authority=[access.priceProposalAuthorityVersion(t,m),get('SELECT revision FROM sales_order_responsibility WHERE order_uid=?',req.params.uid)?.revision??0]
    return locate(id,req.params.uid,actor,authority,(cuid,cid)=>{if(contactForSalesCreate(access,t,m,a,cuid)!==cid)fail('custom_access_forbidden',403);authority.push(get('SELECT revision FROM sales_contact_responsibility WHERE contact_uid=?',cuid)?.revision??0,get('SELECT revision FROM custom_invoice_proposal_contact_versions WHERE contact_uid=?',cuid)?.revision??null)})
   })
  }):access.withLegacyPrimaryDocumentAccess(t,m,()=>freshLegacy(req),()=>{
   if(!/^[1-9][0-9]{0,15}$/.test(req.params.jobId)||!positive(Number(req.params.jobId)))invalid()
   return tx(()=>{const id=Number(req.params.jobId),oi=get('SELECT order_uid FROM sales_order_identities WHERE job_id=?',id);if(!uid(oi?.order_uid))fail('custom_order_missing',404);return locate(id,oi.order_uid,'legacy:'+m,[req.role,m],null)})
  })
  if(print)return sendPrint(res,result.html)
  return res.status(result.status).json(result.body)
 })}
 for(const [path,custom] of [[customBase,true],[legacyBase,false]]){app.get(path,route(custom,false));app.post(path,route(custom,true));app.get(path+'/:document/print',route(custom,false,true))}
 // Owner's archive is deliberately independent of current order/contact/seller
 // existence. Preserve retrieval even after external import/repair or rebind.
 // It is not a custom-worker grant, not general access to other tenant data.
 const ownerGuard=req=>req.role==='owner'&&securedMember(req)&&!req.headers.authorization
 const ownerRoute=fn=>wrap(ownerGuard,(req,res)=>{
  const result=access.withLegacyPrimaryDocumentAccess(req.tenant.id,req.member.id,()=>freshLegacy(req),()=>tx(()=>fn(req)))
  if(result.html)return sendPrint(res,result.html)
  return res.json(result)
 })
 app.get('/api/primary-documents/upd-register',ownerRoute(req=>{
  const q=req.query.q??'',pageRaw=req.query.page??'1'
  if(Object.keys(req.query).some(k=>!['page','q'].includes(k))||typeof q!=='string'||q.length>120||/[\x00-\x1f\x7f]/.test(q)||typeof pageRaw!=='string'||!(/^[1-9][0-9]{0,5}$/.test(pageRaw)))invalid()
  const page=Number(pageRaw),needle=q.trim().replace(/^упд-/i,'УПД-'),where=needle?` WHERE instr(document_number,?)>0 OR instr(json_extract(snapshot,'$.order_number'),?)>0 OR instr(json_extract(snapshot,'$.seller.name'),?)>0 OR instr(json_extract(snapshot,'$.buyer.name'),?)>0`:''
  const params=needle?[needle,needle,needle,needle]:[],total=get('SELECT count(*) n FROM issued_primary_documents'+where,...params).n,pages=Math.max(1,Math.ceil(total/25))
  const rows=all(query+where+' ORDER BY id DESC LIMIT 25 OFFSET ?',...params,25*(page-1)).map(r=>{const b=readSnapshot(r);return {...display(r,historicSource(r)),order_number:b.order_number,seller_name:b.seller.name,buyer_name:b.buyer.name}})
  return {rows,page,pages,total,...noPost}
 }))
 app.get('/api/primary-documents/upd-register/:document/print',ownerRoute(req=>{
  if(Object.keys(req.query).length||!uid(req.params.document))invalid()
  const r=get(query+'WHERE document_uid=?',req.params.document);if(!r)fail('custom_upd_missing',404)
  return {html:renderIssuedUpd(readSnapshot(r))}
 }))
}
