import * as p from './picking.mjs'
export function registerPickingRoutes(app,{requireRole,hasRole,listMembers,broadcast}){
 const manager=requireRole('manager'),staff=requireRole('staff')
 const ctx=req=>{
  const members=req.tenant?listMembers(req.tenant.id).filter(m=>m.status==='active'&&['owner','manager','staff'].includes(m.role)).map(({id,name})=>({id,name})):[]
  const active=members.some(m=>m.id===req.member?.id)
  return {actor:{id:req.member?.id,name:req.member?.name||'Shop operator',active},manager:hasRole(req,'manager'),members}
 }
 const handle=(fn,write=false)=>(req,res,next)=>{
  res.set('Cache-Control','private, no-store')
  try{const r=fn(req,ctx(req));if(write&&!r.replayed)broadcast?.('inventory',{});res.status(write&&!r.replayed?201:200).json(r)}
  catch(e){if(e.status)return res.status(e.status).json({error:e.message,code:e.code||'picking_invalid'});next(e)}
 }
 app.get('/api/picking/members',manager,handle((_,c)=>p.listMembers(c)))
 app.get('/api/picking/tasks',staff,handle((req,c)=>p.listTasks(req.query,c)))
 app.post('/api/picking/tasks',manager,handle((req,c)=>p.createTask(req.body,c),true))
 app.get('/api/picking/tasks/:uid',staff,handle((req,c)=>p.readTask(req.params.uid,c)))
 app.get('/api/picking/tasks/:uid/units',staff,handle((req,c)=>p.listUnits(req.params.uid,c)))
 app.post('/api/picking/tasks/:uid/commands',staff,handle((req,c)=>p.taskCommand(req.params.uid,req.body,c),true))
}
