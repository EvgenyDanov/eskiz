import {listDepartmentAssignments,readDepartmentAssignment,changeExecutionTask} from './production-execution.mjs'
const base='/api/custom-workspace/assign-tasks'
const uuid='[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}'
const detail=new RegExp('^'+base+'/'+uuid+'/[1-9][0-9]*$')
export const customDepartmentAssignmentPath=(method,path)=>method==='GET'&&(path===base||detail.test(path))||method==='POST'&&detail.test(path)
const invalid=()=>{throw Object.assign(Error('custom_assignment_invalid'),{code:'custom_assignment_invalid',status:400})}
const taskId=req=>/^[1-9][0-9]*$/.test(req.params.task)&&Number.isSafeInteger(Number(req.params.task))?Number(req.params.task):invalid()
export function registerCustomDepartmentAssignmentRoutes(app,{access,wrap,securedMember,freshWorker,uploads}){
 const handle=fn=>wrap(req=>req.role==='custom'&&securedMember(req),(req,res)=>{
  const result=access.withDepartmentAssignAccess(req.tenant.id,req.member.id,()=>freshWorker(req),scope=>{
   const ctx={actor:{id:req.member.id,name:req.member.name},manager:false,uploads,
    departmentAssignment:{...scope,members:code=>access.departmentWorkMembers(req.tenant.id,code,req.member.id)}}
   return fn(req,ctx)
  })
  res.status(result.status||200).json(result.body)
 })
 app.get(base,handle((req,ctx)=>{
  if(Object.keys(req.query).some(k=>k!=='page')||req.query.page!==undefined&&(typeof req.query.page!=='string'||! /^[1-9][0-9]{0,3}$/.test(req.query.page)))invalid()
  return {body:listDepartmentAssignments(ctx,Number(req.query.page||1))}
 }))
 app.get(base+'/:uid/:task',handle((req,ctx)=>{
  if(Object.keys(req.query).length)invalid()
  return {body:readDepartmentAssignment(req.params.uid,taskId(req),ctx)}
 }))
 app.post(base+'/:uid/:task',handle((req,ctx)=>{
  if(Object.keys(req.query).length||req.body?.action!=='assign')invalid()
  const r=changeExecutionTask(req.params.uid,taskId(req),req.body,ctx)
  return {status:r.replayed?200:201,body:{...r.assignment,replayed:r.replayed}}
 }))
}
