import {randomUUID,createHash} from 'node:crypto'
import {all,get,run,tx,now} from './db.mjs'
import {pageOptions} from './paging.mjs'
import {getPosition,postDocument} from './inventory.mjs'
import {command as storageCommand} from './storage.mjs'
import {command as handlingCommand,readUnit} from './handling-units.mjs'
import {cellReserved} from './picking-balances.mjs'
const fail=(msg,code='quarantine_invalid',status=400)=>{throw Object.assign(Error(msg),{code,status})}
const conflict=(msg,code='quarantine_conflict')=>fail(msg,code,409)
const missing=()=>fail('Defect report not found.','quarantine_not_found',404)
const integer=(v,min=1,max=Number.MAX_SAFE_INTEGER)=>{if(!Number.isSafeInteger(v)||v<min||v>max)fail('Invalid quarantine number.');return v}
const qty=v=>integer(v,1,1e12)
const uuid=v=>{if(typeof v!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v))fail('Invalid quarantine identifier.');return v}
const why=v=>{if(typeof v!=='string'||/[\u0000-\u001f\u007f]/.test(v)||!v.trim()||v.trim().length>500)fail('A defect reason is required.');return v.trim()}
const requestId=v=>{if(typeof v!=='string'||!/^[A-Za-z0-9._:-]{8,128}$/.test(v))fail('Invalid quarantine request ID.');return v}
const fields=(b,allowed)=>{if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).some(k=>!allowed.includes(k)))fail('Unsupported quarantine fields.');return b}
const hash=(a,b)=>createHash('sha256').update(JSON.stringify({actor:a.id,b})).digest('hex')
const actor=ctx=>{if(!Number.isSafeInteger(ctx.actor?.id)||ctx.actor.id<1||!ctx.actor.active)fail('An active signed-in employee is required.','quarantine_forbidden',403);return ctx.actor}
const manager=ctx=>{actor(ctx);if(!ctx.manager)fail('Warehouse manager access is required.','quarantine_forbidden',403)}
const selection=`SELECT r.*,w.name warehouse,v.sku,i.name item_name,i.unit,i.precision,d.uid demand_uid,d.job_number
 FROM quarantine_current r JOIN inventory_warehouses w ON w.id=r.warehouse_id
 JOIN inventory_variants v ON v.id=r.variant_id JOIN inventory_items i ON i.id=v.item_id
 LEFT JOIN production_demands d ON d.id=r.demand_id`
