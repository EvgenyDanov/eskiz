// A physical observation of a particular cell is NOT a warehouse-wide stocktake.
// Reconcile only an explicitly verified address-allocation discrepancy.
import {createHash} from 'node:crypto'
import {get,all,run,tx,now} from './db.mjs'
import {readLocation,command,cellAllocated} from './storage.mjs'
import {cellReserved} from './picking-balances.mjs'
import {quarantineAllocated} from './quarantine-balances.mjs'
import {transferOutbound,transferInbound} from './warehouse-transfer-balances.mjs'
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex')
const fail=(code,status=400)=>{throw Object.assign(Error(code),{code,status})}
const uid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/
const strict=(b,fields)=>{if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).length!==fields.length||fields.some(k=>!Object.hasOwn(b,k)))fail('storage_count_invalid')}
const integer=(n,min,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(n)&&n>=min&&n<=max
const base=['location_uid','rows','reason']
function parse(b){
 strict(b,base)
 if(typeof b.location_uid!=='string'||!uid.test(b.location_uid)||typeof b.reason!=='string'||/[\u0000-\u001f\u007f]/.test(b.reason)||!b.reason.trim()||b.reason.trim().length>400||!Array.isArray(b.rows)||!b.rows.length||b.rows.length>100)fail('storage_count_invalid')
 const ids=new Set(),rows=b.rows.map(r=>{
 strict(r,['variant_id','observed_minor','resolution','cell_revision'])
 if(!integer(r.variant_id,1)||ids.has(r.variant_id)||!integer(r.observed_minor,0,1e12)||!integer(r.cell_revision,0)||!['record','reconcile'].includes(r.resolution))fail('storage_count_invalid')
 ids.add(r.variant_id);return {variant_id:r.variant_id,observed_minor:r.observed_minor,resolution:r.resolution,cell_revision:r.cell_revision}
 }).sort((a,b)=>a.variant_id-b.variant_id)
 return {location_uid:b.location_uid,reason:b.reason.trim(),rows}
}
function scope(id){
 const l=readLocation(id)
 if(l.kind!=='bin'||l.archived||l.warehouse_archived)fail('storage_count_scope',409)
 return l
}
function snapshot(l,id){
 const v=get(`SELECT v.id variant_id,v.sku,v.revision variant_revision,i.id item_id,i.name item_name,i.unit,i.precision,i.revision item_revision
 FROM inventory_variants v JOIN inventory_items i ON i.id=v.item_id LEFT JOIN catalog_item_details m ON m.item_id=i.id
 WHERE v.id=? AND v.archived=0 AND i.archived=0 AND coalesce(m.product_type,'stock')='stock'`,id)
 if(!v)fail('storage_count_variant',404)
 const w=l.warehouse_id,p=get('SELECT quantity_minor,revision,last_document_id FROM inventory_positions WHERE warehouse_id=? AND variant_id=?',w,id)||null
 const c=get('SELECT quantity_minor,revision FROM storage_current WHERE location_uid=? AND variant_id=?',l.uid,id)||null
 const allocated_minor=cellAllocated(w,id),handling_minor=get('SELECT coalesce(sum(quantity_minor),0) n FROM handling_current WHERE warehouse_id=? AND variant_id=?',w,id).n
 const quarantined_minor=quarantineAllocated(w,id),outbound_minor=transferOutbound(w,id),inbound_minor=transferInbound(w,id),reserved_minor=cellReserved(l.uid,id)
 const unassigned_minor=p?p.quantity_minor-allocated_minor-handling_minor-quarantined_minor-outbound_minor:null
 return {...v,position:p,cell:c,allocated_minor,handling_minor,quarantined_minor,outbound_minor,inbound_minor,reserved_minor,unassigned_minor}
}
function evaluate(b,context){
 const location=scope(b.location_uid),rows=b.rows.map(r=>{
 const s=snapshot(location,r.variant_id),recorded=s.cell?.quantity_minor??0,delta=r.observed_minor-recorded
 if((s.cell?.revision??0)!==r.cell_revision)fail('storage_count_stale',409)
 let outcome='recorded',block=null
 if(r.resolution==='reconcile'){
  if(!s.position)block='unknown'
  else if(r.observed_minor<s.reserved_minor)block='reserved'
  else if(s.unassigned_minor<0||delta>s.unassigned_minor)block='unassigned'
  else if(delta)outcome='reconciled'
 }
 if(r.resolution==='record'&&(!s.position||delta))outcome='unresolved'
 if(block)outcome='blocked'
 return {...r,...s,recorded_minor:recorded,delta_minor:delta,outcome,block}
 })
 return {location,rows,reason:b.reason,can_apply:rows.every(r=>!r.block),preview_sha256:hash(['storage-cycle-count-v1',context,b,location,rows])}
}
export const previewCount=(body,context)=>evaluate(parse(body),context)
export function applyCount(body,context,actor){
 strict(body,[...base,'request_id','preview_sha256','confirmed'])
 if(body.confirmed!==true||typeof body.request_id!=='string'||!uid.test(body.request_id)||typeof body.preview_sha256!=='string'||!/^[a-f0-9]{64}$/.test(body.preview_sha256))fail('storage_count_confirmation')
 const b=parse(Object.fromEntries(base.map(k=>[k,body[k]]))),fingerprint=hash([context,b,body.preview_sha256])
 return tx(()=>{
 const prior=get('SELECT fingerprint,result FROM storage_counts WHERE request_id=?',body.request_id)
 if(prior){if(prior.fingerprint!==fingerprint)fail('storage_count_request_conflict',409);return {...JSON.parse(prior.result),replayed:true}}
 const review=evaluate(b,context)
 if(review.preview_sha256!==body.preview_sha256)fail('storage_count_stale',409)
 if(!review.can_apply)fail('storage_count_blocked',409)
 const rows=review.rows.map(r=>{
 let command_id=null
 if(r.outcome==='reconciled'){
 const place=r.delta_minor>0,side=place?'to':'from'
 const result=command({request_id:'count:'+body.request_id+':'+r.variant_id,kind:place?'place':'remove',variant_id:r.variant_id,quantity_minor:Math.abs(r.delta_minor),[side+'_uid']:b.location_uid,[side+'_revision']:r.cell?.revision??0,reason:'Cycle count '+body.request_id+': '+b.reason},actor)
 if(result.replayed)fail('storage_count_request_conflict',409)
 command_id=result.command.id
 }
 return {...r,command_id}
 })
 const result={request_id:body.request_id,location:review.location,reason:b.reason,rows,actor:String(actor.name||'Shop operator').slice(0,160),created_at:now(),replayed:false}
 run('INSERT INTO storage_counts(request_id,location_uid,fingerprint,preview_sha256,actor_id,actor,created_at,result) VALUES(?,?,?,?,?,?,?,?)',body.request_id,b.location_uid,fingerprint,body.preview_sha256,actor.id??null,result.actor,result.created_at,JSON.stringify(result))
 return result
 })
}
export function countHistory(id){
 readLocation(id)
 return {rows:all('SELECT result FROM storage_counts WHERE location_uid=? ORDER BY created_at DESC,rowid DESC LIMIT 20',id).map(x=>JSON.parse(x.result))}
}
