import { createHash,randomUUID } from 'node:crypto'
import { all,get,run,tx,now } from './db.mjs'
import { pageOptions } from './paging.mjs'
import { MAX_QUANTITY } from './inventory.mjs'
const fail=(msg,code='custody_invalid',status=400)=>{throw Object.assign(Error(msg),{code,status})}
const conflict=(msg,code='custody_conflict')=>fail(msg,code,409)
const denied=()=>fail('This handling transfer is not assigned to you.','custody_forbidden',403)
const manager=ctx=>{if(!ctx.manager)denied()}
const positive=n=>{if(!Number.isSafeInteger(n)||n<1)fail('Invalid identifier or revision.');return n}
const revision=n=>{if(!Number.isSafeInteger(n)||n<0)fail('Invalid custody revision.');return n}
const queryId=n=>{if(typeof n!=='string'||! /^[1-9]\d*$/.test(n))fail('Invalid identifier.');return positive(Number(n))}
const uid=v=>{if(typeof v!=='string'||! /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v))fail('Invalid handling unit identifier.');return v}
const str=(v,max)=>{if(typeof v!=='string'||/[\u0000-\u001f\u007f]/.test(v))fail('Enter valid text.');v=v.normalize('NFKC').trim();if(!v||v.length>max)fail('Enter valid text.');return v}
const reqId=v=>{if(typeof v!=='string'||! /^[A-Za-z0-9._:-]{8,128}$/.test(v))fail('Invalid custody request ID.');return v}
const keys=(b,allowed)=>{if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).some(k=>!allowed.includes(k)))fail('Invalid custody request.')}
const fingerprint=(ctx,b)=>createHash('sha256').update(JSON.stringify({actor:ctx.actor.id??null,b})).digest('hex')
const actorName=a=>String(a.name||'Shop operator').slice(0,160)
const requireActor=ctx=>{if(!Number.isSafeInteger(ctx.actor.id)||ctx.actor.id<1)fail('Two-person handoff requires member authentication.','custody_actor',403)}
function unit(raw){const u=get('SELECT * FROM handling_current WHERE id=?',uid(raw));if(!u)fail('Handling unit not found.','handling_not_found',404);return u}
function location(id,warehouse){const loc=get('SELECT id,warehouse_id,code,name FROM handling_locations WHERE id=?',id);if(!loc)fail('Handling location not found.','custody_location',404);if(loc.warehouse_id!==warehouse)conflict('Locations must belong to the same physical warehouse.','custody_warehouse');return loc}
function checkUnit(raw,stockRevision){const u=unit(raw);if(u.state!=='open'||u.revision!==positive(stockRevision))conflict('Handling unit changed or closed.','custody_stale');return u}
const summarySql=`SELECT c.revision custody_revision,c.custody_state,c.location_id,l.name location_name,c.id event_id,
  CASE WHEN c.kind='dispatch' THEN c.id ELSE NULL END active_transfer_id,
  CASE WHEN c.kind='dispatch' THEN c.receiver ELSE NULL END receiver,c.to_location_id,to_l.name destination
 FROM handling_custody_current c LEFT JOIN handling_locations l ON l.id=c.location_id JOIN handling_locations to_l ON to_l.id=c.to_location_id WHERE c.unit_id=?`
