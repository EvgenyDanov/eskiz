import {BUILTIN_MODULE_POLICY} from './module-catalog.mjs'
import {validatePaykeeperInput,securePaykeeperConfigRequest} from './paykeeper-config.mjs'
import {createHash,createHmac,randomBytes} from 'node:crypto'
import {get,tx} from './db.mjs'
import {directCommercial} from './direct-invoices.mjs'
import {orderForPaykeeper} from './custom-sales-orders.mjs'
import {buyerForInvoiceOrder} from './custom-invoice-issue.mjs'
import {createPaykeeperClient,readPaykeeperConfig,paymentLink,verifyPaykeeperNotice} from './paykeeper-client.mjs'

const customRoute='/api/custom-workspace/orders/:uid/paykeeper',legacyRoute='/api/jobs/:id/paykeeper'
export const customPaykeeperPath=(m,p)=>['GET','POST'].includes(m)&&(/^\/api\/custom-workspace\/orders\/[a-f0-9]{32}\/paykeeper$/.test(p)||m==='GET'&&p==='/custom-workspace/paykeeper-links.js')
const fail=(code,status=400)=>{throw Object.assign(Error(code),{code,status})}
const bad=()=>fail('paykeeper_invalid')
const denied=()=>fail('paykeeper_forbidden',403)
const stale=()=>fail('paykeeper_stale',409)
const unavailable=()=>fail('paykeeper_unavailable',409)
const uid=v=>typeof v==='string'&&/^[a-f0-9]{32}$/.test(v)
const strict=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k))
const cents=v=>{const n=Math.round(v*100);return typeof v==='number'&&Number.isSafeInteger(n)&&Math.abs(v*100-n)<0.00001?n:null}
const digest=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex')
const secret=randomBytes(32),sign=v=>createHmac('sha256',secret).update(JSON.stringify(v)).digest('hex')
const freshness=BUILTIN_MODULE_POLICY.freshness_ms

// An exact, single ordinary RUB invoice with immutable source and zero prior financial
// activity is eligible to create a link. Never accept amount/currency from browser.
export function readPaykeeperInvoice(jobId,orderUid){
 const j=get('SELECT id,job_number,invoice_id,estimate_id,contact_id,status FROM jobs WHERE id=?',jobId)
 if(!j||!uid(orderUid)||!Number.isSafeInteger(j.invoice_id)||j.invoice_id<=0||j.estimate_id!==null||!/^JOB-[0-9]{1,15}$/.test(j.job_number)||!get('SELECT 1 FROM sales_order_identities WHERE order_uid=? AND job_id=?',orderUid,j.id))return null
 const i=get('SELECT * FROM invoices WHERE id=? AND contact_id=? AND estimate_id IS NULL',j.invoice_id,j.contact_id)
 if(!i||!/^INV-[0-9]{1,15}$/.test(i.invoice_number)||i.status==='void'||typeof i.direct_commercial!=='string'||i.direct_commercial.length>1000000||!i.created_at||get('SELECT 1 FROM jobs WHERE invoice_id=? AND id<>? LIMIT 1',i.id,j.id))return null
 let s,actual
 try{s=JSON.parse(i.direct_commercial);if(s.currency!=='RUB'||s.job_id!==j.id||s.job_number!==j.job_number) return null
  actual=directCommercial({items:s.items,tax_mode:s.tax_mode,tax_rate:s.tax_rate,basis:s.basis,currency:s.currency,digits:2,taxExempt:false,job:{job_id:j.id,job_number:j.job_number}})
 }catch{return null}
 const amount=cents(s.total)
 if(!Number.isSafeInteger(amount)||amount<=0||amount>100000000000||cents(i.amount_due)!==amount||actual.total!==s.total||actual.tax!==s.tax||actual.subtotal!==s.subtotal||actual.version!==s.version)return null
 const eligible=j.status==='active'&&['unpaid','overdue'].includes(i.status)&&i.amount_paid===0&&i.paid_at===null&&!i.payment_review&&!i.credit_base&&
 !['payments','payment_attempts','payment_collection_receipts','payment_reversals','invoice_credits'].some(t=>get('SELECT 1 FROM '+t+' WHERE invoice_id=? LIMIT 1',i.id))
 return {invoice_number:i.invoice_number,total_minor:amount,eligible,order_uid:orderUid,source_hash:digest([orderUid,j.id,j.job_number,j.contact_id,i.id,i.invoice_number,i.created_at,i.direct_commercial,i.amount_due])}
}

