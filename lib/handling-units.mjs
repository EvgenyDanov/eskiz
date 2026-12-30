import { createHash,randomUUID } from 'node:crypto'
import { all,get,run,tx,now } from './db.mjs'
import { MAX_QUANTITY } from './inventory.mjs'
import { transferOutbound } from './warehouse-transfer-balances.mjs'
import { replacementAllocated } from './replacement-balances.mjs'
import { quarantineAllocated } from './quarantine-balances.mjs'
import { demandReserved } from './picking-balances.mjs'
import { cellAllocated } from './storage.mjs'
import { getOpenDemand } from './production-demand.mjs'
import { custodyInfo,assertCustodyEditable,inheritCustody } from './handling-custody.mjs'
import { pageOptions } from './paging.mjs'
const fail=(msg,code='handling_invalid',status=400)=>{throw Object.assign(Error(msg),{code,status})}
const conflict=(msg,code='handling_conflict')=>fail(msg,code,409)
const uuid=v=>{if(typeof v!=='string'||! /^(?:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/.test(v))fail('Invalid handling unit identifier.');return v}
const positive=n=>{if(!Number.isSafeInteger(n)||n<1)fail('Invalid identifier or revision.');return n}
const quantity=n=>{if(!Number.isSafeInteger(n)||n<1||n>MAX_QUANTITY)fail('Use a positive integer minor-unit quantity.','handling_quantity');return n}
const str=(v,max)=>{if(typeof v!=='string'||/[\u0000-\u001f\u007f]/.test(v))fail('Enter valid text.');v=v.normalize('NFKC').trim();if(!v||v.length>max)fail('Enter valid text.');return v}
const normal=v=>v.normalize('NFKC').trim().toLowerCase()
const keys=(b,allowed)=>{if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).some(k=>!allowed.includes(k)))fail('Invalid handling command.')}
const requestKey=v=>{if(typeof v!=='string'||! /^[A-Za-z0-9._:-]{8,128}$/.test(v))fail('Invalid handling request ID.');return v}
const publicColumns='u.id,u.display_code,u.demand_id,d.uid demand_uid,d.kind demand_kind,d.job_number,u.warehouse_id,w.name warehouse,u.variant_id,u.sku,u.item_name,u.unit,u.precision,u.created_at'
const currentSelect='SELECT '+publicColumns+',d.job_id,u.revision,u.quantity_minor,u.state FROM handling_current u JOIN production_demands d ON d.id=u.demand_id JOIN inventory_warehouses w ON w.id=u.warehouse_id'
function present(row){if(!row)fail('Handling unit not found.','handling_not_found',404);return {...row,...custodyInfo(row.id)}}
export function readUnit(raw){return present(get(currentSelect+' WHERE u.id=?',uuid(raw)))}
export function lookupUnit(raw){const code=str(raw,160);if(code.startsWith('eskiz:hu:'))return readUnit(code.slice(9));return present(get(currentSelect+' WHERE u.code_key=?',normal(code)))}
export function listUnits(q={}) {
 const {page,pageSize}=pageOptions({page:q.page??1,pageSize:q.page_size??25})
 const args=[],filters=[]
 if(q.state!==undefined){if(!['open','closed'].includes(q.state))fail('Invalid handling unit state.');filters.push('u.state=?');args.push(q.state)}
 if(q.demand_uid!==undefined){filters.push('d.uid=?');args.push(uuid(q.demand_uid))}
 if(q.job_id!==undefined){const id=typeof q.job_id==='string'&&/^[1-9]\d*$/.test(q.job_id)?Number(q.job_id):NaN;positive(id);if(!get('SELECT 1 FROM jobs WHERE id=?',id))fail('Job not found.','handling_not_found',404);filters.push("d.kind='job' AND d.job_id=?");args.push(id)}
 if(q.q!==undefined&&q.q!==''){filters.push('instr(u.code_key,?)>0');args.push(normal(str(q.q,160)))}
 const where=filters.length?' WHERE '+filters.join(' AND '):''
 const total=get('SELECT count(*) n FROM handling_current u JOIN production_demands d ON d.id=u.demand_id'+where,...args).n
 return {rows:all(currentSelect+where+' ORDER BY u.created_at DESC,u.id LIMIT ? OFFSET ?',...args,pageSize,(page-1)*pageSize).map(present),total,page,page_size:pageSize,pages:Math.max(1,Math.ceil(total/pageSize))}
}
export function history(raw,q={}) {
 const unit=readUnit(raw),{page,pageSize}=pageOptions({page:q.page??1,pageSize:q.page_size??25})
 const rows=all(`SELECT e.revision,e.quantity_minor,e.state,c.id command_id,c.kind,c.actor,c.reason,c.created_at
   FROM handling_events e JOIN handling_commands c ON c.id=e.command_id WHERE e.unit_id=? ORDER BY e.revision DESC LIMIT ? OFFSET ?`,unit.id,pageSize,(page-1)*pageSize)
 return {unit,rows,total:unit.revision,page,page_size:pageSize,pages:Math.max(1,Math.ceil(unit.revision/pageSize))}
}
function scope(d,w) {
 const warehouse=get('SELECT id,archived FROM inventory_warehouses WHERE id=?',w)
 if(!warehouse)fail('Warehouse not found.','handling_not_found',404)
 if(warehouse.archived)conflict('Warehouse is archived.','handling_archived')
 const p=get('SELECT quantity_minor FROM inventory_positions WHERE warehouse_id=? AND variant_id=?',w,d.variant_id)
 if(!p)conflict('Record an initial verified count first.','inventory_unknown')
 return p
}
function increaseAllowed(u,q) {
 const d=getOpenDemand(u.demand_uid),p=scope(d,u.warehouse_id)
 const other=get('SELECT COALESCE(SUM(quantity_minor),0) n FROM handling_current WHERE warehouse_id=? AND variant_id=? AND id!=?',u.warehouse_id,u.variant_id,u.id).n
 const otherDemand=get('SELECT COALESCE(SUM(quantity_minor),0) n FROM handling_current WHERE demand_id=? AND id!=?',u.demand_id,u.id).n
 if(q+other+cellAllocated(u.warehouse_id,u.variant_id)+quarantineAllocated(u.warehouse_id,u.variant_id)+transferOutbound(u.warehouse_id,u.variant_id)>p.quantity_minor)conflict('Quantity exceeds stock not assigned to storage cells or handling units.','handling_stock')
 if(q+otherDemand+demandReserved(u.demand_id)+replacementAllocated(u.demand_id)>d.quantity_minor)conflict('Quantity exceeds the recorded demand after picking reservations and linked replacements.','handling_demand')
}
function createIdentity(d,w) {
 const prefix=str(d.job_number??d.number,100),key=normal(prefix)
 const serial=get('SELECT COALESCE(max(serial),0)+1 n FROM handling_units WHERE prefix_key=?',key).n
 positive(serial)
 const code=prefix+'-'+serial,id=randomUUID()
 run(`INSERT INTO handling_units(id,demand_id,warehouse_id,variant_id,prefix,prefix_key,serial,display_code,code_key,sku,item_name,unit,precision,created_at)
 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,id,d.id,w,d.variant_id,prefix,key,serial,code,normal(code),d.sku,d.item_name,d.unit,d.precision,now())
 return {id,demand_id:d.id,demand_uid:d.uid,warehouse_id:w,variant_id:d.variant_id,revision:0,quantity_minor:0,state:'open'}
}
function event(u,command,q,state='open') {
 if(q>u.quantity_minor)increaseAllowed(u,q)
 run('INSERT INTO handling_events(unit_id,revision,command_id,quantity_minor,state) VALUES(?,?,?,?,?)',u.id,u.revision+1,command,q,state)
}
function result(commandId,replayed) {
 const command=get('SELECT id,kind,actor,reason,created_at FROM handling_commands WHERE id=?',commandId)
 const events=all('SELECT '+publicColumns+',e.revision,e.quantity_minor,e.state FROM handling_events e JOIN handling_units u ON u.id=e.unit_id JOIN production_demands d ON d.id=u.demand_id JOIN inventory_warehouses w ON w.id=u.warehouse_id WHERE e.command_id=? ORDER BY u.serial,u.id',commandId)
 return {command,units:events,replayed}
}
function check(raw,rev) {const u=readUnit(raw);if(u.revision!==positive(rev)||u.state!=='open')conflict('Handling unit changed or closed. Reload before continuing.','handling_stale');return u}
const actions=['create','pack','unpack','split','merge','close']
export function command(input,actor) {
 keys(input,['kind','request_id','reason','unit_id','revision','demand_uid','warehouse_id','quantity_minor','target_id','target_revision','custody_revision','target_custody_revision'])
 const kind=input.kind;if(!actions.includes(kind))fail('Unsupported handling command.')
 const request_id=requestKey(input.request_id),reason=str(input.reason,500)
 const fields=kind==='create'?['demand_uid','warehouse_id']:kind==='merge'?['unit_id','revision','target_id','target_revision']:kind==='close'?['unit_id','revision']:['unit_id','revision','quantity_minor']
 const optional=kind==='create'?[]:kind==='merge'?['custody_revision','target_custody_revision']:['custody_revision']
 keys(input,['kind','request_id','reason',...fields,...optional])
 const canonical={kind,reason}
 for(const field of fields)canonical[field]=field.endsWith('_uid')||field==='unit_id'||field==='target_id'?uuid(input[field]):field==='quantity_minor'?quantity(input[field]):positive(input[field])
 for(const k of optional)if(Object.hasOwn(input,k)){if(!Number.isSafeInteger(input[k])||input[k]<0)fail('Invalid custody revision.');canonical[k]=input[k]}
 const fingerprint=createHash('sha256').update(JSON.stringify({actor:actor.id??null,canonical})).digest('hex')
 return tx(()=>{
   const prior=get('SELECT id,fingerprint FROM handling_commands WHERE request_id=?',request_id)
   if(prior){if(prior.fingerprint!==fingerprint)conflict('Request ID already used with different data.','handling_request_conflict');return result(prior.id,true)}
   const c=Number(run('INSERT INTO handling_commands(request_id,fingerprint,kind,actor_id,actor,reason,created_at) VALUES(?,?,?,?,?,?,?)',request_id,fingerprint,kind,actor.id??null,String(actor.name||'Shop operator').slice(0,160),reason,now()).lastInsertRowid)
   if(kind==='create'){
     const d=getOpenDemand(canonical.demand_uid);scope(d,canonical.warehouse_id)
     event(createIdentity(d,canonical.warehouse_id),c,0)
   }else{
     const u=check(canonical.unit_id,canonical.revision),q=canonical.quantity_minor,custody=assertCustodyEditable(u.id,canonical.custody_revision)
     if(kind==='pack'){
       if(u.quantity_minor+q>MAX_QUANTITY)conflict('Quantity exceeds its limit.','handling_quantity')
       event(u,c,u.quantity_minor+q)
     }else if(kind==='unpack'||kind==='split'){
       if(q>u.quantity_minor)conflict('Quantity exceeds the handling unit contents.','handling_quantity')
       // Always reduce the source before increasing the new unit; the transaction preserves totals on failure.
       event(u,c,u.quantity_minor-q)
       if(kind==='split'){const d=getOpenDemand(u.demand_uid);scope(d,u.warehouse_id);const child=createIdentity(d,u.warehouse_id);event(child,c,q);inheritCustody(child.id,custody,actor,reason)}
     }else if(kind==='merge'){
       if(u.id===canonical.target_id)fail('Choose another handling unit.')
       const target=check(canonical.target_id,canonical.target_revision),targetCustody=assertCustodyEditable(target.id,canonical.target_custody_revision)
       if(custody.location_id!==targetCustody.location_id)conflict('Only units at the same address can be merged.','custody_location')
       if(u.demand_id!==target.demand_id||u.warehouse_id!==target.warehouse_id||u.variant_id!==target.variant_id)conflict('Only units for the same demand, warehouse and SKU can be merged.','handling_scope')
       if(target.quantity_minor+u.quantity_minor>MAX_QUANTITY)conflict('Quantity exceeds its limit.','handling_quantity')
       event(u,c,0,'closed');event(target,c,target.quantity_minor+u.quantity_minor)
     }else{
       if(u.quantity_minor!==0)conflict('Unpack or merge the contents before closing.','handling_not_empty')
       event(u,c,0,'closed')
     }
   }
   return result(c,false)
 })
}
