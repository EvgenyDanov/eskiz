import { createHash, randomUUID } from 'node:crypto'
import { all,get,run,tx,now } from './db.mjs'
import { pageOptions } from './paging.mjs'
import { materialDemandLink,materialDemandSourceOpen } from './spec-material-source.mjs'
import { replacementAllocated,replacementSourceInactive } from './replacement-balances.mjs'
import { MAX_QUANTITY } from './inventory.mjs'

const fail=(message,code='demand_invalid',status=400)=>{throw Object.assign(Error(message),{code,status})}
const integer=n=>{if(!Number.isSafeInteger(n)||n<1)fail('Invalid demand identifier.');return n}
const jobId=n=>{if(typeof n!=='string'||! /^(?:[1-9]\d*)$/.test(n))fail('Invalid job identifier.');return integer(Number(n))}
const uid=v=>{if(typeof v!=='string'||! /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v))fail('Invalid demand identifier.');return v}
const body=(b,allowed)=>{if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).some(k=>!allowed.includes(k)))fail('Invalid demand request.');return b}
const text=(v,max,label)=>{if(typeof v!=='string'||/[\u0000-\u001f\u007f]/.test(v))fail(label+' must be text.');const s=v.normalize('NFKC').trim();if(!s||s.length>max)fail(label+' is required and must be at most '+max+' characters.');return s}
const requestId=v=>{if(typeof v!=='string'||! /^[A-Za-z0-9._:-]{8,128}$/.test(v))fail('Invalid demand request ID.');return v}
const fingerprint=(actor,input)=>createHash('sha256').update(JSON.stringify({actor:actor.id??null,input})).digest('hex')
const missing=()=>fail('Production demand not found.','demand_not_found',404)
const job=(raw,active=false)=>{const j=get('SELECT id,job_number,status FROM jobs WHERE id=?',jobId(raw));if(!j)fail('Job not found.','demand_job_not_found',404);if(active&&(j.status!=='active'||!j.job_number))fail('Only active jobs with a number accept new demands.','demand_job_inactive',409);return j}
const select=`SELECT d.*,c.created_at cancelled_at,c.reason cancelled_reason,c.actor cancelled_by,e.actor created_by
 FROM production_demands d JOIN production_demand_events e ON e.demand_id=d.id AND e.action='created'
 LEFT JOIN production_demand_events c ON c.demand_id=d.id AND c.action='cancelled'`
const present=r=>{
  const link=get('SELECT q.uid report_uid,d.uid original_demand_uid FROM quarantine_replacements l JOIN quarantine_reports q ON q.id=l.report_id JOIN production_demands d ON d.id=l.original_demand_id WHERE l.replacement_demand_id=?',r.id)
  const replacement_linked_minor=replacementAllocated(r.id),specLink=materialDemandLink(r.id),spec_material_source_open=materialDemandSourceOpen(r.id)
  return {...r,spec_material_revision_id:specLink?.spec_revision_id??null,spec_material_position_index:specLink?.position_index??null,spec_material_source_open,replacement_linked_minor,effective_quantity_minor:r.quantity_minor-replacement_linked_minor,replacement_report_uid:link?.report_uid??null,replacement_original_demand_uid:link?.original_demand_uid??null,replacement_source_open:link?!replacementSourceInactive(r.id):null,number:'PD-'+String(r.id).padStart(6,'0'),status:r.cancelled_at?'cancelled':r.kind==='job'&&!r.job_id?'detached':'open',revision:r.cancelled_at?2:1,detached:r.kind==='job'&&!r.job_id}}
