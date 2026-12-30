import {randomUUID,createHash} from 'node:crypto'
import {all,get,run,tx,now} from './db.mjs'
import {pageOptions} from './paging.mjs'
import {getPosition,postDocument,MAX_QUANTITY} from './inventory.mjs'
const fail=(msg,code='warehouse_transfer_invalid',status=400)=>{throw Object.assign(Error(msg),{code,status})}
const conflict=(msg,code='warehouse_transfer_conflict')=>fail(msg,code,409)
const missing=()=>fail('Warehouse transfer not found.','warehouse_transfer_not_found',404)
const integer=(v,min=1,max=Number.MAX_SAFE_INTEGER)=>{if(!Number.isSafeInteger(v)||v<min||v>max)fail('Invalid warehouse transfer number.');return v}
const qty=v=>integer(v,1,MAX_QUANTITY)
const uuid=v=>{if(typeof v!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v))fail('Invalid warehouse transfer identifier.');return v}
const reason=v=>{if(typeof v!=='string'||/[\u0000-\u001f\u007f]/.test(v)||!v.trim()||v.trim().length>500)fail('A warehouse transfer reason is required.');return v.trim()}
const requestId=v=>{if(typeof v!=='string'||!/^[A-Za-z0-9._:-]{8,128}$/.test(v))fail('Invalid warehouse transfer request ID.');return v}
const fields=(b,allowed)=>{if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).some(k=>!allowed.includes(k)))fail('Unsupported warehouse transfer fields.');return b}
const hash=(a,b)=>createHash('sha256').update(JSON.stringify({actor:a.id,b})).digest('hex')
const actor=ctx=>{if(!Number.isSafeInteger(ctx.actor?.id)||ctx.actor.id<1||!ctx.actor.active)fail('An active signed-in employee is required.','warehouse_transfer_forbidden',403);return ctx.actor}
const manager=ctx=>{actor(ctx);if(!ctx.manager)fail('Warehouse manager access is required.','warehouse_transfer_forbidden',403)}
const member=(ctx,id)=>{integer(id);const m=ctx.members.find(m=>m.id===id);if(!m)fail('Choose an active employee in this organization.','warehouse_transfer_member');return m}
const selection=`SELECT t.*,w.name from_warehouse,dw.name to_warehouse,p.revision from_revision,dp.revision to_revision
 FROM warehouse_transfer_current t JOIN inventory_warehouses w ON w.id=t.from_warehouse_id JOIN inventory_warehouses dw ON dw.id=t.to_warehouse_id
 JOIN inventory_positions p ON p.warehouse_id=w.id AND p.variant_id=t.variant_id JOIN inventory_positions dp ON dp.warehouse_id=dw.id AND dp.variant_id=t.variant_id`
