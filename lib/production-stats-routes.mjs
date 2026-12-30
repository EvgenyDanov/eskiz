import {productionStats} from './production-stats.mjs'
import {productionWorkload} from './production-workload.mjs'
export function registerProductionStatsRoutes(app,{requireRole,uploads}){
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
