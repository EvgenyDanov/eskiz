// Read-only checklist for the owner. Not a migration authorization, execution
// mechanism, identity proof, session revocation or cross-database snapshot.
import {all,get} from './db.mjs'
import {staffMigrationExecutionEvidence} from './production-execution.mjs'
import {staffMigrationAccountEvidence,customAccess} from './tenants.mjs'
import {customAccessEnabled,CUSTOM_CAPABILITIES,normalizeDepartmentCodes} from './custom-access-control.mjs'
import {projectWorkspaceAccess} from './custom-workspace.mjs'

const count=(sql,...args)=>{
 try{
  const n=get('SELECT count(*) n FROM ('+sql+' LIMIT 1001)',...args)?.n
  return Number.isSafeInteger(n)&&n>=0?{count:Math.min(n,1000),capped:n>1000}:{count:null,capped:false}
 }catch{return {count:null,capped:false}}
}
const detail=(id,e)=>({id,count:e.count,capped:e.capped})
const exact=(id,n)=>({id,count:n,capped:false})
const knownRoles=new Set(['owner','manager','staff','worker','custom'])
const scope=a=>a.role!=='staff'?'role_not_supported':a.status!=='active'?'account_not_active'
 :a.scoped_identity||a.custom_account.count!==0||a.custom_account.capped?'identity_not_verified':'ordinary_active_staff'
