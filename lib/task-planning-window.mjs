// Explicit advisory planned windows, independent of actual task events and release authorization.
import {createHash} from 'node:crypto'
import {all,get,run,now} from './db.mjs'
import {canonicalTimezone} from './shop-time.mjs'
const fail=(status,code,message)=>{throw Object.assign(Error(message),{status,code,expose:true})}
const invalid=()=>fail(400,'task_schedule_invalid','Invalid planned interval, reason or schedule revision.')
const validReason=x=>typeof x==='string'&&x.trim()===x&&x.length>0&&x.length<=500&&!/[\u0000-\u001f\u007f]/.test(x)
const integer=(n,min)=>Number.isSafeInteger(n)&&n>=min
const datePattern=/^(20\d\d|2100)-\d\d-\d\dT\d\d:\d\d$/
const minute=60000
export function initTaskPlanningSchema(db){
 db.exec(`CREATE TABLE IF NOT EXISTS production_task_planning_events(
 task_id INTEGER NOT NULL REFERENCES production_execution_tasks(id),revision INTEGER NOT NULL CHECK(revision>0),action TEXT NOT NULL CHECK(action IN('set','clear')),
 local_start TEXT,local_end TEXT,timezone TEXT,planned_start_utc TEXT,planned_end_utc TEXT,
 reason TEXT NOT NULL,actor_id INTEGER NOT NULL,actor TEXT NOT NULL,created_at TEXT NOT NULL,request_id TEXT NOT NULL UNIQUE,request_hash TEXT NOT NULL CHECK(length(request_hash)=64),
 PRIMARY KEY(task_id,revision),
 CHECK((action='set' AND local_start IS NOT NULL AND local_end IS NOT NULL AND timezone IS NOT NULL AND planned_start_utc IS NOT NULL AND planned_end_utc IS NOT NULL AND planned_start_utc<planned_end_utc) OR
       (action='clear' AND local_start IS NULL AND local_end IS NULL AND timezone IS NULL AND planned_start_utc IS NULL AND planned_end_utc IS NULL))
 ) STRICT;
 CREATE TRIGGER IF NOT EXISTS production_task_planning_no_update BEFORE UPDATE ON production_task_planning_events
 BEGIN SELECT RAISE(ABORT,'Task planning events are immutable'); END;
 CREATE TRIGGER IF NOT EXISTS production_task_planning_no_delete BEFORE DELETE ON production_task_planning_events
 BEGIN SELECT RAISE(ABORT,'Task planning events are immutable'); END;`)
}
export const explicitShopTimezone=()=>canonicalTimezone(get("SELECT value FROM settings WHERE key='timezone'")?.value||'')
// Resolve a wall minute to *one* instant. Sample offsets on both sides of any DST change
// and validate the reverse mapping; never allow JavaScript's silent choice of a gap/fold.
// The civil years are deliberately bounded to 2000–2100.
export function resolvePlannedLocalMinute(local,timezone){
 const zone=canonicalTimezone(timezone)
 if(!zone||typeof local!=='string'||!datePattern.test(local))invalid()
 const wall=Date.parse(local+':00Z')
 if(!Number.isFinite(wall)||new Date(wall).toISOString().slice(0,16)!==local)invalid()
 const format=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'})
 const wallAt=ms=>{
  const p=Object.fromEntries(format.formatToParts(new Date(ms)).map(x=>[x.type,x.value]))
  return Date.UTC(+p.year,+p.month-1,+p.day,+p.hour,+p.minute,+p.second)
 }
 const offsets=new Set()
 for(let h=-36;h<=36;h++)offsets.add(wallAt(wall+h*60*minute)-(wall+h*60*minute))
 const candidates=[...offsets].map(o=>wall-o).filter(ms=>wallAt(ms)===wall)
 if(candidates.length!==1)fail(400,'task_schedule_dst','This local time is ambiguous or nonexistent due to a timezone transition. Choose a uniquely defined time.')
 return new Date(candidates[0]).toISOString()
}
const latest=task=>get('SELECT * FROM production_task_planning_events WHERE task_id=? ORDER BY revision DESC LIMIT 1',task)
export function plannedWindow(task){
 const row=latest(task)
 return row?.action==='set'?{local_start:row.local_start,local_end:row.local_end,timezone:row.timezone,planned_start_utc:row.planned_start_utc,planned_end_utc:row.planned_end_utc}:null
}
export function managerScheduleFields(task){
 const row=latest(task)
 return {planned_window:row?.action==='set'?{local_start:row.local_start,local_end:row.local_end,timezone:row.timezone,planned_start_utc:row.planned_start_utc,planned_end_utc:row.planned_end_utc}:null,schedule_revision:row?.revision??0}
}
export function taskScheduleHistory(task){
 const rows=all(`SELECT revision,action,local_start,local_end,timezone,planned_start_utc,planned_end_utc,reason,actor,actor_id,created_at
 FROM production_task_planning_events WHERE task_id=? ORDER BY revision DESC LIMIT 51`,task)
 return {...managerScheduleFields(task),history:rows.slice(0,50),history_truncated:rows.length>50}
}
export function canPlanTask(p,task){
 if(!task.readiness.remaining_minor)return false
 return !!get(`SELECT 1 FROM production_demands d LEFT JOIN jobs j ON j.id=d.job_id
 WHERE d.id=? AND (d.kind='stock_replenishment' OR j.status='active') AND NOT EXISTS(SELECT 1 FROM production_demand_events c WHERE c.demand_id=d.id AND c.action='cancelled')`,p.demand_id)
}
// Caller is manager-only, already in the execution transaction, with exact taskState proof.
export function appendTaskSchedule(p,task,b,actor){
 if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).some(k=>!['expected_revision','action','local_start','local_end','timezone','reason','request_id'].includes(k))||!integer(b.expected_revision,0)||!['set','clear'].includes(b.action)||!validReason(b.reason)||typeof b.request_id!=='string'||! /^[A-Za-z0-9._:-]{8,128}$/.test(b.request_id)||!integer(actor?.id,1))invalid()
 if(b.action==='clear'&&['local_start','local_end','timezone'].some(k=>Object.hasOwn(b,k)))invalid()
 if(b.action==='set'&&(typeof b.local_start!=='string'||typeof b.local_end!=='string'||typeof b.timezone!=='string'))invalid()
 const signature=createHash('sha256').update(JSON.stringify([p.uid,task.task_id,actor.id,b.expected_revision,b.action,b.local_start??null,b.local_end??null,b.timezone??null,b.reason])).digest('hex')
 const prior=get('SELECT task_id,request_hash FROM production_task_planning_events WHERE request_id=?',b.request_id)
 if(prior){
  if(prior.task_id!==task.task_id||prior.request_hash!==signature)fail(409,'task_schedule_request','Schedule request identifier already used.')
  return {replayed:true}
 }
 if(!canPlanTask(p,task))fail(409,'task_schedule_closed','Only active incomplete tasks can be planned.')
 const current=latest(task.task_id),revision=current?.revision??0
 if(revision!==b.expected_revision||revision>=Number.MAX_SAFE_INTEGER)fail(409,'task_schedule_stale','The planned window changed. Refresh before editing.')
 let zone=null,start=null,end=null
 if(b.action==='set'){
  zone=explicitShopTimezone()
  if(!zone||canonicalTimezone(b.timezone)!==zone)fail(409,'task_schedule_timezone','Set and confirm the organization timezone before planning.')
  start=resolvePlannedLocalMinute(b.local_start,zone);end=resolvePlannedLocalMinute(b.local_end,zone)
  const span=Date.parse(end)-Date.parse(start)
  if(span<=0||span>366*24*60*minute)invalid()
 }else if(current?.action!=='set')invalid()
 run(`INSERT INTO production_task_planning_events(task_id,revision,action,local_start,local_end,timezone,planned_start_utc,planned_end_utc,reason,actor_id,actor,created_at,request_id,request_hash)
 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,task.task_id,revision+1,b.action,b.local_start??null,b.local_end??null,zone,start,end,b.reason,actor.id,String(actor.name||'Manager'),now(),b.request_id,signature)
 return {replayed:false}
}
