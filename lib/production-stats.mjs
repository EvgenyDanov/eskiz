// Read-only descriptive execution-session statistics and indicative measured pace; never a schedule or labor timesheet.
import {all,get} from './db.mjs'
import {holdReason} from './production-execution.mjs'
import {getOpenDemand} from './production-demand.mjs'
import {productionRouteReadiness} from './production-route-engine.mjs'

const DAY=86400000, MAX_SESSIONS=5000, MAX_PLANS=100
export const PACE_MIN_SESSIONS=5, PACE_MIN_ROUTES=3
const fail=(status,code,message)=>{throw Object.assign(Error(message),{status,code,expose:true})}
const tooLarge=()=>fail(422,'stats_limit','The report exceeds the pilot limit. Choose a narrower period.')
const dayText=ms=>new Date(ms).toISOString().slice(0,10)
const atText=ms=>new Date(ms).toISOString().replace('T',' ').slice(0,19)
const parseDay=s=>{
 if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s))return NaN
 const ms=Date.parse(s+'T00:00:00Z')
 return Number.isFinite(ms)&&dayText(ms)===s?ms:NaN
}
const parseAt=s=>{
 if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s))return NaN
 const ms=Date.parse(s.replace(' ','T')+'Z')
 return Number.isFinite(ms)&&atText(ms)===s?ms:NaN
}
export function statsPeriod(q={},nowMs=Date.now()){
 const today=dayText(nowMs),from=q.from??dayText(parseDay(today)-6*DAY),to=q.to??today
 const beg=parseDay(from),last=parseDay(to)
 if(Object.keys(q).some(k=>!['from','to'].includes(k))||!Number.isFinite(beg)||!Number.isFinite(last)||last<beg||last-beg>=31*DAY||last>parseDay(today))
  fail(400,'stats_period','Select an inclusive UTC date range of up to 31 days, ending today or earlier.')
 return {from,to,begin:atText(beg),end:atText(last+DAY),nowMs}
}
// Immediate next event after a start is its close (pause / report). No synthetic timestamps.
const sessionsSql=`SELECT s.id start_id,s.task_id,s.actor_id,s.created_at started_at,
 c.id close_id,c.action close_action,c.actor_id close_actor_id,c.created_at closed_at,c.reported_minor,
 t.plan_id,t.node_id,d.uid demand_uid,
 (SELECT COALESCE(SUM(x.reported_minor),0) FROM production_execution_events x WHERE x.task_id=s.task_id AND x.action='finish' AND x.id<s.id) prior_output,
 EXISTS(SELECT 1 FROM production_execution_events x WHERE x.task_id=s.task_id AND x.action='pause' AND x.id<s.id
  AND x.id>coalesce((SELECT max(f.id) FROM production_execution_events f WHERE f.task_id=s.task_id AND f.action='finish' AND f.id<s.id),0)) prior_unreported_pause
 FROM production_execution_events s
 JOIN production_execution_tasks t ON t.id=s.task_id
 JOIN production_execution_plans p ON p.id=t.plan_id
 JOIN production_demands d ON d.id=p.demand_id
 LEFT JOIN production_execution_events c ON c.id=(SELECT x.id FROM production_execution_events x WHERE x.task_id=s.task_id AND x.id>s.id ORDER BY x.id LIMIT 1)
 WHERE s.action='start'`
