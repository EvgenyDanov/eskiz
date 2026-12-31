import {readManufacturedReceipt,previewManufacturedReceipt,confirmManufacturedReceipt} from './manufactured-receipts.mjs'
import {executionInputs,prepareExecution,activateExecution,getExecution,changeExecutionTask,listAssignedExecutions,previewExecutionRebind,rebindExecution,getExecutionTaskSchedule,setExecutionTaskSchedule} from './production-execution.mjs'
export function registerProductionExecutionRoutes(app,{requireRole,hasRole,listMembers,scopedWorkerIdentity,customAccess,uploads}){
 const manager=requireRole('manager')
 const ctx=req=>{
  const manager=hasRole(req,'manager'),roster=req.tenant&&manager?[...listMembers(req.tenant.id,{includeScoped:true}),...(customAccess?.workMembers(req.tenant.id)||[])]:[]
  return {actor:{id:req.member?.id,name:req.member?.name||'Shop operator'},manager,
    members:roster.filter(m=>m.status==='active').map(({id,name})=>({id,name})),
    scopedMembers:new Set(roster.filter(m=>m.role==='worker'||m.role==='custom').map(m=>m.id)),
    workerIdentityFor:id=>req.tenant?(scopedWorkerIdentity?.(req.tenant.id,id)||customAccess?.workIdentity(req.tenant.id,id)):null,uploads}
 }
 const handle=(fn,created=false)=>(req,res,next)=>{
   res.set('Cache-Control','private, no-store')
   try{const r=fn(req,ctx(req));res.status(created&&!r.replayed?201:200).json(r)}
   catch(e){if(e.status&&(e.expose||/^(demand_|inventory_)/.test(String(e.code||''))))return res.status(e.status).json({error:e.message,code:e.code});next(e)}
 }
 const base='/api/production-demands/:uid/execution'
 app.get('/api/production/executions/mine',handle((req,c)=>listAssignedExecutions(c,req.query)))
 app.get(base,handle((req,c)=>getExecution(req.params.uid,c)))
 app.get(base+'/stock-receipts',manager,handle((req,c)=>readManufacturedReceipt(req.params.uid,c)))
 app.post(base+'/stock-receipts/preview',manager,handle((req,c)=>previewManufacturedReceipt(req.params.uid,req.body,c)))
 app.post(base+'/stock-receipts',manager,handle((req,c)=>confirmManufacturedReceipt(req.params.uid,req.body,c),true))
 app.get(base+'/inputs',manager,handle((req,c)=>executionInputs(req.params.uid,c)))
 app.post(base+'/preview',manager,handle((req,c)=>prepareExecution(req.params.uid,req.body,c)))
 app.get(base+'/rebind-preview',manager,handle((req,c)=>previewExecutionRebind(req.params.uid,c)))
 app.post(base+'/rebind',manager,handle((req,c)=>rebindExecution(req.params.uid,req.body,c),true))
 app.post(base,manager,handle((req,c)=>activateExecution(req.params.uid,req.body,c),true))
 app.get(base+'/tasks/:task/schedule',manager,handle((req,c)=>getExecutionTaskSchedule(req.params.uid,/^[1-9]\d*$/.test(req.params.task)?Number(req.params.task):NaN,c)))
 app.post(base+'/tasks/:task/schedule',manager,handle((req,c)=>setExecutionTaskSchedule(req.params.uid,/^[1-9]\d*$/.test(req.params.task)?Number(req.params.task):NaN,req.body,c),true))
 app.post(base+'/tasks/:task',handle((req,c)=>changeExecutionTask(req.params.uid,/^[1-9]\d*$/.test(req.params.task)?Number(req.params.task):NaN,req.body,c),true))
}
