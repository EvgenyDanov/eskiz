import {createHash,randomUUID} from 'node:crypto'
import {all,get,run,tx,now,todayIso} from './db.mjs'
import {validDate,shiftDate} from './production-timing.mjs'
import {rawTvDepartments} from './tv-department.mjs'
const fail=(status,code,message)=>{throw Object.assign(Error(message),{status,code,expose:true})}
const invalid=()=>fail(400,'shift_invalid','Check the date, declared duration, department and work notes.')
const conflict=(code,message)=>fail(409,code,message)
const missing=()=>fail(404,'shift_missing','Shift report not found.')
const actor=c=>{if(!Number.isSafeInteger(c.actor?.id)||c.actor.id<1)fail(403,'shift_auth','Sign in as an employee.');return {id:c.actor.id,name:String(c.actor.name||'Employee').slice(0,200)}}
const manager=c=>{actor(c);if(!c.manager)fail(403,'shift_forbidden','Manager access required.')}
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(v)
const exact=(b,k)=>{if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).some(x=>!k.includes(x)))invalid()}
const normalize=v=>Array.isArray(v)?v.map(normalize):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,normalize(v[k])])):v
const canonical=v=>JSON.stringify(normalize(v)),sha=v=>createHash('sha256').update(v).digest('hex')
const hash=v=>sha(canonical(v))
const positive=v=>Number.isSafeInteger(v)&&v>0
const note=(v,max)=>{if(typeof v!=='string'||!v.trim()||v.trim().length>max||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(v))invalid();return v.trim()}
const date=v=>{if(!validDate(v)||v<'2000-01-01'||v>todayIso())invalid();return v}
const fields=['minutes','department_id','notes','task_ids']
function input(b){
 if(!Number.isSafeInteger(b.minutes)||b.minutes<1||b.minutes>1440||!(b.department_id===null||typeof b.department_id==='string'&&b.department_id.length<=100)||!Array.isArray(b.task_ids)||b.task_ids.length>10||!b.task_ids.every(positive)||new Set(b.task_ids).size!==b.task_ids.length)invalid()
 return {minutes:b.minutes,department_id:b.department_id,notes:note(b.notes,2000),task_ids:[...b.task_ids].sort((a,b)=>a-b)}
}
function departments(){
 const active=all('SELECT * FROM department_registry WHERE archived=0 ORDER BY name,code LIMIT 1001')
 if(active.length>1000)fail(422,'shift_limit','Department options exceeded the safe limit.')
 const mapped=new Set(active.flatMap(d=>[d.legacy_department!==null?'legacy:'+d.legacy_department:null,d.route_department_id!==null?'route:'+d.route_department_id:null].filter(Boolean)))
 return [...active.map(d=>({id:'registry:'+d.code,label:d.name})),...rawTvDepartments().departments.filter(d=>!mapped.has(d.id)).map(d=>({id:d.id,label:d.label}))]
}
// Current actual assignment, or the same employee's recorded finish/pause. A
// manager's pause of someone else's task is not a personal work reference.
const ownTaskSql=`SELECT t.id task_id,d.uid demand_uid,d.job_number,d.sku,json_extract(n.value,'$.title') title, json_extract(n.value,'$.department_id') department_id
 FROM production_execution_tasks t JOIN production_execution_plans p ON p.id=t.plan_id JOIN production_demands d ON d.id=p.demand_id,json_each(p.plan,'$.nodes') n
 WHERE json_extract(n.value,'$.id')=t.node_id AND ( (SELECT e.assignee_id FROM production_execution_events e WHERE e.task_id=t.id AND e.action='assign' ORDER BY e.id DESC LIMIT 1)=?
 OR EXISTS(SELECT 1 FROM production_execution_events e WHERE e.task_id=t.id AND e.actor_id=? AND e.action IN ('finish','pause') AND EXISTS(SELECT 1 FROM production_execution_events s WHERE s.task_id=t.id AND s.action='start' AND s.actor_id=e.actor_id AND s.id<e.id AND NOT EXISTS(SELECT 1 FROM production_execution_events x WHERE x.task_id=t.id AND x.id>s.id AND x.id<e.id AND x.action IN ('finish','pause')))))`
