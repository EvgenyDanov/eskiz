import { listDemands, createDemand, cancelDemand } from './production-demand.mjs'

export function registerProductionDemandRoutes(app,{requireRole,hasRole}) {
  const manager=requireRole('manager'),actor=req=>({id:req.member?.id??null,name:req.member?.name||'Shop operator'})
  const handle=(fn,create=false)=>(req,res,next)=>{
    res.set('Cache-Control','private, no-store')
    try{const result=fn(req);res.status(create&&!result.replayed?201:200).json(result)}
    catch(e){if(e.status)return res.status(e.status).json({error:e.message,code:e.code||'demand_invalid'});next(e)}
  }
  app.get('/api/production-demands/job/:jobId',handle(req=>listDemands('job',req.params.jobId,req.query,hasRole(req,'manager'))))
  app.post('/api/production-demands/job/:jobId',manager,handle(req=>createDemand('job',req.params.jobId,req.body,actor(req)),true))
  app.get('/api/production-demands/stock',manager,handle(req=>listDemands('stock',null,req.query,true)))
  app.post('/api/production-demands/stock',manager,handle(req=>createDemand('stock',null,req.body,actor(req)),true))
  app.get('/api/production-demands/detached',manager,handle(req=>listDemands('detached',null,req.query,true)))
  app.post('/api/production-demands/:uid/cancel',manager,handle(req=>cancelDemand(req.params.uid,req.body,actor(req)),true))
}
