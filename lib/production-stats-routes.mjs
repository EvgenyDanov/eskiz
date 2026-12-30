import {productionStats} from './production-stats.mjs'
import {productionWorkload} from './production-workload.mjs'
import {normHistoryFromQuery,saveOperationNorm,listOperationNorms} from './operation-planning-norms.mjs'
export function registerProductionStatsRoutes(app,{requireRole,uploads}){
 const normHandle=(fn,created=false)=>(req,res,next)=>{
  res.set('Cache-Control','private, no-store')
  try{res.status(created?201:200).json(fn(req))}
  catch(e){if(e.expose&&e.status)return res.status(e.status).json({error:e.message,code:e.code});next(e)}
 }
 app.get('/api/production/operation-norms',requireRole('manager'),normHandle(req=>listOperationNorms(req.query)))
 app.get('/api/production/operation-norm',requireRole('manager'),normHandle(req=>normHistoryFromQuery(req.query)))
 app.post('/api/production/operation-norm',requireRole('manager'),normHandle(req=>saveOperationNorm(req.body,{id:req.member?.id,name:req.member?.name}),true))
 app.get('/api/production/executions/workload',requireRole('manager'),(req,res,next)=>{
   res.set('Cache-Control','private, no-store')
   try{res.json(productionWorkload(req.query,{manager:true,actor:{id:req.member?.id,name:req.member?.name},uploads}))}
   catch(e){if(e.expose&&e.status)return res.status(e.status).json({error:e.message,code:e.code});next(e)}
 })
 app.get('/api/production/executions/stats',requireRole('manager'),(req,res,next)=>{
   res.set('Cache-Control','private, no-store')
   try{res.json(productionStats(req.query,{manager:true,actor:{id:req.member?.id,name:req.member?.name},uploads}))}
   catch(e){if(e.expose&&e.status)return res.status(e.status).json({error:e.message,code:e.code});next(e)}
 })
}
