// Restricted sales projections. Never invoke legacy jobs, invoices or order workspace APIs.
import {all,get,run,tx,now,JOB_STAGE_KEYS} from './db.mjs'
import {SIZES} from '../public/js/shared/pricing.js'
const fail=(code,status=400)=>{throw Object.assign(Error(code),{code,status})}
const oid=/^[a-f0-9]{32}$/
const positive=v=>Number.isSafeInteger(v)&&v>0
const clip=(v,n=250)=>typeof v==='string'?v.replace(/[\u0000-\u001f\u007f]/g,' ').slice(0,n):null
const parse=v=>{if(typeof v!=='string'||v.length>200000)return null;try{return JSON.parse(v)}catch{return null}}
const sizeMap=v=>{
 if(!v||typeof v!=='object'||Array.isArray(v))return null
 const entries=Object.entries(v)
 if(!entries.length||entries.length>100||entries.some(([k,n])=>!/^[A-Z0-9][A-Z0-9._-]{0,39}$/.test(k)||!positive(n)||n>100000))return null
 return Object.fromEntries(entries)
}
const quantity=s=>s?Object.values(s).reduce((a,b)=>a+b,0):null
const baseFrom=` FROM sales_order_identities oi JOIN jobs j ON j.id=oi.job_id AND j.job_number=oi.job_number
 LEFT JOIN sales_order_responsibility r ON r.order_uid=oi.order_uid
 LEFT JOIN department_registry d ON d.code=r.department_code`
const canonicalNumberSQL="substr(j.job_number,1,4)='JOB-' AND length(j.job_number) BETWEEN 5 AND 19 AND substr(j.job_number,5) NOT GLOB '*[^0-9]*' AND instr(j.job_number,char(0))=0"
const fields=`SELECT oi.order_uid,substr(j.job_number,1,100) job_number,CASE WHEN ${canonicalNumberSQL} THEN j.job_number END canonical_job_number,substr(j.title,1,250) title,substr(j.status,1,80) status,substr(j.stage,1,80) stage,substr(j.due_date,1,32) due_date,
 CASE WHEN length(j.sizes)<=200000 THEN j.sizes END sizes,
 r.revision,r.member_id,r.member_uid,r.department_code,d.archived department_archived`
const listPage=query=>{
 if(Object.keys(query).some(k=>!['page','q'].includes(k))||query.page!==undefined&&(typeof query.page!=='string'||!/^[1-9][0-9]{0,3}$/.test(query.page))||query.q!==undefined&&(typeof query.q!=='string'||query.q.length>120||/[\u0000-\u001f\u007f]/.test(query.q)))fail('custom_page_invalid')
 return Number(query.page||1)
}
// The restricted search must not become an oracle for customer-derived order titles.

const searched=(f,q,owner=false)=>{const query=q?.trim();if(!query)return f
 return owner?{where:f.where+' AND (instr(lower(j.job_number),lower(?))>0 OR instr(lower(j.title),lower(?))>0)',args:[...f.args,query,query]}:
 {where:f.where+' AND ('+canonicalNumberSQL+') AND instr(lower(j.job_number),lower(?))>0',args:[...f.args,query]}}

const pageResult=(rows,page,total)=>({rows,page,pages:Math.max(1,Math.ceil(total/25)),total})
const ownerOrderRow=r=>({order_uid:r.order_uid,job_number:clip(r.job_number,100),title:clip(r.title),status:clip(r.status,80),stage:clip(r.stage,80),due_date:clip(r.due_date,32),quantity:quantity(sizeMap(parse(r.sizes)))})
const canonicalNumber=v=>typeof v==='string'&&/^JOB-[0-9]{1,15}$/.test(v)?v:null
const safeDate=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)?v:null
const orderRow=r=>{const number=canonicalNumber(r.canonical_job_number);return {order_uid:r.order_uid,job_number:number,title:number?'Заказ № '+number:'Заказ',status:['active','complete'].includes(r.status)?r.status:null,stage:JOB_STAGE_KEYS.includes(r.stage)?r.stage:null,due_date:safeDate(r.due_date),quantity:quantity(sizeMap(parse(r.sizes)))}}
const standardSizes=s=>Object.fromEntries(Object.entries(s||{}).filter(([k])=>SIZES.includes(k)))

