// Narrow, local-only preparation of draft data. The existing shipment ledger
// has no immutable per-line actual quantity. An invoice is NOT proof of transfer.
import {createHash,createHmac,randomBytes} from 'node:crypto'
import {all,get,run,tx,now,getDb} from './db.mjs'
import {directCommercial} from './direct-invoices.mjs'
import {orderForPrimaryDocument} from './custom-sales-orders.mjs'
import {contactForSalesCreate} from './custom-sales-contacts.mjs'
import {getCounterpartyDetails} from './contact-counterparty-import.mjs'
import {round2} from '../public/js/shared/pricing.js'

const base='/api/custom-workspace/orders/:uid/primary-documents'
const legacyBase='/api/primary-documents/jobs/:jobId'
const customPattern=/^\/api\/custom-workspace\/orders\/[a-f0-9]{32}\/primary-documents(?:\/[a-f0-9]{32}\/preview)?$/
export const customPrimaryDocumentPath=(method,path)=>customPattern.test(path)&&(method==='GET'||(method==='POST'&&!path.endsWith('/preview')))
const fail=(code,status=400)=>{throw Object.assign(Error(code),{code,status})}
const invalid=()=>fail('custom_primary_document_invalid')
const unavailable=()=>fail('custom_primary_document_source_unavailable',409)
const stale=()=>fail('custom_primary_document_stale',409)
const digest=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex')
const previewSecret=randomBytes(32)
const uid=x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x)
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x)
const positive=x=>Number.isSafeInteger(x)&&x>0
const exact=(b,keys)=>b&&typeof b==='object'&&!Array.isArray(b)&&Object.keys(b).length===keys.length&&keys.every(k=>Object.hasOwn(b,k))
const parse=x=>{if(typeof x!=='string'||x.length>2000000)unavailable();try{return JSON.parse(x)}catch{unavailable()}}
const safe=(v,max=300)=>typeof v==='string'&&v.trim().length>0&&v===v.trim()&&v.length<=max&&!/[\x00-\x1f\x7f]/.test(v)
const date=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}(?:[ T].*)?$/.test(v)&&Number.isFinite(Date.parse(v))?v.slice(0,10):null
const moneyMinor=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=1e9&&Math.abs(v*100-Math.round(v*100))<0.00001?Math.round(v*100):null
const sameMoney=(a,b)=>moneyMinor(a)!==null&&moneyMinor(b)!==null&&moneyMinor(a)===moneyMinor(b)
const kinds=['upd1','upd2','torg12','act']
const unitRU={piece:'шт.',service:'усл.',hour:'ч',meter:'м',square_meter:'м²',kg:'кг',set:'компл.'}
const goods=new Set(['piece','meter','square_meter','kg','set']),services=new Set(['service','hour'])
const allowedVAT=new Set([5,7,10,20,22]) // Source rate is recorded, never a legal recommendation.
const labels={upd1:'УПД · статус 1 (проект данных)',upd2:'УПД · статус 2 (проект данных)',torg12:'ТОРГ-12 (проект данных)',act:'Акт работ / услуг (проект данных)'}
const noIssue=Object.freeze({issued:false,posted:false,signed:false,electronic_document:false,actual_transfer:false})
function legalParty(name,address,inn,kpp,type){
 if(!safe(name,240)||!safe(address,1000)||typeof inn!=='string'||typeof kpp!=='string')unavailable()
 if(type==='company'){if(!/^\d{10}$/.test(inn)||!/^\d{9}$/.test(kpp))unavailable()}
 else if(type==='entrepreneur'){if(!/^\d{12}$/.test(inn)||kpp!=='')unavailable()}
 else unavailable()
 // No bank account, contacts, residential/personal descriptors, IDs or signatures.
 return {name,address,inn,kpp,type}
}
export function selectSource(jobId,orderUid){
 const j=get('SELECT j.id,j.job_number,j.invoice_id,j.estimate_id,j.contact_id,c.contact_uid FROM jobs j JOIN sales_order_identities oi ON oi.job_id=j.id AND oi.job_number=j.job_number JOIN sales_contact_identities c ON c.contact_id=j.contact_id WHERE j.id=? AND oi.order_uid=?',jobId,orderUid)
 if(!j||!/^JOB-[0-9]{1,15}$/.test(j.job_number)||!positive(j.invoice_id)||j.estimate_id!==null||!uid(j.contact_uid))unavailable()
 const i=get('SELECT id,estimate_id,contact_id,invoice_number,status,amount_due,direct_commercial,created_at,credit_base FROM invoices WHERE id=?',j.invoice_id)
 if(!i||i.contact_id!==j.contact_id||i.estimate_id!==null||!['unpaid','overdue','partial','paid'].includes(i.status)||i.credit_base||!safe(i.invoice_number,120)||!date(i.created_at)||
    get('SELECT count(*) n FROM jobs WHERE invoice_id=?',i.id).n!==1||get('SELECT 1 FROM invoice_credits WHERE invoice_id=?',i.id))unavailable()
 const raw=parse(i.direct_commercial)
 if(!raw||!Array.isArray(raw.items)||raw.job_id!==j.id||raw.job_number!==j.job_number||raw.currency!=='RUB'||!['none','exclusive','included'].includes(raw.tax_mode)||
    raw.tax_mode==='none'&&raw.tax_rate!==0||raw.tax_mode!=='none'&&!allowedVAT.has(raw.tax_rate))unavailable()
 // Re-evaluate the exact saved direct commercial source, including line math.
 // No current shop currency or inferred tax settings substitute the issued source.
 let calculated;try{calculated=directCommercial({items:raw.items,tax_mode:raw.tax_mode,tax_rate:raw.tax_rate,basis:raw.basis,currency:'RUB',digits:2,taxExempt:false,job:{job_id:j.id,job_number:j.job_number}})}catch{unavailable()}
 if(raw.version!==calculated.version||!['subtotal','tax','total'].every(k=>sameMoney(raw[k],calculated[k]))||!sameMoney(i.amount_due,raw.total)||
    raw.items.length!==calculated.items.length||raw.items.some((r,n)=>raw.tax_mode==='included'&&!['gross_amount','net_amount','tax_amount'].every(k=>sameMoney(r[k],calculated.items[n][k]))))unavailable()
 // The payment form pins seller & buyer to the issued invoice; never choose a
 // different legal party from a name, arbitrary ID, bank details or current defaults.
 const form=get('SELECT id,fingerprint,snapshot FROM invoice_print_forms WHERE invoice_id=? ORDER BY created_at,id LIMIT 1',i.id)
 if(!form||!uuid(form.id)||createHash('sha256').update(form.snapshot).digest('hex')!==form.fingerprint)unavailable()
 const saved=parse(form.snapshot),p=saved?.seller,v=p?.value,inv=saved?.invoice,b=saved?.buyer
 if(saved?.format!==1||!uuid(p?.id)||!positive(p.version)||v?.tax_label!=='vat'||!inv||inv.id!==i.id||inv.number!==i.invoice_number||date(inv.date)!==date(i.created_at)||
    inv.currency_source!=='recorded'||inv.currency!=='RUB'||inv.tax_mode!==raw.tax_mode||inv.tax_rate!==raw.tax_rate||!['subtotal','tax','total'].every(k=>sameMoney(inv[k],raw[k]))||b?.contact_id!==j.contact_id||
    !Array.isArray(inv.rows)||inv.rows.length!==raw.items.length)unavailable()
 const sellerVersion=get('SELECT snapshot FROM document_seller_versions WHERE profile_id=? AND version=?',p.id,p.version)
 const latest=get('SELECT MAX(version) v FROM document_seller_versions WHERE profile_id=?',p.id)
 if(!sellerVersion||latest?.v!==p.version||JSON.stringify(parse(sellerVersion.snapshot))!==JSON.stringify(v))unavailable()
 const seller=legalParty(v.name,v.address,v.inn,v.kpp,v.type)
 const d=getCounterpartyDetails(getDb(),j.contact_id)?.details
 const buyerType=d?.type==='Юридическое лицо. Россия'?'company':d?.type==='Индивидуальный предприниматель. Россия'?'entrepreneur':null
 if(!buyerType||b.requisites_source!=='counterparty')unavailable()
 const buyer=legalParty(d.legal_name,d.legal_address,d.inn,d.kpp,buyerType)
 if(b.name!==buyer.name||b.address!==buyer.address||b.inn!==buyer.inn||b.kpp!==buyer.kpp)unavailable()
 const rows=calculated.items.map((r,n)=>{
  const prior=inv.rows[n],amount=raw.tax_mode==='included'?r.gross_amount:round2(r.qty*r.unit_price)
  if(!safe(r.description)||!Object.hasOwn(unitRU,r.unit)||prior.description!==r.description||prior.qty!==r.qty||prior.unit!==unitRU[r.unit]||!sameMoney(prior.price,r.unit_price)||!sameMoney(prior.amount,amount)||
    (raw.tax_mode==='included'&&(!sameMoney(prior.net_amount,r.net_amount)||!sameMoney(prior.tax_amount,r.tax_amount))))unavailable()
  return {position:n+1,description:r.description,planned_qty:r.qty,unit:r.unit,price_minor:moneyMinor(r.unit_price),amount_minor:moneyMinor(amount),
   ...(raw.tax_mode==='included'?{net_minor:moneyMinor(r.net_amount),tax_minor:moneyMinor(r.tax_amount)}:{})}
 })
 if(rows.some(r=>r.price_minor===null||r.amount_minor===null)||rows.reduce((s,r)=>s+r.amount_minor,0)!==moneyMinor(raw.tax_mode==='included'?raw.total:raw.subtotal))unavailable()
 const plan={version:1,order_number:j.job_number,source_invoice_number:i.invoice_number,source_invoice_date:date(i.created_at),currency:'RUB',seller,buyer,rows,
  tax_mode:raw.tax_mode,tax_rate:raw.tax_rate,subtotal_minor:moneyMinor(raw.subtotal),tax_minor:moneyMinor(raw.tax),total_minor:moneyMinor(raw.total)}
 const possible=kinds.filter(k=>k!=='torg12'||rows.every(r=>goods.has(r.unit))).filter(k=>k!=='act'||rows.every(r=>services.has(r.unit)))
 // Never label quantity as an actual shipment. Record the source identity separately
 // so only exact current invoice/parties can be re-opened, even after rollback.
 const source_hash=digest([1,orderUid,j.id,j.contact_uid,i.id,i.invoice_number,i.created_at,i.direct_commercial,i.amount_due,form.id,form.fingerprint,p.id,p.version,buyer,seller,plan])
 return {plan,source_hash,possible,contact_uid:j.contact_uid,contact_id:j.contact_id}
}
export function optionalSource(jobId,orderUid){
 try{return selectSource(jobId,orderUid)}catch(e){if(e.status===409)return null;throw e}
}
function preview(tenant,actor,authority,ref,src){
 return createHmac('sha256',previewSecret).update(JSON.stringify([tenant,actor,authority,ref,src.source_hash])).digest('hex')
}
const displayDraft=(r,src)=>({draft_uid:r.draft_uid,kind:r.kind,created_at:r.created_at,source_current:!!src&&r.source_hash===src.source_hash,...noIssue})
function checkBody(b){
 if(!exact(b,['kind','request_id','preview','confirmed','classification'])||!kinds.includes(b.kind)||!uuid(b.request_id)||typeof b.preview!=='string'||!/^[a-f0-9]{64}$/.test(b.preview)||b.confirmed!==true||
    b.classification!==(b.kind==='torg12'?'goods':b.kind==='act'?'services':'not_applicable'))invalid()
 return b
}
const sourceQuery='SELECT draft_uid,source_order_uid,author_key,kind,request_id,request_hash,source_hash,snapshot,created_at FROM primary_document_drafts '
function prepare({jobId,orderUid,tenant,actor,authority,src,body,readAll}){
 if(!body){
   const rows=all(sourceQuery+' WHERE source_order_uid=?'+(readAll?'':' AND author_key=?')+' ORDER BY id DESC LIMIT 50',...([orderUid,...(readAll?[]:[actor])]))
   return {status:200,body:{order_uid:orderUid,source:src?{...src.plan,possible:src.possible}:null,preview:src?preview(tenant,actor,authority,orderUid,src):null,rows:rows.map(r=>displayDraft(r,src)),...noIssue}}
 }
 const b=checkBody(body)
 const request_hash=digest(b),prior=get(sourceQuery+'WHERE author_key=? AND request_id=?',actor,b.request_id)
 if(prior){
  if(prior.source_order_uid!==orderUid||prior.request_hash!==request_hash||!src||prior.source_hash!==src.source_hash)stale()
  return {status:200,body:{order_uid:orderUid,draft:displayDraft(prior,src),replayed:true,...noIssue}}
 }
 if(!src)unavailable()
 if(b.preview!==preview(tenant,actor,authority,orderUid,src))stale()
 if(!src.possible.includes(b.kind))invalid()
 const existing=get(sourceQuery+'WHERE source_order_uid=? AND author_key=? AND kind=? AND source_hash=?',orderUid,actor,b.kind,src.source_hash)
 if(existing)return {status:200,body:{order_uid:orderUid,draft:displayDraft(existing,src),replayed:true,...noIssue}}
 if(get('SELECT count(*) n FROM primary_document_drafts WHERE source_order_uid=?',orderUid).n>=100)fail('custom_primary_document_limit',409)
 const created=now(),draft_uid=randomBytes(16).toString('hex')
 const snapshot={kind:b.kind,classification:b.classification,plan:src.plan,...noIssue}
 run('INSERT INTO primary_document_drafts(draft_uid,source_order_uid,author_key,kind,request_id,request_hash,source_hash,snapshot,created_at) VALUES(?,?,?,?,?,?,?,?,?)',
  draft_uid,orderUid,actor,b.kind,b.request_id,request_hash,src.source_hash,JSON.stringify(snapshot),created)
 return {status:201,body:{order_uid:orderUid,draft:displayDraft(get(sourceQuery+'WHERE draft_uid=?',draft_uid),src),replayed:false,...noIssue}}
}
const esc=s=>String(s??'').replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[x])
function printable(r,src){
 if(!src||r.source_hash!==src.source_hash)stale()
 const s=parse(r.snapshot),p=s?.plan
 if(!s||s.kind!==r.kind||s.classification!==(r.kind==='torg12'?'goods':r.kind==='act'?'services':'not_applicable')||Object.keys(noIssue).some(k=>s[k]!==false)||JSON.stringify(p)!==JSON.stringify(src.plan))stale()
 const nf=new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB'}),m=x=>esc(nf.format(x/100)),e=esc
 const party=(title,v)=>`<section><h2>${e(title)}</h2><p>${e(v.name)}<br>ИНН ${e(v.inn)}${v.kpp?' / КПП '+e(v.kpp):''}<br>${e(v.address)}</p></section>`
 const tax=p.tax_mode==='none'?'В счёте указан режим без налога. Применимость НДС не подтверждена.':`В счёте указан налог ${p.tax_rate}%. Применимость ставки НДС не проверена.`
 const missing=r.kind==='upd1'?'Не заполнены обязательные реквизиты счёта-фактуры, в том числе данные авансовых счетов-фактур (строка 5б при применимости), коды, грузоотправитель/грузополучатель, подписи и фактическая передача.':'Не заполнены обязательные реквизиты передачи: фактические позиции и количество, дата, номер, уполномоченные лица, подписи и иные реквизиты выбранной формы.'
 // This is intentionally a planning worksheet, not a facsimile that might be
 // mistaken for a signed legal document. Every printed page gets a fixed warning
 // and a repeated table header. No signature fields or document serial number.
 return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Черновик данных · ${e(labels[r.kind])}</title><style>
 @page{size:A4 landscape;margin:18mm 12mm 15mm;@top-center{content:"ЧЕРНОВИК · НЕ ДЛЯ УЧЁТА / ЭДО";color:#9a2323;font:bold 12pt Arial}}*{box-sizing:border-box}body{font:13px/1.5 Arial,sans-serif;color:#15232f;background:#edf1f4;margin:0;padding:24px;overflow-wrap:anywhere}main{max-width:1100px;background:#fff;margin:auto;padding:28px;box-shadow:0 12px 35px #0001}h1{font-size:23px;margin:.6em 0}h2{font-size:15px;margin:.5em 0}.warning{font-weight:bold;font-size:17px;border:2px solid #9a2323;color:#9a2323;padding:9px}.parties{display:grid;grid-template-columns:1fr 1fr;gap:15px}table{width:100%;border-collapse:collapse;margin:12px 0}td,th{border:1px solid #8a939d;text-align:left;padding:7px}th{background:#e8ebee}tr{break-inside:avoid}thead{display:table-header-group}.totals{text-align:right;font-size:15px}.watermark{display:none}.muted{color:#394959} @media print{body{padding:0;background:#fff}main{box-shadow:none;padding:0;max-width:none}.watermark{display:block;position:fixed;top:44%;left:0;right:0;text-align:center;color:#9a232355;font-size:38px;font-weight:bold;transform:rotate(-25deg);pointer-events:none;z-index:100}.screen{display:none}thead .warning{font-size:13px}} @media(max-width:600px){body{padding:6px}main{padding:10px}.parties{grid-template-columns:1fr}td,th{padding:3px}}
 </style></head><body><main><div class="watermark">ЧЕРНОВИК · НЕ ДЛЯ УЧЁТА / ЭДО</div><div class="warning">ЧЕРНОВИК · НЕ ДЛЯ УЧЁТА / ЭДО · НЕ ПОДТВЕРЖДАЕТ ПЕРЕДАЧУ</div><h1>${e(labels[r.kind])}</h1><p>Заказ: <b>${e(p.order_number)}</b>. Источник плановых данных: счёт на оплату ${e(p.source_invoice_number)} от ${e(p.source_invoice_date.split('-').reverse().join('.'))}.</p><p class="muted">Это неполный рабочий лист для проверки. Номер первичного документа, дата факта, подписи и проведение не присвоены.</p>
 <div class="parties">${party('Поставщик (по сохранённой форме счёта)',p.seller)}${party('Покупатель (по сохранённой форме счёта)',p.buyer)}</div><table><thead><tr><th colspan="6" class="warning">ЧЕРНОВИК · только плановые позиции по счёту</th></tr><tr><th>№</th><th>Наименование</th><th>Ед.</th><th>Кол-во по счёту (план)</th><th>Цена по счёту</th><th>Сумма по счёту</th></tr></thead><tbody>${p.rows.map(x=>`<tr><td>${x.position}</td><td>${e(x.description)}</td><td>${e(unitRU[x.unit])}</td><td>${e(x.planned_qty)}</td><td>${m(x.price_minor)}</td><td>${m(x.amount_minor)}</td></tr>`).join('')}</tbody></table>
 <div class="totals">Без налога по счёту: ${m(p.subtotal_minor)}<br>Налог по счёту: ${m(p.tax_minor)}<br><b>Всего по счёту: ${m(p.total_minor)}</b></div><p>${e(tax)}</p><p><b>Неполные данные:</b> ${e(missing)} Разбивка НДС по строкам для официальной формы здесь не формируется.</p><p class="screen">Для внутренней сверки можно сохранить этот рабочий лист через печать браузера. Он не УПД, не накладная, не акт, не счёт-фактура и не электронный документ.</p></main></body></html>`
}
export function registerCustomPrimaryDocumentRoutes(app,{access,wrap,securedMember,freshWorker,freshLegacy,effectiveWorkspaceAccess}){
 function handle(custom,write,print=false){
  return wrap(req=>securedMember(req)&&(custom?req.role==='custom':['owner','manager'].includes(req.role))&&!req.headers.authorization,(req,res)=>{
   if(Object.keys(req.query).length||write&&print)invalid()
   if(write)checkBody(req.body)
   const tenant=req.tenant.id,member=req.member.id
   const execute=(actor,authority,jobId,orderUid,canReadAll,checkContact)=>tx(()=>{
    const j=get('SELECT contact_id FROM jobs WHERE id=?',jobId)
    if(!j)fail('custom_order_missing',404)
    const contact=get('SELECT contact_uid FROM sales_contact_identities WHERE contact_id=?',j.contact_id)
    if(!contact||!uid(contact.contact_uid))unavailable()
    if(checkContact)checkContact(contact.contact_uid,j.contact_id)
    const src=optionalSource(jobId,orderUid)
    if(print){
      if(!uid(req.params.draft))invalid()
      const r=get(sourceQuery+' WHERE draft_uid=? AND source_order_uid=?'+(canReadAll?'':' AND author_key=?'),...([req.params.draft,orderUid,...(canReadAll?[]:[actor])]))
      if(!r)fail('custom_primary_document_missing',404)
      return {print:printable(r,src)}
    }
    return prepare({jobId,orderUid,tenant,actor,authority,src,body:write?req.body:null,readAll:canReadAll})
   })
   const result=custom?access.withPrimaryDocumentAccess(tenant,member,()=>freshWorker(req),(_a,actor)=>{
    const a=effectiveWorkspaceAccess(access,tenant,member)
    if(!a||!uid(req.params.uid))fail('custom_access_forbidden',403)
    return tx(()=>{
     const jobId=orderForPrimaryDocument(access,tenant,member,a,req.params.uid)
     // Current exact order and counterparty scopes are both checked even for
     // existing drafts. A revocation/reassignment cannot leak historical data.
     const authority=[access.priceProposalAuthorityVersion(tenant,member),get('SELECT revision FROM sales_order_responsibility WHERE order_uid=?',req.params.uid)?.revision??0]
     const checkContact=(cuid,id)=>{
      if(contactForSalesCreate(access,tenant,member,a,cuid)!==id)fail('custom_access_forbidden',403)
      authority.push(get('SELECT revision FROM sales_contact_responsibility WHERE contact_uid=?',cuid)?.revision??0,get('SELECT revision FROM custom_invoice_proposal_contact_versions WHERE contact_uid=?',cuid)?.revision??null)
     }
     return execute(actor,authority,jobId,req.params.uid,false,checkContact)
    })
   }):access.withLegacyPrimaryDocumentAccess(tenant,member,()=>freshLegacy(req),()=>{
    if(!/^[1-9][0-9]{0,15}$/.test(req.params.jobId)||!positive(Number(req.params.jobId)))invalid()
    const jobId=+req.params.jobId
    return tx(()=>{
     const oi=get('SELECT order_uid FROM sales_order_identities WHERE job_id=?',jobId)
     if(!oi||!uid(oi.order_uid))fail('custom_order_missing',404)
     return execute('legacy:'+member,[req.role,member],jobId,oi.order_uid,true,null)
    })
   })
   if(print){res.set({'Cache-Control':'private, no-store','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});return res.type('html').send(result.print)}
   return res.status(result.status).json(result.body)
  })
 }
 for(const [path,custom] of [[base,true],[legacyBase,false]]){app.get(path,handle(custom,false));app.post(path,handle(custom,true));app.get(path+'/:draft/preview',handle(custom,false,true))}
}
