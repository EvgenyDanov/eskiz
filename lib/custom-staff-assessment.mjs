// Read-only checklist for the owner. Not a migration authorization, execution
// mechanism, identity proof, session revocation or cross-database snapshot.
import {get} from './db.mjs'
import {staffMigrationExecutionEvidence} from './production-execution.mjs'
import {staffMigrationAccountEvidence} from './tenants.mjs'
import {customAccessEnabled} from './custom-access-control.mjs'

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
export function registerStaffMigrationAssessment(app,{freshOwner}){
 app.get('/api/custom-access/staff-assessment/:id',(req,res,next)=>{
  res.set('Cache-Control','private, no-store')
  const site=String(req.headers['sec-fetch-site']||'').toLowerCase()
  if(req.method!=='GET'||req.headers.authorization||site&&site!=='same-origin'&&site!=='none'||!customAccessEnabled()||!freshOwner(req))
   return res.status(403).json({code:'custom_access_forbidden'})
  if(!/^[1-9][0-9]{0,15}$/.test(req.params.id)||!Number.isSafeInteger(Number(req.params.id))||Object.keys(req.query).length)
   return res.status(400).json({code:'custom_staff_assessment_invalid'})
  try{
   const result=readStaffMigrationAssessment(req.tenant.id,Number(req.params.id))
   if(!result)return res.status(404).json({code:'custom_staff_assessment_not_found'})
   if(!freshOwner(req))return res.status(403).json({code:'custom_access_forbidden'})
   return res.json(result)
  }catch(e){return next(e)}
 })
}
