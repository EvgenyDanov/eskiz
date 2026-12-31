import {createHash} from 'node:crypto'
import {all,get,run,tx} from './db.mjs'
import {readOwnCustomHandoff} from './handling-custody.mjs'
import {createReport} from './quarantine.mjs'

const base='/api/custom-workspace/my-handoffs',exact=new RegExp('^'+base+'/[1-9][0-9]{0,15}/defects$')
export const customDefectReportPath=(method,path)=>['GET','POST'].includes(method)&&exact.test(path)
const fail=(code,status=400)=>{throw Object.assign(Error(code),{code,status})}
const invalid=()=>fail('custom_defect_report_invalid')
const integer=n=>Number.isSafeInteger(n)&&n>0
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex')
const fields=['request_id','stock_revision','custody_revision','quantity_minor','reason','physical_confirmed']
function normalize(b){
 if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).length!==fields.length||!fields.every(k=>Object.hasOwn(b,k))||
 typeof b.request_id!=='string'||!/^[A-Za-z0-9._:-]{16,120}$/.test(b.request_id)||!integer(b.stock_revision)||!integer(b.custody_revision)||
 !integer(b.quantity_minor)||b.quantity_minor>1e12||typeof b.reason!=='string'||!b.reason.trim()||b.reason.trim().length>500||
 /[\u0000-\u001f\u007f]/.test(b.reason)||b.physical_confirmed!==true)invalid()
 return {...b,reason:b.reason.trim()}
}
function review(id,scope){
 const {transfer}=readOwnCustomHandoff(id,scope)
 const receipt=get(`SELECT r.id,r.revision,r.stock_revision,r.quantity_minor,r.unit_id, h.demand_id,h.variant_id,h.warehouse_id,
 h.state,h.revision current_stock_revision,h.quantity_minor current_quantity,cu.id current_custody_id,d.uid demand_uid
 FROM handling_custody_events r JOIN handling_current h ON h.id=r.unit_id
 JOIN production_demands d ON d.id=h.demand_id
 LEFT JOIN handling_custody_current cu ON cu.unit_id=r.unit_id
 WHERE r.dispatch_id=? AND r.kind='receive' AND r.actor_id=? AND r.receiver_id=?`,id,scope.member_id,scope.member_id)
 const current=!!receipt&&receipt.current_custody_id===receipt.id&&receipt.state==='open'&&receipt.current_stock_revision===receipt.stock_revision&&receipt.current_quantity===receipt.quantity_minor&&receipt.quantity_minor>0&&
 !!get(`SELECT 1 FROM inventory_warehouses w JOIN inventory_variants v ON v.id=? JOIN inventory_items i ON i.id=v.item_id
 WHERE w.id=? AND w.archived=0 AND v.archived=0 AND i.archived=0 AND i.unit=? AND i.precision=?`,receipt.variant_id,receipt.warehouse_id,transfer.unit,transfer.precision)
 const rows=receipt?all(`SELECT q.uid,'DEF-'||printf('%06d',q.id) display_code,q.reported_minor,q.status,q.created_at
 FROM quarantine_custom_report_proofs p JOIN quarantine_current q ON q.id=p.report_id WHERE p.receipt_id=? AND p.account_uid=? ORDER BY q.id LIMIT 101`,receipt.id,scope.account_uid):[]
 if(rows.length>100)fail('custom_defect_report_limit',409)
 const pending=rows.reduce((n,r)=>n+(r.status==='reported'?r.reported_minor:0),0)
 const available=current?Math.max(0,receipt.quantity_minor-pending):0
 return {receipt,body:{dispatch_id:id,unit_id:transfer.unit_id,display_code:transfer.display_code,sku:transfer.sku,item_name:transfer.item_name,unit:transfer.unit,precision:transfer.precision,
  stock_revision:transfer.stock_revision,custody_revision:receipt?.revision??null,quantity_minor:transfer.quantity_minor,pending_minor:pending,available_minor:available,
  can_report:current&&available>0&&rows.length<100,reason_code:!current?'custom_defect_report_source_changed':available===0?'custom_defect_report_quantity':rows.length>=100?'custom_defect_report_limit':null,rows}}
}
export function registerCustomDefectReportRoutes(app,{access,wrap,securedMember,freshWorker,broadcast}){
 const handle=fn=>wrap(req=>req.role==='custom'&&securedMember(req),(req,res)=>{
  const result=access.withDefectReportAccess(req.tenant.id,req.member.id,()=>freshWorker(req),scope=>tx(()=>{
   const id=Number(req.params.id)
   if(!/^[1-9][0-9]{0,15}$/.test(req.params.id)||!integer(id)||Object.keys(req.query).length)invalid()
   return fn(req,scope,id,{actor:{id:req.member.id,name:req.member.name,active:true},manager:false})
  }))
  if(result.created)broadcast?.('inventory',{})
  res.status(result.status||200).json(result.body)
 })
 app.get(base+'/:id/defects',handle((req,scope,id)=>({body:review(id,scope).body})))
 app.post(base+'/:id/defects',handle((req,scope,id,ctx)=>{
  const b=normalize(req.body),state=review(id,scope),r=state.receipt,key='custom-defect-report:'+hash([scope.account_uid,id,b.request_id]),fingerprint=hash([id,b])
  const prior=get(`SELECT q.uid,p.receipt_id,p.account_uid,p.request_fingerprint FROM quarantine_commands c JOIN quarantine_reports q ON q.id=c.report_id
   LEFT JOIN quarantine_custom_report_proofs p ON p.report_id=q.id WHERE c.request_id=?`,key)
  if(prior){
   if(!r||prior.receipt_id!==r.id||prior.account_uid!==scope.account_uid||prior.request_fingerprint!==fingerprint)fail('custom_defect_report_conflict',409)
   const row=state.body.rows.find(q=>q.uid===prior.uid)
   if(!row)fail('custom_defect_report_integrity',409)
   return {body:{report:row,summary:state.body,replayed:true}}
  }
  if(!state.body.can_report)fail(state.body.reason_code,409)
  if(b.stock_revision!==r.stock_revision||b.custody_revision!==r.revision)fail('custom_defect_report_stale',409)
  if(b.quantity_minor>state.body.available_minor)fail('custom_defect_report_quantity',409)
  const result=createReport({request_id:key,warehouse_id:r.warehouse_id,variant_id:r.variant_id,demand_uid:r.demand_uid,quantity_minor:b.quantity_minor,reason:b.reason},ctx)
  if(result.replayed)fail('custom_defect_report_integrity',409)
  run('INSERT INTO quarantine_custom_report_proofs(report_id,receipt_id,account_uid,request_fingerprint) SELECT id,?,?,? FROM quarantine_reports WHERE uid=?',r.id,scope.account_uid,fingerprint,result.report.uid)
  const summary=review(id,scope).body,report=summary.rows.find(q=>q.uid===result.report.uid)
  if(!report)fail('custom_defect_report_integrity',409)
  return {status:201,created:true,body:{report,summary,replayed:false}}
 }))
}
