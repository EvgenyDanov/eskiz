import {all,get,getDb,inTransaction,todayIso,utcStartOfLocalDay,shopTimezoneSetting} from './db.mjs'
import {addDaysIso,effectiveTimezone} from './shop-time.mjs'
import {WAREHOUSE_CSV_LIMITS} from './warehouse-csv.mjs'
import {pageOptions} from './paging.mjs'
const fail=(code,status=400)=>{throw Object.assign(Error(code),{code,status})}
const date=v=>typeof v==='string'&&/^(20\d\d|2100)-\d\d-\d\d$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v
const uid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/
const MAX_ROWS=50000,MAX_DAYS=62
const snapshot=fn=>{const db=getDb();if(inTransaction(db))return fn();db.exec('BEGIN DEFERRED');try{const result=fn();db.exec('COMMIT');return result}catch(e){try{db.exec('ROLLBACK')}catch{}throw e}}
const condition={all:'1',unresolved:"o.outcome='unresolved'",corrected:"o.outcome='reconciled'",matched:"o.outcome='recorded'",zero:'o.observed_minor=0',unknown:'o.warehouse_revision IS NULL',revised:'o.revised=1'}
const coverageFilter={all:'1',observed:'c.observations>0',unobserved:'c.observations=0'}
const periodWhere='warehouse_id=? AND created_at>=? AND created_at<?'
const coverageCte=`WITH counted AS (SELECT location_uid,count(*) observations,max(created_at) last_observed FROM storage_count_observations WHERE ${periodWhere} GROUP BY location_uid),
 c AS (SELECT l.uid,l.path,l.name,l.code,coalesce(x.observations,0) observations,x.last_observed FROM storage_locations l LEFT JOIN counted x ON x.location_uid=l.uid WHERE l.warehouse_id=? AND l.kind='bin' AND l.archived=0)`
const observationCte=`WITH ranked AS (
 SELECT o.*,row_number() OVER(PARTITION BY location_uid,variant_id ORDER BY created_at DESC,id DESC) rn FROM storage_count_observations o WHERE ${periodWhere}
 ), o AS (
 SELECT r.*,l.path,l.name location_name,l.archived location_archived,
 CASE WHEN coalesce((SELECT max(e.revision) FROM storage_events e WHERE e.location_uid=r.location_uid AND e.variant_id=r.variant_id),0)!=r.cell_revision_after
 OR (SELECT p.revision FROM inventory_positions p WHERE p.warehouse_id=r.warehouse_id AND p.variant_id=r.variant_id) IS NOT r.warehouse_revision THEN 1 ELSE 0 END revised,
 CASE WHEN v.archived=1 OR i.archived=1 THEN 1 ELSE 0 END variant_archived,
 EXISTS(SELECT 1 FROM storage_count_observations newer WHERE newer.warehouse_id=r.warehouse_id AND newer.location_uid=r.location_uid AND newer.variant_id=r.variant_id AND (newer.created_at>r.created_at OR (newer.created_at=r.created_at AND newer.id>r.id))) later_review
 FROM ranked r JOIN storage_locations l ON l.uid=r.location_uid
 JOIN inventory_variants v ON v.id=r.variant_id JOIN inventory_items i ON i.id=v.item_id WHERE r.rn=1
 )`
