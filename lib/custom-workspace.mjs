import {tablerDeskSprite} from './tabler-desk-sprites.mjs'
import {customPaykeeperPath} from './paykeeper-routes.mjs'
import {registerIssuedPrimaryDocumentRoutes,issuedPrimaryDocumentPath} from './issued-primary-documents.mjs'
import {registerCustomPrimaryDocumentRoutes,customPrimaryDocumentPath} from './custom-primary-documents.mjs'
import {registerCustomTaskArtworkRoutes,customOwnArtworkPath} from './custom-task-artwork.mjs'
import {registerCustomProcurementCancelRoutes,customProcurementCancelPath} from './custom-procurement-cancel.mjs'
import {registerCustomProcurementReceiveRoutes,customProcurementReceivePath} from './custom-procurement-receive.mjs'
import {registerCustomInvoicePrintRoutes,customInvoicePrintPath} from './custom-invoice-print.mjs'
import {registerCustomInvoiceIssueRoutes,customInvoiceIssuePath} from './custom-invoice-issue.mjs'
import {registerCustomPriceProposalRoutes,customPriceProposalPath} from './custom-invoice-proposals.mjs'
import {registerCustomFinanceInvoiceRoutes,customFinanceInvoicePath} from './custom-finance-invoices.mjs'
import {registerCustomProcurementConfirmRoutes,customProcurementConfirmPath} from './custom-procurement-confirm.mjs'
import {registerCustomProcurementCreateRoutes,customProcurementCreatePath} from './custom-procurement-create.mjs'
import {registerCustomProcurementRoutes,customProcurementPath} from './custom-procurement.mjs'
import {registerCustomSalesSpecRoutes,customSalesSpecPath} from './custom-sales-spec.mjs'
import {registerCustomDefectReportRoutes,customDefectReportPath} from './custom-defect-report.mjs'
import {registerCustomDefectReplacementRoutes,customDefectReplacementPath} from './custom-defect-replacement.mjs'
import {registerCustomDefectRoutes,customDefectPath} from './custom-defect.mjs'
import {registerCustomHandoffRoutes,customHandoffPath} from './custom-handoff.mjs'
import {registerCustomPickingWorkRoutes,customPickingWorkPath} from './custom-picking-work.mjs'
import {registerCustomPickingReadRoutes,customPickingReadPath} from './custom-picking-read.mjs'
import {registerCustomSalesDraftRoutes,customSalesDraftPath} from './custom-sales-draft.mjs'
import {registerCustomSalesChannelRoutes,customSalesChannelPath} from './custom-sales-channels.mjs'
import {registerCustomSalesContactCreateRoutes} from './custom-sales-contact-create.mjs'
import {registerCustomDepartmentAssignmentRoutes,customDepartmentAssignmentPath} from './custom-department-assign.mjs'
import {registerCustomSalesCreateRoutes} from './custom-sales-create.mjs'
import {registerCustomSalesContactRoutes} from './custom-sales-contacts.mjs'
import {registerCustomWarehouseRoutes,customWarehousePath} from './custom-warehouse.mjs'
import {registerCustomSalesOrderRoutes} from './custom-sales-orders.mjs'
import {listAssignedExecutions,getExecution,changeExecutionTask,readOwnTaskSpecification} from './production-execution.mjs'
import {detailProjection,workerListProjection} from './scoped-worker.mjs'
import {all,get} from './db.mjs'
import {customAccessEnabled,CUSTOM_CAPABILITIES} from './custom-access-control.mjs'
import {projectWorkspaceLayout} from './custom-workspace-layout.mjs'
const uuid='[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}'
const ownDetail=new RegExp('^/api/custom-workspace/my-tasks/'+uuid+'$')
const ownSpecification=new RegExp('^/api/custom-workspace/my-tasks/'+uuid+'/[1-9][0-9]*/specification$')
const ownAction=new RegExp('^/api/custom-workspace/my-tasks/'+uuid+'/[1-9][0-9]*$')
const contactDetail=/^\/api\/custom-workspace\/contacts\/[a-f0-9]{32}$/
const orderDetail=/^\/api\/custom-workspace\/orders\/[a-f0-9]{32}$/
const reads=new Set(['/custom-workspace','/custom-workspace/desk.js','/custom-workspace/desk.css','/custom-workspace/primary-document-drafts.js','/icon.svg','/api/auth/me','/api/auth/profile','/api/custom-workspace/cells','/api/custom-workspace/tasks','/api/custom-workspace/my-tasks','/api/custom-workspace/orders','/api/custom-workspace/contacts','/api/custom-workspace/order-catalog'])
const deny=res=>res.status(403).json({error:'Restricted workspace access.',code:'custom_access_forbidden'})
const fail=(code,status=400)=>{throw Object.assign(Error(code),{code,status})}
export function customWorkspaceGate(req,res,next){
 res.set('Cache-Control','private, no-store')
 const site=String(req.headers['sec-fetch-site']||'').toLowerCase()
 if(req.headers.authorization||req.method!=='GET'&&site&&site!=='same-origin'&&site!=='none')return deny(res)
 if(req.method==='GET'&&['/','/index.html','/login','/auth.html'].includes(req.path))return res.redirect(302,'/custom-workspace')
 if(issuedPrimaryDocumentPath(req.method,req.path)||customPaykeeperPath(req.method,req.path)||customInvoicePrintPath(req.method,req.path)||customInvoiceIssuePath(req.method,req.path)||customPrimaryDocumentPath(req.method,req.path)||customOwnArtworkPath(req.method,req.path)||customPriceProposalPath(req.method,req.path)||customFinanceInvoicePath(req.method,req.path)||customProcurementCancelPath(req.method,req.path)||customProcurementReceivePath(req.method,req.path)||customProcurementConfirmPath(req.method,req.path)||customProcurementCreatePath(req.method,req.path)||customProcurementPath(req.method,req.path)||customSalesSpecPath(req.method,req.path)||customDefectReportPath(req.method,req.path)||customDefectReplacementPath(req.method,req.path)||customDefectPath(req.method,req.path)||customHandoffPath(req.method,req.path)||customPickingWorkPath(req.method,req.path)||customPickingReadPath(req.method,req.path)||customSalesDraftPath(req.method,req.path)||customSalesChannelPath(req.method,req.path)||customDepartmentAssignmentPath(req.method,req.path)||customWarehousePath(req.method,req.path)||req.method==='GET'&&(reads.has(req.path)||ownDetail.test(req.path)||ownSpecification.test(req.path)||orderDetail.test(req.path)||contactDetail.test(req.path))||req.method==='POST'&&(['/api/auth/logout','/api/auth/password'].includes(req.path)||ownAction.test(req.path)||req.path==='/api/custom-workspace/orders'||req.path==='/api/custom-workspace/contacts')||req.method==='PATCH'&&req.path==='/api/auth/profile')return next()
 return deny(res)
}
const departments=()=>all('SELECT code,name,archived,route_department_id FROM department_registry ORDER BY code').map(d=>({...d,archived:!!d.archived}))
// Shared conditional capability projection. Preview does not create an account or
// invoke any real member authorization. All actual workspace routes keep using effective().
export function projectWorkspaceAccess(a,currentDepartments=departments()){
 const access_department_codes=currentDepartments.filter(d=>!d.archived&&a.department_codes.includes(d.code)).map(d=>d.code)
 const mapped=currentDepartments.filter(d=>!d.archived&&d.route_department_id!==null&&d.route_department_id!=='')
 const assigned=mapped.filter(d=>a.department_codes.includes(d.code))
 const departmentReason=c=>['production.tasks.read','production.tasks.assign'].includes(c.id)&&c.scope==='department'&&!assigned.length?'route_department_required'
  :['sales.orders.read','sales.orders.edit','sales.specifications.read','sales.specifications.preview','sales.contacts.read','sales.contacts.channels.read','sales.contacts.channels.edit'].includes(c.id)&&c.scope==='department'&&!access_department_codes.length?'department_required':null
 const visible=a.capabilities.filter(c=>!departmentReason(c))
 const capabilities=visible.filter(c=>(c.id!=='sales.orders.create'||(visible.some(g=>g.id==='sales.orders.read'&&['own','all'].includes(g.scope))&&visible.some(g=>g.id==='sales.contacts.read')))
  &&(c.id!=='production.tasks.specification.read'||visible.some(g=>g.id==='production.tasks.work'&&g.scope==='own'))
  &&(c.id!=='production.tasks.artwork.read'||['production.tasks.work','production.tasks.specification.read'].every(id=>visible.some(g=>g.id===id&&g.scope==='own')))
  &&(!['procurement.requests.create','procurement.requests.confirm','procurement.requests.receive','procurement.requests.cancel'].includes(c.id)||visible.some(g=>g.id==='procurement.requests.read'&&g.scope==='all'))
  &&(!['warehouse.defects.accept','warehouse.defects.replacement.request'].includes(c.id)||visible.some(g=>g.id==='warehouse.defects.read'&&g.scope==='all'))
  &&(!['handling.handoffs.receive','warehouse.defects.report'].includes(c.id)||visible.some(g=>g.id==='handling.handoffs.read'&&g.scope==='own'))
  &&(!['sales.orders.edit','sales.specifications.read','sales.specifications.preview','finance.invoice_proposals.prepare'].includes(c.id)||visible.some(g=>g.id==='sales.orders.read'))
  &&(!['finance.invoices.print','finance.invoices.issue','finance.paykeeper.links'].includes(c.id)||['sales.orders.read','sales.contacts.read'].every(id=>visible.some(g=>g.id===id)))
  &&(!['finance.primary_documents.prepare','finance.primary_documents.issue'].includes(c.id)||visible.some(g=>g.id==='sales.orders.read')&&visible.some(g=>g.id==='sales.contacts.read'))
  &&(c.id!=='sales.specifications.preview'||visible.some(g=>g.id==='sales.specifications.read'))
  &&(c.id!=='sales.contacts.create'||visible.some(g=>g.id==='sales.contacts.read'&&['own','all'].includes(g.scope)))
  &&(!c.id.startsWith('sales.contacts.channels.')||visible.some(g=>g.id==='sales.contacts.read')&&(c.id!=='sales.contacts.channels.edit'||visible.some(g=>g.id==='sales.contacts.channels.read'))))
 return {effective:{...a,capabilities,workspace_layout:projectWorkspaceLayout(a.workspace_layout,capabilities,CUSTOM_CAPABILITIES),mapped,assigned,access_department_codes},
  suppressed:a.capabilities.filter(g=>!capabilities.some(c=>c.id===g.id)).map(g=>({...g,reason:departmentReason(g)||'prerequisite_missing'}))}
}
export function effectiveWorkspaceAccess(access,tenant,member){
 const a=access.effective(tenant,member);return a?projectWorkspaceAccess(a).effective:null
}
function paging(req){
 if(Object.keys(req.query).some(k=>k!=='page')||req.query.page!==undefined&&!/^[1-9][0-9]{0,3}$/.test(req.query.page))fail('custom_page_invalid')
 return Number(req.query.page||1)
}
const pageResult=(rows,page,total)=>({rows,page,pages:Math.max(1,Math.ceil(total/25)),total})
export function registerCustomAccessRoutes(app,{access,directOrderReview,recordDirectInvoice,addCustomMember,isOwner,token,securedMember,freshWorker,freshOwner,freshLegacy,allocateInternalCode,uploads,broadcast}){
 const wrap=(guard,fn)=>(req,res,next)=>{
  res.set('Cache-Control','private, no-store')
  if(!customAccessEnabled()||!guard(req))return deny(res)
  if(req.method!=='GET'&&!req.is('application/json'))return res.status(400).json({code:'custom_access_invalid'})
  Promise.resolve().then(()=>fn(req,res)).catch(e=>{if(e.status)return res.status(e.status).json({code:/^(custom_|execution_|demand_|spec_|storage_|inventory_|picking_|custody_|handling_|quarantine_|replacement_)[a-z0-9_]+$/.test(e.code||'')?e.code:'custom_access_failed'});next(e)})
 }
 const owner=(fn)=>wrap(isOwner,fn)
 const available=()=>departments().filter(d=>!d.archived).map(d=>d.code)
 app.get('/api/custom-access',owner((req,res)=>{
  const t=req.tenant.id,r=access.summary(t)
  res.json({...r,accounts:r.accounts.map(a=>{const effective=effectiveWorkspaceAccess(access,t,a.id);return {...a,effective_capabilities:effective?.capabilities||[],workspace_layout:effective?.workspace_layout||projectWorkspaceLayout(null,[],CUSTOM_CAPABILITIES)}}),departments:departments().map(d=>({code:d.code,name:d.name,archived:d.archived,route_mapped:!!d.route_department_id}))})
 }))
 app.post('/api/custom-access/roles',owner((req,res)=>res.status(201).json(access.createRole(req.tenant.id,req.member,req.body))))
 app.patch('/api/custom-access/roles/:id',owner((req,res)=>res.json(access.updateRole(req.tenant.id,req.member,req.params.id,req.body))))
 app.patch('/api/custom-access/roles/:id/workspace',owner((req,res)=>res.json(access.updateLayout(req.tenant.id,req.member,req.params.id,req.body,()=>freshOwner(req)))))
 app.post('/api/custom-access/accounts',owner(async(req,res)=>res.status(201).json(await addCustomMember(req.tenant.id,req.member,token(req),req.body,available))))
 app.patch('/api/custom-access/accounts/:id',owner((req,res)=>res.json(access.updateAccount(req.tenant.id,req.member,Number(req.params.id),req.body,available()))))
 const desk=(cap,fn)=>wrap(req=>req.role==='custom'&&securedMember(req),(req,res)=>{
  if(['sales.orders.read','sales.contacts.read','sales.orders.create'].includes(cap)&&!freshWorker(req))return deny(res)
  const effective=effectiveWorkspaceAccess(access,req.tenant.id,req.member.id)
  const grant=effective?.capabilities.find(c=>c.id===cap)
  if(!grant)return deny(res)
  res.json(fn(req,effective,grant))
 })
 // This separate exact endpoint family uses the scoped worker's canonical business
 // functions and projection, never the broad department reader or legacy staff APIs.
 const own=fn=>wrap(req=>req.role==='custom'&&securedMember(req),(req,res)=>{
  // Advisory GET-only refresh. The same secured assignment scope is checked
  // every time; request headers cannot opt an execution mutation into cached proof.
  const workRead=req.method==='GET'?{background:req.get('X-Eskiz-Work-Poll')==='1',autoRefresh:true,manualRequired:false,hashBudget:8*1024*1024}:null
  const r=access.withWorkAccess(req.tenant.id,req.member.id,()=>freshWorker(req),workerIdentity=>{
   const ctx={actor:{id:req.member.id,name:req.member.name},manager:false,workerIdentity,members:[],uploads,workRead}
   return fn(req,ctx)
  })
  if(workRead){
   res.set('X-Eskiz-Work-Auto-Refresh',workRead.autoRefresh?'1':'0')
   if(workRead.manualRequired)return res.status(409).json({code:'custom_work_poll_manual',error:'Refresh the artwork and task state manually.'})
  }
  res.status(r.status||200).json(r.body)
 })
 app.get('/api/custom-workspace/my-tasks',own((req,ctx)=>{
  paging(req)
  return {body:workerListProjection(listAssignedExecutions(ctx,req.query))}
 }))
 app.get('/api/custom-workspace/my-tasks/:uid',own((req,ctx)=>{
  if(Object.keys(req.query).length||!new RegExp('^'+uuid+'$').test(req.params.uid))fail('custom_task_invalid')
  return {body:detailProjection(getExecution(req.params.uid,ctx))}
 }))
 app.get('/api/custom-workspace/my-tasks/:uid/:task/specification',wrap(req=>req.role==='custom'&&securedMember(req),(req,res)=>{
  const taskId=Number(req.params.task)
  if(Object.keys(req.query).length||!new RegExp('^'+uuid+'$').test(req.params.uid)||! /^[1-9][0-9]*$/.test(req.params.task)||!Number.isSafeInteger(taskId))fail('custom_task_invalid')
  const result=access.withOwnTaskSpecificationAccess(req.tenant.id,req.member.id,()=>freshWorker(req),workerIdentity=>
   readOwnTaskSpecification(req.params.uid,taskId,{actor:{id:req.member.id},manager:false,workerIdentity,uploads}))
  res.json(result)
 }))
 app.post('/api/custom-workspace/my-tasks/:uid/:task',own((req,ctx)=>{
  if(Object.keys(req.query).length||!new RegExp('^'+uuid+'$').test(req.params.uid)||! /^[1-9][0-9]*$/.test(req.params.task)||!['start','pause','finish'].includes(req.body?.action))fail('custom_task_invalid')
  const r=changeExecutionTask(req.params.uid,Number(req.params.task),req.body,ctx)
  return {status:r.replayed?200:201,body:{execution:detailProjection(r.execution),replayed:r.replayed}}
 }))
 const salesCreate=fn=>wrap(req=>req.role==='custom'&&securedMember(req),(req,res)=>{
  const result=access.withSalesOrderCreateAccess(req.tenant.id,req.member.id,()=>freshWorker(req),(a,uid)=>fn(req,a,uid))
  res.status(result.status).json(result.body)
 })
 registerCustomSalesCreateRoutes(app,{access,desk,create:salesCreate,allocateInternalCode})
 registerCustomSalesOrderRoutes(app,{access,owner,desk,freshOwner})
 registerCustomSalesContactRoutes(app,{access,owner,desk,freshOwner})
 const contactCreate=fn=>wrap(req=>req.role==='custom'&&securedMember(req),(req,res)=>{
  const result=access.withSalesContactCreateAccess(req.tenant.id,req.member.id,()=>freshWorker(req),(a,uid)=>fn(req,a,uid))
  res.status(result.status).json(result.body)
 })
 registerCustomSalesDraftRoutes(app,{access,wrap,securedMember,freshWorker,effectiveWorkspaceAccess})
 registerCustomSalesChannelRoutes(app,{access,wrap,securedMember,freshWorker,effectiveWorkspaceAccess})
 registerCustomSalesContactCreateRoutes(app,{access,create:contactCreate})
 registerCustomProcurementCancelRoutes(app,{access,wrap,securedMember,freshWorker})
 registerCustomProcurementReceiveRoutes(app,{access,wrap,securedMember,freshWorker,broadcast})
 registerCustomInvoicePrintRoutes(app,{access,wrap,securedMember,freshWorker,effectiveWorkspaceAccess,owner,freshOwner})
 registerCustomInvoiceIssueRoutes(app,{access,wrap,securedMember,freshWorker,effectiveWorkspaceAccess,directOrderReview,recordDirectInvoice})
 registerCustomPriceProposalRoutes(app,{access,wrap,securedMember,freshWorker,effectiveWorkspaceAccess,owner,freshOwner,directOrderReview})
 registerCustomPrimaryDocumentRoutes(app,{access,wrap,securedMember,freshWorker,freshLegacy,effectiveWorkspaceAccess})
 registerIssuedPrimaryDocumentRoutes(app,{access,wrap,securedMember,freshWorker,freshLegacy,effectiveWorkspaceAccess})
 registerCustomFinanceInvoiceRoutes(app,{access,wrap,securedMember,freshWorker})
 registerCustomProcurementConfirmRoutes(app,{access,wrap,securedMember,freshWorker})
 registerCustomProcurementCreateRoutes(app,{access,wrap,securedMember,freshWorker})
 registerCustomProcurementRoutes(app,{access,wrap,securedMember,freshWorker})
 registerCustomSalesSpecRoutes(app,{access,wrap,securedMember,freshWorker,effectiveWorkspaceAccess})
 registerCustomDefectReportRoutes(app,{access,wrap,securedMember,freshWorker,broadcast})
 registerCustomDefectReplacementRoutes(app,{access,wrap,securedMember,freshWorker,broadcast})
 registerCustomDefectRoutes(app,{access,wrap,securedMember,freshWorker,broadcast})
 registerCustomTaskArtworkRoutes(app,{access,owner,wrap,securedMember,freshOwner,freshWorker,uploads})
 registerCustomHandoffRoutes(app,{access,wrap,securedMember,freshWorker,owner,freshOwner})
 registerCustomPickingWorkRoutes(app,{access,wrap,securedMember,freshWorker,owner,freshOwner,broadcast})
 registerCustomPickingReadRoutes(app,{access,wrap,securedMember,freshWorker})
 registerCustomWarehouseRoutes(app,{access,wrap,securedMember,freshWorker,broadcast})
 registerCustomDepartmentAssignmentRoutes(app,{access,wrap,securedMember,freshWorker,uploads})
 app.get('/api/custom-workspace/tasks',desk('production.tasks.read',(req,a,grant)=>{
  const page=paging(req), codes=(grant.scope==='all'?a.mapped:a.assigned).map(d=>d.code)
  if(!codes.length)return pageResult([],page,0)
  const sql=` FROM production_execution_tasks t JOIN production_execution_plans p ON p.id=t.plan_id JOIN production_demands d ON d.id=p.demand_id
    LEFT JOIN jobs j ON j.id=d.job_id JOIN json_each(p.plan,'$.nodes') n ON json_extract(n.value,'$.id')=t.node_id
    JOIN department_registry r ON r.route_department_id=json_extract(n.value,'$.department_id') AND r.archived=0
    WHERE r.code IN (SELECT value FROM json_each(?)) AND (d.kind='stock_replenishment' OR j.status='active')
      AND NOT EXISTS(SELECT 1 FROM production_demand_events c WHERE c.demand_id=d.id AND c.action='cancelled')`
  const keys=JSON.stringify(codes),total=get('SELECT count(*) n'+sql,keys).n
  const rows=all(`SELECT t.id task_id,r.code department_code,r.name department_name,json_extract(n.value,'$.title') title,d.sku,d.item_name,d.job_number,
   json_extract(n.value,'$.quantity.quantity_minor') quantity_minor,json_extract(n.value,'$.quantity.unit') unit,json_extract(n.value,'$.quantity.precision') precision,
   COALESCE((SELECT SUM(e.reported_minor) FROM production_execution_events e WHERE e.task_id=t.id AND e.action='finish'),0) completed_minor,
   p.plan_sha256 expected_hash,json_extract(p.plan,'$.plan_sha256') saved_hash`+sql+' ORDER BY t.id LIMIT 25 OFFSET ?',keys,25*(page-1))
  return pageResult(rows.map(({expected_hash,saved_hash,...r})=>{
   if(expected_hash!==saved_hash||!Number.isSafeInteger(r.quantity_minor)||r.quantity_minor<=0||!Number.isSafeInteger(r.completed_minor)||r.completed_minor<0||r.completed_minor>r.quantity_minor)fail('custom_task_integrity',409)
   return r
  }),page,total)
 }))
}
export const customWorkspaceHtml=footer=>`<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>ЭСКИЗ · Рабочее место</title><link rel="icon" href="/icon.svg"><link rel="stylesheet" href="/custom-workspace/desk.css"><script type="module" src="/custom-workspace/desk.js"></script></head><body>${tablerDeskSprite('custom')}<main id="custom-desk"></main><footer>${footer}</footer></body></html>`
