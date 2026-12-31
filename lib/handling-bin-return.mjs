// A physically reviewed return of unused, suitable goods. No receipt, issue,
// new reservation, demand completion, financial or cost event.
import {createHash} from 'node:crypto'
import {get,all,run,tx,now} from './db.mjs'
import {getPosition} from './inventory.mjs'
import {readUnit,command as handlingCommand} from './handling-units.mjs'
import {readLocation,command as storageCommand} from './storage.mjs'
import {cellReserved,demandReserved} from './picking-balances.mjs'
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex')
const fail=(code,status=400)=>{throw Object.assign(Error(code),{code,status})}
const uid=/^[a-f0-9]{8}-[0-9a-f]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/
const strict=(b,fields)=>{if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).length!==fields.length||fields.some(k=>!Object.hasOwn(b,k)))fail('bin_return_invalid')}
const fields=['unit_id','location_uid','quantity_minor','reason']
function parse(b){
 strict(b,fields)
 if(typeof b.unit_id!=='string'||!uid.test(b.unit_id)||typeof b.location_uid!=='string'||!uid.test(b.location_uid)||!Number.isSafeInteger(b.quantity_minor)||b.quantity_minor<1||b.quantity_minor>1e12||typeof b.reason!=='string'||/[\u0000-\u001f\u007f]/.test(b.reason))fail('bin_return_invalid')
 const reason=b.reason.normalize('NFKC').trim();if(!reason||reason.length>300)fail('bin_return_invalid')
 return {unit_id:b.unit_id,location_uid:b.location_uid,quantity_minor:b.quantity_minor,reason}
}
function unitState(id){
 const unit=readUnit(id),d=get('SELECT kind,source FROM production_demands WHERE id=?',unit.demand_id)
 const position=getPosition({warehouse_id:String(unit.warehouse_id),variant_id:String(unit.variant_id)})
 const pending=!!get(`SELECT 1 FROM quarantine_current WHERE warehouse_id=? AND variant_id=? AND status='reported' AND (demand_id IS NULL OR demand_id=?) LIMIT 1`,unit.warehouse_id,unit.variant_id,unit.demand_id)
 const blocked=d?.kind!=='job'||d.source!=='from_stock'?'bin_return_scope':
 unit.state!=='open'||unit.quantity_minor<1?'bin_return_empty':
 unit.custody_state==='in_transit'?'bin_return_transit':
 pending?'bin_return_defect':
 !position.known||position.warehouse_archived||position.variant_archived||position.item_archived?'bin_return_inactive':null
 return {unit,position,blocked}
}
export function binReturnSummary(id){
 const {unit,blocked}=unitState(id)
 const recent=all('SELECT result FROM handling_bin_returns WHERE unit_id=? ORDER BY rowid DESC LIMIT 20',unit.id).map(x=>JSON.parse(x.result))
 return {unit_id:unit.id,can_return:blocked===null,blocked,recent}
}
function evaluate(b,context){
 const {unit,position,blocked}=unitState(b.unit_id)
 if(blocked)fail(blocked,409)
 const location=readLocation(b.location_uid)
 if(location.kind!=='bin'||location.warehouse_id!==unit.warehouse_id||location.archived||location.warehouse_archived)fail('bin_return_cell',409)
 const cell=get('SELECT quantity_minor,revision FROM storage_current WHERE location_uid=? AND variant_id=?',location.uid,unit.variant_id)??{quantity_minor:0,revision:0}
 const reserved=cellReserved(location.uid,unit.variant_id),demand_reserved=demandReserved(unit.demand_id)
 const can_apply=b.quantity_minor<=unit.quantity_minor&&cell.quantity_minor+b.quantity_minor<=1e12
 const r={input:b,unit:{id:unit.id,display_code:unit.display_code,job_number:unit.job_number,sku:unit.sku,item_name:unit.item_name,unit:unit.unit,precision:unit.precision,warehouse_id:unit.warehouse_id,variant_id:unit.variant_id,quantity_minor:unit.quantity_minor,revision:unit.revision,custody_revision:unit.custody_revision,custody_state:unit.custody_state},location,cell,reserved_minor:reserved,demand_reserved_minor:demand_reserved,can_apply}
 return {...r,preview_sha256:hash(['handling-bin-return-v1',context,r,position])}
}
export const previewBinReturn=(body,context)=>evaluate(parse(body),context)
export function applyBinReturn(body,context,actor){
 strict(body,[...fields,'request_id','preview_sha256','physically_returned','unused_and_fit'])
 if(body.physically_returned!==true||body.unused_and_fit!==true||typeof body.request_id!=='string'||!uid.test(body.request_id)||typeof body.preview_sha256!=='string'||!/^[a-f0-9]{64}$/.test(body.preview_sha256))fail('bin_return_confirmation')
 const b=parse(Object.fromEntries(fields.map(k=>[k,body[k]]))),fingerprint=hash([context,b,body.preview_sha256])
 return tx(()=>{
  const prior=get('SELECT fingerprint,result FROM handling_bin_returns WHERE request_id=?',body.request_id)
  if(prior){if(prior.fingerprint!==fingerprint)fail('bin_return_request_conflict',409);return {...JSON.parse(prior.result),replayed:true}}
  const r=evaluate(b,context)
  if(r.preview_sha256!==body.preview_sha256)fail('bin_return_stale',409)
  if(!r.can_apply)fail('bin_return_quantity',409)
  const reason='Возврат в ячейку / Return to bin: '+b.reason
  const unpacked=handlingCommand({kind:'unpack',request_id:'bin-return-unpack:'+body.request_id,unit_id:b.unit_id,revision:r.unit.revision,custody_revision:r.unit.custody_revision,quantity_minor:b.quantity_minor,reason},actor)
  if(unpacked.replayed)fail('bin_return_request_conflict',409)
  const placed=storageCommand({kind:'place',request_id:'bin-return-place:'+body.request_id,variant_id:r.unit.variant_id,to_uid:b.location_uid,to_revision:r.cell.revision,quantity_minor:b.quantity_minor,reason},actor)
  if(placed.replayed)fail('bin_return_request_conflict',409)
  const result={request_id:body.request_id,unit_id:b.unit_id,unit_code:r.unit.display_code,job_number:r.unit.job_number,sku:r.unit.sku,unit:r.unit.unit,precision:r.unit.precision,quantity_minor:b.quantity_minor,from_minor:r.unit.quantity_minor,remaining_minor:r.unit.quantity_minor-b.quantity_minor,cell_before_minor:r.cell.quantity_minor,cell_after_minor:r.cell.quantity_minor+b.quantity_minor,location_uid:b.location_uid,location_path:r.location.path,reason:b.reason,actor:actor.name,created_at:now(),handling_command_id:unpacked.command.id,storage_command_id:placed.command.id,replayed:false}
  run('INSERT INTO handling_bin_returns(request_id,unit_id,location_uid,warehouse_id,variant_id,quantity_minor,handling_revision_before,storage_revision_before,handling_command_id,storage_command_id,fingerprint,actor_id,created_at,result) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',body.request_id,b.unit_id,b.location_uid,r.unit.warehouse_id,r.unit.variant_id,b.quantity_minor,r.unit.revision,r.cell.revision,result.handling_command_id,result.storage_command_id,fingerprint,actor.id??null,result.created_at,JSON.stringify(result))
  return result
 })
}