function scope(access,tenant,member,a,grant){
 const codes=JSON.stringify(a.access_department_codes)
 switch(grant.scope){
  case 'all':return {where:' WHERE 1=1',args:[]}
  case 'own':{
   const uid=access.accountIdentity(tenant,member)
   if(!uid)fail('custom_access_forbidden',403)
   return {where:' WHERE r.member_id=? AND r.member_uid=? AND (r.department_code IS NULL OR (d.archived=0 AND r.department_code IN (SELECT value FROM json_each(?))))',args:[member,uid,codes]}
  }
  case 'department':return {where:' WHERE d.archived=0 AND r.department_code IN (SELECT value FROM json_each(?))',args:[codes]}
  default:fail('custom_access_forbidden',403)
 }
}
function targetActive(access,tenant,id,uid,department){
 if(!positive(id)||typeof uid!=='string')return false
 const a=access.effective(tenant,id)
 return !!a && access.accountIdentity(tenant,id)===uid && a.capabilities.some(g=>g.id==='sales.orders.read')
    && (!department || a.department_codes.includes(department))
}
function responsibility(access,tenant,r){
 const department_active=r.department_code? r.department_archived===0 : null
 return {revision:r.revision??0,member_id:r.member_id??null,department_code:r.department_code??null,
  member_active:r.member_id?targetActive(access,tenant,r.member_id,r.member_uid,r.department_code)&&department_active!==false:null,department_active}
}
function rowFor(uid,filter,detail=false){
 if(!oid.test(uid))fail('custom_order_missing',404)
 const r=get(fields+(detail?',CASE WHEN length(j.line_sizes)<=200000 THEN j.line_sizes END line_sizes,substr(j.garment,1,250) garment':'')+baseFrom+filter.where+' AND oi.order_uid=?',...filter.args,uid)
 if(!r)fail('custom_order_missing',404)
 return r
}
// Internal exact binding, after both current order read and edit predicates match.
function orderForScopedOperation(access,tenant,member,a,uid,operation){
 const grants=['sales.orders.read',...[operation].flat()].map(id=>a.capabilities.find(g=>g.id===id))
 if(grants.some(g=>!g))fail('custom_access_forbidden',403)
 const filters=grants.map(g=>scope(access,tenant,member,a,g))
 const filter={where:' WHERE '+filters.map(f=>'('+f.where.slice(7)+')').join(' AND '),args:filters.flatMap(f=>f.args)}
 rowFor(uid,filter)
 return get('SELECT job_id FROM sales_order_identities WHERE order_uid=?',uid).job_id
}
export const orderForPaykeeper=(access,tenant,member,a,uid)=>orderForScopedOperation(access,tenant,member,a,uid,'finance.paykeeper.links')
export const orderForInvoicePrint=(access,tenant,member,a,uid)=>orderForScopedOperation(access,tenant,member,a,uid,'finance.invoices.print')
export const orderForInvoiceIssue=(access,tenant,member,a,uid)=>orderForScopedOperation(access,tenant,member,a,uid,'finance.invoices.issue')
export const orderForPrimaryDocumentIssue=(access,tenant,member,a,uid)=>orderForScopedOperation(access,tenant,member,a,uid,'finance.primary_documents.issue')
export const orderForPrimaryDocument=(access,tenant,member,a,uid)=>orderForScopedOperation(access,tenant,member,a,uid,'finance.primary_documents.prepare')
export const orderForInvoicePriceProposal=(access,tenant,member,a,uid)=>orderForScopedOperation(access,tenant,member,a,uid,'finance.invoice_proposals.prepare')
export const orderForDraftEdit=(access,tenant,member,a,uid)=>orderForScopedOperation(access,tenant,member,a,uid,'sales.orders.edit')
export const orderForSpecRead=(access,tenant,member,a,uid)=>orderForScopedOperation(access,tenant,member,a,uid,'sales.specifications.read')
export const orderForSpecPreview=(access,tenant,member,a,uid)=>orderForScopedOperation(access,tenant,member,a,uid,['sales.specifications.read','sales.specifications.preview'])
function positions(r){
 const raw=parse(r.line_sizes)
 if(!Array.isArray(raw))return {positions:[],truncated:true}
 if(raw.length){
   const rows=[];let incomplete=raw.length>50
   for(const [index,p] of raw.slice(0,50).entries()){
    if(!p||typeof p!=='object'||Array.isArray(p)){incomplete=true;continue}
    const sizes=sizeMap(p.sizes)
    const visible=standardSizes(sizes)
    if(!sizes||Object.keys(visible).length!==Object.keys(sizes).length)incomplete=true
    rows.push({description:'Позиция '+(index+1),sizes:visible,qty:quantity(sizes)})
   }
   return {positions:rows,truncated:incomplete}
 }
 const sizes=sizeMap(parse(r.sizes))
 const visible=standardSizes(sizes)
 return {positions:sizes?[{description:'Позиция 1',sizes:visible,qty:quantity(sizes)}]:[],truncated:!!sizes&&Object.keys(visible).length!==Object.keys(sizes).length}
}
// Internal only, called by the authorized creator inside the canonical new-order
// transaction. Never used on replay, old orders or an existing responsibility.
export function assignCreatedSalesOrder(job,actor){
 const identity=get('SELECT order_uid FROM sales_order_identities WHERE job_id=? AND job_number=?',job.id,job.job_number)
 if(!identity||!positive(actor.id)||typeof actor.uid!=='string'||actor.uid.length!==36)fail('custom_order_create_integrity',409)
 run('INSERT INTO sales_order_responsibility(order_uid,revision,member_id,member_uid,department_code,actor_id,actor_name,changed_at) VALUES(?,1,?,?,NULL,?,?,?)',identity.order_uid,actor.id,actor.uid,actor.id,clip(actor.name)||'',now())
 return identity.order_uid
}
export function projectCreatedSalesOrder(access,tenant,member,a,uid,jobId){
 const grant=a.capabilities.find(c=>c.id==='sales.orders.read'&&['own','all'].includes(c.scope))
 if(!grant)fail('custom_access_forbidden',403)
 const active=all('SELECT code FROM department_registry WHERE archived=0').filter(d=>a.department_codes.includes(d.code)).map(d=>d.code)
 const filter=scope(access,tenant,member,{...a,access_department_codes:active},grant)
 if(!get('SELECT job_id FROM sales_order_identities WHERE order_uid=? AND job_id=?',uid,jobId))fail('custom_order_missing',404)
 return orderRow(rowFor(uid,filter))
}
export function registerCustomSalesOrderRoutes(app,{access,owner,desk,freshOwner}){
 // All list/count/detail queries share one exact SQL predicate. No broad list followed by JS filtering.
 app.get('/api/custom-workspace/orders',desk('sales.orders.read',(req,a,grant)=>{
  const page=listPage(req.query),filter=searched(scope(access,req.tenant.id,req.member.id,a,grant),req.query.q)
  return pageResult(all(fields+baseFrom+filter.where+' ORDER BY j.id DESC LIMIT 25 OFFSET ?',...filter.args,25*(page-1)).map(orderRow),page,get('SELECT count(*) n'+baseFrom+filter.where,...filter.args).n)
 }))
 app.get('/api/custom-workspace/orders/:uid',desk('sales.orders.read',(req,a,grant)=>{
  if(Object.keys(req.query).length)fail('custom_page_invalid')
  const r=rowFor(req.params.uid,scope(access,req.tenant.id,req.member.id,a,grant),true)
  return {order:orderRow(r),...positions(r)}
 }))
 const unrestricted={where:' WHERE 1=1',args:[]}
 app.get('/api/custom-access/orders',owner((req,res)=>{
  const page=listPage(req.query),tenant=req.tenant.id,filter=searched(unrestricted,req.query.q,true)
  res.json(pageResult(all(fields+baseFrom+filter.where+' ORDER BY j.id DESC LIMIT 25 OFFSET ?',...filter.args,25*(page-1)).map(r=>({...ownerOrderRow(r),responsibility:responsibility(access,tenant,r)})),page,get('SELECT count(*) n'+baseFrom+filter.where,...filter.args).n))
 }))
 app.get('/api/custom-access/orders/resolve',owner((req,res)=>{
  const q=req.query
  if(Object.keys(q).length!==2||typeof q.job_id!=='string'||!/^[1-9][0-9]{0,15}$/.test(q.job_id)||!positive(Number(q.job_id))||typeof q.job_number!=='string'||!q.job_number||q.job_number.length>100)fail('custom_order_assignment_invalid')
  const r=get(fields+baseFrom+' WHERE j.id=? AND j.job_number=?',Number(q.job_id),q.job_number)
  if(!r)fail('custom_order_missing',404)
  res.json({...ownerOrderRow(r),responsibility:responsibility(access,req.tenant.id,r)})
 }))
 app.get('/api/custom-access/orders/:uid/responsibility',owner((req,res)=>{
  if(Object.keys(req.query).length)fail('custom_page_invalid')
  const r=rowFor(req.params.uid,unrestricted)
  const history=all('SELECT revision,member_id,department_code,actor_id,actor_name,changed_at FROM sales_order_responsibility_events WHERE order_uid=? ORDER BY revision DESC LIMIT 51',r.order_uid)
  res.json({order_uid:r.order_uid,order:ownerOrderRow(r),responsibility:responsibility(access,req.tenant.id,r),history:history.slice(0,50),truncated:history.length>50})
 }))
 app.patch('/api/custom-access/orders/:uid/responsibility',owner((req,res)=>{
  const b=req.body
  if(Object.keys(req.query).length||!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).length!==3||
    !['revision','member_id','department_code'].every(k=>Object.hasOwn(b,k))||!Number.isSafeInteger(b.revision)||b.revision<0||
    b.member_id!==null&&!positive(b.member_id)||b.department_code!==null&&(typeof b.department_code!=='string'||!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/.test(b.department_code)))fail('custom_order_assignment_invalid')
  const tenant=req.tenant.id
  const result=access.withSalesOwnerAccess(tenant,req.member.id,()=>freshOwner(req),()=>tx(()=>{
   const r=rowFor(req.params.uid,unrestricted)
   if((r.revision??0)!==b.revision)fail('custom_order_assignment_stale',409)
   if(b.department_code!==null&&!get('SELECT code FROM department_registry WHERE code=? AND archived=0',b.department_code))fail('custom_order_department_missing',409)
   let memberUid=null
   if(b.member_id!==null){
    memberUid=access.accountIdentity(tenant,b.member_id)
    if(!targetActive(access,tenant,b.member_id,memberUid,b.department_code))fail('custom_order_member_missing',409)
   }
   if((r.member_uid??null)===memberUid&&(r.department_code??null)===b.department_code)return {order_uid:r.order_uid,responsibility:responsibility(access,tenant,r)}
   const values=[b.member_id,memberUid,b.department_code,req.member.id,clip(req.member.name,250)||'',now()]
   if(r.revision==null)run('INSERT INTO sales_order_responsibility(order_uid,revision,member_id,member_uid,department_code,actor_id,actor_name,changed_at) VALUES(?,1,?,?,?,?,?,?)',r.order_uid,...values)
   else if(run('UPDATE sales_order_responsibility SET revision=revision+1,member_id=?,member_uid=?,department_code=?,actor_id=?,actor_name=?,changed_at=? WHERE order_uid=? AND revision=?',...values,r.order_uid,b.revision).changes!==1)fail('custom_order_assignment_stale',409)
   return {order_uid:r.order_uid,responsibility:responsibility(access,tenant,rowFor(r.order_uid,unrestricted))}
  }))
  res.json(result)
 }))
}
