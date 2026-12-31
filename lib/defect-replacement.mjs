import {randomUUID,createHash} from 'node:crypto'
import {all,get,run,tx,now} from './db.mjs'
import {label as authorizeReport,readWarehouseDefect} from './quarantine.mjs'
import {createDemand,getOpenDemand} from './production-demand.mjs'
import {demandReserved} from './picking-balances.mjs'
import {replacementAllocated} from './replacement-balances.mjs'
import {materialDemandLink} from './spec-material-source.mjs'
const MAX_LINKS=100
const fail=(msg,code='replacement_invalid',status=400)=>{throw Object.assign(Error(msg),{code,status})}
const conflict=(msg,code='replacement_conflict')=>fail(msg,code,409)
const manager=ctx=>{if(!ctx.manager||!ctx.actor?.active||!Number.isSafeInteger(ctx.actor.id)||ctx.actor.id<1)fail('Manager access is required.','replacement_forbidden',403)}
const requestId=v=>{if(typeof v!=='string'||!/^[A-Za-z0-9._:-]{8,128}$/.test(v))fail('Invalid replacement request ID.');return v}
const reason=v=>{if(typeof v!=='string'||/[\u0000-\u001f\u007f]/.test(v)||!v.trim()||v.trim().length>500)fail('A replacement reason is required.');return v.trim()}
const qty=v=>{if(!Number.isSafeInteger(v)||v<1||v>1e12)fail('Invalid replacement quantity.');return v}
const loadReport=uid=>get(`SELECT q.*,d.uid original_demand_uid,d.kind demand_kind,d.job_id,d.quantity_minor original_requested_minor,
 ac.source_uid accepted_unit_uid,ac.quantity_minor accepted_minor,h.demand_id unit_demand_id,h.variant_id unit_variant_id,h.warehouse_id unit_warehouse_id
 FROM quarantine_current q LEFT JOIN production_demands d ON d.id=q.demand_id
 LEFT JOIN quarantine_commands ac ON ac.report_id=q.id AND ac.kind='accept' AND ac.source_kind='handling'
 LEFT JOIN handling_units h ON h.id=ac.source_uid WHERE q.uid=?`,uid)
const reportRow=(uid,ctx)=>{authorizeReport(uid,ctx);return loadReport(uid)}
const warehouseReportRow=uid=>{readWarehouseDefect(uid,false);return loadReport(uid)}
const linkedSelect=`SELECT r.id,d.uid,'PD-'||printf('%06d',d.id) number,d.job_id,d.job_number,r.quantity_minor,d.source,r.created_at,r.actor,r.reason,
 CASE WHEN EXISTS(SELECT 1 FROM production_demand_events e WHERE e.demand_id=d.id AND e.action='cancelled') THEN 'cancelled'
 WHEN d.job_id IS NULL THEN 'detached'
 WHEN j.status!='active' OR EXISTS(SELECT 1 FROM replacement_inactive_children x WHERE x.demand_id=d.id) THEN 'inactive'
 ELSE 'open' END status FROM quarantine_replacements r JOIN production_demands d ON d.id=r.replacement_demand_id LEFT JOIN jobs j ON j.id=d.job_id`
