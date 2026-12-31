import {randomUUID,createHash} from 'node:crypto'
import {all,get,run,tx,now} from './db.mjs'
import {transferOutbound,transferInbound} from './warehouse-transfer-balances.mjs'
import {replacementAllocated} from './replacement-balances.mjs'
import {quarantineAllocated} from './quarantine-balances.mjs'
import {cellReserved,demandReserved} from './picking-balances.mjs'
import {getOpenDemand} from './production-demand.mjs'
import {pageOptions} from './paging.mjs'
const MAX_ADDRESSES=10000,MAX_CELL_VARIANTS=2000,MAX_WAREHOUSES=10000
const fail=(msg,code='storage_invalid',status=400)=>{throw Object.assign(Error(msg),{code,status})}
const conflict=(msg,code='storage_conflict')=>fail(msg,code,409)
const fields=(b,allowed)=>{if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).some(k=>!allowed.includes(k)))fail('Invalid storage fields.');return b}
const integer=(v,min=1,max=Number.MAX_SAFE_INTEGER)=>{if(!Number.isSafeInteger(v)||v<min||v>max)fail('Invalid storage number.');return v}
const str=(v,max)=>{if(typeof v!=='string'||/[\u0000-\u001f\u007f]/.test(v))fail('Invalid storage text.');const n=v.normalize('NFKC').trim();if(!n||n.length>max)fail('Invalid storage text length.');return n}
const locKey=v=>{if(typeof v!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v))fail('Invalid storage identifier.');return v}
const warehouse=id=>{const w=get('SELECT * FROM inventory_warehouses WHERE id=?',id);if(!w)fail('Warehouse not found.','storage_not_found',404);return w}
const location=id=>{const r=get('SELECT l.*,w.code warehouse_code,w.name warehouse_name,w.archived warehouse_archived FROM storage_locations l JOIN inventory_warehouses w ON w.id=l.warehouse_id WHERE l.uid=?',locKey(id));if(!r)fail('Storage location not found.','storage_not_found',404);return r}
const active=l=>{if(l.archived||l.warehouse_archived)conflict('Storage location is archived.','storage_archived');return l}
const present=l=>({...l,archived:!!l.archived,warehouse_archived:!!l.warehouse_archived,qr_url:l.kind==='bin'?'/api/storage/locations/'+l.uid+'/qr':null})
export function listLocations(manager){const rows=all('SELECT l.*,w.code warehouse_code,w.name warehouse_name,w.archived warehouse_archived FROM storage_locations l JOIN inventory_warehouses w ON w.id=l.warehouse_id ORDER BY w.code_key,l.path,l.uid LIMIT ?',MAX_ADDRESSES+1);if(rows.length>MAX_ADDRESSES)conflict('Address tree exceeds supported limit.','storage_limit');return {locations:rows.map(present),can_manage:manager}}
export function createLocation(input){
 const b=fields(input,['warehouse_id','parent_uid','kind','code','name']),wId=integer(b.warehouse_id),parent=b.parent_uid==null?null:locKey(b.parent_uid),kind=b.kind,code=str(b.code,40),name=str(b.name,160)
 if(!['zone','rack','bin'].includes(kind)||code.includes('/'))fail('Invalid address code or kind.')
 return tx(()=>{if(get('SELECT count(*) n FROM storage_locations').n>=MAX_ADDRESSES)conflict('Address tree reached its supported limit.','storage_limit');const w=warehouse(wId);if(w.archived)conflict('Warehouse is archived.','storage_archived');const p=parent?active(location(parent)):null
 if(p&&(p.kind==='bin'||p.warehouse_id!==wId))conflict('Choose a group in the same warehouse.')
 const path=(p?p.path:w.code)+' / '+code,key=code.toLowerCase();if(path.length>400)fail('Address is too long.')
 if(get('SELECT 1 FROM storage_locations WHERE warehouse_id=? AND coalesce(parent_uid,\'\')=? AND code_key=?',wId,parent??'',key))conflict('This address code already exists.','storage_duplicate')
 const uid=randomUUID();run('INSERT INTO storage_locations(uid,warehouse_id,parent_uid,kind,code,code_key,name,path,created_at) VALUES(?,?,?,?,?,?,?,?,?)',uid,wId,parent,kind,code,key,name,path,now());return {location:present(location(uid))}
 })
}
export function archiveLocation(uid,input){
 const b=fields(input,['revision','archived','name']);const rename=Object.hasOwn(b,'name');if(rename?Object.hasOwn(b,'archived'):b.archived!==true)fail('Choose rename or archive.');const name=rename?str(b.name,160):null,rev=integer(b.revision)
 return tx(()=>{const l=active(location(uid));if(l.revision!==rev)conflict('Address changed; reload.','storage_stale')
 if(rename){run('UPDATE storage_locations SET name=?,revision=revision+1 WHERE uid=?',name,uid);return {location:present(location(uid))}}
 if(get('SELECT 1 FROM storage_locations WHERE parent_uid=? AND archived=0',uid)||get('SELECT 1 FROM storage_current WHERE location_uid=? AND quantity_minor>0',uid))conflict('Empty the location and archive its children first.','storage_in_use')
 run('UPDATE storage_locations SET archived=1,revision=revision+1 WHERE uid=?',uid);return {location:present(location(uid))}
 })
}
const variantJoin=' JOIN inventory_variants v ON v.id=c.variant_id JOIN inventory_items i ON i.id=v.item_id '
export const readLocation=uid=>present(location(uid))
export function detailLocation(uid){
 const l=location(uid)
 const stock=all('SELECT c.variant_id,v.sku,i.name,i.name item_name,i.unit,i.precision,c.quantity_minor,c.revision,v.parameters FROM storage_current c'+variantJoin+' WHERE c.location_uid=? ORDER BY v.sku_key,v.id LIMIT ?',uid,MAX_CELL_VARIANTS+1).map(x=>{const reserved_minor=cellReserved(uid,x.variant_id);return {...x,reserved_minor,available_minor:x.quantity_minor-reserved_minor,parameters:JSON.parse(x.parameters)}});if(stock.length>MAX_CELL_VARIANTS)conflict('Cell has too many SKU records to display safely.','storage_limit')
 const history=all('SELECT c.id,c.kind,c.actor,c.reason,c.created_at,e.variant_id,v.sku,i.name,i.unit,i.precision,e.delta_minor,e.quantity_minor,e.revision FROM storage_events e JOIN storage_commands c ON c.id=e.command_id'+variantJoin+' WHERE e.location_uid=? ORDER BY c.id DESC LIMIT 100',uid)
 return {location:present(l),stock,history,history_total:get('SELECT count(*) n FROM storage_events WHERE location_uid=?',uid).n}
}
export const cellAllocated=(w,v)=>get('SELECT coalesce(sum(quantity_minor),0) n FROM storage_current WHERE warehouse_id=? AND variant_id=?',w,v).n
const handlingAllocated=(w,v)=>get('SELECT coalesce(sum(quantity_minor),0) n FROM handling_current WHERE warehouse_id=? AND variant_id=?',w,v).n
const unassignedPhysical=(w,v,physical)=>physical-cellAllocated(w,v)-handlingAllocated(w,v)-quarantineAllocated(w,v)-transferOutbound(w,v)
const current=(l,v)=>get('SELECT quantity_minor,revision FROM storage_current WHERE location_uid=? AND variant_id=?',l.uid,v)??{quantity_minor:0,revision:0}
const readCell=uid=>{const l=active(location(uid));if(l.kind!=='bin')fail('Choose a storage cell.');return l}
const result=(id,replayed)=>({command:{...get('SELECT id,kind,warehouse_id,variant_id,quantity_minor,actor,reason,created_at FROM storage_commands WHERE id=?',id),events:all('SELECT location_uid,variant_id,revision,quantity_minor,delta_minor FROM storage_events WHERE command_id=? ORDER BY delta_minor',id)},replayed})
export function command(input,actor,{stockOnly=false}={}){
 const b=fields(input,['request_id','kind','variant_id','quantity_minor','from_uid','to_uid','from_revision','to_revision','reason'])
 const request_id=str(b.request_id,128),kind=b.kind,variant_id=integer(b.variant_id),quantity_minor=integer(b.quantity_minor,1,1e12),reason=b.reason===undefined?'Address allocation':str(b.reason,500)
 if(!/^[A-Za-z0-9._:-]{8,128}$/.test(request_id)||!['place','remove','move'].includes(kind))fail('Invalid storage command.')
 const from=kind==='place'?null:locKey(b.from_uid),to=kind==='remove'?null:locKey(b.to_uid)
 if((!from&&(b.from_uid!=null||b.from_revision!=null))||(!to&&(b.to_uid!=null||b.to_revision!=null))||(from&&from===to))fail('Choose distinct appropriate cells.')
 const fr=from?integer(b.from_revision,0):null,tr=to?integer(b.to_revision,0):null
 const fingerprint=createHash('sha256').update(JSON.stringify({actor:actor.id??null,kind,variant_id,quantity_minor,reason,from,to,fr,tr})).digest('hex')
 return tx(()=>{const prior=get('SELECT id,fingerprint FROM storage_commands WHERE request_id=?',request_id);if(prior){if(prior.fingerprint!==fingerprint)conflict('Request ID was used with different data.','storage_request_conflict');return result(prior.id,true)}
 const f=from?readCell(from):null,t=to?readCell(to):null,w=(f??t).warehouse_id;if(f&&t&&f.warehouse_id!==t.warehouse_id)conflict('Address moves must stay in the same warehouse.')
 if(stockOnly&&!get('SELECT v.id'+lookupFrom+' WHERE '+lookupActive+' AND v.id=?',variant_id))fail('Active stock variant not found.','storage_not_found',404)
 const p=get('SELECT p.quantity_minor FROM inventory_positions p JOIN inventory_variants v ON v.id=p.variant_id AND v.archived=0 JOIN inventory_items i ON i.id=v.item_id AND i.archived=0 WHERE p.warehouse_id=? AND p.variant_id=?',w,variant_id)
 if(!p)conflict('Record physical stock for the active variant first.','inventory_unknown')
 const fc=f?current(f,variant_id):null,tc=t?current(t,variant_id):null
 if((f&&fc.revision!==fr)||(t&&tc.revision!==tr))conflict('Cell balance changed; reload.','storage_stale')
 if(t&&tc.revision===0&&get('SELECT count(*) n FROM storage_current WHERE location_uid=?',t.uid).n>=MAX_CELL_VARIANTS)conflict('Cell reached its supported SKU history limit.','storage_limit')
 if(f&&fc.quantity_minor<quantity_minor)conflict('Not enough stock in this cell.','storage_balance')
 if(f&&fc.quantity_minor-quantity_minor<cellReserved(f.uid,variant_id))conflict('Cell stock has been reserved for picking.','storage_reserved')
 if(!f&&quantity_minor>unassignedPhysical(w,variant_id,p.quantity_minor))conflict('Not enough unassigned stock.','storage_balance')
 const id=Number(run('INSERT INTO storage_commands(request_id,fingerprint,kind,warehouse_id,variant_id,quantity_minor,actor_id,actor,reason,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)',request_id,fingerprint,kind,w,variant_id,quantity_minor,actor.id??null,String(actor.name||'Shop operator').slice(0,160),reason,now()).lastInsertRowid)
 const event=(l,c,delta)=>run('INSERT INTO storage_events(location_uid,variant_id,revision,command_id,quantity_minor,delta_minor) VALUES(?,?,?,?,?,?)',l.uid,variant_id,c.revision+1,id,c.quantity_minor+delta,delta)
 if(f)event(f,fc,-quantity_minor);if(t)event(t,tc,quantity_minor);return result(id,false)
 })
}
export function pickPreview(key,warehouseQuery,includeAllQuery){
 const warehouse_id=warehouseQuery===undefined?null:typeof warehouseQuery==='string'&&/^[1-9]\d*$/.test(warehouseQuery)?integer(Number(warehouseQuery)):fail('Invalid warehouse identifier.');if(warehouse_id!==null&&warehouse(warehouse_id).archived)conflict('Warehouse is archived.','storage_archived')
 if(includeAllQuery!==undefined&&includeAllQuery!=='1')fail('Invalid include_all option.');const includeAll=includeAllQuery==='1';if(includeAll&&warehouse_id===null)fail('Choose a warehouse for all available cells.')
 const d=getOpenDemand(key);if(d.kind!=='job'||d.source!=='from_stock')conflict('Only open job demand from stock can be picked.','storage_demand')
 const in_handling_minor=get('SELECT coalesce(sum(quantity_minor),0) n FROM handling_current WHERE demand_id=?',d.id).n
 const reserved_minor=demandReserved(d.id),replacement_linked_minor=replacementAllocated(d.id),requested_minor=d.quantity_minor;let remaining_minor=Math.max(0,requested_minor-in_handling_minor-reserved_minor-replacement_linked_minor),assigned_minor=0,unassigned_stock_minor=0
 const lines=[]
 for(const l of all('SELECT l.*,w.code warehouse_code,w.name warehouse_name,w.archived warehouse_archived,c.quantity_minor,c.revision stock_revision FROM storage_current c JOIN storage_locations l ON l.uid=c.location_uid JOIN inventory_warehouses w ON w.id=l.warehouse_id WHERE c.variant_id=? AND c.quantity_minor>0 AND l.archived=0 AND w.archived=0 AND (? IS NULL OR w.id=?) ORDER BY w.code_key,l.path,l.uid LIMIT ?',d.variant_id,warehouse_id,warehouse_id,MAX_ADDRESSES+1)){
  if(lines.length>=MAX_ADDRESSES)conflict('Picking exceeds supported address limit.','storage_limit')
  if(!remaining_minor&&!includeAll)break;const available_minor=l.quantity_minor-cellReserved(l.uid,d.variant_id),q=Math.min(remaining_minor,available_minor);if(!available_minor||!q&&!includeAll)continue;const {quantity_minor,stock_revision,...loc}=l;lines.push({location:present(loc),quantity_minor:q,available_minor,stock_revision});remaining_minor-=q;assigned_minor+=q
 }
 const positions=all('SELECT p.*,w.name,w.code FROM inventory_positions p JOIN inventory_warehouses w ON w.id=p.warehouse_id AND w.archived=0 WHERE p.variant_id=? ORDER BY w.code_key,w.id LIMIT ?',d.variant_id,MAX_WAREHOUSES+1)
 if(positions.length>MAX_WAREHOUSES)conflict('Picking exceeds supported warehouse limit.','storage_limit')
 for(const p of positions){if(warehouse_id!==null&&p.warehouse_id!==warehouse_id)continue;unassigned_stock_minor+=p.quantity_minor-cellAllocated(p.warehouse_id,d.variant_id)-handlingAllocated(p.warehouse_id,d.variant_id)-quarantineAllocated(p.warehouse_id,d.variant_id)-transferOutbound(p.warehouse_id,d.variant_id);if(!Number.isSafeInteger(unassigned_stock_minor))conflict('Stock quantity exceeds safe display limit.','storage_limit')}
 const {uid,kind,job_id,job_number,variant_id,sku,item_name,unit,precision,quantity_minor,source,status,number,revision,variant_parameters}=d
 return {demand:{uid,kind,job_id,job_number,variant_id,sku,item_name,unit,precision,quantity_minor,source,status,number,revision,variant_parameters},warehouse_id,warehouses:positions.map(p=>({id:p.warehouse_id,name:p.name,code:p.code})),requested_minor,in_handling_minor,reserved_minor,replacement_linked_minor,assigned_minor,remaining_minor,unassigned_stock_minor,shortage_minor:Math.max(0,remaining_minor-unassigned_stock_minor),lines,reserved:false}
}

