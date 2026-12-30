// Confirm a separate allocation of physically identified receipt goods. This
// is not lot tracking. It never writes the physical inventory ledger.
import {createHash} from 'node:crypto'
import {get,all,run,tx,now} from './db.mjs'
import {getDocument,getPosition} from './inventory.mjs'
import {readLocation,command} from './storage.mjs'
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex')
const fail=(code,status=400)=>{throw Object.assign(Error(code),{code,status})}
const isId=n=>Number.isSafeInteger(n)&&n>0
const uid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/
const strict=(b,fields)=>{if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).length!==fields.length||fields.some(k=>!Object.hasOwn(b,k)))fail('receipt_placement_invalid')}
function receipt(id){if(!isId(id))fail('receipt_placement_invalid');const d=getDocument(String(id));if(d.kind!=='receipt'||d.reversed_by)fail('receipt_placement_receipt',409);return d}
function lineState(d,l){
 const position=getPosition({warehouse_id:String(l.warehouse_id),variant_id:String(l.variant_id)})
 const guided_minor=get('SELECT coalesce(sum(quantity_minor),0) n FROM receipt_placements WHERE document_id=? AND warehouse_id=? AND variant_id=?',d.id,l.warehouse_id,l.variant_id).n
 const cap_minor=Math.max(0,l.delta_minor-guided_minor)
 const active=position.known&&!position.warehouse_archived&&!position.variant_archived&&!position.item_archived
 const available_minor=active?Math.max(0,Math.min(cap_minor,position.unassigned_minor)):0
 return {...l,position,guided_minor,cap_minor,available_minor,active}
}
export function placementSummary(id){
 const d=receipt(id)
 const lines=d.lines.filter(l=>l.delta_minor>0).map(l=>lineState(d,l))
 return {document_id:d.id,number:d.number,created_at:d.created_at,lines,recent:all('SELECT result FROM receipt_placements WHERE document_id=? ORDER BY rowid DESC LIMIT 20',id).map(x=>JSON.parse(x.result))}
}
const fields=['document_id','warehouse_id','variant_id','location_uid','quantity_minor']
function parse(b){
 strict(b,fields)
 if(![b.document_id,b.warehouse_id,b.variant_id,b.quantity_minor].every(isId)||b.quantity_minor>1e12||typeof b.location_uid!=='string'||!uid.test(b.location_uid))fail('receipt_placement_invalid')
 return Object.fromEntries(fields.map(k=>[k,b[k]]))
}
function evaluate(b,context){
 const d=receipt(b.document_id),l=d.lines.find(l=>l.warehouse_id===b.warehouse_id&&l.variant_id===b.variant_id&&l.delta_minor>0)
 if(!l)fail('receipt_placement_line',404)
 const line=lineState(d,l),location=readLocation(b.location_uid)
 if(location.kind!=='bin'||location.warehouse_id!==b.warehouse_id||location.archived||location.warehouse_archived)fail('receipt_placement_cell',409)
 const cell=get('SELECT quantity_minor,revision FROM storage_current WHERE location_uid=? AND variant_id=?',b.location_uid,b.variant_id)||null
 const can_apply=line.active&&b.quantity_minor<=line.available_minor&&(!cell||cell.quantity_minor+b.quantity_minor<=1e12)
 return {input:b,number:d.number,line,location,cell,can_apply,preview_sha256:hash(['receipt-placement-v1',context,b,d.id,d.created_at,line,location,cell])}
}
export const previewPlacement=(body,context)=>evaluate(parse(body),context)
export function applyPlacement(body,context,actor){
 strict(body,[...fields,'request_id','preview_sha256','confirmed'])
 if(body.confirmed!==true||typeof body.request_id!=='string'||!uid.test(body.request_id)||typeof body.preview_sha256!=='string'||!/^[a-f0-9]{64}$/.test(body.preview_sha256))fail('receipt_placement_confirmation')
 const b=parse(Object.fromEntries(fields.map(k=>[k,body[k]]))),fingerprint=hash([context,b,body.preview_sha256])
 return tx(()=>{
 const prior=get('SELECT fingerprint,result FROM receipt_placements WHERE request_id=?',body.request_id)
 if(prior){if(prior.fingerprint!==fingerprint)fail('receipt_placement_request_conflict',409);return {...JSON.parse(prior.result),replayed:true}}
 const r=evaluate(b,context)
 if(r.preview_sha256!==body.preview_sha256)fail('receipt_placement_stale',409)
 if(!r.can_apply)fail('receipt_placement_balance',409)
 const allocated=command({request_id:'receipt-placement:'+body.request_id,kind:'place',variant_id:b.variant_id,quantity_minor:b.quantity_minor,to_uid:b.location_uid,to_revision:r.cell?.revision??0,reason:'Placement after '+r.number},actor)
 if(allocated.replayed)fail('receipt_placement_request_conflict',409)
 const at=now(),result={request_id:body.request_id,document_id:b.document_id,number:r.number,warehouse_id:b.warehouse_id,variant_id:b.variant_id,sku:r.line.sku,item_name:r.line.item_name,unit:r.line.unit,precision:r.line.precision,location:r.location,quantity_minor:b.quantity_minor,command_id:allocated.command.id,created_at:at,replayed:false}
 run('INSERT INTO receipt_placements(request_id,document_id,warehouse_id,variant_id,location_uid,quantity_minor,command_id,fingerprint,actor_id,created_at,result) VALUES(?,?,?,?,?,?,?,?,?,?,?)',body.request_id,b.document_id,b.warehouse_id,b.variant_id,b.location_uid,b.quantity_minor,result.command_id,fingerprint,actor.id??null,at,JSON.stringify(result))
 return result
 })
}