function summary(r,full){
 const rows=all(linkedSelect+' WHERE r.report_id=? ORDER BY r.id LIMIT ?',r.id,MAX_LINKS+1)
 if(rows.length>MAX_LINKS)conflict('Replacement history exceeds supported limit.','replacement_record_limit')
 const replaced_minor=rows.reduce((s,x)=>s+x.quantity_minor,0),accepted=['quarantine','repair','closed'].includes(r.status)
 const exact=accepted&&r.source_kind==='handling'&&r.accepted_unit_uid&&r.unit_demand_id===r.demand_id&&r.unit_variant_id===r.variant_id&&r.unit_warehouse_id===r.warehouse_id&&r.demand_kind==='job'
 const confirmed_minor=exact?r.accepted_minor:0,remaining_minor=Math.max(0,confirmed_minor-replaced_minor)
 const result={job_id:r.job_id??null,original_demand_uid:r.original_demand_uid??null,confirmed_minor,replaced_minor,remaining_minor,rows,can_manage:!!full}
 if(!full)return {...result,rows:rows.map(({uid,number,job_id,quantity_minor,source,status,created_at})=>({uid,number,job_id,quantity_minor,source,status,created_at})),eligible:false,reason_code:'replacement_manager_only',available_minor:null}
 const original_linked_minor=r.demand_id?replacementAllocated(r.demand_id):0
 const original_reserved_minor=r.demand_id?demandReserved(r.demand_id):0
 const original_in_handling_minor=r.demand_id?get('SELECT coalesce(sum(quantity_minor),0) n FROM handling_current WHERE demand_id=?',r.demand_id).n:0
 const original_requested_minor=r.original_requested_minor??null
 let reason_code=null
 if(!accepted)reason_code='quarantine_not_accepted'
 else if(!exact)reason_code='replacement_source'
 else if(get('SELECT 1 FROM quarantine_replacements WHERE replacement_demand_id=?',r.demand_id))reason_code='replacement_chain'
 else{
  try{getOpenDemand(r.original_demand_uid)}catch(e){if(!e.status)throw e;reason_code='replacement_original_inactive'}
 }
 if(!reason_code&&remaining_minor===0)reason_code='replacement_limit'
 if(!reason_code&&rows.length>=MAX_LINKS)reason_code='replacement_record_limit'
 const headroom=Math.max(0,(original_requested_minor??0)-original_linked_minor-original_reserved_minor-original_in_handling_minor)
 if(!reason_code&&headroom===0)reason_code='replacement_headroom'
 const available_minor=reason_code?0:Math.min(remaining_minor,headroom)
 return {...result,original_requested_minor,original_linked_minor,original_reserved_minor,original_in_handling_minor,eligible:available_minor>0,reason_code,available_minor}
}
export function readReplacements(uid,ctx){return summary(reportRow(uid,ctx),!!ctx.manager)}
export function createReplacement(uid,input,ctx){manager(ctx);return createReplacementInternal(uid,input,ctx,reportRow,null)}
// Separate trusted entry after current tenant-scoped replacement capability is
// checked. Never map this custom employee to legacy manager.
export function requestWarehouseReplacement(uid,input,ctx,review){
 if(!ctx.actor?.active||!Number.isSafeInteger(ctx.actor.id)||ctx.actor.id<1||!review)fail('Active replacement requester required.','replacement_forbidden',403)
 return createReplacementInternal(uid,input,ctx,warehouseReportRow,review)
}
function createReplacementInternal(uid,input,ctx,authorizedReport,review){
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['request_id','quantity_minor','source','reason'].includes(k)))fail('Unsupported replacement fields.')
 const a=ctx.actor,key=requestId(input.request_id),quantity_minor=qty(input.quantity_minor),source=input.source,why=reason(input.reason)
 if(!['from_stock','manufactured','purchased'].includes(source))fail('Choose a replacement supply source.')
 const fingerprint=createHash('sha256').update(JSON.stringify({actor:a.id,uid,quantity_minor,source,why})).digest('hex')
 return tx(()=>{
  const r=authorizedReport(uid,ctx)
  const prior=get('SELECT id,report_id,fingerprint FROM quarantine_replacements WHERE request_id=?',key)
  if(prior){
   if(prior.report_id!==r.id||prior.fingerprint!==fingerprint)conflict('Replacement request ID used with different data.','replacement_request_conflict')
   return {replacement:get(linkedSelect+' WHERE r.id=?',prior.id),summary:summary(r,true),replayed:true}
  }
  const s=summary(r,true)
  if(review){
   const current=warehouseReview(r,s)
   if(current.basis!==review.basis||current.report_revision!==review.report_revision||current.original_demand_uid!==review.original_demand_uid)conflict('Replacement review changed.','custom_replacement_stale')
   if(!current.eligible)conflict('No eligible isolated defect quantity.',(current.reason_code||'replacement_limit'))
   if(quantity_minor>current.available_minor)conflict('Replacement exceeds currently isolated and unallocated defect quantity.','replacement_quantity')
  }
  if(!s.eligible)conflict('This defect cannot receive a linked replacement. Recheck the confirmed source and original demand.',s.reason_code||'replacement_limit')
  if(quantity_minor>s.available_minor)conflict('Replacement quantity exceeds the confirmed unreplaced quantity or remaining original demand.','replacement_quantity')
  const original=getOpenDemand(r.original_demand_uid)
  // The existing demand service snapshots the same SKU, exact job and unit and records an
  // ordinary created event. The new demand is NOT a new approved specification or a work release.
  const created=createDemand('job',String(original.job_id),{request_id:'defect-replacement:'+randomUUID(),variant_id:original.variant_id,quantity_minor,source,
   purpose:'Replacement DEF-'+String(r.id).padStart(6,'0')+': '+why.slice(0,440)},a).demand
  const id=Number(run('INSERT INTO quarantine_replacements(report_id,original_demand_id,replacement_demand_id,quantity_minor,request_id,fingerprint,actor_id,actor,reason,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
   r.id,original.id,created.id,quantity_minor,key,fingerprint,a.id,a.name,why,now()).lastInsertRowid)
  return {replacement:get(linkedSelect+' WHERE r.id=?',id),summary:summary(r,true),replayed:false}
 })
}