export function custodyInfo(unitId){return get(summarySql,unitId)||{custody_revision:0,custody_state:'unlocated',location_id:null,location_name:null,active_transfer_id:null,receiver:null,destination:null}}
export function assertCustodyEditable(unitId,expected){
 const c=custodyInfo(unitId)
 if(c.custody_state==='in_transit')conflict('Handling unit is awaiting receipt or physical return.','custody_in_transit')
 if(expected!==undefined)revision(expected)
 if((expected??0)!==c.custody_revision)conflict('Handling location changed. Reload and review.','custody_stale')
 return c
}
function event(u,kind,ctx,{request_id,hash,reason,from=null,to,receiver_id=null,receiver=null,dispatch_id=null,rev}){
 return Number(run(`INSERT INTO handling_custody_events(unit_id,revision,kind,stock_revision,quantity_minor,from_location_id,to_location_id,receiver_id,receiver,dispatch_id,actor_id,actor,request_id,fingerprint,reason,created_at)
 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,u.id,rev,kind,u.revision,u.quantity_minor,from,to,receiver_id,receiver,dispatch_id,ctx.actor.id??null,actorName(ctx.actor),request_id,hash,reason,now()).lastInsertRowid)
}
// Splitting an already located unit preserves its address; the physical stock is not moved.
export function inheritCustody(newId,c,actor,reason){
 if(!c.location_id)return
 const u=unit(newId),ctx={actor},request_id='split:'+randomUUID()
 event(u,'split',ctx,{request_id,hash:fingerprint(ctx,{newId,custody_revision:1,location:c.location_id}),reason,to:c.location_id,rev:1})
}
export function listLocations(q,ctx){
 manager(ctx);const w=queryId(q.warehouse_id),{page,pageSize}=pageOptions({page:q.page??1,pageSize:q.page_size??25})
 const total=get('SELECT count(*) n FROM handling_locations WHERE warehouse_id=?',w).n
 return {rows:all('SELECT id,warehouse_id,code,name FROM handling_locations WHERE warehouse_id=? ORDER BY code_key,id LIMIT ? OFFSET ?',w,pageSize,(page-1)*pageSize),page,page_size:pageSize,total,pages:Math.max(1,Math.ceil(total/pageSize))}
}
export function createLocation(b,ctx){
 manager(ctx);keys(b,['warehouse_id','code','name','request_id'])
 const w=positive(b.warehouse_id),code=str(b.code,80),name=str(b.name,160),request_id=reqId(b.request_id),key=code.toLowerCase(),hash=fingerprint(ctx,{w,code,name})
 return tx(()=>{
   const prior=get('SELECT * FROM handling_locations WHERE request_id=?',request_id)
   if(prior){if(prior.fingerprint!==hash)conflict('Request ID already used with different data.','custody_request_conflict');return {location:location(prior.id,w),replayed:true}}
   if(!get('SELECT 1 FROM inventory_warehouses WHERE id=? AND archived=0',w))conflict('Warehouse unavailable.','custody_warehouse')
   if(get('SELECT 1 FROM handling_locations WHERE warehouse_id=? AND code_key=?',w,key))conflict('Location code already exists.','custody_duplicate')
   const id=Number(run('INSERT INTO handling_locations(warehouse_id,code,code_key,name,request_id,fingerprint,actor_id,created_at) VALUES(?,?,?,?,?,?,?,?)',w,code,key,name,request_id,hash,ctx.actor.id??null,now()).lastInsertRowid)
   return {location:location(id,w),replayed:false}
 })
}
const transferSelect=`SELECT d.id,d.unit_id,u.display_code,u.sku,u.item_name,u.unit,u.precision,u.warehouse_id,w.name warehouse,
 d.stock_revision,d.revision custody_revision,d.quantity_minor,d.from_location_id,f.name from_location,d.to_location_id,t.name to_location,
 d.actor_id sender_id,d.actor sender,d.receiver_id,d.receiver,d.reason,d.created_at,
 r.kind resolution,r.id resolution_id,r.actor resolved_by,r.reason resolution_reason,r.created_at resolved_at,
 CASE WHEN r.kind='receive' THEN 'received' WHEN r.kind='return' THEN 'returned' ELSE 'in_transit' END status
 FROM handling_custody_events d JOIN handling_units u ON u.id=d.unit_id
 JOIN inventory_warehouses w ON w.id=u.warehouse_id
 JOIN handling_locations f ON f.id=d.from_location_id JOIN handling_locations t ON t.id=d.to_location_id
 LEFT JOIN handling_custody_events r ON r.dispatch_id=d.id WHERE d.kind='dispatch'`
function decorate(t,ctx){return {...t,can_receive:t.status==='in_transit'&&ctx.actor.id===t.receiver_id,can_return:t.status==='in_transit'&&ctx.manager&&Number.isSafeInteger(ctx.actor.id)}}
function readTransfer(id,ctx){const t=get(transferSelect+' AND d.id=?',id);if(!t||(!ctx.manager&&t.receiver_id!==ctx.actor.id))fail('Handling transfer not found.','custody_not_found',404);return decorate(t,ctx)}
export const getTransfer=(raw,ctx)=>({transfer:readTransfer(queryId(raw),ctx)})
// Only the explicitly assigned recipient may see this snapshot through the printed QR.
// After a later handoff, the previous recipient sees their own historical snapshot, never the new transfer.
export function transferForUnit(raw,ctx){
 const id=uid(raw)
 const t=ctx.manager?get(transferSelect+' AND d.unit_id=? ORDER BY d.id DESC LIMIT 1',id):get(transferSelect+' AND d.unit_id=? AND d.receiver_id=? ORDER BY d.id DESC LIMIT 1',id,ctx.actor.id??-1)
 if(!t)fail('Handling transfer not found.','custody_not_found',404)
 return {transfer:decorate(t,ctx)}
}
export function mine(q,ctx){
 requireActor(ctx)
 const {page,pageSize}=pageOptions({page:q.page??1,pageSize:q.page_size??25})
 const total=get("SELECT count(*) n FROM handling_custody_events WHERE kind='dispatch' AND receiver_id=?",ctx.actor.id).n
 const rows=all(transferSelect+' AND d.receiver_id=? ORDER BY (r.id IS NULL) DESC,d.id DESC LIMIT ? OFFSET ?',ctx.actor.id,pageSize,(page-1)*pageSize).map(t=>decorate(t,ctx))
 return {rows,page,page_size:pageSize,total,pages:Math.max(1,Math.ceil(total/pageSize))}
}
// Internal custom-only projection; no fabricated manager/legacy member rank.
// The exact immutable recipient proof is matched in SQL before any projection.
const customHandoffFail=(code,status=400)=>{throw Object.assign(Error(code),{code,status})}
function ownProof(scope){
 if(!scope||!Number.isSafeInteger(scope.member_id)||scope.member_id<1||typeof scope.account_uid!=='string'||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(scope.account_uid))customHandoffFail('custom_access_forbidden',403)
 return {sql:' AND d.receiver_id=? AND EXISTS(SELECT 1 FROM handling_custom_recipient_proofs p WHERE p.dispatch_id=d.id AND p.receiver_id=d.receiver_id AND p.account_uid=?)',args:[scope.member_id,scope.account_uid]}
}
function projectHandoff(t,receive){
 const current=t.status==='in_transit'?get('SELECT state,revision,quantity_minor FROM handling_current WHERE id=?',t.unit_id):null
 const c=t.status==='in_transit'?custodyInfo(t.unit_id):null
 const open=!!current&&current.state==='open'&&current.revision===t.stock_revision&&current.quantity_minor===t.quantity_minor&&c?.active_transfer_id===t.id&&c?.custody_revision===t.custody_revision&&!!get('SELECT 1 FROM inventory_warehouses WHERE id=? AND archived=0',t.warehouse_id)
 return {id:t.id,unit_id:t.unit_id,display_code:t.display_code,sku:t.sku,item_name:t.item_name,unit:t.unit,precision:t.precision,
  warehouse_id:t.warehouse_id,warehouse:t.warehouse,stock_revision:t.stock_revision,custody_revision:t.custody_revision,quantity_minor:t.quantity_minor,
  from_location:t.from_location,to_location:t.to_location,status:t.status,created_at:t.created_at,resolved_at:t.resolved_at,
  can_receive:receive&&open}
}
export function readOwnCustomHandoffs({page,status},scope){
 const f=ownProof(scope), filtering=status?status==='in_transit'?' AND r.id IS NULL':status==='received'?" AND r.kind='receive'":" AND r.kind='return'":''
 const total=get("SELECT count(*) n FROM handling_custody_events d LEFT JOIN handling_custody_events r ON r.dispatch_id=d.id WHERE d.kind='dispatch'"+f.sql+filtering,...f.args).n
 return {rows:all(transferSelect+f.sql+filtering+' ORDER BY (r.id IS NULL) DESC,d.id DESC LIMIT 25 OFFSET ?',...f.args,(page-1)*25).map(t=>projectHandoff(t,scope.receive)),total,page,pages:Math.max(1,Math.ceil(total/25))}
}
export function readOwnCustomHandoff(id,scope,byUnit=false){
 const f=ownProof(scope)
 const t=get(transferSelect+f.sql+(byUnit?' AND d.unit_id=? ORDER BY d.id DESC LIMIT 1':' AND d.id=?'),...f.args,id)
 if(!t)customHandoffFail('custom_handoff_missing',404)
 return {transfer:projectHandoff(t,scope.receive)}
}
export function projectOwnerCustomDispatch(id){
 const t=get(transferSelect+' AND d.id=?',id)
 if(!t)customHandoffFail('custom_handoff_missing',404)
 return {transfer:projectHandoff(t,false)}
}
// Current unresolved incoming handoffs only; no historical rows or outbound sender visibility.
export function pendingHandoffSample(ctx,limit=6){
 requireActor(ctx)
 const rows=all(transferSelect+' AND d.receiver_id=? AND r.id IS NULL ORDER BY d.id DESC LIMIT ?',ctx.actor.id,limit+1)
 return {rows:rows.slice(0,limit).map(t=>{
  const u=unit(t.unit_id),c=custodyInfo(t.unit_id)
  const valid=u.state==='open'&&u.revision===t.stock_revision&&u.quantity_minor===t.quantity_minor&&c.active_transfer_id===t.id&&c.custody_revision===t.custody_revision
  return {id:t.id,code:t.display_code,title:t.item_name,sku:t.sku,quantity_minor:t.quantity_minor,unit:t.unit,precision:t.precision,state:valid?'awaiting_receipt':'held'}
 }),more:rows.length>limit}
}

export function history(raw,q,ctx){
 manager(ctx);const u=unit(raw),{page,pageSize}=pageOptions({page:q.page??1,pageSize:q.page_size??25}),c=custodyInfo(u.id)
 const rows=all(`SELECT e.id,e.kind,e.revision,e.quantity_minor,e.actor,e.reason,e.created_at,e.receiver,e.dispatch_id,f.name from_location,t.name to_location
 FROM handling_custody_events e LEFT JOIN handling_locations f ON f.id=e.from_location_id JOIN handling_locations t ON t.id=e.to_location_id WHERE unit_id=? ORDER BY revision DESC LIMIT ? OFFSET ?`,u.id,pageSize,(page-1)*pageSize)
 return {custody:c,rows,total:c.custody_revision,page,page_size:pageSize,pages:Math.max(1,Math.ceil(c.custody_revision/pageSize))}
}
export function recipients(ctx){manager(ctx);return {members:ctx.members.filter(m=>m.id!==ctx.actor.id).map(({id,name})=>({id,name:name||'Member'}))}}
function outcome(e,ctx,replayed){
 const result={event:{id:e.id,kind:e.kind,unit_id:e.unit_id,revision:e.revision,quantity_minor:e.quantity_minor,actor:e.actor,created_at:e.created_at},replayed}
 if(e.kind==='dispatch'||e.dispatch_id!==null)result.transfer=readTransfer(e.dispatch_id??e.id,ctx)
 return result
}
export function command(b,ctx){
 const kind=b?.kind
 if(!['place','dispatch','receive','return'].includes(kind))fail('Unsupported custody command.')
 if(kind!=='receive')manager(ctx)
 if(kind!=='place')requireActor(ctx)
 const initial=kind==='place'||kind==='dispatch'
 const extra=initial?['unit_id','stock_revision','to_location_id',...(kind==='dispatch'?['receiver_id']:[])]:['dispatch_id','quantity_minor']
 keys(b,['kind','request_id','reason','custody_revision',...extra])
 const c={kind,reason:str(b.reason,500),custody_revision:revision(b.custody_revision)}
 for(const k of extra)c[k]=k==='unit_id'?uid(b[k]):positive(b[k])
 if(!initial&&c.quantity_minor>MAX_QUANTITY)fail('Quantity exceeds the limit.')
 const request_id=reqId(b.request_id),hash=fingerprint(ctx,c)
 return tx(()=>{
   const prior=get('SELECT * FROM handling_custody_events WHERE request_id=?',request_id)
   if(prior){if(prior.fingerprint!==hash)conflict('Request ID already used with different data.','custody_request_conflict');return outcome(prior,ctx,true)}
   let id
   if(initial){
     const u=checkUnit(c.unit_id,c.stock_revision),cur=assertCustodyEditable(u.id,c.custody_revision)
     const to=location(c.to_location_id,u.warehouse_id)
     if(kind==='place'){
       if(cur.custody_revision!==0)conflict('The unit already has a location. Use a handoff.','custody_stale')
       id=event(u,kind,ctx,{request_id,hash,reason:c.reason,to:to.id,rev:1})
     }else{
       if(!cur.location_id||cur.location_id===to.id||u.quantity_minor<=0)conflict('Select a different address for a nonempty located unit.','custody_location')
       const receiver=ctx.members.find(m=>m.id===c.receiver_id)
       if(!receiver||receiver.id===ctx.actor.id)conflict('Choose another active member to receive the unit.','custody_receiver')
       id=event(u,kind,ctx,{request_id,hash,reason:c.reason,from:cur.location_id,to:to.id,receiver_id:receiver.id,receiver:actorName(receiver),rev:cur.custody_revision+1})
     }
   }else{
     const transfer=readTransfer(c.dispatch_id,ctx)
     if(kind==='receive'&&transfer.receiver_id!==ctx.actor.id)denied()
     if(transfer.status!=='in_transit'||transfer.custody_revision!==c.custody_revision)conflict('Handoff already resolved or changed.','custody_stale')
     if(c.quantity_minor!==transfer.quantity_minor)conflict('Quantity differs from the dispatch manifest. No receipt recorded.','custody_discrepancy')
     const u=checkUnit(transfer.unit_id,transfer.stock_revision),cur=custodyInfo(u.id)
     if(cur.active_transfer_id!==transfer.id||cur.custody_revision!==transfer.custody_revision||u.quantity_minor!==transfer.quantity_minor)conflict('Handoff manifest changed.','custody_stale')
     id=event(u,kind,ctx,{request_id,hash,reason:c.reason,from:transfer.from_location_id,to:transfer.to_location_id,receiver_id:transfer.receiver_id,receiver:transfer.receiver,dispatch_id:transfer.id,rev:cur.custody_revision+1})
   }
   return outcome(get('SELECT * FROM handling_custody_events WHERE id=?',id),ctx,false)
 })
}