export function countReport(q={},exportRows=false){
 if(!q||Object.keys(q).some(k=>!['warehouse_id','from','to','mode','filter','page','page_size'].includes(k))||typeof q.warehouse_id!=='string'||!/^[1-9]\d*$/.test(q.warehouse_id)||!Number.isSafeInteger(Number(q.warehouse_id)))fail('storage_count_report_invalid')
 const warehouseId=Number(q.warehouse_id),mode=q.mode??'observations',filter=q.filter??'all'
 if(!['observations','coverage'].includes(mode)||!Object.hasOwn(mode==='coverage'?coverageFilter:condition,filter))fail('storage_count_report_invalid')
 const {page,pageSize}=exportRows?{page:1,pageSize:WAREHOUSE_CSV_LIMITS.rows}:pageOptions({page:q.page??1,pageSize:q.page_size??25})
 return snapshot(()=>{
 const warehouse=get('SELECT id,code,name,archived FROM inventory_warehouses WHERE id=?',warehouseId)
 if(!warehouse)fail('storage_count_report_missing',404)
 const today=todayIso(),from=q.from??addDaysIso(today,-6),to=q.to??today
 if(!date(from)||!date(to)||from>to||(Date.parse(to)-Date.parse(from))/86400000>=MAX_DAYS)fail('storage_count_report_period')
 const start=utcStartOfLocalDay(from),end=utcStartOfLocalDay(addDaysIso(to,1)),params=[warehouseId,start,end]
 if(typeof start!=='string'||typeof end!=='string'||start>=end)fail('storage_count_report_period')
 // Stop before any unbounded window/group queries. This index covers the
 // selected warehouse + date range; current inventory is joined only to
 // counted positions and no global stock scan is needed.
 const n=get('SELECT count(*) n FROM (SELECT id FROM storage_count_observations WHERE '+periodWhere+' LIMIT ?)',...params,MAX_ROWS+1).n
 if(n>MAX_ROWS)fail('storage_count_report_limit',422)
 const cparams=[...params,warehouseId]
 const count=warehouse.archived?{active_cells:0,observed_cells:0}:get(coverageCte+' SELECT count(*) active_cells,coalesce(sum(observations>0),0) observed_cells FROM c',...cparams)
 const coverage={...count,unobserved_cells:count.active_cells-count.observed_cells,explicit_observations:n}
 const summary=get(observationCte+` SELECT count(*) latest_pairs,coalesce(sum(outcome='unresolved'),0) unresolved,coalesce(sum(outcome='reconciled'),0) corrected,
 coalesce(sum(outcome='recorded'),0) matched,coalesce(sum(observed_minor=0),0) zero,coalesce(sum(warehouse_revision IS NULL),0) unknown,coalesce(sum(revised=1),0) revised FROM o`,...params)
 let total,rows
 if(mode==='coverage'){
  const f=coverageFilter[filter]
  total=warehouse.archived?0:get(coverageCte+' SELECT count(*) n FROM c WHERE '+f,...cparams).n
  if(exportRows&&total>pageSize)fail('warehouse_export_limit',413)
  rows=warehouse.archived?[]:all(coverageCte+' SELECT * FROM c WHERE '+f+' ORDER BY path,uid LIMIT ? OFFSET ?',...cparams,pageSize,(page-1)*pageSize)
 }else{
  const f=condition[filter]
  total=get(observationCte+' SELECT count(*) n FROM o WHERE '+f,...params).n
  if(exportRows&&total>pageSize)fail('warehouse_export_limit',413)
  rows=all(observationCte+`, paged AS (SELECT * FROM o WHERE ${f} ORDER BY created_at DESC,id DESC LIMIT ? OFFSET ?)
 SELECT p.id,p.request_id,p.location_uid,p.variant_id,p.created_at,p.sku,p.item_name,p.unit,p.precision,p.recorded_minor,p.observed_minor,p.delta_minor,p.resolution,p.outcome,
 p.warehouse_minor,p.warehouse_revision,p.cell_revision_after,p.cell_record_before,p.command_id,p.path,p.location_name,p.location_archived,c.actor,p.revised,p.variant_archived,p.later_review,
 json_extract(c.result,'$.reason') reason FROM paged p JOIN storage_counts c ON c.request_id=p.request_id ORDER BY p.created_at DESC,p.id DESC`,...params,pageSize,(page-1)*pageSize)
 }
 return {warehouse,period:{from,to,timezone:effectiveTimezone(shopTimezoneSetting())},mode,filter,coverage,summary,rows,total,page,page_size:pageSize,pages:Math.max(1,Math.ceil(total/pageSize)),limits:{days:MAX_DAYS,observations:MAX_ROWS},read_only:true}
 })
}
export function countReportReceipt(location,id){
 if(typeof location!=='string'||!uid.test(location)||typeof id!=='string'||!uid.test(id))fail('storage_count_report_invalid')
 const row=get('SELECT result FROM storage_counts WHERE location_uid=? AND request_id=?',location,id)
 if(!row)fail('storage_count_report_missing',404)
 return {receipt:JSON.parse(row.result)}
}