// Review digest covers the exact current canonical source and its immutable
// evidence counters. Changes by the previous/legacy runtime invalidate it even
// when the net reservation or handling quantity happens to return to its old value.
function warehouseReview(r,s){
 const d=r.demand_id?get(`SELECT d.uid,d.kind,d.job_id,d.job_number,d.variant_id,d.sku,d.item_name,d.unit,d.precision,d.source,d.quantity_minor,
 j.status job_status,j.updated_at job_updated_at,v.archived variant_archived,i.archived item_archived
 FROM production_demands d LEFT JOIN jobs j ON j.id=d.job_id JOIN inventory_variants v ON v.id=d.variant_id JOIN inventory_items i ON i.id=v.item_id WHERE d.id=?`,r.demand_id):null
 const p=d?get(`SELECT
 (SELECT max(id) FROM production_demand_events WHERE demand_id=?) demand_event,
 (SELECT max(id) FROM quarantine_replacements WHERE original_demand_id=?) replacement_event,
 (SELECT max(c.id) FROM picking_commands c JOIN picking_tasks t ON t.uid=c.task_uid WHERE t.demand_id=?) picking_event,
 (SELECT max(h.command_id) FROM handling_events h JOIN handling_units u ON u.id=h.unit_id WHERE u.demand_id=?) handling_event,
 (SELECT max(e.id) FROM spec_revision_events e JOIN spec_revision_scopes sc ON sc.id=e.scope_id WHERE sc.job_id=?) spec_event`,r.demand_id,r.demand_id,r.demand_id,r.demand_id,d.job_id):null
 const l=d?materialDemandLink(r.demand_id):null
 const metadata=readWarehouseDefect(r.uid,false).report
 const isolated_remaining_minor=Math.max(0,r.quarantined_minor-s.replaced_minor)
 const available_minor=Math.min(s.available_minor,isolated_remaining_minor)
 const reason_code=s.reason_code||(!available_minor?'custom_replacement_not_isolated':null)
 const projected={report_uid:r.uid,report_revision:r.revision,original_demand_uid:s.original_demand_uid,job_number:d&&/^JOB-[0-9]{1,15}$/.test(d.job_number||'')?d.job_number:null,
  sku:d?.sku??metadata.sku,item_name:d?.item_name??metadata.item_name,unit:d?.unit??metadata.unit,precision:d?.precision??metadata.precision,
  confirmed_minor:s.confirmed_minor,quarantined_minor:r.quarantined_minor,replaced_minor:s.replaced_minor,remaining_minor:s.remaining_minor,
  isolated_remaining_minor,available_minor,eligible:available_minor>0,reason_code,
  rows:s.rows.map(({uid,number,quantity_minor,source,status,created_at})=>({uid,number,quantity_minor,source,status,created_at}))}
 const basis=createHash('sha256').update(JSON.stringify(['custom-replacement-review-v1',projected,d,p,l,s.original_requested_minor,s.original_linked_minor,s.original_reserved_minor,s.original_in_handling_minor])).digest('hex')
 return {...projected,basis}
}
export function readWarehouseReplacement(uid){const r=warehouseReportRow(uid);return warehouseReview(r,summary(r,true))}
export function projectWarehouseReplacement(row){
 const {uid,number,quantity_minor,source,status,created_at}=row
 return {uid,number,quantity_minor,source,status,created_at}
}