// Reverse lookup is read-only. Never join commercial metadata into the DTO.
const lookupFrom=` FROM inventory_variants v JOIN inventory_items i ON i.id=v.item_id
 LEFT JOIN catalog_item_details m ON m.item_id=i.id LEFT JOIN catalog_variant_details d ON d.variant_id=v.id`
const lookupActive="i.archived=0 AND v.archived=0 AND coalesce(m.product_type,'stock')='stock'"
const lookupFields='v.id variant_id,v.sku,v.parameters,i.id item_id,i.name item_name,i.article,i.unit,i.precision'
const lookupRow=r=>({...r,parameters:JSON.parse(r.parameters)})
const searchPage=(q,prefix='')=>pageOptions({page:q[prefix+'page']??1,pageSize:q[prefix+'page_size']??25})
const paged=(rows,total,page,pageSize)=>({rows,total,page,page_size:pageSize,pages:Math.max(1,Math.ceil(total/pageSize))})
export function lookupVariants(q={},{stockIdentityOnly=false}={}){
 const raw=str(q.q,120),key=raw.toLowerCase(),{page,pageSize}=searchPage(q)
 // An exact barcode is authoritative even when another SKU contains those digits.
 // Item-level barcodes identify a product, not a particular variant.
 const exact=get('SELECT item_id,variant_id FROM catalog_barcodes WHERE code=?',raw)
 let where=lookupActive,args=[]
 if(exact){where+=' AND '+(exact.variant_id?'v.id=?':'i.id=?');args=[exact.variant_id??exact.item_id]}
 else if(stockIdentityOnly){
  where+=` AND (instr(v.sku_key,?)>0 OR instr(i.name_key,?)>0 OR instr(i.article_key,?)>0
   OR EXISTS(SELECT 1 FROM catalog_barcodes b WHERE (b.variant_id=v.id OR b.item_id=i.id) AND instr(b.search_key,?)>0))`
  args=Array(4).fill(key)
 }
 else{
  where+=` AND (instr(v.sku_key,?)>0 OR instr(i.name_key,?)>0 OR instr(i.article_key,?)>0
   OR instr(m.catalog_article_key,?)>0 OR instr(m.external_code_key,?)>0 OR instr(d.catalog_article_key,?)>0 OR instr(d.external_code_key,?)>0
   OR EXISTS(SELECT 1 FROM catalog_barcodes b WHERE (b.variant_id=v.id OR b.item_id=i.id) AND instr(b.search_key,?)>0))`
  args=Array(8).fill(key)
 }
 const total=get('SELECT count(*) n'+lookupFrom+' WHERE '+where,...args).n
 const rows=all('SELECT '+lookupFields+lookupFrom+' WHERE '+where+' ORDER BY CASE WHEN v.sku_key=? THEN 0 ELSE 1 END,i.name_key,v.sku_key,v.id LIMIT ? OFFSET ?',...args,key,pageSize,(page-1)*pageSize).map(lookupRow)
 return {...paged(rows,total,page,pageSize),exact_barcode:!!exact&&total>0}
}
// Exact current balance, including zero history: a destination may have been used
// and emptied. NULL physical/unassigned means no confirmed inventory position.
export function readAddressPosition(uid,rawId){
 if(!/^[1-9]\d*$/.test(String(rawId)))fail('Invalid stock variant identifier.')
 const variantId=integer(Number(rawId)),cell=readCell(uid)
 const variant=get('SELECT '+lookupFields+lookupFrom+' WHERE '+lookupActive+' AND v.id=?',variantId)
 if(!variant)fail('Stock variant not found.','storage_not_found',404)
 const p=get('SELECT quantity_minor FROM inventory_positions WHERE warehouse_id=? AND variant_id=?',cell.warehouse_id,variantId)
 const position=current(cell,variantId),reserved_minor=cellReserved(cell.uid,variantId)
 const physical_minor=p?.quantity_minor??null,unassigned_minor=p?unassignedPhysical(cell.warehouse_id,variantId,p.quantity_minor):null
 if(!Number.isSafeInteger(position.quantity_minor)||!Number.isSafeInteger(reserved_minor)||reserved_minor<0||reserved_minor>position.quantity_minor||
 (p?(!Number.isSafeInteger(unassigned_minor)||unassigned_minor<0):position.quantity_minor>0))conflict('Stock balance could not be reconciled.','storage_balance')
 return {cell:{uid:cell.uid,warehouse_id:cell.warehouse_id,path:cell.path,name:cell.name,warehouse_name:cell.warehouse_name},
 variant:lookupRow(variant),position:{...position,reserved_minor,available_minor:position.quantity_minor-reserved_minor},
 warehouse:{id:cell.warehouse_id,name:cell.warehouse_name,physical_minor,unassigned_minor}}
}
export function lookupStock(rawId,q={}){
 if(!/^[1-9]\d*$/.test(String(rawId)))fail('Invalid stock variant identifier.')
 const variantId=integer(Number(rawId)),variant=get('SELECT '+lookupFields+lookupFrom+' WHERE '+lookupActive+' AND v.id=?',variantId)
 if(!variant)fail('Stock variant not found.','storage_not_found',404)
 const {page,pageSize}=searchPage(q),wp=searchPage(q,'warehouse_')
 const posFrom=' FROM inventory_positions p JOIN inventory_warehouses w ON w.id=p.warehouse_id WHERE p.variant_id=? AND w.archived=0'
 const costFree=all('SELECT p.warehouse_id,w.code warehouse_code,w.name warehouse_name,p.quantity_minor physical_minor'+posFrom+' ORDER BY w.code_key,w.id LIMIT ? OFFSET ?',variantId,wp.pageSize,(wp.page-1)*wp.pageSize).map(r=>{
  const cell_minor=cellAllocated(r.warehouse_id,variantId),handling_minor=handlingAllocated(r.warehouse_id,variantId)
  const reserved_minor=get('SELECT coalesce(sum(reserved_minor),0) n FROM picking_line_current WHERE warehouse_id=? AND variant_id=?',r.warehouse_id,variantId).n
  const quarantined_minor=quarantineAllocated(r.warehouse_id,variantId),outbound_transit_minor=transferOutbound(r.warehouse_id,variantId),inbound_transit_minor=transferInbound(r.warehouse_id,variantId)
  return {...r,cell_minor,handling_minor,reserved_minor,quarantined_minor,outbound_transit_minor,inbound_transit_minor,available_cell_minor:cell_minor-reserved_minor,unassigned_minor:r.physical_minor-cell_minor-handling_minor-quarantined_minor-outbound_transit_minor}
 })
 const binFrom=' FROM storage_current c JOIN storage_locations l ON l.uid=c.location_uid JOIN inventory_warehouses w ON w.id=l.warehouse_id WHERE c.variant_id=? AND c.quantity_minor>0 AND l.archived=0 AND w.archived=0'
 const rows=all('SELECT l.uid,l.path,l.name,l.warehouse_id,w.name warehouse_name,c.quantity_minor'+binFrom+' ORDER BY w.code_key,l.path,l.uid LIMIT ? OFFSET ?',variantId,pageSize,(page-1)*pageSize).map(r=>{const reserved_minor=cellReserved(r.uid,variantId);return {...r,reserved_minor,available_minor:r.quantity_minor-reserved_minor}})
 return {variant:lookupRow(variant),bins:paged(rows,get('SELECT count(*) n'+binFrom,variantId).n,page,pageSize),warehouses:paged(costFree,get('SELECT count(*) n'+posFrom,variantId).n,wp.page,wp.pageSize),reserved:false}
}
