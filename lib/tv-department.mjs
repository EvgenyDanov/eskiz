// Namespaced department identities: legacy tasks explicitly store a department name, while
// reviewed routes explicitly store a stable department_id. Never guess a link between them.
import {all,get,todayIso,utcStartOfLocalDay} from './db.mjs'
import {departmentLabels} from './department-registry.mjs'
import {taskBlock} from './production.mjs'
import {planDates,validDate} from './production-timing.mjs'
import {departmentExecutionRows} from './production-execution.mjs'

const MAX_DEPARTMENTS=1000,MAX_TASKS=5000,PER_COLUMN=8
const fail=(status,code,message)=>{throw Object.assign(Error(message),{status,code,expose:true})}
const tooLarge=()=>fail(422,'tv_department_limit','Department snapshot exceeds its safe size limit.')
const activePlan=`d.kind='stock_replenishment' OR EXISTS(SELECT 1 FROM jobs j WHERE j.id=d.job_id AND j.status='active')`
const usablePlan=`(${activePlan}) AND NOT EXISTS(SELECT 1 FROM production_demand_events e WHERE e.demand_id=d.id AND e.action='cancelled')`
export function rawTvDepartments(){
 const legacy=all(`SELECT department FROM (
 SELECT DISTINCT department FROM production_tasks t JOIN jobs j ON j.id=t.job_id WHERE j.status='active'
 UNION SELECT DISTINCT json_extract(s.value,'$.department') FROM production_templates t,json_each(t.steps) s WHERE t.archived=0
 ) WHERE typeof(department)='text' AND length(department) BETWEEN 1 AND 60 LIMIT ?`,MAX_DEPARTMENTS+1)
 const route=all(`SELECT department FROM (
 SELECT DISTINCT json_extract(o.value,'$.department_id') department FROM
 (SELECT rules FROM route_rule_versions ORDER BY revision DESC LIMIT 1) v,json_each(v.rules,'$.operations') o
 UNION SELECT DISTINCT json_extract(n.value,'$.department_id') FROM production_execution_plans p
 JOIN production_demands d ON d.id=p.demand_id,json_each(p.plan,'$.nodes') n WHERE ${usablePlan}
 ) WHERE typeof(department)='text' AND length(department) BETWEEN 1 AND 80 LIMIT ?`,MAX_DEPARTMENTS+1)
 if(legacy.length+route.length>MAX_DEPARTMENTS)tooLarge()
 return {departments:[...legacy.map(r=>({id:'legacy:'+r.department,label:r.department,source:'legacy'})),...route.map(r=>({id:'route:'+r.department,label:r.department,source:'route'}))]
  .sort((a,b)=>a.label.localeCompare(b.label)||a.id.localeCompare(b.id))}
}
export function tvDepartments(){
 const mapped=departmentLabels()
 return {departments:rawTvDepartments().departments.map(d=>{
  const m=mapped.get(d.id)
  return m?{...d,display_name:m.name,registry_code:m.code}:d
 })}
}
function selectedDepartment(raw){
 if(typeof raw!=='string'||raw.length>88||/[\u0000-\u001f\u007f]/.test(raw)||! /^(legacy|route):.+$/.test(raw))
  fail(400,'tv_department_invalid','Invalid department identifier.')
 const match=tvDepartments().departments.find(d=>d.id===raw)
 if(!match)fail(404,'tv_department_missing','Department not found.')
 return match
}
const age=(due,today)=>validDate(due)?Math.round((Date.parse(today+'T12:00:00Z')-Date.parse(due+'T12:00:00Z'))/864e5):null
const day=(today,offset)=>new Date(Date.parse(today+'T12:00:00Z')+offset*864e5).toISOString().slice(0,10)
const weekBounds=today=>({from:utcStartOfLocalDay(day(today,-6)),to:utcStartOfLocalDay(day(today,1))})
function legacyRows(department,today,{from,to}){
 const tasks=all(`SELECT t.*,p.timing workflow_timing FROM production_tasks t
 JOIN production_jobs p ON p.job_id=t.job_id JOIN jobs j ON j.id=t.job_id
 WHERE t.department=? AND t.status='pending' AND j.status='active'
 ORDER BY j.rush DESC,t.position,t.id LIMIT ?`,department,MAX_TASKS+1)
 if(tasks.length>MAX_TASKS)tooLarge()
 const rows=[],jobs=new Map()
 for(const task of tasks){
  let j=jobs.get(task.job_id)
  if(!j){j=get('SELECT * FROM jobs WHERE id=?',task.job_id);const previous=get("SELECT id,position,status FROM production_tasks WHERE job_id=? AND status='pending' ORDER BY position,id LIMIT 1",task.job_id);j.earliest=previous?[previous]:[];jobs.set(j.id,j)}
  const t=planDates(JSON.parse(task.workflow_timing||'{}'),[task]).tasks[0]
  const due_date=validDate(t.planned_due_date)?t.planned_due_date:null
  // Use the same authorization/dependency conditions as production; never display payment data
  // or unrelated prerequisite names. A legacy "pending" task has no recorded running session.
  const stage=taskBlock(j,t,j.earliest)?'waiting':'ready'
  rows.push({id:'legacy:'+t.id,job_number:j.job_number||'',title:t.title,stage,due_date,late:age(due_date,today),rush:!!j.rush,pieces:null})
 }
 const completed=get(`SELECT count(*) n FROM production_tasks WHERE department=? AND status='done'
 AND completed_at>=? AND completed_at<?`,department,from,to).n
 return {rows,completed_week:completed}
}
export function tvDepartmentSnapshot(raw,{manager=false,memberId=null,uploads,today=todayIso()}={}){
 const department=selectedDepartment(raw),identity=department.id.slice(department.source.length+1)
 const bounds=weekBounds(today)
 const result=department.source==='legacy'?legacyRows(identity,today,bounds):departmentExecutionRows(identity,{manager,memberId,uploads,...bounds,maxTasks:MAX_TASKS})
 const rows=result.rows.sort((a,b)=>Number(b.rush)-Number(a.rush)||Number(a.due_date===null)-Number(b.due_date===null)||String(a.due_date).localeCompare(String(b.due_date))||a.id.localeCompare(b.id))
 const columns=[['ready','Ready'],['running','In progress'],['waiting','Waiting']].map(([key,label])=>{
  const list=rows.filter(r=>r.stage===key)
  return {key,label,count:list.length,pieces:null,late:list.filter(r=>r.late>0).length,jobs:list.slice(0,PER_COLUMN),more:Math.max(0,list.length-PER_COLUMN)}
 })
 const due_today=rows.filter(r=>r.due_date===today),overdue=rows.filter(r=>r.late>0).sort((a,b)=>b.late-a.late)
 return {mode:'department',department,today,generated_at:new Date().toISOString(),
  visibility:department.source==='route'&&!manager?'assigned_execution_tasks':'department',
  stats:{active_tasks:rows.length,ready:columns[0].count,running:columns[1].count,waiting:columns[2].count,completed_week:result.completed_week,due_today:due_today.length,overdue:overdue.length},
  columns,due_today:due_today.slice(0,10),overdue:overdue.slice(0,10),recent:[],money:null}
}