// One process-wide bounded network slot; per-intent reads are throttled, failed observations
// replace rather than hide a stale paid status. No external API is invoked by a plain GET.
export function registerPaykeeperRoutes(app,{store,releaseStore={policy:()=>BUILTIN_MODULE_POLICY},access,effectiveWorkspaceAccess,freshOwner,freshLegacy,freshWorker,securedMember,getTenantById,withTenant,client=createPaykeeperClient(),configuration=readPaykeeperConfig,configStore=null,verifyOwnerPassword,reauthLimit,notifyLimit,formParser}){
 const busy=new Set(),recent=new Map();let totalBusy=0
 const throttle=(key,interval)=>{const n=Date.now(),prev=recent.get(key);if(prev&&n-prev<interval)return false;if(recent.size>2000)for(const [k,v] of recent)if(n-v>60000)recent.delete(k);if(recent.size>2000)return false;recent.set(key,n);return true}
 async function network(key,fn){if(busy.has(key)||totalBusy>=4)return null;busy.add(key);totalBusy++;try{return await fn()}finally{busy.delete(key);totalBusy--}}
 const cfg=t=>configStore?configStore.current(t):configuration(t)
 const generation=c=>c?[c.source??'legacy',c.config_revision??0,c.merchant].join(':'):null
 const policyFor=(t,c)=>{const p=releaseStore.policy(t);return c?.source==='ui'&&(!p||p.activation_revision===0||p.digest==='builtin-v1')?null:p}
 const configProjection=(req)=>({...configStore.projection(req.tenant),secure:securePaykeeperConfigRequest(req),module_enabled:!!store.module(req.tenant).enabled})
 const moduleProjection=t=>{const m=store.module(t),c=cfg(t),p=policyFor(t,c);return {id:'paykeeper',version:p?.version??'—',adapter_ready:!!p,installed:!!m.installed,configured:!!c,enabled:!!m.enabled&&!!c&&!!p,requested_enabled:!!m.enabled,revision:m.revision,origin:c?.origin??null,tenant_id:t.id,tenant_slug:t.slug,unresolved_count:store.count(t),webhook_configured:!!c?.secret}}
 const catalog=t=>({modules:[moduleProjection(t)]})
 const handle=fn=>(req,res,next)=>{res.set('Cache-Control','private, no-store');Promise.resolve().then(()=>{if(Object.keys(req.query).length||req.headers.authorization||req.method==='POST'&&!req.is('application/json'))bad();return fn(req,res)}).catch(e=>{if(e.status)return res.status(e.status).json({code:e.code});console.error('PayKeeper route failed');return res.status(500).json({code:'paykeeper_failed'})})}
 const ownerGuard=req=>{if(!req.tenant||req.role!=='owner'||!securedMember(req)||!freshOwner(req))denied()}
 app.get('/api/modules',handle((req,res)=>{ownerGuard(req);return res.json(catalog(req.tenant))}))
 if(configStore&&verifyOwnerPassword&&reauthLimit){
  app.get('/api/modules/paykeeper/config',handle((req,res)=>{ownerGuard(req);return res.json(configProjection(req))}))
  app.post('/api/modules/paykeeper/config',(req,res,next)=>{res.set('Cache-Control','private, no-store');next()},reauthLimit,handle(async(req,res)=>{
   ownerGuard(req);if(!securePaykeeperConfigRequest(req))fail('paykeeper_secure_connection_required',403)
   const t=req.tenant,b=req.body
   if(!b||b.confirmed!==true||!Number.isSafeInteger(b.revision)||b.revision<0||typeof b.current_password!=='string'||!b.current_password.length||b.current_password.length>256)bad()
   const isSave=b.action==='save',isClear=b.action==='clear'
   if(!isSave&&!isClear||!strict(b,isSave?['action','revision','confirmed','current_password','credentials']:['action','revision','confirmed','current_password']))bad()
   const v=isSave?validatePaykeeperInput(b.credentials):null;if(isSave&&!v)bad()
   const check=()=>{
    ownerGuard(req);const p=configProjection(req)
    if(!p.editable)fail('paykeeper_configuration_locked',409)
    if(p.module_enabled)fail('paykeeper_disable_first',409)
    if(p.revision!==b.revision)stale()
    if(totalBusy>0)fail('paykeeper_rate_limited',429)
   }
   check()
   if(!await verifyOwnerPassword(req,b.current_password))fail('paykeeper_owner_password_wrong',403)
   check()
   if(v&&!store.merchantCompatible(t,digest([v.origin,v.user])))fail('paykeeper_merchant_history',409)
   if(!configStore.write(t,b.revision,req.member.id,isSave?b.credentials:null))stale()
   return res.json(configProjection(req))
  }))
 }
 app.post('/api/modules/paykeeper',handle(async(req,res)=>{
  ownerGuard(req);const b=req.body,t=req.tenant,m=store.module(t)
  if(!strict(b,['revision','action','confirmed'])||!Number.isSafeInteger(b.revision)||b.revision<0||b.confirmed!==true||!['install','enable','disable','uninstall','test'].includes(b.action))bad()
  if(b.revision!==m.revision)stale()
  if(b.action==='test'){
   const c=cfg(t);if(c?.source==='ui'&&!securePaykeeperConfigRequest(req))fail('paykeeper_secure_connection_required',403);if(!c||!m.installed)unavailable();if(!throttle('test:'+t.id,15000))return res.status(429).json({code:'paykeeper_rate_limited'})
   const ok=await network('test:'+t.id,async()=>{try{return await client.test(c)}catch{return false}})
   ownerGuard(req);if(generation(cfg(t))!==generation(c))stale();return res.json({...catalog(t),connection_ok:ok===true})
  }
  let installed=!!m.installed,enabled=!!m.enabled
  if(b.action==='install'){if(installed)stale();if(!releaseStore.policy(t))unavailable();installed=true;enabled=false}
  if(b.action==='enable'){
   const c=cfg(t);const p=policyFor(t,c);if(c?.source==='ui'&&!securePaykeeperConfigRequest(req))fail('paykeeper_secure_connection_required',403);if(!installed||enabled||!c||!p)unavailable()
   if(!throttle('enable:'+t.id,15000))fail('paykeeper_rate_limited',429)
   const ok=await network('enable:'+t.id,async()=>{try{return await client.test(c)}catch{return false}})
   ownerGuard(req);if(store.module(t).revision!==m.revision||generation(cfg(t))!==generation(c)||policyFor(t,cfg(t))?.digest!==p.digest||policyFor(t,cfg(t))?.activation_revision!==p.activation_revision)stale()
   if(ok!==true)fail('paykeeper_connection_failed',503);enabled=true
  }
  if(b.action==='disable'){if(!installed||!enabled)stale();enabled=false}
  if(b.action==='uninstall'){if(!installed)stale();installed=false;enabled=false}
  if(!store.change(t,m.revision,installed,enabled,req.member.id))stale();return res.json(catalog(t))
 }))
 function current(req,custom,fn){
  if(!req.tenant||!req.member||!securedMember(req))denied()
  const t=req.tenant,member=req.member.id
  if(custom){if(req.role!=='custom'||!uid(req.params.uid))denied();return access.withPaykeeperAccess(t.id,member,()=>freshWorker(req),(_a,actorUid)=>tx(()=>{
   const a=effectiveWorkspaceAccess(access,t.id,member);if(!a)denied()
   const oid=req.params.uid,id=orderForPaykeeper(access,t.id,member,a,oid);buyerForInvoiceOrder(access,t.id,member,a,id)
   return fn(id,oid,[actorUid,access.priceProposalAuthorityVersion(t.id,member)])
  }))}
  if(!['owner','manager'].includes(req.role)||!freshLegacy(req)||!/^\d{1,15}$/.test(req.params.id))denied()
  const id=Number(req.params.id);if(!Number.isSafeInteger(id)||id<=0)bad()
  return tx(()=>{const oid=get('SELECT order_uid FROM sales_order_identities WHERE job_id=?',id)?.order_uid;if(!uid(oid))fail('paykeeper_order_missing',404);return fn(id,oid,[req.role,member])})
 }
 function view(req,custom,fn){return current(req,custom,(id,oid,authority)=>{
  const t=req.tenant,m=store.module(t),c=cfg(t),r=store.intent(t,oid),source=readPaykeeperInvoice(id,oid),policy=policyFor(t,c)
  const enabled=!!m.enabled&&!!c&&!!policy,exact=!!r&&!!source&&source.source_hash===r.source_hash&&source.total_minor===r.total_minor&&c?.merchant===r.merchant_hash
  const v={enabled}
  let proof=null
  if(!r){if(!enabled)return fn(v,{t,m,c,r,source,exact});if(!source?.eligible||source.total_minor>policy.max_invoice_minor)return fn({...v,state:'invoice_unavailable'},{t,m,c,r,source,exact});proof=sign([t.id,t.slug,req.member.id,authority,source, m.revision,generation(c),policy.digest,policy.activation_revision]);return fn({...v,state:'ready',invoice_number:source.invoice_number,currency:'RUB',total_minor:source.total_minor,proof},{t,m,c,r,source,exact,proof,policy})}
  const last=store.latest(r),age=last?Date.now()-Date.parse(last.checked_at):Infinity,within=age>=0&&age<=(policy?.freshness_ms??freshness)
  const state=!exact?'unknown':!last?(busy.has(r.external_order)?'pending':'unknown'):within?last.result:'unknown'
  const refresh_available=!!(exact&&r.provider_invoice&&(enabled||req.role==='owner'))
  return fn({...v,state,history:true,has_link:!!r.provider_invoice,refresh_available,invoice_number:r.invoice_number,currency:'RUB',total_minor:r.total_minor,checked_at:last?.checked_at??null,
    ...((!source?.eligible||!enabled)&&r.provider_invoice?{link_withheld:true}:{}),
    ...(state==='awaiting_payment'&&enabled&&source?.eligible&&r.provider_invoice?{link:paymentLink(c.origin,r.provider_invoice)}:{})},{t,m,c,r,source,exact})
 })}
 async function observe(c,r,actor,expectedPayment=null){
  const latest=store.latest(r);let result
  try{result=await client.status(c,r,expectedPayment??latest?.provider_payment??null);if(latest?.provider_payment&&result.payment!==latest.provider_payment)result={state:'unknown',payment:latest.provider_payment}}
  catch{result={state:'unknown',payment:latest?.provider_payment??null}}
  store.observe(r,result,actor);return result
 }
 const route=(custom,write)=>handle(async(req,res)=>{
  if(!write)return res.json(view(req,custom,v=>v))
  const b=req.body
  if(b?.action==='create'){
   if(!strict(b,['action','proof','confirmed'])||typeof b.proof!=='string'||!(/^[a-f0-9]{64}$/.test(b.proof))||b.confirmed!==true)bad()
   const plan=view(req,custom,(v,p)=>{
    if(p.r)return {existing:true};if(v.state!=='ready'||p.proof!==b.proof)stale()
    return p
   })
   if(!plan.existing){
    const key='create:'+plan.t.id+':'+plan.source.order_uid
    if(busy.has(key))return res.json(view(req,custom,v=>v.state==='ready'?{...v,state:'pending',proof:undefined}:v))
    if(!throttle('create:'+plan.t.id,1000)||totalBusy>=4)fail('paykeeper_rate_limited',429)
    const result=await network(key,async()=>{
     // Failed authentication/token retrieval is known to be before creation: no durable
     // reservation yet, so the owner can repair credentials and retry safely.
     let token;try{token=await client.token(plan.c)}catch{fail('paykeeper_connection_failed',503)}
     const r=view(req,custom,(v,p)=>{
      if(p.r)return null;if(v.state!=='ready'||p.proof!==b.proof)stale()
      const intent={...p.source,merchant_hash:p.c.merchant,external_order:'eskiz-o-'+randomBytes(16).toString('hex'),external_client:'eskiz-c-'+randomBytes(16).toString('hex'),actor:req.member.id}
      return store.reserve(p.t,intent)?intent:null
     })
     if(!r)return true
     // From this point the remote POST may have happened even if response/DB commit fails.
     // Never retry automatically, never discard the immutable reservation.
     busy.add(r.external_order)
     try{const provider=await client.createWithToken(plan.c,r,token,plan.policy.service_name);store.assignProvider(r,provider);await observe(plan.c,{...r,provider_invoice:provider},req.member.id)}catch{store.observe(r,{state:'unknown',payment:null},req.member.id)}finally{busy.delete(r.external_order)}
     return true
    })
    if(result===null)fail('paykeeper_rate_limited',429)
   }
   return res.json(view(req,custom,v=>v))
  }
  if(b?.action==='refresh'){
   if(!strict(b,['action']))bad();const p=view(req,custom,(v,p)=>{if(!v.refresh_available)unavailable();return p})
   if(throttle(p.r.external_order,12000))await network(p.r.external_order,()=>observe(p.c,p.r,req.member.id))
   return res.json(view(req,custom,v=>v))
  }
  bad()
 })
 app.get(legacyRoute,route(false,false));app.post(legacyRoute,route(false,true));app.get(customRoute,route(true,false));app.post(customRoute,route(true,true))
 // This endpoint has no browser/session authority. The provider signature is only permission
 // to request verification. It cannot itself mark a link as paid, and nothing posts a ledger row.
 if(notifyLimit&&formParser)app.post('/paykeeper/notify',notifyLimit,formParser,async(req,res)=>{
  res.set('Cache-Control','no-store')
  // An opaque globally unique immutable external order selects the one intended
  // tenant; no request-controlled tenant id or shared global signing key.
  const order=req.body?.orderid,located=typeof order==='string'&&/^eskiz-o-[a-f0-9]{32}$/.test(order)?store.tenantByExternal(order):null
  const tenant=located?getTenantById(located.tenant_key):null,t=tenant?.slug===located?.tenant_slug&&tenant?.status==='active'?tenant:null
  const c=t?cfg(t):null,notice=verifyPaykeeperNotice(req.body,c?.secret)
  if(!c||!notice)return res.status(403).type('text').send('Forbidden')
  const r=store.byExternal(t,notice.order)
  if(!r||!r.provider_invoice||r.external_client!==notice.client||r.total_minor!==notice.amount||r.merchant_hash!==c.merchant)return res.status(409).type('text').send('Not verified')
  try{
   const exact=()=>withTenant(t.slug,()=>{const j=get('SELECT job_id FROM sales_order_identities WHERE order_uid=?',r.order_uid);return !!j&&readPaykeeperInvoice(j.job_id,r.order_uid)?.source_hash===r.source_hash})
   if(!exact())return res.status(409).type('text').send('Not verified')
   const last=store.latest(r)
   if(last?.provider_payment===notice.payment&&['paid','refunded','partial_refund'].includes(last.result)&&Date.now()-Date.parse(last.checked_at)>=0&&Date.now()-Date.parse(last.checked_at)<12000)return res.type('text').send(notice.ack)
   if(!throttle(r.external_order,12000))return res.status(503).type('text').send('Retry')
   const proof=await network(r.external_order,()=>observe(c,r,null,notice.payment))
   if(!proof||proof.payment!==notice.payment||!['paid','refunded','partial_refund'].includes(proof.state)||generation(cfg(t))!==generation(c)||!exact())return res.status(503).type('text').send('Retry')
   return res.type('text').send(notice.ack)
  }catch{return res.status(503).type('text').send('Retry')}
 })
}
