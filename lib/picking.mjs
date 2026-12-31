import {currentPickingProof,pickingOwnScope} from './custom-picking-proof.mjs'
import {randomUUID,createHash} from 'node:crypto'
import {all,get,run,tx,now} from './db.mjs'
import {pageOptions} from './paging.mjs'
import {getOpenDemand} from './production-demand.mjs'
import {materialDemandSourceOpen} from './spec-material-source.mjs'
import {replacementAllocated} from './replacement-balances.mjs'
import {cellReserved,demandReserved} from './picking-balances.mjs'
import {command as storageCommand} from './storage.mjs'
import {command as handlingCommand,readUnit} from './handling-units.mjs'
const fail=(msg,code='picking_invalid',status=400)=>{throw Object.assign(Error(msg),{code,status})}
const conflict=(msg,code='picking_conflict')=>fail(msg,code,409)
const missing=()=>fail('Picking task not found.','picking_not_found',404)
const integer=(v,min=1,max=Number.MAX_SAFE_INTEGER)=>{if(!Number.isSafeInteger(v)||v<min||v>max)fail('Invalid picking number.');return v}
const qty=(v,min=1)=>integer(v,min,1e12)
const uuid=v=>{if(typeof v!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v))fail('Invalid picking identifier.');return v}
const reason=v=>{if(typeof v!=='string'||/[\u0000-\u001f\u007f]/.test(v)||!v.trim()||v.trim().length>500)fail('A picking reason is required.');return v.trim()}
const requestId=v=>{if(typeof v!=='string'||!/^[A-Za-z0-9._:-]{8,128}$/.test(v))fail('Invalid picking request ID.');return v}
const fields=(b,allowed)=>{if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).some(k=>!allowed.includes(k)))fail('Unsupported picking fields.');return b}
const hash=(actor,b)=>createHash('sha256').update(JSON.stringify({actor:actor.id,b})).digest('hex')
const actor=ctx=>{if(!Number.isSafeInteger(ctx.actor?.id)||ctx.actor.id<1||!ctx.actor.active)fail('An active signed-in employee is required.','picking_forbidden',403);return ctx.actor}
const manager=ctx=>{actor(ctx);if(!ctx.manager)fail('Manager access is required.','picking_forbidden',403)}
const member=(ctx,id)=>{integer(id);const m=ctx.members.find(m=>m.id===id);if(!m)fail('Choose an active employee in this organization.','picking_member',400);return m}
const sourceSql=`CASE WHEN d.kind='job' AND d.source='from_stock' AND j.status='active' AND v.archived=0 AND i.archived=0 AND w.archived=0
 AND NOT EXISTS(SELECT 1 FROM production_demand_events e WHERE e.demand_id=d.id AND e.action='cancelled')
 AND NOT EXISTS(SELECT 1 FROM replacement_inactive_children x WHERE x.demand_id=d.id) THEN 1 ELSE 0 END source_open`
const taskSelect=`SELECT t.uid,t.demand_id,d.uid demand_uid,d.job_number,t.variant_id,d.sku,d.item_name,d.unit,d.precision,t.warehouse_id,w.name warehouse,
 t.requested_minor,t.assigned_id,t.assigned_name,t.status,t.revision,t.created_at,${sourceSql},
 coalesce((SELECT sum(r.reserved_minor) FROM picking_line_current r WHERE r.task_uid=t.uid),0) reserved_minor,
 coalesce((SELECT sum(r.picked_minor) FROM picking_line_current r WHERE r.task_uid=t.uid),0) picked_minor,
 coalesce((SELECT sum(r.released_minor) FROM picking_line_current r WHERE r.task_uid=t.uid),0) released_minor,
 t.requested_minor-coalesce((SELECT sum(r.quantity_minor-r.shortage_minor) FROM picking_line_current r WHERE r.task_uid=t.uid),0) shortage_minor
 FROM picking_current t JOIN production_demands d ON d.id=t.demand_id JOIN inventory_warehouses w ON w.id=t.warehouse_id
 JOIN inventory_variants v ON v.id=t.variant_id JOIN inventory_items i ON i.id=v.item_id LEFT JOIN jobs j ON j.id=d.job_id`