export function readStaffMigrationAssessment(tenantId,memberId){
 const a=staffMigrationAccountEvidence(tenantId,memberId)
 if(!a)return null
 const account_state=scope(a),checks=[]
 if(a.role==='staff'){
  const e=staffMigrationExecutionEvidence(memberId)
  checks.push(
   detail('legacy_tasks',count("SELECT 1 FROM production_tasks WHERE assigned_id=? AND status NOT IN ('done','skipped')",memberId)),
   exact('route_pending',e.pending),exact('route_unverified',e.unverified),
   detail('picking',count("SELECT 1 FROM picking_current p WHERE assigned_id=? AND (p.status!='closed' OR NOT EXISTS(SELECT 1 FROM picking_receipts r WHERE r.command_id=p.command_id))",memberId)),
   detail('handling_handoffs',count("SELECT 1 FROM handling_custody_current WHERE kind='dispatch' AND (receiver_id=? OR actor_id=?)",memberId,memberId)),
   detail('warehouse_transfers',count("SELECT 1 FROM warehouse_transfer_current w WHERE (receiver_id=? OR sender_id=?) AND (remaining_minor>0 OR NOT EXISTS(SELECT 1 FROM warehouse_transfer_receipts r WHERE r.command_id=w.command_id))",memberId,memberId)),
   detail('defects',count("SELECT 1 FROM quarantine_current q WHERE reported_by=? AND (status NOT IN ('closed','rejected') OR NOT EXISTS(SELECT 1 FROM quarantine_receipts r WHERE r.command_id=q.command_id))",memberId)),
   detail('shift_reports',count("SELECT 1 FROM shift_summaries s WHERE employee_id=? AND (SELECT action FROM shift_summary_events e WHERE e.summary_id=s.id ORDER BY revision DESC LIMIT 1) IS NOT 'reviewed'",memberId)),
   detail('costing',count("SELECT 1 FROM costing_operations WHERE member_id=? AND actual_minutes IS NULL",memberId)),
   detail('order_responsibility',count("SELECT 1 FROM sales_order_responsibility WHERE member_id=?",memberId)),
   detail('contact_responsibility',count("SELECT 1 FROM sales_contact_responsibility WHERE member_id=?",memberId)),
   detail('roster',count(`SELECT 1 FROM department_registry d JOIN department_roster_revisions r ON r.code=d.code
    AND r.revision=(SELECT max(x.revision) FROM department_roster_revisions x WHERE x.code=d.code)
    WHERE d.archived=0 AND EXISTS(SELECT 1 FROM json_each(r.members) m WHERE json_extract(m.value,'$.id')=?)`,memberId)),
   detail('slack_links',count("SELECT 1 FROM slack_operator_members WHERE member_id=?",memberId)),
   // This is an organization-wide ambiguity, NOT an assignment to the member.
   detail('free_text_orders',count("SELECT 1 FROM jobs WHERE status='active' AND trim(coalesce(assigned_to,''))!=''")),
   detail('sessions',a.sessions),detail('resets',a.resets),detail('keys',a.keys))
 }
 return {mode:'read_only_assessment',member:{id:a.id,role:knownRoles.has(a.role)?a.role:'unknown',
  status:['active','disabled'].includes(a.status)?a.status:'other'},account_state,checks,
  migration_available:false,assessment_complete:false,maintenance_required:true}
}
const fail=(code,status)=>{throw Object.assign(Error(code),{code,status})}
const invalid=()=>fail('custom_staff_assessment_invalid',400)
const revision=(value,allowZero=false)=>{
 if(typeof value!=='string'||!(allowZero?/^(0|[1-9][0-9]{0,15})$/:/^[1-9][0-9]{0,15}$/).test(value)||!Number.isSafeInteger(Number(value)))invalid()
 return Number(value)
}
const currentDepartments=()=>all('SELECT code,name,revision,archived,route_department_id FROM department_registry ORDER BY code')
const departmentPublic=d=>({code:d.code,name:d.name,revision:d.revision,route_mapped:!!d.route_department_id})
function staffScope(tenant,id){
 const a=staffMigrationAccountEvidence(tenant,id)
 if(!a)fail('custom_staff_assessment_not_found',404)
 if(scope(a)!=='ordinary_active_staff')fail('custom_staff_account_not_eligible',409)
 return {id:a.id,role:'staff',status:'active'}
}
function readRoleOptions(tenant,id){
 const member=staffScope(tenant,id)
 return {mode:'read_only_role_options',member,roles:customAccess.previewRoles(tenant),
  departments:currentDepartments().filter(d=>!d.archived).map(departmentPublic),migration_available:false}
}
function readRoleComparison(tenant,id,q){
 const member=staffScope(tenant,id)
 const keys=['role_id','role_revision','layout_revision','department_selection']
 if(Object.keys(q).length!==keys.length||keys.some(k=>!Object.hasOwn(q,k))||
  typeof q.role_id!=='string'||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(q.role_id)||
  typeof q.department_selection!=='string'||q.department_selection.length>5000)invalid()
 const role_revision=revision(q.role_revision),layout_revision=revision(q.layout_revision,true)
 const selected=q.department_selection===''?[]:q.department_selection.split(',').map(x=>{
  const parts=x.split('@');if(parts.length!==2)invalid()
  return {code:parts[0],revision:revision(parts[1])}
 })
 let department_codes
 try{department_codes=normalizeDepartmentCodes(selected.map(d=>d.code))}catch{invalid()}
 const role=customAccess.previewRole(tenant,q.role_id),departments=currentDepartments()
 if(role.revision!==role_revision||role.workspace_layout.revision!==layout_revision)fail('custom_staff_preview_stale',409)
 if(selected.some(d=>!departments.some(a=>a.code===d.code&&!a.archived&&a.revision===d.revision)))fail('custom_staff_preview_stale',409)
 const p=projectWorkspaceAccess({role_name:role.name,capabilities:role.grants,department_codes,workspace_layout:role.workspace_layout},departments)
 // This is a projection of today's configuration, not an assignment, simulated
 // session, authorization token, certificate of eligibility or complete legacy matrix.
 return {mode:'read_only_role_comparison',member,previous:{role:'staff',legacy_matrix_known:false},
  target:{role_id:role.id,role_name:role.name,role_revision:role.revision,layout_revision,
   departments:departments.filter(d=>department_codes.includes(d.code)).map(departmentPublic),
   configured_grants:role.grants,effective_grants:p.effective.capabilities,suppressed_grants:p.suppressed,
   not_granted:CUSTOM_CAPABILITIES.filter(c=>!role.grants.some(g=>g.id===c.id)).map(c=>c.id),
   workspace_layout:p.effective.workspace_layout},
  migration_available:false,assessment_complete:false,maintenance_required:true}
}
export function registerStaffMigrationAssessment(app,{freshOwner}){
 const read=(fn,queryAllowed=false)=>(req,res,next)=>{
  res.set('Cache-Control','private, no-store')
  const site=String(req.headers['sec-fetch-site']||'').toLowerCase()
  if(req.method!=='GET'||req.headers.authorization||site&&site!=='same-origin'&&site!=='none'||!customAccessEnabled()||!freshOwner(req))
   return res.status(403).json({code:'custom_access_forbidden'})
  if(!/^[1-9][0-9]{0,15}$/.test(req.params.id)||!Number.isSafeInteger(Number(req.params.id))||!queryAllowed&&Object.keys(req.query).length)
   return res.status(400).json({code:'custom_staff_assessment_invalid'})
  try{
   const result=fn(req.tenant.id,Number(req.params.id),req.query)
   if(!result)return res.status(404).json({code:'custom_staff_assessment_not_found'})
   if(!freshOwner(req))return res.status(403).json({code:'custom_access_forbidden'})
   return res.json(result)
  }catch(e){if(e.status)return res.status(e.status).json({code:/^custom_[a-z0-9_]+$/.test(e.code||'')?e.code:'custom_staff_assessment_invalid'});return next(e)}
 }
 app.get('/api/custom-access/staff-assessment/:id',read(readStaffMigrationAssessment))
 app.get('/api/custom-access/staff-assessment/:id/role-options',read(readRoleOptions))
 app.get('/api/custom-access/staff-assessment/:id/role-preview',read(readRoleComparison,true))
}