function findReport(uid){const r=get(selection+' WHERE r.uid=?',uuid(uid));if(!r)missing();return r}
function access(uid,ctx){const a=actor(ctx),r=findReport(uid);if(!ctx.manager&&r.reported_by!==a.id)missing();return r}
function present(r){const {id,demand_id,command_id,reporter,...safe}=r;return {...safe,display_code:'DEF-'+String(id).padStart(6,'0'),actor:reporter}}
function detail(r){
 const history=all(`SELECT c.kind,c.quantity_minor,c.actor,c.reason,c.created_at,c.revision,c.status,c.source_kind,c.source_uid,
   s.inventory_document_id FROM quarantine_commands c LEFT JOIN quarantine_scrap_links s ON s.command_id=c.id WHERE c.report_id=? ORDER BY c.revision DESC LIMIT 100`,r.id)
 return {...present(r),history,history_total:r.revision}
}
export function readReport(uid,ctx){return {report:detail(access(uid,ctx)),can_manage:!!ctx.manager}}
export function lookupReport(code,ctx){actor(ctx);if(typeof code!=='string'||!/^DEF-[0-9]{6,16}$/.test(code))fail('Invalid defect code.');const id=Number(code.slice(4));integer(id);if(code!=='DEF-'+String(id).padStart(6,'0'))fail('Invalid defect code.');const r=get('SELECT uid FROM quarantine_reports WHERE id=?',id);if(!r)missing();return readReport(r.uid,ctx)}
export function label(uid,ctx){const r=access(uid,ctx);return {uid:r.uid,display_code:'DEF-'+String(r.id).padStart(6,'0')}}
export function listReports(q,ctx){
 const a=actor(ctx),{page,pageSize}=pageOptions({page:q.page??1,pageSize:q.page_size??25}),filters=[],args=[]
 if(!ctx.manager){filters.push('r.reported_by=?');args.push(a.id)}
 if(q.status!==undefined){if(!['reported','quarantine','repair','closed','rejected'].includes(q.status))fail('Invalid quarantine status.');filters.push('r.status=?');args.push(q.status)}
 if(q.demand_uid!==undefined){filters.push('d.uid=?');args.push(uuid(q.demand_uid))}
 const where=filters.length?' WHERE '+filters.join(' AND '):''
 const total=get('SELECT count(*) n FROM quarantine_current r LEFT JOIN production_demands d ON d.id=r.demand_id'+where,...args).n
 return {rows:all(selection+where+" ORDER BY r.status IN ('closed','rejected'),r.created_at DESC,r.id DESC LIMIT ? OFFSET ?",...args,pageSize,(page-1)*pageSize).map(present),total,page,page_size:pageSize,pages:Math.max(1,Math.ceil(total/pageSize)),can_manage:!!ctx.manager}
}
function position(w,v){
 const p=getPosition({warehouse_id:String(w),variant_id:String(v)})
 if(!p.known)conflict('Record an initial verified count first.','inventory_unknown')
 return p
}
function activePosition(w,v){
 const p=position(w,v)
 if(p.warehouse_archived||p.variant_archived||p.item_archived)conflict('Inventory records are archived.','quarantine_scope')
 return p
}
export function sources(uid,ctx){manager(ctx);return sourceSet(access(uid,ctx))}
// A custom report identifies the actual received container, not just a SKU.
function receivedReportSource(r){
 const source=get(`SELECT h.id,h.display_code,e.id receipt_id,e.stock_revision,e.revision custody_revision,
 h.revision current_stock_revision,h.quantity_minor,q.id current_receipt_id,h.state
 FROM quarantine_custom_report_proofs p JOIN handling_custody_events e ON e.id=p.receipt_id
 JOIN handling_current h ON h.id=e.unit_id LEFT JOIN handling_custody_current q ON q.unit_id=h.id WHERE p.report_id=?`,r.id)
 if(!source)return null
 return {...source,current:source.state==='open'&&source.current_receipt_id===source.receipt_id&&source.current_stock_revision===source.stock_revision&&source.quantity_minor>=r.reported_minor}
}
function sourceSet(r){
 const p=position(r.warehouse_id,r.variant_id),source=receivedReportSource(r)
 if(source){
  const active=r.status==='reported'&&!p.warehouse_archived&&!p.variant_archived&&!p.item_archived&&source.current
  const u=active?readUnit(source.id):null
  return {position:{...p,unassigned_minor:null},cells:[],units:u?[{id:u.id,display_code:u.display_code,quantity_minor:u.quantity_minor,revision:u.revision,custody_revision:u.custody_revision,custody_state:u.custody_state,location_name:u.location_name}]:[],
   received_source:{unit_id:source.id,display_code:source.display_code,eligible:active,reason_code:active?null:'custom_defect_report_source_changed'}}
 }
 if(r.status!=='reported'||p.warehouse_archived||p.variant_archived||p.item_archived)return {position:p,cells:[],units:[]}
 const cells=all(`SELECT l.uid,l.path,l.name,s.quantity_minor,s.revision FROM storage_current s JOIN storage_locations l ON l.uid=s.location_uid
 WHERE s.warehouse_id=? AND s.variant_id=? AND s.quantity_minor>0 AND l.archived=0 AND l.kind='bin' ORDER BY l.path,l.uid LIMIT 10001`,r.warehouse_id,r.variant_id)
 if(cells.length>10000)conflict('Too many storage cells.','quarantine_limit')
 const availableCells=cells.map(c=>({...c,available_minor:c.quantity_minor-cellReserved(c.uid,r.variant_id)})).filter(c=>c.available_minor>0)
 const rows=r.demand_id?all(`SELECT id FROM handling_current WHERE demand_id=? AND warehouse_id=? AND variant_id=? AND state='open' AND quantity_minor>0 ORDER BY serial,id LIMIT 101`,r.demand_id,r.warehouse_id,r.variant_id):[]
 if(rows.length>100)conflict('Too many open containers.','quarantine_limit')
 const units=rows.map(u=>readUnit(u.id)).filter(u=>u.custody_state!=='in_transit').map(({id,display_code,quantity_minor,revision,custody_revision,custody_state,location_name})=>({id,display_code,quantity_minor,revision,custody_revision,custody_state,location_name}))
 return {position:p,cells:availableCells,units}
}
function record(r,revision,kind,status,quantity,q,release,scrap,request_id,fingerprint,a,reason,extra={}){
 return Number(run(`INSERT INTO quarantine_commands(report_id,revision,kind,status,quantity_minor,quarantined_minor,released_minor,scrapped_minor,
 request_id,fingerprint,actor_id,actor,reason,created_at,source_kind,source_uid,source_revision,custody_revision,storage_command_id,handling_command_id,position_revision)
 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
 r,revision,kind,status,quantity,q,release,scrap,request_id,fingerprint,a.id,a.name,reason,now(),extra.source_kind??null,extra.source_uid??null,
 extra.source_revision??null,extra.custody_revision??null,extra.storage_command_id??null,extra.handling_command_id??null,extra.position_revision??null).lastInsertRowid)
}
function finish(id,uid,ctx,reportAccess=access){
 const report=detail(reportAccess(uid,ctx));run('INSERT INTO quarantine_receipts(command_id,response) VALUES(?,?)',id,JSON.stringify(report))
 return {report,replayed:false,can_manage:!!ctx.manager}
}
function replay(request_id,fingerprint,ctx,expectedUid=null,reportAccess=access){
 const prior=get('SELECT r.uid,c.fingerprint,q.response FROM quarantine_commands c JOIN quarantine_reports r ON r.id=c.report_id LEFT JOIN quarantine_receipts q ON q.command_id=c.id WHERE c.request_id=?',request_id)
 if(!prior)return null
 reportAccess(prior.uid,ctx)
 if(prior.fingerprint!==fingerprint||expectedUid&&prior.uid!==expectedUid)conflict('Request ID already used with different data.','quarantine_request_conflict')
 if(!prior.response)conflict('Quarantine receipt is incomplete.','quarantine_integrity')
 return {report:JSON.parse(prior.response),replayed:true,can_manage:!!ctx.manager}
}
export function createReport(input,ctx){
 const a=actor(ctx),b=fields(input,['request_id','warehouse_id','variant_id','demand_uid','quantity_minor','reason'])
 const key=requestId(b.request_id),warehouse_id=integer(b.warehouse_id),variant_id=integer(b.variant_id),quantity_minor=qty(b.quantity_minor),reason=why(b.reason),demand_uid=b.demand_uid==null?null:uuid(b.demand_uid)
 const fingerprint=hash(a,{kind:'report',warehouse_id,variant_id,quantity_minor,reason,demand_uid})
 return tx(()=>{
  const prior=replay(key,fingerprint,ctx);if(prior)return prior
  activePosition(warehouse_id,variant_id)
  const d=demand_uid?get('SELECT id FROM production_demands WHERE uid=? AND variant_id=?',demand_uid,variant_id):null
  if(demand_uid&&!d)conflict('Demand and variant do not match.','quarantine_scope')
  const uid=randomUUID(),at=now(),id=Number(run('INSERT INTO quarantine_reports(uid,warehouse_id,variant_id,demand_id,reported_minor,reported_by,reporter,reason,created_at) VALUES(?,?,?,?,?,?,?,?,?)',
   uid,warehouse_id,variant_id,d?.id??null,quantity_minor,a.id,a.name,reason,at).lastInsertRowid)
  const command=record(id,1,'report','reported',quantity_minor,0,0,0,key,fingerprint,a,reason)
  return finish(command,uid,ctx)
 })
}
export function changeReport(uid,input,ctx){manager(ctx);return changeReportInternal(uid,input,ctx,access)}
// Restricted server entry: the separate all-warehouse accept grant is enforced
// under a fresh control lock by its own route, never through legacy manager.
export function acceptWarehouseReport(uid,input,ctx){
 if(input?.kind!=='accept')fail('Only acceptance is supported.','quarantine_forbidden',403)
 return changeReportInternal(uid,input,ctx,findReport)
}
function changeReportInternal(uid,input,ctx,reportAccess){
 const a=actor(ctx);uuid(uid)
 const b=fields(input,['request_id','kind','revision','reason','source_kind','source_uid','source_revision','custody_revision','quantity_minor','position_revision'])
 const key=requestId(b.request_id),kind=b.kind,revision=integer(b.revision),reason=why(b.reason)
 if(!['accept','reject','start_repair','release','scrap'].includes(kind))fail('Invalid quarantine command.')
 const canonical={kind,uid,revision,reason}
 const common=['request_id','kind','revision','reason']
 if(kind==='accept'){
  const source_kind=b.source_kind,source_revision=integer(b.source_revision);if(!['unassigned','cell','handling'].includes(source_kind))fail('Choose a confirmed source.')
  Object.assign(canonical,{source_kind,source_revision})
  if(source_kind==='unassigned')fields(b,[...common,'source_kind','source_revision'])
  else if(source_kind==='cell'){fields(b,[...common,'source_kind','source_uid','source_revision']);canonical.source_uid=uuid(b.source_uid)}
  else{fields(b,[...common,'source_kind','source_uid','source_revision','custody_revision']);canonical.source_uid=uuid(b.source_uid);canonical.custody_revision=integer(b.custody_revision,0)}
 }else if(kind==='release'||kind==='scrap'){
  fields(b,[...common,'quantity_minor',...(kind==='scrap'?['position_revision']:[])])
  canonical.quantity_minor=qty(b.quantity_minor);if(kind==='scrap')canonical.position_revision=integer(b.position_revision)
 }else fields(b,common)
 const fingerprint=hash(a,canonical)
 return tx(()=>{
  const r=reportAccess(uid,ctx),prior=replay(key,fingerprint,ctx,uid,reportAccess);if(prior)return prior
  if(r.revision!==revision)conflict('Defect report changed. Reload it.','quarantine_stale')
  const movementReason='Defect '+uid+': '+reason.slice(0,440)
  if(kind==='accept'){
   if(r.status!=='reported')conflict('Only a pending defect report can be accepted.','quarantine_state')
   const source=receivedReportSource(r)
   if(source&&(!source.current||canonical.source_kind!=='handling'||canonical.source_uid!==source.id||canonical.source_revision!==source.stock_revision||canonical.custody_revision!==source.custody_revision))
    conflict('The original received container changed or another source was selected. Manual review required.','custom_defect_report_source_changed')
   const p=activePosition(r.warehouse_id,r.variant_id),quantity=r.reported_minor
   const extra={source_kind:canonical.source_kind,source_revision:canonical.source_revision}
   if(canonical.source_kind==='unassigned'){
    if(p.revision!==canonical.source_revision)conflict('Stock changed. Reload the source.','quarantine_stale')
    if(quantity>p.unassigned_minor)conflict('Not enough confirmed unassigned stock.','quarantine_balance')
   }else if(canonical.source_kind==='cell'){
    const c=get(`SELECT l.warehouse_id,l.archived,l.kind,s.quantity_minor,s.revision FROM storage_locations l JOIN storage_current s ON s.location_uid=l.uid AND s.variant_id=? WHERE l.uid=?`,r.variant_id,canonical.source_uid)
    if(!c||c.warehouse_id!==r.warehouse_id||c.archived||c.kind!=='bin')conflict('Choose the exact active cell from this warehouse.','quarantine_scope')
    if(c.revision!==canonical.source_revision)conflict('Cell balance changed. Reload it.','quarantine_stale')
    if(quantity>c.quantity_minor-cellReserved(canonical.source_uid,r.variant_id))conflict('Cell stock is reserved or insufficient.','quarantine_balance')
    const moved=storageCommand({kind:'remove',request_id:'defect-cell:'+randomUUID(),variant_id:r.variant_id,quantity_minor:quantity,from_uid:canonical.source_uid,from_revision:c.revision,reason:movementReason},a)
    Object.assign(extra,{source_uid:canonical.source_uid,storage_command_id:moved.command.id})
   }else{
    if(!r.demand_id||!get('SELECT 1 FROM handling_current WHERE id=? AND demand_id=? AND warehouse_id=? AND variant_id=?',canonical.source_uid,r.demand_id,r.warehouse_id,r.variant_id))conflict('Choose the exact container for this demand, SKU and warehouse.','quarantine_scope')
    const unit=readUnit(canonical.source_uid)
    if(unit.state!=='open'||unit.custody_state==='in_transit')conflict('Container is closed or in transit. Confirm its receipt first.','quarantine_scope')
    if(unit.revision!==canonical.source_revision||unit.custody_revision!==canonical.custody_revision)conflict('Container or custody changed. Reload it.','quarantine_stale')
    if(quantity>unit.quantity_minor)conflict('Not enough stock in this container.','quarantine_balance')
    const moved=handlingCommand({kind:'unpack',request_id:'defect-unit:'+randomUUID(),unit_id:unit.id,revision:unit.revision,custody_revision:unit.custody_revision,quantity_minor:quantity,reason:movementReason},a)
    Object.assign(extra,{source_uid:unit.id,custody_revision:unit.custody_revision,handling_command_id:moved.command.id})
   }
   const id=record(r.id,revision+1,kind,'quarantine',quantity,quantity,0,0,key,fingerprint,a,reason,extra)
   return finish(id,uid,ctx,reportAccess)
  }
  if(kind==='reject'){
   if(r.status!=='reported')conflict('Only a pending defect report can be rejected.','quarantine_state')
   return finish(record(r.id,revision+1,kind,'rejected',0,0,0,0,key,fingerprint,a,reason),uid,ctx,reportAccess)
  }
  if(kind==='start_repair'){
   if(r.status!=='quarantine')conflict('Only accepted quarantine can enter repair.','quarantine_state')
   return finish(record(r.id,revision+1,kind,'repair',0,r.quarantined_minor,r.released_minor,r.scrapped_minor,key,fingerprint,a,reason),uid,ctx,reportAccess)
  }
  if(!['quarantine','repair'].includes(r.status))conflict('No accepted quarantine stock to dispose.','quarantine_state')
  const quantity=canonical.quantity_minor
  if(quantity>r.quarantined_minor)conflict('Quantity exceeds the quarantined stock.','quarantine_balance')
  const next=r.quarantined_minor-quantity,status=next===0?'closed':r.status
  if(kind==='release'){
   // Manager confirms goods are fit again; they return to unassigned stock, never automatic
   // demand reservation or physical receipt.
   return finish(record(r.id,revision+1,kind,status,quantity,next,r.released_minor+quantity,r.scrapped_minor,key,fingerprint,a,reason),uid,ctx,reportAccess)
  }
  const p=activePosition(r.warehouse_id,r.variant_id)
  if(p.revision!==canonical.position_revision)conflict('Physical position changed. Reload it.','quarantine_stale')
  // Q decreases first; physical issue then decreases P by the same exact quantity.
  // A failure in postDocument or link verification rolls back the outer transaction.
  const id=record(r.id,revision+1,kind,status,quantity,next,r.released_minor,r.scrapped_minor+quantity,key,fingerprint,a,reason,{position_revision:p.revision})
  const issued=postDocument({kind:'issue',request_id:'defect-scrap:'+randomUUID(),reason:movementReason,lines:[{warehouse_id:r.warehouse_id,variant_id:r.variant_id,quantity_minor:quantity,revision:p.revision}]},a)
  run('INSERT INTO quarantine_scrap_links(command_id,inventory_document_id) VALUES(?,?)',id,issued.document.id)
  return finish(id,uid,ctx,reportAccess)
 })
}

// Minimal data from the exact canonical quarantine record; no free legacy notes or identity.
const customDefectFail=(code,status=400)=>{throw Object.assign(Error(code),{code,status})}
function defectProjection(r,accept){
 if(!['reported','quarantine','repair','closed','rejected'].includes(r.status)||!Number.isSafeInteger(r.revision)||r.revision<1||
  !['reported_minor','quarantined_minor','released_minor','scrapped_minor'].every(k=>Number.isSafeInteger(r[k])&&r[k]>=0)||!r.reported_minor||
  !Number.isSafeInteger(r.precision)||r.precision<0||r.precision>3||
  (['reported','rejected'].includes(r.status)?r.quarantined_minor+r.released_minor+r.scrapped_minor!==0:r.quarantined_minor+r.released_minor+r.scrapped_minor!==r.reported_minor)||
  !get('SELECT 1 FROM quarantine_receipts WHERE command_id=?',r.command_id))customDefectFail('custom_defect_integrity',409)
 return {uid:r.uid,display_code:'DEF-'+String(r.id).padStart(6,'0'),warehouse_id:r.warehouse_id,warehouse:r.warehouse,sku:r.sku,item_name:r.item_name,unit:r.unit,precision:r.precision,
  job_number:typeof r.job_number==='string'&&/^JOB-[0-9]{1,15}$/.test(r.job_number)?r.job_number:null,status:r.status,
  reported_minor:r.reported_minor,quarantined_minor:r.quarantined_minor,released_minor:r.released_minor,scrapped_minor:r.scrapped_minor,
  revision:r.revision,created_at:r.created_at,source_kind:r.source_kind,can_accept:!!accept&&r.status==='reported'}
}
export function readWarehouseDefects({page,status},accept){
 const where=status?' WHERE r.status=?':'',args=status?[status]:[]
 const total=get('SELECT count(*) n FROM quarantine_current r'+where,...args).n
 return {rows:all(selection+where+" ORDER BY r.status IN ('closed','rejected'),r.created_at DESC,r.id DESC LIMIT 25 OFFSET ?",...args,(page-1)*25).map(r=>defectProjection(r,accept)),total,page,pages:Math.max(1,Math.ceil(total/25))}
}
export function readWarehouseDefect(uid,accept){return {report:defectProjection(findReport(uid),accept)}}
export function readWarehouseDefectSources(uid){
 const r=findReport(uid);defectProjection(r,true)
 const {position:p,cells,units,received_source}=sourceSet(r),active=r.status==='reported'&&!p.warehouse_archived&&!p.variant_archived&&!p.item_archived
 if(cells.length>1000)customDefectFail('custom_defect_source_limit',409)
 const blocked_in_transit_minor=active&&r.demand_id?get(`SELECT coalesce(sum(h.quantity_minor),0) n FROM handling_current h JOIN handling_custody_current c ON c.unit_id=h.id
 WHERE h.demand_id=? AND h.warehouse_id=? AND h.variant_id=? AND h.state='open' AND c.custody_state='in_transit'`,r.demand_id,r.warehouse_id,r.variant_id).n:0
 return {report_uid:r.uid,revision:r.revision,reported_minor:r.reported_minor,
  position:{active,revision:p.revision,unassigned_minor:active?p.unassigned_minor:null,reserved_minor:active?p.reserved_minor:null},
  cells:cells.map(({uid,path,name,quantity_minor,available_minor,revision})=>({uid,path,name,quantity_minor,available_minor,revision})),
  units,blocked_in_transit_minor,...(received_source?{received_source}:{})}
}