function access(uid,ctx){const a=actor(ctx),t=get(taskSelect+' WHERE t.uid=?',uuid(uid));if(!t||!ctx.manager&&t.assigned_id!==a.id)missing();return t}
const sourceIsOpen=t=>!!t.source_open&&materialDemandSourceOpen(t.demand_id)!==false
function publicTask(t,ctx){const {demand_id,source_open,...safe}=t;const active=sourceIsOpen(t);return {...safe,source_open:active,can_manage:!!ctx.manager,can_pick:active&&t.status==='open'&&t.assigned_id===ctx.actor.id}}
function taskLines(t){
 return all(`SELECT r.uid,r.location_uid,l.path,l.name,r.quantity_minor,r.reserved_minor,r.picked_minor,r.shortage_minor,r.released_minor,
 r.revision,coalesce(s.revision,0) stock_revision,r.unit_id,h.display_code unit_code
 FROM picking_line_current r JOIN storage_locations l ON l.uid=r.location_uid
 LEFT JOIN storage_current s ON s.location_uid=l.uid AND s.variant_id=r.variant_id LEFT JOIN handling_units h ON h.id=r.unit_id
 WHERE r.task_uid=? ORDER BY l.path,l.uid`,t.uid)
}
function taskDetail(t,ctx){
 const lines=taskLines(t)
 const history=all('SELECT kind,reason,actor,created_at,revision,assigned_id,assigned_name FROM picking_commands WHERE task_uid=? ORDER BY revision DESC LIMIT 100',t.uid)
 return {...publicTask(t,ctx),lines,history,history_total:t.revision}
}
export function readTask(uid,ctx){return {task:taskDetail(access(uid,ctx),ctx),can_manage:!!ctx.manager}}
export function listTasks(q,ctx){
 const a=actor(ctx),{page,pageSize}=pageOptions({page:q.page??1,pageSize:q.page_size??25}),filters=[],args=[]
 if(!ctx.manager){filters.push('t.assigned_id=?');args.push(a.id)}
 if(q.demand_uid!==undefined){filters.push('d.uid=?');args.push(uuid(q.demand_uid))}
 if(q.status!==undefined){if(!['open','closed'].includes(q.status))fail('Invalid picking status.');filters.push('t.status=?');args.push(q.status)}
 const where=filters.length?' WHERE '+filters.join(' AND '):''
 const total=get('SELECT count(*) n FROM picking_current t JOIN production_demands d ON d.id=t.demand_id'+where,...args).n
 return {rows:all(taskSelect+where+" ORDER BY t.status='closed',t.created_at DESC,t.uid LIMIT ? OFFSET ?",...args,pageSize,(page-1)*pageSize).map(t=>publicTask(t,ctx)),total,page,page_size:pageSize,pages:Math.max(1,Math.ceil(total/pageSize)),can_manage:!!ctx.manager}
}
// Internal read-only projection for the distinct warehouse.picking.read grant.
// No legacy actor or manager context is accepted by these entry points.
const customReadFail=(code,status=400)=>{throw Object.assign(Error(code),{code,status})}
const isMinor=v=>Number.isSafeInteger(v)&&v>=0
function pickingReadRow(t){
 const keys=['requested_minor','reserved_minor','picked_minor','shortage_minor','released_minor']
 if(!keys.every(k=>isMinor(t[k]))||!t.requested_minor||t.requested_minor!==t.reserved_minor+t.picked_minor+t.shortage_minor+t.released_minor||
  !['open','closed'].includes(t.status)||(t.status==='open')!==(t.reserved_minor>0)||!Number.isSafeInteger(t.precision)||t.precision<0||t.precision>3||
  !Number.isSafeInteger(t.revision)||t.revision<1||!get('SELECT 1 FROM picking_commands c JOIN picking_receipts r ON r.command_id=c.id WHERE c.task_uid=? AND c.revision=?',t.uid,t.revision))customReadFail('custom_picking_integrity',409)
 return {uid:t.uid,job_number:typeof t.job_number==='string'&&/^JOB-[0-9]{1,15}$/.test(t.job_number)?t.job_number:null,
  sku:t.sku,item_name:t.item_name,unit:t.unit,precision:t.precision,warehouse_id:t.warehouse_id,warehouse:t.warehouse,
  requested_minor:t.requested_minor,reserved_minor:t.reserved_minor,picked_minor:t.picked_minor,shortage_minor:t.shortage_minor,released_minor:t.released_minor,
  status:t.status,source_open:sourceIsOpen(t),revision:t.revision,created_at:t.created_at}
}
export function readWarehousePickingTasks({page,status},scope=null){
 const filters=[],args=[]
 if(status){filters.push('t.status=?');args.push(status)}
 if(scope){const f=pickingOwnScope(scope);filters.push(f.sql);args.push(...f.args)}
 const where=filters.length?' WHERE '+filters.join(' AND '):''
 const total=get('SELECT count(*) n FROM picking_current t JOIN production_demands d ON d.id=t.demand_id'+where,...args).n
 return {rows:all(taskSelect+where+" ORDER BY t.status='closed',t.created_at DESC,t.uid LIMIT 25 OFFSET ?",...args,(page-1)*25).map(t=>({...pickingReadRow(t),...(scope?{assignment_revision:currentPickingProof(t.uid).assignment_revision}:{})})),total,page,pages:Math.max(1,Math.ceil(total/25))}
}
export function readWarehousePickingTask(uid,scope=null){
 const f=scope?pickingOwnScope(scope):null
 const t=get(taskSelect+' WHERE t.uid=?'+(f?' AND '+f.sql:''),uid,...(f?.args||[]))
 if(!t)customReadFail('custom_picking_missing',404)
 const projected=pickingReadRow(t),lines=taskLines(t)
 if(!lines.length||lines.length>100)customReadFail('custom_picking_integrity',409)
 let requested=0,lineShortage=0
 const rows=lines.map(r=>{
  if(!['quantity_minor','reserved_minor','picked_minor','shortage_minor','released_minor'].every(k=>isMinor(r[k]))||
   !r.quantity_minor||r.quantity_minor!==r.reserved_minor+r.picked_minor+r.shortage_minor+r.released_minor)customReadFail('custom_picking_integrity',409)
  requested+=r.quantity_minor;lineShortage+=r.shortage_minor
  return {uid:r.uid,location_uid:r.location_uid,path:r.path,name:r.name,quantity_minor:r.quantity_minor,reserved_minor:r.reserved_minor,
   picked_minor:r.picked_minor,shortage_minor:r.shortage_minor,released_minor:r.released_minor,unit_code:r.unit_code,
   ...(scope?{revision:r.revision,stock_revision:r.stock_revision}:{})}
 })
 if(requested>t.requested_minor||t.shortage_minor!==t.requested_minor-requested+lineShortage||
  ['reserved_minor','picked_minor','released_minor'].some(k=>rows.reduce((n,r)=>n+r[k],0)!==t[k]))customReadFail('custom_picking_integrity',409)
 return {task:{...projected,unallocated_minor:t.requested_minor-requested,lines:rows,...(scope?{assignment_revision:currentPickingProof(uid).assignment_revision}:{})}}
}
export function listMembers(ctx){manager(ctx);return {members:ctx.members}}
export function listUnits(uid,ctx){
 const t=access(uid,ctx)
 if(t.status!=='open'||!publicTask(t,ctx).source_open)return {units:[]}
 const rows=all(`SELECT id,display_code,revision,quantity_minor FROM handling_current WHERE demand_id=? AND warehouse_id=? AND variant_id=? AND state='open' ORDER BY serial,id LIMIT 101`,t.demand_id,t.warehouse_id,t.variant_id)
 if(rows.length>100)conflict('Too many open containers. Close unused containers first.','picking_limit')
 // No automatic link from cell address to custody address. Only *unlocated* containers can be
 // selected for collection; located containers may already be physically in another workshop.
 const units=rows.map(r=>readUnit(r.id)).filter(r=>r.custody_state==='unlocated').map(({id,display_code,revision,custody_revision,quantity_minor})=>({id,display_code,revision,custody_revision,quantity_minor}))
 return {units}
}
const openDemand=key=>{const d=getOpenDemand(key);if(d.kind!=='job'||d.source!=='from_stock')conflict('Only an open job demand from stock can be reserved.','picking_source');return d}
const balance=(uid,variant)=>get(`SELECT l.uid,l.warehouse_id,l.kind,l.archived,s.quantity_minor,s.revision FROM storage_locations l LEFT JOIN storage_current s ON s.location_uid=l.uid AND s.variant_id=? WHERE l.uid=?`,variant,uid)
function recordCommand(task,revision,kind,assigned,request_id,fingerprint,a,why){
 return Number(run('INSERT INTO picking_commands(task_uid,revision,kind,assigned_id,assigned_name,request_id,fingerprint,actor_id,actor,reason,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
 task,revision,kind,assigned.id,assigned.name,request_id,fingerprint,a.id,a.name,why,now()).lastInsertRowid)
}
function finish(id,uid,ctx){
 const task=taskDetail(access(uid,ctx),ctx);delete task.can_manage;delete task.can_pick
 run('INSERT INTO picking_receipts(command_id,response) VALUES(?,?)',id,JSON.stringify(task))
 return {task:{...task,can_manage:!!ctx.manager,can_pick:task.source_open&&task.status==='open'&&task.assigned_id===ctx.actor.id},replayed:false}
}
function replay(request_id,fingerprint,ctx,expectedUid=null){
 const prior=get('SELECT c.task_uid,c.fingerprint,r.response FROM picking_commands c LEFT JOIN picking_receipts r ON r.command_id=c.id WHERE c.request_id=?',request_id);if(!prior)return null
 // Check current ACL before revealing any historical receipt, including after reassignment.
 const t=access(prior.task_uid,ctx)
 if(prior.fingerprint!==fingerprint||expectedUid&&prior.task_uid!==expectedUid)conflict('Picking request ID already used with different data.','picking_request_conflict')
 if(!prior.response)conflict('Picking receipt is incomplete.','picking_integrity')
 return {task:{...JSON.parse(prior.response),can_manage:!!ctx.manager,can_pick:publicTask(t,ctx).can_pick},replayed:true}
}
export function createTask(input,ctx){
 manager(ctx);const a=actor(ctx),b=fields(input,['request_id','demand_uid','warehouse_id','assigned_id','requested_minor','allow_partial','reason','lines'])
 const key=requestId(b.request_id),demand_uid=uuid(b.demand_uid),warehouse_id=integer(b.warehouse_id),assigned_id=integer(b.assigned_id),requested_minor=qty(b.requested_minor),why=reason(b.reason)
 if(typeof b.allow_partial!=='boolean'||!Array.isArray(b.lines)||!b.lines.length||b.lines.length>100)fail('Select up to 100 cells and confirm whether partial reservation is allowed.')
 const lines=b.lines.map(x=>{fields(x,['location_uid','quantity_minor','stock_revision']);return {location_uid:uuid(x.location_uid),quantity_minor:qty(x.quantity_minor),stock_revision:integer(x.stock_revision)}}).sort((a,b)=>a.location_uid.localeCompare(b.location_uid))
 if(new Set(lines.map(l=>l.location_uid)).size!==lines.length)fail('Each cell must appear only once.')
 const total=lines.reduce((s,l)=>s+l.quantity_minor,0);if(total>requested_minor||total<requested_minor&&!b.allow_partial)fail('Confirm a partial reservation explicitly.','picking_partial')
 const fingerprint=hash(a,{kind:'reserve',demand_uid,warehouse_id,assigned_id,requested_minor,allow_partial:b.allow_partial,why,lines})
 return tx(()=>{
  const prior=replay(key,fingerprint,ctx);if(prior)return prior
  const assignee=member(ctx,assigned_id),d=openDemand(demand_uid)
  const w=get('SELECT archived FROM inventory_warehouses WHERE id=?',warehouse_id)
  if(!w||w.archived)conflict('Choose an active warehouse.','picking_scope')
  const h=get('SELECT coalesce(sum(quantity_minor),0) n FROM handling_current WHERE demand_id=?',d.id).n
  if(requested_minor+h+demandReserved(d.id)+replacementAllocated(d.id)>d.quantity_minor)conflict('The demand has already been allocated, reserved or linked to replacements.','picking_demand')
  for(const l of lines){const cell=balance(l.location_uid,d.variant_id)
   if(!cell||cell.warehouse_id!==warehouse_id||cell.kind!=='bin'||cell.archived)conflict('Choose an active cell in the same warehouse.','picking_scope')
   if(cell.revision!==l.stock_revision)conflict('Cell balance changed. Reload the preview.','picking_stale')
   if(l.quantity_minor>cell.quantity_minor-cellReserved(l.location_uid,d.variant_id))conflict('Cell stock has already been reserved or moved.','picking_stock')
  }
  const uid=randomUUID(),at=now()
  run('INSERT INTO picking_tasks(uid,demand_id,warehouse_id,variant_id,requested_minor,created_at) VALUES(?,?,?,?,?,?)',uid,d.id,warehouse_id,d.variant_id,requested_minor,at)
  const id=recordCommand(uid,1,'reserve',assignee,key,fingerprint,a,why)
  for(const l of lines)run('INSERT INTO picking_lines(uid,task_uid,location_uid,quantity_minor) VALUES(?,?,?,?)',randomUUID(),uid,l.location_uid,l.quantity_minor)
  return finish(id,uid,ctx)
 })
}
export function taskCommand(uid,input,ctx){
 uuid(uid);const a=actor(ctx),b=fields(input,['request_id','kind','revision','reason','line_uid','line_revision','stock_revision','quantity_minor','unit_id','unit_revision','custody_revision','assigned_id'])
 const kind=b.kind,key=requestId(b.request_id),revision=integer(b.revision),why=reason(b.reason)
 if(!['pick','release','reassign'].includes(kind))fail('Invalid picking command.')
 const canonical={kind,uid,revision,why}
 if(kind==='pick'){
  fields(b,['request_id','kind','revision','reason','line_uid','line_revision','stock_revision','quantity_minor','unit_id','unit_revision','custody_revision'])
  Object.assign(canonical,{line_uid:uuid(b.line_uid),line_revision:integer(b.line_revision),stock_revision:integer(b.stock_revision),quantity_minor:qty(b.quantity_minor,0)})
  if(b.unit_id!==undefined){Object.assign(canonical,{unit_id:uuid(b.unit_id),unit_revision:integer(b.unit_revision),custody_revision:integer(b.custody_revision,0)});if(!canonical.quantity_minor)fail('A zero quantity cannot be packed.')}
  else if(b.unit_revision!==undefined||b.custody_revision!==undefined)fail('Choose a container before entering its revisions.')
 }else{
  manager(ctx);fields(b,['request_id','kind','revision','reason',...(kind==='reassign'?['assigned_id']:[])])
  if(kind==='reassign')canonical.assigned_id=integer(b.assigned_id)
 }
 const fingerprint=hash(a,canonical)
 return tx(()=>{
  const t=access(uid,ctx)
  if(kind==='pick'&&t.assigned_id!==a.id)fail('Only the assigned employee can pick stock.','picking_forbidden',403)
  const prior=replay(key,fingerprint,ctx,uid);if(prior)return prior
  if(t.status!=='open'||t.revision!==revision)conflict('Picking task changed or closed. Reload it.','picking_stale')
  const assigned=kind==='reassign'?member(ctx,canonical.assigned_id):{id:t.assigned_id,name:t.assigned_name}
  if(kind==='reassign'&&!publicTask(t,ctx).source_open)conflict('The source is inactive. Release the outstanding reservation instead.','picking_source')
  if(kind==='reassign'&&assigned.id===t.assigned_id)fail('Choose another employee.')
  if(kind==='pick'){
   openDemand(t.demand_uid)
   const l=get('SELECT * FROM picking_line_current WHERE uid=? AND task_uid=?',canonical.line_uid,uid)
   if(!l)missing()
   if(!l.reserved_minor||l.revision!==canonical.line_revision)conflict('Picking line changed. Reload it.','picking_stale')
   const cell=balance(l.location_uid,t.variant_id)
   if(!cell||cell.archived||cell.warehouse_id!==t.warehouse_id||cell.revision!==canonical.stock_revision)conflict('Cell changed. Reload it.','picking_stale')
   const quantity=canonical.quantity_minor
   if(quantity>l.reserved_minor)conflict('Cannot pick more than reserved.','picking_quantity')
   let unit=null
   if(quantity&&canonical.unit_id){
    if(!get('SELECT 1 FROM handling_current WHERE id=? AND demand_id=? AND warehouse_id=? AND variant_id=?',canonical.unit_id,t.demand_id,t.warehouse_id,t.variant_id))conflict('Select an open unlocated container for the same demand, warehouse and SKU.','picking_scope')
    unit=readUnit(canonical.unit_id)
    if(unit.demand_id!==t.demand_id||unit.warehouse_id!==t.warehouse_id||unit.variant_id!==t.variant_id||unit.state!=='open'||unit.custody_state!=='unlocated')conflict('Select an open unlocated container for the same demand, warehouse and SKU.','picking_scope')
    if(unit.revision!==canonical.unit_revision||unit.custody_revision!==canonical.custody_revision)conflict('Container changed. Reload it.','picking_stale')
   }
   const id=recordCommand(uid,revision+1,kind,assigned,key,fingerprint,a,why)
   const movementReason='Pick '+uid+': '+why.slice(0,440)
   if(quantity&&!unit){
    const made=handlingCommand({kind:'create',request_id:'pick-create:'+randomUUID(),reason:movementReason,demand_uid:t.demand_uid,warehouse_id:t.warehouse_id},a)
    unit=readUnit(made.units[0].id)
   }
   // Release this line's active R before removing the exact C and increasing H. The outer
   // transaction owns all nested savepoints; any error rolls the result and both movements back.
   run('INSERT INTO picking_line_results(line_uid,command_id,picked_minor,shortage_minor,released_minor,unit_id) VALUES(?,?,?,?,0,?)',l.uid,id,quantity,l.reserved_minor-quantity,unit?.id??null)
   if(quantity){
    const removed=storageCommand({kind:'remove',request_id:'pick-remove:'+randomUUID(),variant_id:t.variant_id,quantity_minor:quantity,from_uid:l.location_uid,from_revision:cell.revision,reason:movementReason},a)
    const packed=handlingCommand({kind:'pack',request_id:'pick-pack:'+randomUUID(),reason:movementReason,unit_id:unit.id,revision:unit.revision,custody_revision:unit.custody_revision,quantity_minor:quantity},a)
    run('INSERT INTO picking_materializations(line_uid,storage_command_id,handling_command_id) VALUES(?,?,?)',l.uid,removed.command.id,packed.command.id)
   }
   return finish(id,uid,ctx)
  }
  const id=recordCommand(uid,revision+1,kind,assigned,key,fingerprint,a,why)
  if(kind==='release')for(const l of all('SELECT uid,reserved_minor FROM picking_line_current WHERE task_uid=? AND reserved_minor>0',uid))
   run('INSERT INTO picking_line_results(line_uid,command_id,picked_minor,shortage_minor,released_minor,unit_id) VALUES(?,?,0,0,?,NULL)',l.uid,id,l.reserved_minor)
  return finish(id,uid,ctx)
 })
}
