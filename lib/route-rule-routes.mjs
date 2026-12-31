import {resourceRegistry,resourceHistory,saveResource} from './production-resource-registry.mjs'
import {departmentRoster,saveDepartmentRoster} from './department-roster.mjs'
import {previewRouteRuleExample} from './route-rule-example.mjs'
import { listRouteRules,getRouteRules,saveRouteRules,previewDemandRoute } from './route-rule-service.mjs'
import {listDepartments,createDepartment,updateDepartment} from './department-registry.mjs'
import {getDepartmentCalendar,saveDepartmentCalendar,previewDepartmentCalendar} from './department-calendar.mjs'
import {releasePaymentPolicy,saveReleasePaymentPolicy} from './release-payment-policy.mjs'
export function registerRouteRuleRoutes(app,{requireRole,listMembers}){
  const manager=requireRole('manager')
  const handle=(fn,created=false)=>(req,res,next)=>{
    res.set('Cache-Control','private, no-store')
    try{const result=fn(req);res.status(created&&!result.replayed?201:200).json(result)}
    catch(e){if(e.status&&(e.expose||String(e.code||'').startsWith('demand_')))return res.status(e.status).json({error:e.message,code:e.code});next(e)}
  }
  app.get('/api/production/departments',manager,handle(()=>listDepartments()))
  app.post('/api/production/departments',manager,handle(req=>createDepartment(req.body),true))
  app.put('/api/production/departments/:code',manager,handle(req=>updateDepartment(req.params.code,req.body)))
  const team=req=>req.tenant&&listMembers?listMembers(req.tenant.id):null
  const resourceMember=(req,res,next)=>req.tenant&&Number.isSafeInteger(req.member?.id)&&req.member.id>0?next():res.status(403).set('Cache-Control','private, no-store').json({error:'Authenticated manager required.',code:'resource_forbidden'})
  app.get('/api/production/departments/:code/resources',manager,resourceMember,handle(req=>resourceRegistry(req.params.code,req.query)))
  app.get('/api/production/departments/:code/resources/:resource',manager,resourceMember,handle(req=>resourceHistory(req.params.code,req.params.resource,req.query)))
  app.post('/api/production/departments/:code/resources',manager,resourceMember,handle(req=>saveResource(req.params.code,req.body,{id:req.member.id,name:req.member.name}),true))
  app.get('/api/production/departments/:code/roster',manager,handle(req=>departmentRoster(req.params.code,team(req),req.query)))
  app.post('/api/production/departments/:code/roster',manager,handle(req=>saveDepartmentRoster(req.params.code,req.body,team(req),{id:req.member?.id,name:req.member?.name}),true))
  app.get('/api/production/departments/:code/calendar',manager,handle(req=>getDepartmentCalendar(req.params.code,req.query.revision)))
  app.post('/api/production/departments/:code/calendar',manager,handle(req=>saveDepartmentCalendar(req.params.code,req.body,{id:req.member?.id,name:req.member?.name}),true))
  app.get('/api/production/departments/:code/calendar/preview',manager,handle(req=>previewDepartmentCalendar(req.params.code,req.query)))
  app.get('/api/production/release-payment-policy',manager,handle(()=>releasePaymentPolicy()))
  app.post('/api/production/release-payment-policy',manager,handle(req=>saveReleasePaymentPolicy(req.body,{id:req.member?.id,name:req.member?.name}),true))
  app.post('/api/production/route-rule-example',manager,handle(req=>previewRouteRuleExample(req.body)))
  app.get('/api/production/route-rules',manager,handle(()=>listRouteRules()))
  app.get('/api/production/route-rules/:revision',manager,handle(req=>getRouteRules(/^[1-9]\d*$/.test(req.params.revision)?Number(req.params.revision):NaN)))
  app.post('/api/production/route-rules',manager,handle(req=>saveRouteRules(req.body,{id:req.member?.id,name:req.member?.name}),true))
  app.post('/api/production-demands/:uid/route-preview',manager,handle(req=>previewDemandRoute(req.params.uid,req.body)))
}
