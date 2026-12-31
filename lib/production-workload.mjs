// Current released-route queue + independent opening calendar and observed pace.
// No capacity or delivery calculation; neither calendar nor pace authorizes starting work.
import {all,get,getDb,inTransaction} from './db.mjs'
import {canonicalTimezone,isoInZone,addDaysIso} from './shop-time.mjs'
import {holdReason} from './production-execution.mjs'
import {getOpenDemand} from './production-demand.mjs'
import {productionRouteReadiness} from './production-route-engine.mjs'
import {productionStats,statsPeriod} from './production-stats.mjs'
import {latestOperationNorm,modelOperationNorm} from './operation-planning-norms.mjs'
import {plannedWindow} from './task-planning-window.mjs'
import {calendarMinutes,normalizeShiftCalendar} from './department-calendar.mjs'
import {openingTimeline,reviewTaskWindow,summarizeWindowReview} from './workload-window-review.mjs'
const fail=(status,code,message)=>{throw Object.assign(Error(message),{status,code,expose:true})}
const tooLarge=()=>fail(422,'workload_limit','Current released queue exceeds the planning pilot size limit.')
const invalid=()=>fail(400,'workload_period','Choose an inclusive local calendar range of up to 62 days and valid past UTC dates for pace.')
const validDate=d=>typeof d==='string'&&/^(20\d\d|2100)-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d+'T00:00:00Z'))&&new Date(d+'T00:00:00Z').toISOString().slice(0,10)===d
const MAX_PLANS=100,MAX_TASKS=2000
const active="(d.kind='stock_replenishment' OR j.status='active') AND NOT EXISTS(SELECT 1 FROM production_demand_events c WHERE c.demand_id=d.id AND c.action='cancelled')"
const running="(SELECT e.action FROM production_execution_events e WHERE e.task_id=t.id ORDER BY e.id DESC LIMIT 1)='start'"
const output="COALESCE((SELECT SUM(e.reported_minor) FROM production_execution_events e WHERE e.task_id=t.id AND e.action='finish'),0)"
const safeAdd=(a,b)=>{const n=a+b;if(!Number.isSafeInteger(n))tooLarge();return n}
const identity=(n,p)=>({department_id:n.department_id,operation_id:n.operation_id,title:n.title,unit:n.quantity.unit,precision:n.quantity.precision,ruleset_id:p.ruleset_id,ruleset_revision:p.ruleset_revision,ruleset_sha256:p.ruleset_sha256})
const key=x=>JSON.stringify([x.department_id,x.operation_id,x.title,x.unit,x.precision,x.ruleset_id,x.ruleset_revision,x.ruleset_sha256])
const statusNames=['ready','unassigned','blocked','running','held','unverified']
const blankCounts=()=>Object.fromEntries(statusNames.map(k=>[k,0]))
const snapshot=fn=>{const db=getDb();if(inTransaction(db))return fn();db.exec('BEGIN DEFERRED');try{const result=fn();db.exec('COMMIT');return result}catch(e){try{db.exec('ROLLBACK')}catch{}throw e}}
function broadHold(p,ctx){
 if(!p.active)return 'held'
 try{getOpenDemand(p.demand_uid)}catch(e){if(!e.status)throw e;return 'held'}
 // Broad reports do not hash file attachments. A current authorization requires the exact route card.
 if(p.kind==='job'&&(get('SELECT 1 FROM art_versions WHERE job_id=? LIMIT 1',p.job_id)||get('SELECT 1 FROM art_assets WHERE job_id=? LIMIT 1',p.job_id)))return 'unverified'
 return holdReason(p,ctx)?'held':'not_held'
}
function addCalendar(mapping,tz,from,to){
 if(!mapping)return {status:'unmapped',minutes:null}
 if(mapping.archived)return {status:'archived',minutes:null}
 if(!mapping.calendar)return {status:'not_configured',minutes:null}
 const {revision,timezone}=mapping
 if(!tz||timezone!==tz)return {status:'timezone_changed',revision,timezone,minutes:null}
 try{
  const result=calendarMinutes(normalizeShiftCalendar(JSON.parse(mapping.calendar)),timezone,from,to)
  return {status:result.total_minutes===null?'transition_unknown':'current',revision,timezone,minutes:result.total_minutes,days:openingTimeline(result.days,timezone)}
 }catch(e){if(!e.status&&!(e instanceof SyntaxError))throw e;return {status:'unavailable',minutes:null}}
}
export function productionWorkload(q,ctx){
 if(!ctx.manager||!Number.isSafeInteger(ctx.actor?.id))fail(403,'workload_forbidden','Manager access is required.')
 if(Object.keys(q).some(k=>!['from','to','pace_from','pace_to'].includes(k)))invalid()
 return snapshot(()=>{
  const tz=canonicalTimezone(get("SELECT value FROM settings WHERE key='timezone'")?.value||''),today=isoInZone(tz||'UTC')
  const from=q.from??today;if(!validDate(from))invalid()
  const to=q.to??addDaysIso(from,6)
  if(!validDate(to)||from>to||(Date.parse(to)-Date.parse(from))/864e5>=62)invalid()
  const asOf=new Date().toISOString(),period={from,to,timezone:tz}
  const pacePeriod=statsPeriod({from:q.pace_from,to:q.pace_to})
  const plans=all(`SELECT p.*,d.uid demand_uid,d.id demand_number,d.job_number,d.kind,d.job_id,d.sku,d.item_name,j.due_date,j.rush,
  CASE WHEN ${active} THEN 1 ELSE 0 END active
  FROM production_execution_plans p JOIN production_demands d ON d.id=p.demand_id LEFT JOIN jobs j ON j.id=d.job_id
  WHERE ((${active}) AND (EXISTS(SELECT 1 FROM json_each(p.plan,'$.nodes') n LEFT JOIN production_execution_tasks t ON t.plan_id=p.id AND t.node_id=json_extract(n.value,'$.id')
    WHERE t.id IS NULL OR typeof(json_extract(n.value,'$.quantity.quantity_minor'))!='integer' OR ${output}!=json_extract(n.value,'$.quantity.quantity_minor'))
    OR json_type(p.plan,'$.nodes') IS NOT 'array' OR json_array_length(p.plan,'$.nodes')=0
    OR (SELECT COUNT(*) FROM production_execution_tasks t WHERE t.plan_id=p.id)!=json_array_length(p.plan,'$.nodes')))
  OR EXISTS(SELECT 1 FROM production_execution_tasks t WHERE t.plan_id=p.id AND ${running})
  ORDER BY p.id LIMIT ?`,MAX_PLANS+1)
  if(plans.length>MAX_PLANS)tooLarge()
  const groups=new Map(),unavailable=[],counts=blankCounts(),departments=new Map()
  let taskCount=0,applicable=0,scanned=0
  for(const p of plans){
   let plan,tasks,readiness,held
   try{
    plan=JSON.parse(p.plan)
    if(!plan||!Array.isArray(plan.nodes)||plan.plan_sha256!==p.plan_sha256)throw Error('integrity')
    productionRouteReadiness(plan,{plan_sha256:p.plan_sha256,completed:[]})
    tasks=all(`SELECT t.id,t.node_id,${output} completed_minor,
      (SELECT e.assignee_id FROM production_execution_events e WHERE e.task_id=t.id AND e.action='assign' ORDER BY e.id DESC LIMIT 1) assigned_id,
      (SELECT e.action FROM production_execution_events e WHERE e.task_id=t.id ORDER BY e.id DESC LIMIT 1) last_action,
      (SELECT e.created_at FROM production_execution_events e WHERE e.task_id=t.id AND e.action='start' ORDER BY e.id DESC LIMIT 1) actual_last_start,
      (SELECT e.created_at FROM production_execution_events e WHERE e.task_id=t.id AND e.action='finish' ORDER BY e.id DESC LIMIT 1) actual_last_report,
      EXISTS(SELECT 1 FROM production_execution_events e WHERE e.task_id=t.id AND e.action='start') ever_started
      FROM production_execution_tasks t WHERE t.plan_id=? ORDER BY t.id LIMIT ?`,p.id,MAX_TASKS+1)
    if(tasks.length!==plan.nodes.length||tasks.some((t,i)=>t.node_id!==plan.nodes[i].id))throw Error('integrity')
    readiness=productionRouteReadiness(plan,{plan_sha256:p.plan_sha256,completed:tasks.map(t=>({node_id:t.node_id,quantity_minor:t.completed_minor}))})
    held=broadHold(p,ctx)
    if(tasks.some((t,i)=>t.last_action==='start'&&readiness[i].remaining_minor===0))throw Error('integrity')
   }catch(e){
    // No quantity or readiness is inferred for an inconsistent plan.
    if(!e.status&&!['integrity'].includes(e.message)&&!(e instanceof SyntaxError))throw e
    unavailable.push({demand_uid:p.demand_uid,job_number:p.job_number||'PD-'+String(p.demand_number).padStart(6,'0')})
    continue
   }
   scanned+=tasks.length;if(scanned>5000)tooLarge()
   const windows=new Map(tasks.map(t=>[t.node_id,plannedWindow(t.id)]))
   let hasRemaining=false
   for(const [i,t] of tasks.entries()){
    const n=plan.nodes[i],r=readiness[i]
    if(!r.remaining_minor||(!p.active&&t.last_action!=='start'))continue
    hasRemaining=true
    if(++taskCount>MAX_TASKS)tooLarge()
    const fields=identity(n,plan),k=key(fields),isRunning=t.last_action==='start'
    const status=held!=='not_held'?held:isRunning?'running':r.dependency_ceiling_minor===0?'blocked':t.assigned_id===null?'unassigned':'ready'
    if(!groups.has(k))groups.set(k,{...fields,task_counts:blankCounts(),remaining_minor:0,tasks:[]})
    const g=groups.get(k)
    counts[status]++;g.task_counts[status]++;g.remaining_minor=safeAdd(g.remaining_minor,r.remaining_minor)
    const window=windows.get(t.node_id)
    // Only unfinished full prerequisites can contradict the intended ordering of
    // stored advisory windows. Quantity prerequisites may legitimately overlap.
    const fullWindowOverlaps=held==='not_held'&&window?.timezone===tz?r.blockers.filter(b=>{
     const before=windows.get(b.node_id)
     return b.mode==='full'&&before?.timezone===tz&&Number.isFinite(Date.parse(before.planned_end_utc))&&Number.isFinite(Date.parse(window.planned_start_utc))&&Date.parse(before.planned_end_utc)>Date.parse(window.planned_start_utc)
    }).length:0
    g.tasks.push({task_id:t.id,planned_window:window,full_window_overlaps:fullWindowOverlaps,actual_started_at:isRunning?t.actual_last_start:null,actual_last_report_at:t.actual_last_report,demand_uid:p.demand_uid,job_number:p.job_number||'PD-'+String(p.demand_number).padStart(6,'0'),item_name:p.item_name,sku:p.sku,rush:!!p.rush,
      state:status,running:isRunning,ever_started:!!t.ever_started||t.completed_minor>0,assigned:t.assigned_id!==null,remaining_minor:r.remaining_minor,
      dependency_minor:held==='not_held'?r.dependency_ceiling_minor:null})
   }
   if(hasRemaining)applicable++
  }
  let paceStatus='available',matched=new Map()
  try{
   const report=productionStats({from:pacePeriod.from,to:pacePeriod.to},ctx)
   // Do not pool historical rows across status, hash, unit, or exact operation identity.
   for(const r of report.rows)if(r.status==='not_held')matched.set(key(r),r.pace)
  }catch(e){if(!e.status)throw e;paceStatus='unavailable'}
  const mapped=new Map(all(`SELECT d.*,c.revision,c.timezone,c.calendar FROM department_registry d
   LEFT JOIN department_calendar_versions c ON c.code=d.code AND c.revision=(SELECT max(v.revision) FROM department_calendar_versions v WHERE v.code=d.code)
   WHERE d.route_department_id IS NOT NULL`).map(d=>[d.route_department_id,d]))
  for(const g of groups.values()){
   const mapping=mapped.get(g.department_id)
   if(!departments.has(g.department_id))departments.set(g.department_id,{department_id:g.department_id,name:mapping&&!mapping.archived?mapping.name:g.department_id,
     calendar:addCalendar(mapping,tz,from,to),task_counts:blankCounts(),operations:[]})
   const d=departments.get(g.department_id)
   for(const k of statusNames)d.task_counts[k]+=g.task_counts[k]
   const norm=latestOperationNorm(g)
   for(const t of g.tasks)t.window_review=reviewTaskWindow(t,g,norm,d.calendar,period,asOf)
   d.operations.push({...g,pace:matched.has(key(g))?matched.get(key(g)):null,norm,norm_estimate:modelOperationNorm(g,norm)})
  }
  // Existing open demand records without released routes are not a known task count.
  const unplanned=all(`SELECT d.source,count(*) n FROM production_demands d LEFT JOIN jobs j ON j.id=d.job_id
  WHERE (${active}) AND NOT EXISTS(SELECT 1 FROM production_execution_plans p WHERE p.demand_id=d.id) GROUP BY d.source`)
  return {mode:'current_released_queue',as_of:asOf,plan_count:applicable,task_count:taskCount,task_counts:counts,
   unavailable_plans:unavailable,unreleased:unplanned,calendar_period:period,pace_period:{from:pacePeriod.from,to:pacePeriod.to,timezone:'UTC',status:paceStatus},
   departments:[...departments.values()].sort((a,b)=>a.name.localeCompare(b.name)).map(d=>({...d,calendar:Object.fromEntries(Object.entries(d.calendar).filter(([k])=>k!=='days')),window_review:summarizeWindowReview(d.operations.flatMap(g=>g.tasks)),operations:d.operations.sort((a,b)=>a.title.localeCompare(b.title)||a.ruleset_revision-b.ruleset_revision)}))}
 })
}