const taskRef=r=>({task_id:r.task_id,demand_uid:r.demand_uid,job_number:r.job_number??null,sku:r.sku,title:r.title,department_id:r.department_id})
const ownTasks=id=>all(ownTaskSql+' ORDER BY t.id DESC LIMIT 100',id,id).map(taskRef)
function snapshot(values,employee,old=null){
 let dept=null
 if(values.department_id!==null){
  dept=departments().find(d=>d.id===values.department_id)|| (old?.department?.id===values.department_id?old.department:null)
  if(!dept)fail(400,'shift_department','Select an existing department or leave it unassigned.')
 }
 const refs=values.task_ids.map(id=>{
  const r=get(ownTaskSql+' AND t.id=?',employee,employee,id)
  const kept=old?.task_refs?.find(t=>t.task_id===id)
  if(!r&&!kept)fail(400,'shift_task','Select only your assigned or previously completed route tasks.')
  return r?taskRef(r):kept
 })
 return {minutes:values.minutes,department:dept,notes:values.notes,task_refs:refs}
}
const select=`SELECT s.*,(SELECT action FROM shift_summary_events WHERE summary_id=s.id ORDER BY revision DESC LIMIT 1) last_action,
 (SELECT max(revision) FROM shift_summary_events WHERE summary_id=s.id) revision FROM shift_summaries s`
