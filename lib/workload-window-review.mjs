// Read-only single-task window diagnostics. The manual norm is work content,
// not the task's elapsed duration. The comparison assumes one serial equivalent
// available through all remaining opening time; it does not reserve a resource.
import {canonicalTimezone,isoInZone,addDaysIso,utcStampOfLocalMidnight} from './shop-time.mjs'
import {modelOperationNorm} from './operation-planning-norms.mjs'
export const windowReviewStates=['no_window','elapsed','outside_period','unknown_calendar','unknown_timezone','closed','excluded','started','unknown_norm','short_if_serial','fits_if_serial']
const instant=s=>typeof s==='string'&&Number.isFinite(Date.parse(s))?Date.parse(s):null
const midnight=(tz,day)=>Date.parse(utcStampOfLocalMidnight(tz,day).replace(' ','T')+'Z')
// Compute conservative remaining opening time in thousandths of minutes, clipped to
// the explicit window and as-of instant (not the whole selected calendar period).
// calendar.days have already rejected nonstandard civil-day opening intervals.
export function openingTimeline(days,zone){
 return days.map(day=>({minutes:day.minutes,intervals:day.intervals,base:midnight(zone,day.date),next:midnight(zone,addDaysIso(day.date,1))}))
}
function remainingOpening(days,start,end){
 let ms=0
 for(const day of days){
  const {base,next}=day
  if(!Number.isFinite(base))return null
  if(day.minutes===null){
   // A DST transition day is unknown only if the task intersects that civil day.
   if(start<next&&end>base)return null
   continue
  }
  for(const entry of day.intervals){
   ms+=Math.max(0,Math.min(end,base+entry.end*60000)-Math.max(start,base+entry.start*60000))
  }
 }
 return Math.floor(ms/60)
}
export function reviewTaskWindow(task,group,norm,calendar,period,asOf){
 const {planned_window:w}=task, zone=period.timezone
 const base={opening_milli_minutes:null,required_milli_minutes:null,norm_revision:null,dependency_wait:task.dependency_minor===null?null:task.dependency_minor===0}
 const result=(status,extra={})=>({...base,status,...extra})
 if(!w)return result('no_window')
 const start=instant(w.planned_start_utc),end=instant(w.planned_end_utc),now=instant(asOf)
 if(start===null||end===null||end<=start||now===null)return result('unknown_timezone')
 // Expiry is an observed property of the saved UTC end and an incomplete task.
 // It is not a prediction about the customer's delivery date.
 if(end<=now)return result('elapsed')
 if(!zone||canonicalTimezone(w.timezone)!==zone)return result('unknown_timezone')
 const begin=Math.max(now,start)
 if(isoInZone(zone,new Date(begin))<period.from||isoInZone(zone,new Date(end-1))>period.to)return result('outside_period')
 if(calendar?.status!=='current'&&calendar?.status!=='transition_unknown')return result('unknown_calendar')
 if(!Array.isArray(calendar.days))return result('unknown_calendar')
 const opening=remainingOpening(calendar.days,begin,end)
 if(opening===null)return result('unknown_calendar')
 const extra={opening_milli_minutes:opening}
 if(opening===0)return result('closed',extra)
 if(task.state==='held'||task.state==='unverified')return result('excluded',extra)
 if(task.ever_started||task.running)return result('started',extra)
 const estimated=modelOperationNorm({...group,tasks:[task]},norm)
 if(estimated.status!=='complete'||estimated.required_milli_minutes===null)return result('unknown_norm',extra)
 const required=estimated.required_milli_minutes
 return result(required>opening?'short_if_serial':'fits_if_serial',{...extra,required_milli_minutes:required,norm_revision:norm.revision})
}
export function summarizeWindowReview(tasks){
 const counts=Object.fromEntries(windowReviewStates.map(k=>[k,0]))
 let waiting=0,overlapping=0
 for(const t of tasks){counts[t.window_review.status]++;if(t.window_review.dependency_wait)waiting++;if(t.full_window_overlaps>0)overlapping++}
 return {counts,dependency_wait:waiting,full_window_overlap_tasks:overlapping}
}
