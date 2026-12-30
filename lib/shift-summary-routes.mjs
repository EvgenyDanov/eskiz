import {summaryOptions,listShiftSummaries,getShiftSummary,createShiftSummary,changeShiftSummary} from './shift-summary.mjs'
import {tenantStore} from './db.mjs'
export function registerShiftSummaryRoutes(app,{hasRole}){
 const base='/api/production/shift-summaries'
 const handle=(fn,created=false)=>(req,res,next)=>{
  res.set('Cache-Control','private, no-store')
  const tenant=tenantStore.getStore()
  if(!req.member||!req.tenant||req.headers.authorization!==undefined||tenant?.tenant?.id!==req.tenant.id||!hasRole(req,'staff'))return res.status(403).json({code:'shift_auth',error:'Sign in as an employee.'})
  const ctx={actor:{id:req.member.id,name:req.member.name},manager:hasRole(req,'manager')}
  try{const data=fn(req,ctx);res.status(created&&!data.replayed?201:200).json(data)}catch(e){if(e.status&&e.expose)return res.status(e.status).json({code:e.code,error:e.message});next(e)}
 }
 app.get(base+'/options',handle((req,c)=>summaryOptions(c)))
 app.get(base,handle((req,c)=>listShiftSummaries(req.query,c)))
 app.post(base,handle((req,c)=>createShiftSummary(req.body,c),true))
 app.get(base+'/:uid',handle((req,c)=>getShiftSummary(req.params.uid,c)))
 app.post(base+'/:uid/events',handle((req,c)=>changeShiftSummary(req.params.uid,req.body,c),true))
}