const accessible=(uid,c)=>{const a=actor(c);if(!uuid(uid))missing();const s=get(select+' WHERE s.uid=?',uid);if(!s||(!c.manager&&s.employee_id!==a.id))missing();return s}
const readSnapshot=e=>{
 if(!e?.snapshot||sha(e.snapshot)!==e.snapshot_sha256)conflict('shift_integrity','Saved shift report failed integrity verification.')
 let data;try{data=JSON.parse(e.snapshot)}catch{conflict('shift_integrity','Saved shift report failed integrity verification.')}
 return data
}
const latestSnapshot=id=>get("SELECT * FROM shift_summary_events WHERE summary_id=? AND action IN ('submitted','corrected') ORDER BY revision DESC LIMIT 1",id)
const state=s=>s.last_action==='reviewed'?'reviewed':s.last_action==='correction_requested'?'correction_requested':'submitted'
const publicSummary=s=>({uid:s.uid,employee_id:s.employee_id,employee_name:s.employee_name,report_date:s.report_date,created_at:s.created_at,revision:s.revision,status:state(s),...readSnapshot(latestSnapshot(s.id))})
function detail(s,c){
 const latest=publicSummary(s),history=all('SELECT revision,action,actor_id,actor,created_at,reason,snapshot,snapshot_sha256 FROM shift_summary_events WHERE summary_id=? ORDER BY revision DESC LIMIT 100',s.id).map(e=>({revision:e.revision,action:e.action,actor_id:e.actor_id,actor:e.actor,created_at:e.created_at,reason:e.reason,...(e.snapshot?{snapshot:readSnapshot(e)}:{})}))
 return {report:latest,history,can_manage:!!c.manager,can_correct:true,actor_id:actor(c).id,options:{departments:departments(),task_refs:ownTasks(s.employee_id)}}
}
export function summaryOptions(c){const a=actor(c);return {today:todayIso(),can_manage:!!c.manager,actor_id:a.id,departments:departments(),task_refs:ownTasks(a.id),not_timesheet:true}}
export function listShiftSummaries(q,c){
 const a=actor(c);exact(q,['scope','from','to','before']);const scope=q.scope??'mine';if(!['mine','team'].includes(scope))invalid();if(scope==='team')manager(c)
 const to=date(q.to??todayIso()),from=date(q.from??shiftDate(to,-13));if(from>to||to>shiftDate(from,30))invalid()
 const before=q.before===undefined?Number.MAX_SAFE_INTEGER:Number(q.before);if(!positive(before)||q.before!==undefined&&!/^[1-9]\d*$/.test(q.before))invalid()
 const own=scope==='mine',rows=all(select+' WHERE s.report_date BETWEEN ? AND ? AND s.id<?'+(own?' AND s.employee_id=?':'')+' ORDER BY s.id DESC LIMIT 31',from,to,before,...(own?[a.id]:[]))
 const page=rows.slice(0,30);return {scope,from,to,items:page.map(publicSummary),next_before:rows.length>30?page.at(-1).id:null,can_manage:!!c.manager,not_timesheet:true}
}
export const getShiftSummary=(uid,c)=>detail(accessible(uid,c),c)
function append(id,revision,action,a,reason,values,req,signature){
 const serialized=values?canonical(values):null
 run(`INSERT INTO shift_summary_events(summary_id,revision,action,actor_id,actor,created_at,reason,snapshot,snapshot_sha256,request_id,request_hash) VALUES(?,?,?,?,?,?,?,?,?,?,?)`,id,revision,action,a.id,a.name,now(),reason,serialized,serialized?sha(serialized):null,req,signature)
}
const replay=(a,req,signature)=>{const e=get('SELECT * FROM shift_summary_events WHERE actor_id=? AND request_id=?',a.id,req);if(e&&e.request_hash!==signature)conflict('shift_request_conflict','Request identifier has already been used.');return e}
const find=id=>get(select+' WHERE s.id=?',id)
export function createShiftSummary(b,c){
 const a=actor(c);exact(b,['report_date','request_id',...fields]);const day=date(b.report_date),values=input(b);if(!uuid(b.request_id))invalid()
 const req=b.request_id.toLowerCase(),signature=hash({action:'submitted',employee:a.id,day,values})
 return tx(()=>{
  const prior=replay(a,req,signature);if(prior)return {...detail(find(prior.summary_id),c),replayed:true}
  if(get('SELECT 1 FROM shift_summaries WHERE employee_id=? AND report_date=?',a.id,day))conflict('shift_exists','A report already exists for this day. Open it to submit a correction.')
  const data=snapshot(values,a.id),id=Number(run('INSERT INTO shift_summaries(uid,employee_id,employee_name,report_date,created_at) VALUES(?,?,?,?,?)',randomUUID(),a.id,a.name,day,now()).lastInsertRowid)
  append(id,1,'submitted',a,'',data,req,signature);return {...detail(find(id),c),replayed:false}
 })
}
export function changeShiftSummary(uid,b,c){
 const a=actor(c);if(!b||!['corrected','reviewed','correction_requested'].includes(b.action))invalid();const correction=b.action==='corrected'
 exact(b,['action','expected_revision','request_id','reason',...(correction?fields:[])]);if(!positive(b.expected_revision)||!uuid(b.request_id))invalid();if(!correction)manager(c)
 const why=note(b.reason,500),values=correction?input(b):null,req=b.request_id.toLowerCase(),signature=hash({uid,action:b.action,revision:b.expected_revision,why,values})
 return tx(()=>{
  const s=accessible(uid,c),old=replay(a,req,signature);if(old){if(old.summary_id!==s.id)conflict('shift_request_conflict','Request identifier has already been used.');return {...detail(s,c),replayed:true}}
  if(s.revision!==b.expected_revision)conflict('shift_stale','Shift report changed. Open the latest version.')
  if(s.revision>=100)conflict('shift_limit','Shift report history reached its review limit.')
  if(!correction&&s.last_action===b.action)conflict('shift_stale','This review action is already recorded.')
  const data=correction?snapshot(values,s.employee_id,readSnapshot(latestSnapshot(s.id))):null
  append(s.id,s.revision+1,b.action,a,why,data,req,signature);return {...detail(find(s.id),c),replayed:false}
 })
}