function access(uid,ctx){const a=actor(ctx),t=get(selection+' WHERE t.uid=?',uuid(uid));if(!t||!ctx.manager&&t.receiver_id!==a.id)missing();return t}
function publicTransfer(t,ctx){const {id,command_id,...safe}=t;return {...safe,display_code:'TRF-'+String(id).padStart(6,'0'),can_manage:!!ctx.manager,can_receive:t.remaining_minor>0&&t.receiver_id===ctx.actor.id}}
function detail(t,ctx){
 const history=all(`SELECT c.kind,c.quantity_minor,c.actor,c.reason,c.created_at,c.revision,c.remaining_minor,c.received_minor,c.returned_minor,c.receiver_id,c.receiver_name,m.inventory_document_id
 FROM warehouse_transfer_commands c LEFT JOIN warehouse_transfer_materializations m ON m.command_id=c.id WHERE c.transfer_id=? ORDER BY c.revision DESC LIMIT 100`,t.id)
 return {...publicTransfer(t,ctx),history,history_total:t.revision}
}
export function readTransfer(uid,ctx){return {transfer:detail(access(uid,ctx),ctx),can_manage:!!ctx.manager}}
export function lookupTransfer(code,ctx){actor(ctx);if(typeof code!=='string'||!/^TRF-[0-9]{6,16}$/.test(code))fail('Invalid warehouse transfer code.');const id=Number(code.slice(4));integer(id);if(code!=='TRF-'+String(id).padStart(6,'0'))fail('Invalid warehouse transfer code.');const t=get('SELECT uid FROM warehouse_transfer_tasks WHERE id=?',id);if(!t)missing();return readTransfer(t.uid,ctx)}
export const label=(uid,ctx)=>{const t=access(uid,ctx);return {uid:t.uid,display_code:'TRF-'+String(t.id).padStart(6,'0')}}
export function members(ctx){manager(ctx);return {members:ctx.members,self_id:ctx.actor.id}}
export function listTransfers(q,ctx){
 const a=actor(ctx),{page,pageSize}=pageOptions({page:q.page??1,pageSize:q.page_size??25}),filters=[],args=[]
 if(!ctx.manager){filters.push('t.receiver_id=?');args.push(a.id)}
 if(q.status!==undefined){if(!['in_transit','received','returned','resolved'].includes(q.status))fail('Invalid transfer status.');filters.push('t.status=?');args.push(q.status)}
 for(const k of ['warehouse_id','variant_id'])if(q[k]!==undefined){
  if(typeof q[k]!=='string'||!/^[1-9]\d*$/.test(q[k]))fail('Invalid transfer filter.');const id=integer(Number(q[k]))
  if(k==='warehouse_id'){filters.push('(t.from_warehouse_id=? OR t.to_warehouse_id=?)');args.push(id,id)}else{filters.push('t.variant_id=?');args.push(id)}
 }
 const where=filters.length?' WHERE '+filters.join(' AND '):'',total=get('SELECT count(*) n FROM warehouse_transfer_current t'+where,...args).n
 return {rows:all(selection+where+" ORDER BY t.remaining_minor=0,t.created_at DESC,t.id DESC LIMIT ? OFFSET ?",...args,pageSize,(page-1)*pageSize).map(t=>publicTransfer(t,ctx)),total,page,page_size:pageSize,pages:Math.max(1,Math.ceil(total/pageSize)),can_manage:!!ctx.manager}
}
function position(w,v){
 const p=getPosition({warehouse_id:String(w),variant_id:String(v)})
 if(!p.known)conflict('Record an initial verified count at both warehouses.','inventory_unknown')
 if(p.warehouse_archived||p.variant_archived||p.item_archived)conflict('Choose active warehouses and variant.','warehouse_transfer_scope')
 return p
}
function record(t,revision,kind,q,remaining,received,returned,receiver,request_id,fingerprint,a,why,fr=null,tr=null){
 return Number(run(`INSERT INTO warehouse_transfer_commands(transfer_id,revision,kind,quantity_minor,remaining_minor,received_minor,returned_minor,receiver_id,receiver_name,request_id,fingerprint,actor_id,actor,reason,created_at,from_revision,to_revision)
 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,t,revision,kind,q,remaining,received,returned,receiver.id,receiver.name,request_id,fingerprint,a.id,a.name,why,now(),fr,tr).lastInsertRowid)
}
function finish(id,uid,ctx){
 const t=detail(access(uid,ctx),ctx);delete t.can_manage;delete t.can_receive
 run('INSERT INTO warehouse_transfer_receipts(command_id,response) VALUES(?,?)',id,JSON.stringify(t))
 return {transfer:{...t,can_manage:!!ctx.manager,can_receive:t.remaining_minor>0&&t.receiver_id===ctx.actor.id},replayed:false,can_manage:!!ctx.manager}
}
function replay(request_id,fingerprint,ctx,expectedUid=null){
 const prior=get('SELECT t.uid,c.fingerprint,r.response FROM warehouse_transfer_commands c JOIN warehouse_transfer_tasks t ON t.id=c.transfer_id LEFT JOIN warehouse_transfer_receipts r ON r.command_id=c.id WHERE c.request_id=?',request_id);if(!prior)return null
 const t=access(prior.uid,ctx)
 if(prior.fingerprint!==fingerprint||expectedUid&&prior.uid!==expectedUid)conflict('Request ID already used with different data.','warehouse_transfer_request_conflict')
 if(!prior.response)conflict('Warehouse transfer receipt is incomplete.','warehouse_transfer_integrity')
 return {transfer:{...JSON.parse(prior.response),can_manage:!!ctx.manager,can_receive:publicTransfer(t,ctx).can_receive},replayed:true,can_manage:!!ctx.manager}
}
export function dispatch(input,ctx){
 manager(ctx);const a=actor(ctx),b=fields(input,['request_id','from_warehouse_id','to_warehouse_id','variant_id','quantity_minor','from_revision','to_revision','receiver_id','reason'])
 const key=requestId(b.request_id),from_warehouse_id=integer(b.from_warehouse_id),to_warehouse_id=integer(b.to_warehouse_id),variant_id=integer(b.variant_id),quantity_minor=qty(b.quantity_minor),from_revision=integer(b.from_revision),to_revision=integer(b.to_revision),receiver_id=integer(b.receiver_id),why=reason(b.reason)
 if(from_warehouse_id===to_warehouse_id||receiver_id===a.id)fail('Choose another warehouse and a different receiving employee.')
 const fingerprint=hash(a,{kind:'dispatch',from_warehouse_id,to_warehouse_id,variant_id,quantity_minor,from_revision,to_revision,receiver_id,why})
 return tx(()=>{
  const prior=replay(key,fingerprint,ctx);if(prior)return prior
  const receiver=member(ctx,receiver_id),src=position(from_warehouse_id,variant_id),dst=position(to_warehouse_id,variant_id)
  if(src.revision!==from_revision||dst.revision!==to_revision)conflict('Stock changed. Reload both warehouse positions.','warehouse_transfer_stale')
  if(src.unassigned_minor<quantity_minor)conflict('Not enough confirmed unassigned source stock.','warehouse_transfer_stock')
  if(dst.quantity_minor+dst.inbound_transit_minor+quantity_minor>MAX_QUANTITY)conflict('Incoming stock would exceed destination quantity limit.','warehouse_transfer_capacity')
  const uid=randomUUID(),id=Number(run(`INSERT INTO warehouse_transfer_tasks(uid,from_warehouse_id,to_warehouse_id,variant_id,sku,item_name,unit,precision,quantity_minor,sender_id,sender_name,reason,created_at)
  VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,uid,from_warehouse_id,to_warehouse_id,variant_id,src.sku,src.item_name,src.unit,src.precision,quantity_minor,a.id,a.name,why,now()).lastInsertRowid)
  const command=record(id,1,'dispatch',quantity_minor,quantity_minor,0,0,receiver,key,fingerprint,a,why,from_revision,to_revision)
  return finish(command,uid,ctx)
 })
}
export function changeTransfer(uid,input,ctx){
 uuid(uid);const a=actor(ctx),b=fields(input,['request_id','kind','revision','reason','quantity_minor','from_revision','to_revision','receiver_id']),key=requestId(b.request_id),kind=b.kind,revision=integer(b.revision),why=reason(b.reason)
 const base=['request_id','kind','revision','reason'],canonical={kind,uid,revision,why}
 if(kind==='receive'){fields(b,[...base,'quantity_minor','from_revision','to_revision']);Object.assign(canonical,{quantity_minor:qty(b.quantity_minor),from_revision:integer(b.from_revision),to_revision:integer(b.to_revision)})}
 else if(kind==='return'){manager(ctx);fields(b,[...base,'quantity_minor','from_revision']);Object.assign(canonical,{quantity_minor:qty(b.quantity_minor),from_revision:integer(b.from_revision)})}
 else if(kind==='reassign'){manager(ctx);fields(b,[...base,'receiver_id']);canonical.receiver_id=integer(b.receiver_id)}
 else if(kind==='discrepancy')fields(b,base)
 else fail('Invalid warehouse transfer command.')
 const fingerprint=hash(a,canonical)
 return tx(()=>{
  const t=access(uid,ctx)
  if(kind==='receive'&&t.receiver_id!==a.id)fail('Only the designated receiver may confirm the receipt.','warehouse_transfer_forbidden',403)
  const prior=replay(key,fingerprint,ctx,uid);if(prior)return prior
  if(!t.remaining_minor||t.revision!==revision)conflict('Transfer changed or closed. Reload it.','warehouse_transfer_stale')
  const receiver=kind==='reassign'?member(ctx,canonical.receiver_id):{id:t.receiver_id,name:t.receiver_name}
  if(kind==='reassign'&&(receiver.id===t.receiver_id||receiver.id===t.sender_id))fail('Choose a different receiver other than the original sender.')
  if(kind==='receive'||kind==='return'){
   const quantity=canonical.quantity_minor
   if(quantity>t.remaining_minor)conflict('Quantity exceeds the outstanding transfer.','warehouse_transfer_quantity')
   const src=position(t.from_warehouse_id,t.variant_id),dst=position(t.to_warehouse_id,t.variant_id)
   if(src.revision!==canonical.from_revision||kind==='receive'&&dst.revision!==canonical.to_revision)conflict('Stock position changed. Reload it.','warehouse_transfer_stale')
   if(kind==='return'){
    const c=record(t.id,revision+1,kind,quantity,t.remaining_minor-quantity,t.received_minor,t.returned_minor+quantity,receiver,key,fingerprint,a,why,src.revision)
    return finish(c,uid,ctx)
   }
   // The actual received quantity is removed from T before moving P between warehouses via
   // the existing ledger. Any error rolls back the command, both movements and the receipt.
   const c=record(t.id,revision+1,kind,quantity,t.remaining_minor-quantity,t.received_minor+quantity,t.returned_minor,receiver,key,fingerprint,a,why,src.revision,dst.revision)
   const movement=postDocument({kind:'transfer',request_id:'warehouse-confirm:'+randomUUID(),reason:'Confirmed transfer '+uid+': '+why.slice(0,420),
    lines:[{from_warehouse_id:t.from_warehouse_id,to_warehouse_id:t.to_warehouse_id,variant_id:t.variant_id,quantity_minor:quantity,from_revision:src.revision,to_revision:dst.revision}]},a)
   run('INSERT INTO warehouse_transfer_materializations(command_id,inventory_document_id) VALUES(?,?)',c,movement.document.id)
   return finish(c,uid,ctx)
  }
  const c=record(t.id,revision+1,kind,0,t.remaining_minor,t.received_minor,t.returned_minor,receiver,key,fingerprint,a,why)
  return finish(c,uid,ctx)
 })
}