const row=x=>{const r=get(select+' WHERE d.uid=?',uid(x));if(!r)missing();return present(r)}
function context(kind,raw){
  if(kind==='job')return {job:job(raw),where:'d.kind=\'job\' AND d.job_id=?',params:[jobId(raw)]}
  if(kind==='stock')return {job:null,where:"d.kind='stock_replenishment'",params:[]}
  if(kind==='detached')return {job:null,where:"d.kind='job' AND d.job_id IS NULL",params:[]}
  fail('Invalid demand scope.')
}
export function listDemands(kind,raw,q,manager) {
  const scope=context(kind,raw),{page,pageSize}=pageOptions({page:q.page??1,pageSize:q.page_size??25})
  const total=get('SELECT COUNT(*) n FROM production_demands d WHERE '+scope.where,...scope.params).n
  return {rows:all(select+' WHERE '+scope.where+' ORDER BY d.id DESC LIMIT ? OFFSET ?',...scope.params,pageSize,(page-1)*pageSize).map(present),
    total,page,page_size:pageSize,pages:Math.max(1,Math.ceil(total/pageSize)),can_manage:manager,job:scope.job,scope:kind}
}
function replay(request_id,hash){
  const prior=get('SELECT d.uid,e.fingerprint FROM production_demand_events e JOIN production_demands d ON d.id=e.demand_id WHERE request_id=?',request_id)
  if(!prior)return null
  if(prior.fingerprint!==hash)fail('This request ID was already used with different data.','demand_request_conflict',409)
  return {demand:row(prior.uid),replayed:true}
}
function event(id,action,request_id,hash,actor,reason,at=now()){
  run('INSERT INTO production_demand_events(demand_id,action,request_id,fingerprint,actor_id,actor,reason,created_at) VALUES(?,?,?,?,?,?,?,?)',
    id,action,request_id,hash,actor.id??null,String(actor.name||'Shop operator').slice(0,160),reason,at)
}
export function createDemand(kind,raw,input,actor) {
  if(!['job','stock'].includes(kind))fail('Invalid demand scope.')
  const b=body(input,['request_id','variant_id','quantity_minor','source','purpose']),request_id=requestId(b.request_id),
    variant_id=integer(b.variant_id),quantity_minor=b.quantity_minor,source=b.source,purpose=text(b.purpose,500,'Purpose')
  if(!Number.isSafeInteger(quantity_minor)||quantity_minor<1||quantity_minor>MAX_QUANTITY)fail('Enter a valid integer minor-unit quantity.','demand_quantity')
  if(!['from_stock','manufactured','purchased'].includes(source)||(kind==='stock'&&source==='from_stock'))fail('Invalid demand supply source.')
  const job_id=kind==='job'?jobId(raw):null
  const hash=fingerprint(actor,{action:'create',kind,job_id,variant_id,quantity_minor,source,purpose})
  return tx(()=>{
    const prior=replay(request_id,hash);if(prior){
      if(kind==='job'&&prior.demand.job_id!==job_id)fail('The prior job is no longer linked.','demand_stale',409)
      return prior
    }
    const j=kind==='job'?job(raw,true):null
    const v=get('SELECT v.id,v.sku,v.archived variant_archived,i.name,i.unit,i.precision,i.archived item_archived FROM inventory_variants v JOIN inventory_items i ON i.id=v.item_id WHERE v.id=?',variant_id)
    if(!v)fail('Inventory variant not found.','demand_variant_not_found',404)
    if(v.variant_archived||v.item_archived)fail('Archived inventory records cannot be used.','demand_variant_archived',409)
    const key=randomUUID(),at=now()
    const id=Number(run(`INSERT INTO production_demands(uid,kind,job_id,original_job_id,job_number,variant_id,sku,item_name,unit,precision,quantity_minor,source,purpose,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      key,kind==='job'?'job':'stock_replenishment',j?.id??null,j?.id??null,j?.job_number??null,variant_id,v.sku,v.name,v.unit,v.precision,quantity_minor,source,purpose,at).lastInsertRowid)
    event(id,'created',request_id,hash,actor,purpose,at)
    return {demand:row(key),replayed:false}
  })
}
export function cancelDemand(key,input,actor) {
  uid(key)
  const b=body(input,['request_id','revision','reason']),request_id=requestId(b.request_id),reason=text(b.reason,500,'Reason')
  if(b.revision!==1)fail('Review the current demand before cancellation.','demand_stale',409)
  const hash=fingerprint(actor,{action:'cancel',key,revision:b.revision,reason})
  return tx(()=>{
    const prior=replay(request_id,hash);if(prior)return prior
    const current=row(key)
    if(current.status==='cancelled')fail('This demand is already cancelled.','demand_stale',409)
    event(current.id,'cancelled',request_id,hash,actor,reason)
    return {demand:row(key),replayed:false}
  })
}

// Server-internal planner input. A demand is neither an approved specification nor an executable
// route. Call only under the current tenant after the caller's manager-role authorization.
export function getOpenDemand(key) {
  const d=row(key)
  if(d.spec_material_source_open===false)fail('The approved material-demand specification changed. Review the source before continuing.','demand_spec_material_inactive',409)
  if(replacementSourceInactive(d.id))fail('The original demand for this replacement is inactive.','demand_replacement_source_inactive',409)
  if(d.status!=='open')fail('Only an open demand can be planned.','demand_stale',409)
  if(d.kind==='job')job(String(d.job_id),true)
  const v=get('SELECT v.parameters,v.archived variant_archived,i.archived item_archived FROM inventory_variants v JOIN inventory_items i ON i.id=v.item_id WHERE v.id=?',d.variant_id)
  if(!v||v.variant_archived||v.item_archived)fail('Archived inventory records cannot be used.','demand_variant_archived',409)
  return {...d,variant_parameters:JSON.parse(v.parameters)}
}