const closed=s=>['pause','finish'].includes(s.close_action)
const interval=(row,nowMs)=>{
 const a=parseAt(row.started_at),b=row.close_id?parseAt(row.closed_at):nowMs
 return Number.isFinite(a)&&Number.isFinite(b)&&a<=b&&b<=nowMs&&(!row.close_id||closed(row))?{a,b}:null
}
// Mark both members of an overlap; intervals are half-open [start,end), so touching
// intervals are not overlaps. Open sessions may explain overlaps but never add time.
export function overlappingStarts(rows,nowMs){
 const groups=new Map(),overlap=new Set()
 for(const s of rows){
   const t=interval(s,nowMs)
   if(!t||t.a===t.b)continue
   if(!groups.has(s.actor_id))groups.set(s.actor_id,[])
   groups.get(s.actor_id).push({...t,id:s.start_id})
 }
 for(const v of groups.values()){
   v.sort((a,b)=>a.a-b.a||a.id-b.id)
   let max=null
   for(const t of v){
     if(max&&max.b>t.a){overlap.add(max.id);overlap.add(t.id)}
     if(!max||t.b>max.b)max=t
   }
 }
 return overlap
}
const median=list=>{
 if(!list.length)return null
 list.sort((a,b)=>a-b)
 const i=Math.floor(list.length/2)
 return list.length%2?list[i]:(list[i-1]+list[i])/2
}
const percentile=(sorted,p)=>{
 const index=(sorted.length-1)*p,lower=Math.floor(index),upper=Math.ceil(index)
 return sorted[lower]+(sorted[upper]-sorted[lower])*(index-lower)
}
function paceSummary(samples,plans,tasks,excluded){
 const eligible=samples.length,independent=plans.size
 const enough=eligible>=PACE_MIN_SESSIONS&&independent>=PACE_MIN_ROUTES
 const sorted=enough?samples.slice().sort((a,b)=>a-b):[]
 return {eligible_sessions:eligible,released_routes:independent,distinct_tasks:tasks.size,
  minimum_sessions:PACE_MIN_SESSIONS,minimum_routes:PACE_MIN_ROUTES,insufficient:!enough,
  median_seconds_per_unit:enough?percentile(sorted,0.5):null,
  q25_seconds_per_unit:enough?percentile(sorted,0.25):null,
  q75_seconds_per_unit:enough?percentile(sorted,0.75):null,excluded}
}
export function aggregateSessions(selected,plans,overlap,nowMs){
 const groups=new Map()
 for(const s of selected){
   const p=plans.get(s.plan_id),node=p?.nodes.get(s.node_id)
   if(!node)fail(409,'stats_integrity','Execution history could not be matched to its saved route.')
   const {department_id,operation_id,title}=node,{unit,precision}=node.quantity
   // An identical operation name/id or numeric revision alone does not establish
   // comparability. Preserve the exact canonical ruleset identity and natural unit.
   const group={department_id,operation_id,title,ruleset_id:p.ruleset_id,ruleset_revision:p.ruleset_revision,ruleset_sha256:p.ruleset_sha256,unit,precision,status:p.status}
   const key=JSON.stringify(group)
   if(!groups.has(key))groups.set(key,{...group,closed:0,finish:0,partial_reports:0,completed_reports:0,pause:0,manager_stops:0,open:0,overlapping_closed:0,overlapping_open:0,invalid_time:0,zero_time:0,reported_minor:0,sample:[],pace:[],pacePlans:new Set(),paceTasks:new Set(),excluded:{open:0,output_free:0,invalid:0,zero:0,overlap:0,actor_mismatch:0,unattributed_pause:0}})
   const g=groups.get(key),time=interval(s,nowMs)
   if(!s.close_id){g.open++;g.excluded.open++;if(overlap.has(s.start_id))g.overlapping_open++;continue}
   if(!closed(s))fail(409,'stats_integrity','A work session has no valid closing event.')
   g.closed++;g[s.close_action]++
   if(s.close_action==='finish'){
     if(!Number.isSafeInteger(s.reported_minor)||s.reported_minor<1||!Number.isSafeInteger(s.prior_output)||s.prior_output<0||s.prior_output+s.reported_minor>node.quantity.quantity_minor)
       fail(409,'stats_integrity','An execution report has an invalid quantity.')
     if(s.prior_output+s.reported_minor===node.quantity.quantity_minor)g.completed_reports++;else g.partial_reports++
     g.reported_minor+=s.reported_minor
     if(!Number.isSafeInteger(g.reported_minor))tooLarge()
   }
   if(s.close_action==='pause'&&s.close_actor_id!==s.actor_id)g.manager_stops++
   // Existing duration statistics describe all measurable closed spans, even pauses.
   // Throughput is distinct: one positive-output finish session is one observation.
   const isFinish=s.close_action==='finish'
   if(!isFinish)g.excluded.output_free++
   if(!time){g.invalid_time++;if(isFinish)g.excluded.invalid++;continue}
   if(time.a===time.b){g.zero_time++;if(isFinish)g.excluded.zero++;continue}
   if(overlap.has(s.start_id)){g.overlapping_closed++;if(isFinish)g.excluded.overlap++;continue}
   const seconds=(time.b-time.a)/1000
   g.sample.push(seconds)
   if(!isFinish)continue
   if(!Number.isSafeInteger(s.actor_id)||s.actor_id<1||s.close_actor_id!==s.actor_id){g.excluded.actor_mismatch++;continue}
   // A previous pause may contain unreported work incorporated in this finish's
   // output. Using only the last segment would falsely imply faster production.
   if(s.prior_unreported_pause){g.excluded.unattributed_pause++;continue}
   const perUnit=seconds*10**precision/s.reported_minor
   if(!Number.isFinite(perUnit)||perUnit<=0){g.excluded.invalid++;continue}
   g.pace.push(perUnit);g.pacePlans.add(s.plan_id);g.paceTasks.add(s.task_id)
 }
 return Array.from(groups.values()).map(({sample,pace,pacePlans,paceTasks,excluded,...g})=>({...g,duration_sample:sample.length,
   total_session_seconds:sample.reduce((a,b)=>a+b,0),median_session_seconds:median(sample),
   pace:paceSummary(pace,pacePlans,paceTasks,excluded)}))
   .sort((a,b)=>a.department_id.localeCompare(b.department_id)||a.operation_id.localeCompare(b.operation_id)||a.ruleset_id.localeCompare(b.ruleset_id)||a.ruleset_revision-b.ruleset_revision||a.ruleset_sha256.localeCompare(b.ruleset_sha256)||a.unit.localeCompare(b.unit)||a.precision-b.precision||a.status.localeCompare(b.status))
}
export function productionStats(q,ctx){
 if(!ctx.manager||!Number.isSafeInteger(ctx.actor?.id))fail(403,'stats_forbidden','Manager access is required.')
 const period=statsPeriod(q)
 // Closed sessions belong to day of close. Open sessions started in the period are shown
 // separately as of request time; they are not historical open-as-of-period-end counts.
 const selected=all(sessionsSql+` AND ((c.action IN ('pause','finish') AND c.created_at>=? AND c.created_at<?)
  OR(c.id IS NULL AND s.created_at>=? AND s.created_at<?)) ORDER BY s.id LIMIT ?`,
  period.begin,period.end,period.begin,period.end,MAX_SESSIONS+1)
 if(selected.length>MAX_SESSIONS)tooLarge()
 const unmatched=get(`SELECT e.id FROM production_execution_events e
 WHERE e.action IN ('pause','finish') AND e.created_at>=? AND e.created_at<?
 AND COALESCE((SELECT x.action FROM production_execution_events x WHERE x.task_id=e.task_id AND x.id<e.id ORDER BY x.id DESC LIMIT 1),'')!='start' LIMIT 1`,period.begin,period.end)
 if(unmatched)fail(409,'stats_integrity','A work session has no matching start.')
 const ids=new Map(selected.map(s=>[s.plan_id,s.demand_uid]))
 if(ids.size>MAX_PLANS)tooLarge()
 let overlaps=new Set()
 const valid=selected.map(s=>interval(s,period.nowMs)).filter(t=>t&&t.b>t.a)
 if(valid.length){
   // Also check intervals outside the reporting cohort, including a running session that
   // started before this report; otherwise parallel work can masquerade as labor hours.
   const lower=atText(Math.min(...valid.map(t=>t.a))),upper=atText(Math.ceil(Math.max(...valid.map(t=>t.b))/1000)*1000)
   const compared=all(sessionsSql+` AND s.created_at<? AND (c.id IS NULL OR c.created_at>?) ORDER BY s.id LIMIT ?`,upper,lower,MAX_SESSIONS+1)
   if(compared.length>MAX_SESSIONS)tooLarge()
   overlaps=overlappingStarts(compared,period.nowMs)
 }
 const plans=new Map()
 for(const [id,key] of ids){
   const saved=get("SELECT p.*,d.job_id,d.kind FROM production_execution_plans p JOIN production_demands d ON d.id=p.demand_id WHERE p.id=?",id)
   if(!saved)fail(409,'stats_integrity','Execution plan unavailable.')
   const plan=JSON.parse(saved.plan)
   // This validates canonical plan integrity without replaying all historical task events.
   try{productionRouteReadiness(plan,{plan_sha256:saved.plan_sha256,completed:[]})}
   catch{fail(409,'stats_integrity','Execution route failed its integrity check.')}
   const cancelled=get("SELECT 1 FROM production_demand_events e JOIN production_execution_plans p ON p.demand_id=e.demand_id WHERE p.id=? AND e.action='cancelled' LIMIT 1",id)
   let status=cancelled?'cancelled':'not_held'
   if(!cancelled){
     try{getOpenDemand(key)}
     catch(e){if(!e.status)throw e;status='held'}
     if(status==='not_held'&&saved.kind==='job'){
       // A broad report must not synchronously rehash potentially gigabytes of attachments.
       // Do not guess whether attached specifications are still valid. The order's route
       // card performs the full check; this group is explicitly unverified.
       const attached=get("SELECT 1 FROM art_versions WHERE job_id=? LIMIT 1",saved.job_id)||get("SELECT 1 FROM art_assets WHERE job_id=? LIMIT 1",saved.job_id)
       if(attached)status='unverified'
       else if(holdReason(saved,{...ctx,manager:true,members:[]}))status='held'
     }
   }
   plans.set(id,{ruleset_id:plan.ruleset_id,ruleset_revision:plan.ruleset_revision,ruleset_sha256:plan.ruleset_sha256,status,nodes:new Map(plan.nodes.map(n=>[n.id,n]))})
 }
 return {period:{from:period.from,to:period.to,timezone:'UTC',as_of:new Date(period.nowMs).toISOString()},
  selected_sessions:selected.length,plan_count:ids.size,rows:aggregateSessions(selected,plans,overlaps,period.nowMs)}
}
