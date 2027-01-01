import {tablerDeskSprite} from './tabler-desk-sprites.mjs'
import {listAssignedExecutions,getExecution,changeExecutionTask} from './production-execution.mjs'

// A fresh worker account never enters historical APIs. This is a deliberately small, exact
// method/path allowlist rather than a list of forbidden resources or a rank masquerading as staff.
const uid='[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}'
const detail=new RegExp('^/api/worker/tasks/'+uid+'$'), action=new RegExp('^/api/worker/tasks/'+uid+'/[1-9][0-9]*$')
const reads=new Set(['/worker','/worker-assets/desk.js','/worker-assets/desk.css','/icon.svg','/api/auth/me','/api/auth/profile','/api/worker/tasks'])
export const scopedWorkerPath=(method,path)=>{
 if(method==='GET')return reads.has(path)||detail.test(path)
 if(method==='POST')return path==='/api/auth/logout'||path==='/api/auth/password'||action.test(path)
 if(method==='PATCH')return path==='/api/auth/profile'
 return false
}
export function scopedWorkerGate(req,res,next){
 res.set('Cache-Control','private, no-store')
 const site=String(req.headers['sec-fetch-site']||'').toLowerCase()
 if(req.method!=='GET'&&site&&site!=='same-origin'&&site!=='none')return res.status(403).json({error:'Restricted production access.',code:'worker_forbidden'})
 if(req.headers.authorization)return res.status(403).json({error:'Restricted production access.',code:'worker_forbidden'})
 if(req.method==='GET'&&['/','/index.html','/login','/auth.html'].includes(req.path))return res.redirect(302,'/worker')
 if(!scopedWorkerPath(req.method,req.path))return res.status(403).json({error:'Restricted production access.',code:'worker_forbidden'})
 return next()
}
const quantity=q=>q?{unit:q.unit,precision:q.precision,quantity_minor:q.quantity_minor}:null
const schedule=p=>p?{local_start:p.local_start,local_end:p.local_end,timezone:p.timezone}:null
const task=t=>({task_id:t.task_id,title:t.title,department_id:t.department_id,department_name:t.department_name,quantity:quantity(t.quantity),completed_minor:t.completed_minor,remaining_minor:t.remaining_minor,available_minor:t.available_minor,state:t.state,running:t.running,planned_window:schedule(t.planned_window)})
const header=d=>({uid:d.uid,number:d.number,job_number:d.job_number,item_name:d.item_name,sku:d.sku,unavailable:d.unavailable===true})
export function detailProjection(e){
 return {...header(e.demand),held:!!e.held_reason,tasks:e.tasks.map(t=>task({...t,revision:t.revision,completed_minor:t.readiness.completed_minor,remaining_minor:t.readiness.remaining_minor,available_minor:e.held_reason?0:t.readiness.dependency_ceiling_minor,state:!t.readiness.remaining_minor?'complete':e.held_reason?'held':t.running?'running':t.readiness.dependency_ceiling_minor?'candidate':'blocked'})).map((row,i)=>({...row,revision:e.tasks[i].revision}))}
}
export function workerListProjection(q){
 return {page:q.page,truncated:q.truncated,rows:q.rows.map(d=>({...header(d),tasks:d.tasks.map(task)}))}
}
export function registerScopedWorkerRoutes(app,{uploads,scopedWorkerIdentity}){
 const handle=fn=>(req,res,next)=>{
  res.set('Cache-Control','private, no-store')
  if(req.role!=='worker'||req.member?.role!=='worker'||req.member?.status!=='active'||req.member?.tenant_id!==req.tenant?.id||!Number.isSafeInteger(req.member?.id))return res.status(403).json({error:'Restricted worker sign-in required.',code:'worker_forbidden'})
  const workerIdentity=scopedWorkerIdentity(req.tenant.id,req.member.id)
  if(!workerIdentity)return res.status(403).json({error:'Restricted worker sign-in required.',code:'worker_forbidden'})
  const ctx={actor:{id:req.member.id,name:req.member.name},workerIdentity,manager:false,members:[],uploads}
  try{const result=fn(req,ctx);res.status(result.status||200).json(result.body)}
  catch(e){if(e.status)return res.status(e.status).json({error:'Production task request could not be completed.',code:/^(execution_|demand_|spec_)[a-z0-9_]+$/.test(e.code||'')?e.code:'worker_task_failed'});next(e)}
 }
 app.get('/api/worker/tasks',handle((req,ctx)=>{
  if(Object.keys(req.query).some(k=>k!=='page'))return {status:400,body:{code:'worker_query_invalid'}}
  const q=listAssignedExecutions(ctx,req.query)
  return {body:workerListProjection(q)}
 }))
 app.get('/api/worker/tasks/:uid',handle((req,ctx)=>{
  if(Object.keys(req.query).length)return {status:400,body:{code:'worker_query_invalid'}}
  return {body:detailProjection(getExecution(req.params.uid,ctx))}
 }))
 app.post('/api/worker/tasks/:uid/:task',handle((req,ctx)=>{
  if(Object.keys(req.query).length||!req.is('application/json')||!['start','pause','finish'].includes(req.body?.action))return {status:400,body:{code:'worker_task_invalid'}}
  const r=changeExecutionTask(req.params.uid,Number(req.params.task),req.body,ctx)
  return {status:r.replayed?200:201,body:{execution:detailProjection(r.execution),replayed:r.replayed}}
 }))
}
export const workerShellHtml=footer=>`<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>ЭСКИЗ · Рабочее место</title><link rel="icon" href="/icon.svg"><link rel="stylesheet" href="/worker-assets/desk.css"></head><body>${tablerDeskSprite('worker')}<header><a href="/worker" class="brand">ЭСКИЗ</a><nav><button id="tasks">Мои задания</button><button id="profile">Профиль</button><button id="logout">Выйти</button></nav></header><main id="desk" aria-live="polite"><p>Загрузка…</p></main><footer>${footer}</footer><script type="module" src="/worker-assets/desk.js"></script></body></html>`
