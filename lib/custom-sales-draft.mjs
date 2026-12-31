import {all,get,run,tx,now,logActivity} from './db.mjs'
import {orderForDraftEdit} from './custom-sales-orders.mjs'
import {normalizeStructuredJobDraftHeader} from './structured-job-create.mjs'

const route='/api/custom-workspace/orders/:uid/draft'
const exactPath=/^\/api\/custom-workspace\/orders\/[a-f0-9]{32}\/draft$/
export const customSalesDraftPath=(method,path)=>['GET','PUT'].includes(method)&&exactPath.test(path)
const fail=(code,status=400)=>{throw Object.assign(Error(code),{code,status})}
const invalid=()=>fail('custom_order_draft_invalid')
const blocked=()=>fail('custom_order_draft_closed',409)
const allowedMetadata=new Set(['sales_order_identities','structured_job_create_receipts','activities','order_code_identities','order_code_suffix_index','custom_sales_order_draft_versions'])
const editDescription='Изменён черновик заказа сотрудником '
const ident=v=>'"'+v.replace(/"/g,'""')+'"'
// A dependency may be direct without a foreign key (old snapshots); include
// both explicit job identifiers and every schema FK to jobs. Table/column
// identifiers come only from the tenant's SQLite schema, never an HTTP value.
function hasDependency(id){
 const references=all(`SELECT DISTINCT m.name table_name,p.name column_name
 FROM sqlite_master m,pragma_table_info(m.name) p WHERE m.type='table' AND m.name!='jobs' AND p.name IN ('job_id','original_job_id')
 UNION SELECT DISTINCT m.name table_name,f."from" column_name
 FROM sqlite_master m,pragma_foreign_key_list(m.name) f WHERE m.type='table' AND m.name!='jobs' AND f."table"='jobs'`)
 for(const r of references){
  if(allowedMetadata.has(r.table_name))continue
  if(get('SELECT 1 FROM '+ident(r.table_name)+' WHERE '+ident(r.column_name)+'=? LIMIT 1',id))return true
 }
 return false
}
export function readUntouchedCustomOrderDraft(id,uid){
 const r=get(`SELECT j.*,v.revision,v.permanently_closed,c.request_id
 FROM jobs j JOIN sales_order_identities i ON i.job_id=j.id AND i.job_number=j.job_number
 JOIN custom_sales_order_creations c ON c.order_uid=i.order_uid
 JOIN structured_job_create_receipts s ON s.request_id=c.request_id AND s.job_id=j.id AND s.job_number=j.job_number AND s.actor_key='custom:'||c.member_uid
 JOIN sales_contact_identities ci ON ci.contact_uid=c.contact_uid AND ci.contact_id=j.contact_id
 JOIN custom_sales_order_draft_versions v ON v.order_uid=i.order_uid
 WHERE j.id=? AND i.order_uid=?`,id,uid)
 if(!r||r.permanently_closed||r.stage!=='new'||r.status!=='active'||r.estimate_id!==null||r.invoice_id!==null||r.ship_date||r.art_revision!==0||r.art_release_required!==0||r.assigned_to||r.art_files!=='[]')blocked()
 if(hasDependency(id)||get('SELECT 1 FROM order_code_identities WHERE job_id=? AND public_generation IS NOT NULL',id)
  ||get('SELECT 1 FROM shipping_scopes WHERE scope=?','job:'+id)
  ||get(`SELECT 1 FROM invoices WHERE direct_commercial IS NOT NULL AND CASE WHEN json_valid(direct_commercial) THEN
          (json_extract(direct_commercial,'$.job_id')=? OR json_extract(direct_commercial,'$.job_number')=?)
         ELSE contact_id=? END LIMIT 1`,id,r.job_number,r.contact_id))blocked()
 // Reject historical business activity before this migration, including any
 // stage changes reversed back to 'new' or removed artwork/records.
 const prefix='Job '+r.job_number+' created — '
 if(get(`SELECT 1 FROM activities WHERE job_id=? AND NOT (COALESCE(type,'')='job' AND
  (instr(COALESCE(description,''),?)=1 OR instr(COALESCE(description,''),?)=1)) LIMIT 1`,id,prefix,editDescription))blocked()
 // Do not leak or attempt to repair an unexpected legacy value in the editor.
 try{normalizeStructuredJobDraftHeader({title:r.title,due_date:r.due_date,notes:r.notes??''})}catch{blocked()}
 return {order_uid:uid,revision:r.revision,title:r.title,due_date:r.due_date,notes:r.notes??''}
}
function normalize(b){
 if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).length!==4||!['revision','title','due_date','notes'].every(k=>Object.hasOwn(b,k))||typeof b.revision!=='string'||!/^[a-f0-9]{32}$/.test(b.revision))invalid()
 try{return {revision:b.revision,...normalizeStructuredJobDraftHeader(b)}}catch(e){if(e.status===400)invalid();throw e}
}
export function registerCustomSalesDraftRoutes(app,{access,wrap,securedMember,freshWorker,effectiveWorkspaceAccess}){
 const handle=write=>wrap(req=>req.role==='custom'&&securedMember(req),(req,res)=>{
  if(Object.keys(req.query).length)invalid()
  const tenant=req.tenant.id,member=req.member.id,uid=req.params.uid
  const result=access.withSalesOrderEditAccess(tenant,member,()=>freshWorker(req),(_a,actorUid)=>tx(()=>{
   const a=effectiveWorkspaceAccess(access,tenant,member)
   if(!a)fail('custom_access_forbidden',403)
   const id=orderForDraftEdit(access,tenant,member,a,uid),prev=readUntouchedCustomOrderDraft(id,uid)
   if(!write)return prev
   const b=normalize(req.body)
   if(b.revision!==prev.revision)fail('custom_order_draft_stale',409)
   if(b.title===prev.title&&b.due_date===prev.due_date&&b.notes===prev.notes)return prev
   run('UPDATE jobs SET title=?,due_date=?,notes=?,updated_at=? WHERE id=?',b.title,b.due_date,b.notes,now(),id)
   logActivity('job',editDescription+member+' ('+actorUid+')',{job_id:id})
   const updated=readUntouchedCustomOrderDraft(id,uid)
   if(updated.revision===prev.revision)fail('custom_order_draft_stale',409)
   return updated
  }))
  res.json(result)
 })
 app.get(route,handle(false))
 app.put(route,handle(true))
}
