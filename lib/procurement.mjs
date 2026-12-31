import {parseSupplierChoice,verifySupplierChoice,recordSupplier,supplierSnapshot,supplierReference} from './procurement-counterparty.mjs'
import {receiptEvidenceSummary} from './procurement-evidence.mjs'
// Exact internal purchasing. The production demand is an intent, not a financial or supplier document.
import {createHash,randomUUID} from 'node:crypto'
import {all,get,run,tx,now} from './db.mjs'
import {materialDemandSourceOpen} from './spec-material-source.mjs'
import {getOpenDemand} from './production-demand.mjs'
import {MAX_QUANTITY,getPosition,postDocument} from './inventory.mjs'
import {pageOptions} from './paging.mjs'
const fail=(message,code='procurement_invalid',status=400)=>{throw Object.assign(Error(message),{code,status})}
const conflict=(message,code='procurement_conflict')=>fail(message,code,409)
const integer=(v,min=1,max=Number.MAX_SAFE_INTEGER)=>{if(!Number.isSafeInteger(v)||v<min||v>max)fail('Invalid procurement number.');return v}
const quantity=v=>integer(v,1,MAX_QUANTITY)
const uid=v=>{if(typeof v!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v))fail('Invalid procurement identifier.');return v}
const request=v=>{if(typeof v!=='string'||!/^[A-Za-z0-9._:-]{8,128}$/.test(v))fail('Invalid procurement request ID.');return v}
const fields=(b,allowed)=>{if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).some(k=>!allowed.includes(k)))fail('Unsupported procurement fields.');return b}
const text=(v,max)=>{if(typeof v!=='string'||/[\u0000-\u001f\u007f]/.test(v))fail('A reference must be text.');const s=v.normalize('NFKC').trim();if(!s||s.length>max)fail('A reference is required.');return s}
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex')
const fingerprint=(actor,input)=>hash({actor:actor.id??null,input})
const demandFieldsCore=`d.id,d.uid,d.kind,d.job_id,d.job_number,d.variant_id,d.sku,d.item_name,d.unit,d.precision,d.quantity_minor,
 CASE WHEN EXISTS(SELECT 1 FROM production_demand_events e WHERE e.demand_id=d.id AND e.action='cancelled') THEN 'cancelled'
 WHEN EXISTS(SELECT 1 FROM replacement_inactive_children x WHERE x.demand_id=d.id) THEN 'inactive'
 WHEN d.kind='job' AND (d.job_id IS NULL OR j.status IS NOT 'active') THEN 'inactive'
 WHEN v.archived=1 OR i.archived=1 THEN 'archived' ELSE 'open' END demand_status`
const demandFields=demandFieldsCore+',d.purpose'
const demandFrom=` FROM production_demands d LEFT JOIN jobs j ON j.id=d.job_id
 JOIN inventory_variants v ON v.id=d.variant_id JOIN inventory_items i ON i.id=v.item_id`
const coverage=id=>get(`SELECT coalesce(sum(CASE WHEN cancelled=1 THEN received_minor ELSE quantity_minor END),0) planned_minor,
 coalesce(sum(received_minor),0) received_minor,coalesce(sum(CASE WHEN cancelled=0 AND confirmed=1 THEN quantity_minor-received_minor ELSE 0 END),0) awaiting_minor,
 coalesce(sum(CASE WHEN cancelled=0 AND confirmed=0 THEN quantity_minor ELSE 0 END),0) draft_minor,count(*) orders_count
 FROM procurement_current WHERE demand_id=?`,id)
const presentDemand=d=>{const c=coverage(d.id),held=materialDemandSourceOpen(d.id)===false;return {...d,demand_status:held&&d.demand_status==='open'?'inactive':d.demand_status,source_hold:held?'demand_spec_material_inactive':null,number:'PD-'+String(d.id).padStart(6,'0'),...c,unplanned_minor:d.quantity_minor-c.planned_minor,can_create:!held&&d.demand_status==='open'&&c.orders_count<50&&d.quantity_minor>c.planned_minor}}
const demand=key=>{const d=get('SELECT '+demandFields+demandFrom+" WHERE d.uid=? AND d.source='purchased'",uid(key));if(!d)fail('Purchased demand not found.','procurement_not_found',404);return presentDemand(d)}
const openDemand=key=>{const d=getOpenDemand(key);if(d.source!=='purchased')conflict('Only purchased demands support procurement.','procurement_source');return d}
// Shared exact canonical purchasing directory: open demand or a purchasing history.
const procurementDemandWhere=` WHERE d.source='purchased' AND ((NOT EXISTS(SELECT 1 FROM production_demand_events e WHERE e.demand_id=d.id AND e.action='cancelled') AND
 (d.kind='stock_replenishment' OR j.status='active') AND v.archived=0 AND i.archived=0) OR EXISTS(SELECT 1 FROM procurement_orders p WHERE p.demand_id=d.id))`
export function listProcurementDemands(q={}){
 fields(q,['page','page_size','q'])
 const {page,pageSize}=pageOptions({page:q.page??1,pageSize:q.page_size??25})
 const search=q.q===undefined||q.q===''?'':text(q.q,120).toLowerCase()
 const where=procurementDemandWhere+` AND (?='' OR instr(v.sku_key,?)>0 OR instr(i.name_key,?)>0 OR instr(lower(coalesce(d.job_number,'')),?)>0 OR instr(lower(printf('PD-%06d',d.id)),?)>0)`
 const params=Array(5).fill(search),total=get('SELECT count(*) n'+demandFrom+where,...params).n
 return {rows:all('SELECT '+demandFields+demandFrom+where+' ORDER BY d.id DESC LIMIT ? OFFSET ?',...params,pageSize,(page-1)*pageSize).map(presentDemand),total,page,page_size:pageSize,pages:Math.max(1,Math.ceil(total/pageSize))}
}
const row=key=>{const p=get(`SELECT p.*,w.code warehouse_code,w.name warehouse_name,w.archived warehouse_archived,d.uid demand_uid,d.sku,d.item_name,d.unit,d.precision,
 (SELECT e.reference FROM procurement_events e WHERE e.order_uid=p.uid AND e.kind='confirmed') confirmation_reference
 FROM procurement_current p JOIN inventory_warehouses w ON w.id=p.warehouse_id JOIN production_demands d ON d.id=p.demand_id WHERE p.uid=?`,uid(key));if(!p)fail('Purchase record not found.','procurement_not_found',404);return p}
const procurementOrderStatus=p=>p.cancelled?'cancelled':!p.confirmed?'draft':p.received_minor===p.quantity_minor?'received':p.received_minor>0?'partial':'confirmed'
const presentOrder=p=>{
 const status=procurementOrderStatus(p)
 const history=all(`SELECT e.id,e.kind,e.revision,e.actor,e.reference,e.quantity_minor,e.inventory_document_id,e.created_at,r.id reversed_by
 FROM procurement_events e LEFT JOIN inventory_documents r ON r.reversal_of=e.inventory_document_id WHERE e.order_uid=? ORDER BY e.revision DESC LIMIT 100`,p.uid).map(e=>e.kind==='receipt'?{...e,evidence:receiptEvidenceSummary(e.id)}:e)
 const position=getPosition({warehouse_id:String(p.warehouse_id),variant_id:String(p.variant_id)})
 return {...p,counterparty:supplierSnapshot(p.uid),status,source_open:materialDemandSourceOpen(p.demand_id)!==false,remaining_minor:p.cancelled?0:p.quantity_minor-p.received_minor,history,history_total:p.revision,position:{known:position.known,quantity_minor:position.quantity_minor,revision:position.revision,unassigned_minor:position.unassigned_minor}}
}
export function procurementDemandDetail(key){
 const d=demand(key),orders=all('SELECT uid FROM procurement_orders WHERE demand_id=? ORDER BY created_at DESC,uid',d.id).map(r=>presentOrder(row(r.uid)))
 return {demand:d,orders}
}
const replay=(key,fp)=>{const e=get('SELECT order_uid,fingerprint,inventory_document_id FROM procurement_events WHERE request_id=?',key);if(!e)return null;if(e.fingerprint!==fp)conflict('Request ID already has another procurement outcome.','procurement_request_conflict');return {order:presentOrder(row(e.order_uid)),replayed:true,inventory_document_id:e.inventory_document_id}}
const event=(order_uid,revision,kind,request_id,fp,actor,reference,quantity_minor=0,document=null)=>{
 run('INSERT INTO procurement_events(order_uid,revision,kind,request_id,fingerprint,actor_id,actor,reference,quantity_minor,inventory_document_id,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
 order_uid,revision,kind,request_id,fp,actor.id??null,String(actor.name||'Shop operator').slice(0,160),reference,quantity_minor,document,now())
}
export function createProcurement(key,input,actor){
 uid(key);const b=fields(input,['request_id','warehouse_id','quantity_minor','supplier_reference','supplier']),request_id=request(b.request_id),
 warehouse_id=integer(b.warehouse_id),qty=quantity(b.quantity_minor)
 if(Object.hasOwn(b,'supplier')&&Object.hasOwn(b,'supplier_reference'))fail('Choose one supplier reference.','procurement_supplier_invalid')
 const choice=Object.hasOwn(b,'supplier')?parseSupplierChoice(b.supplier):null
 const manual=choice?null:text(b.supplier_reference,160)
 // Keep legacy free-text fingerprints byte-for-byte compatible with older drafts.
 const fp=fingerprint(actor,choice?{kind:'created',key,warehouse_id,qty,supplier:choice}:{kind:'created',key,warehouse_id,qty,supplier_reference:manual})
 return tx(()=>{
  const prior=replay(request_id,fp);if(prior)return prior
  const selected=choice?verifySupplierChoice(choice,actor):null,supplier_reference=selected?supplierReference(selected):manual
  const d=openDemand(key),info=demand(key)
  if(info.orders_count>=50)conflict('Purchase record limit reached for this demand.','procurement_limit')
  if(qty>info.unplanned_minor)conflict('Quantity exceeds the unplanned demand.','procurement_quantity')
  const w=get('SELECT id,archived FROM inventory_warehouses WHERE id=?',warehouse_id)
  if(!w)fail('Warehouse not found.','procurement_not_found',404)
  if(w.archived)conflict('Warehouse is archived.','procurement_warehouse')
  const order_uid=randomUUID()
  run('INSERT INTO procurement_orders(uid,demand_id,warehouse_id,variant_id,quantity_minor,supplier_reference,created_at) VALUES(?,?,?,?,?,?,?)',
   order_uid,d.id,warehouse_id,d.variant_id,qty,supplier_reference,now())
  if(selected)recordSupplier(order_uid,selected,actor)
  event(order_uid,1,'created',request_id,fp,actor,'')
  return {order:presentOrder(row(order_uid)),replayed:false}
 })
}
export function procurementCommand(kind,key,input,actor){
 uid(key)
 const extra=kind==='receipt'?['quantity_minor','position_revision']:kind==='cancelled'?['received_minor']:[]
 const b=fields(input,['request_id','revision','reference','confirmed',...extra]),request_id=request(b.request_id),
 revision=integer(b.revision),reference=text(b.reference,240)
 if(b.confirmed!==true)fail('Explicit confirmation is required.','procurement_confirmation')
 const qty=kind==='receipt'?quantity(b.quantity_minor):0
 const position_revision=kind==='receipt'?integer(b.position_revision,0):null
 const expected_received=kind==='cancelled'?integer(b.received_minor,0,MAX_QUANTITY):null
 const fp=fingerprint(actor,{kind,key,revision,reference,qty,position_revision,expected_received})
 return tx(()=>{
  const prior=replay(request_id,fp);if(prior)return prior
  const p=row(key)
  if(p.revision!==revision||p.cancelled)conflict('Purchase record changed or is cancelled.','procurement_stale')
  if(p.revision>=500&&kind!=='cancelled')conflict('Purchase event limit reached.','procurement_limit')
  let document=null
  if(kind==='confirmed'){
   openDemand(p.demand_uid)
   if(p.confirmed||p.warehouse_archived)conflict('Purchase is not a valid draft.','procurement_state')
   const supplier=supplierSnapshot(p.uid);if(supplier&&(supplier.deleted||supplier.changed))conflict('Supplier identity changed or was deleted. Cancel the draft and select a current supplier.','procurement_supplier_stale')
  }else if(kind==='receipt'){
   openDemand(p.demand_uid)
   if(!p.confirmed||p.warehouse_archived)conflict('Confirm an active purchase before receipt.','procurement_state')
   if(qty>p.quantity_minor-p.received_minor)conflict('Receipt exceeds the remaining order quantity.','procurement_quantity')
   const pos=getPosition({warehouse_id:String(p.warehouse_id),variant_id:String(p.variant_id)})
   if(!pos.known)conflict('Record a verified opening balance before receipt.','procurement_opening')
   if(pos.revision!==position_revision)conflict('Inventory changed. Reload the purchase record.','procurement_stale')
   // The inventory document is written by the canonical nested transaction. If event insert
   // fails, the enclosing tx rolls back both the document and its inventory position update.
   const inv=postDocument({request_id:'procurement:'+hash({request_id,key}),kind:'receipt',
    reason:'PROC '+key+' / '+reference,
    lines:[{warehouse_id:p.warehouse_id,variant_id:p.variant_id,quantity_minor:qty,revision:position_revision}]},actor)
   if(inv.replayed)conflict('Inventory document already exists outside this command.','procurement_request_conflict')
   document=inv.document.id
  }else if(kind==='cancelled'){
   if(p.received_minor!==expected_received||p.received_minor>=p.quantity_minor)conflict('Review the received quantity before cancelling the outstanding order.','procurement_stale')
  }else fail('Unsupported procurement command.')
  event(key,revision+1,kind,request_id,fp,actor,reference,qty,document)
  return {order:presentOrder(row(key)),replayed:false,inventory_document_id:document}
 })
}

// Minimal purchasing workspace. The separate organization-wide grant is
// checked under control lock by the route. No broad supplier or receipt
// evidence/financial projection is called from this path.
const scopedProcFail=(code,status=400)=>{throw Object.assign(Error(code),{code,status})}
const scopedProcIntegrity=()=>scopedProcFail('custom_procurement_integrity',409)
const safeProcCount=v=>Number.isSafeInteger(v)&&v>=0&&v<=MAX_QUANTITY
const procLabel=(v,max)=>typeof v==='string'&&v.trim()&&v.length<=max&&!/[\u0000-\u001f\u007f]/.test(v)?v:null
const procDate=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z?$/.test(v)&&Number.isFinite(Date.parse(v))?v:null
function scopedDemandProjection(d){
 const variant=get('SELECT v.sku,i.unit,i.precision FROM inventory_variants v JOIN inventory_items i ON i.id=v.item_id WHERE v.id=?',d.variant_id)
 if(!variant||variant.sku!==d.sku||variant.unit!==d.unit||variant.precision!==d.precision||!procLabel(d.sku,160)||!procLabel(d.item_name,250)||
 !['job','stock_replenishment'].includes(d.kind)||!['open','inactive','archived','cancelled'].includes(d.demand_status)||
 !['quantity_minor','planned_minor','received_minor','awaiting_minor','draft_minor','unplanned_minor'].every(k=>safeProcCount(d[k]))||
 !d.quantity_minor||d.planned_minor!==d.received_minor+d.awaiting_minor+d.draft_minor||d.quantity_minor!==d.planned_minor+d.unplanned_minor||
 !Number.isSafeInteger(d.orders_count)||d.orders_count<0||d.orders_count>50)scopedProcIntegrity()
 return {uid:d.uid,number:d.number,kind:d.kind,job_number:typeof d.job_number==='string'&&/^JOB-[0-9]{1,15}$/.test(d.job_number)?d.job_number:null,source:'purchased',
  sku:d.sku,item_name:d.item_name,unit:d.unit,precision:d.precision,quantity_minor:d.quantity_minor,demand_status:d.demand_status,source_held:d.source_hold!==null,
  planned_minor:d.planned_minor,received_minor:d.received_minor,awaiting_minor:d.awaiting_minor,draft_minor:d.draft_minor,unplanned_minor:d.unplanned_minor,orders_count:d.orders_count}
}
function scopedDemand(key){
 const d=get('SELECT '+demandFieldsCore+demandFrom+" WHERE d.uid=? AND d.source='purchased'",key)
 if(!d)scopedProcFail('custom_procurement_missing',404)
 return presentDemand(d)
}
export function readScopedProcurementDemands({page,q}){
 const search=(q||'').normalize('NFKC').trim().toLowerCase()
 const where=procurementDemandWhere+` AND (?='' OR instr(v.sku_key,?)>0 OR instr(i.name_key,?)>0 OR instr(lower(printf('PD-%06d',d.id)),?)>0)`
 const params=Array(4).fill(search),total=get('SELECT count(*) n'+demandFrom+where,...params).n
 return {rows:all('SELECT '+demandFieldsCore+demandFrom+where+' ORDER BY d.id DESC LIMIT 25 OFFSET ?',...params,(page-1)*25)
  .map(d=>scopedDemandProjection(presentDemand(d))),total,page,pages:Math.max(1,Math.ceil(total/25))}
}
// A receipt is the canonical procurement event plus its exact one-line
// inventory movement. The reversed event remains history, not net receipt.
const receiptFrom=` FROM procurement_events e JOIN procurement_orders o ON o.uid=e.order_uid
 LEFT JOIN inventory_documents doc ON doc.id=e.inventory_document_id
 LEFT JOIN inventory_documents rev ON rev.reversal_of=doc.id
 WHERE e.order_uid=? AND e.kind='receipt'`
const receiptProof=`doc.kind='receipt' AND (SELECT count(*) FROM inventory_movements m WHERE m.document_id=doc.id)=1
 AND EXISTS(SELECT 1 FROM inventory_movements m WHERE m.document_id=doc.id AND m.variant_id=o.variant_id AND m.warehouse_id=o.warehouse_id AND m.delta_minor=e.quantity_minor)
 AND (rev.id IS NULL OR (rev.kind='reversal' AND (SELECT count(*) FROM inventory_movements m WHERE m.document_id=rev.id)=1
 AND EXISTS(SELECT 1 FROM inventory_movements m WHERE m.document_id=rev.id AND m.variant_id=o.variant_id AND m.warehouse_id=o.warehouse_id AND m.delta_minor=-e.quantity_minor)))`
function scopedReceiptStats(p){
 const info=get(`SELECT count(*) n,coalesce(sum(CASE WHEN rev.id IS NULL THEN e.quantity_minor ELSE 0 END),0) net,
 coalesce(sum(CASE WHEN ${receiptProof} THEN 0 ELSE 1 END),0) invalid`+receiptFrom,p.uid)
 if(info.invalid||info.net!==p.received_minor||!Number.isSafeInteger(info.n)||info.n<0||info.n>=p.revision||info.n>500)scopedProcIntegrity()
 return info
}
function scopedOrderRow(key){
 return get(`SELECT p.uid,p.demand_id,p.warehouse_id,p.variant_id,p.quantity_minor,p.created_at,p.revision,p.confirmed,p.cancelled,p.received_minor,
 w.code warehouse_code,w.name warehouse_name,w.archived warehouse_archived,d.uid demand_uid
 FROM procurement_current p JOIN inventory_warehouses w ON w.id=p.warehouse_id
 JOIN production_demands d ON d.id=p.demand_id WHERE p.uid=?`,key)
}
function scopedOrder(p,d){
 if(!p||p.demand_id!==d.id||p.variant_id!==d.variant_id||p.demand_uid!==d.uid||!safeProcCount(p.quantity_minor)||!p.quantity_minor||
 !safeProcCount(p.received_minor)||p.received_minor>p.quantity_minor||![0,1].includes(p.confirmed)||![0,1].includes(p.cancelled)||!Number.isSafeInteger(p.revision)||p.revision<1||p.revision>501||
 (!p.confirmed&&p.received_minor!==0)||!procLabel(p.warehouse_code,160)||!procLabel(p.warehouse_name,250)||!procDate(p.created_at))scopedProcIntegrity()
 const stats=scopedReceiptStats(p)
 // Only the immutable explicitly selected supplier snapshot, never the older
 // arbitrary supplier reference and never live contact/requisites.
 const supplier=get('SELECT name FROM procurement_counterparties WHERE order_uid=?',p.uid)
 return {uid:p.uid,warehouse_id:p.warehouse_id,warehouse_code:p.warehouse_code,warehouse_name:p.warehouse_name,warehouse_archived:!!p.warehouse_archived,
  quantity_minor:p.quantity_minor,received_minor:p.received_minor,remaining_minor:p.cancelled?0:p.quantity_minor-p.received_minor,cancelled_minor:p.cancelled?p.quantity_minor-p.received_minor:0,
  status:procurementOrderStatus(p),supplier_name:procLabel(supplier?.name,512),supplier_linked:!!supplier,created_at:p.created_at,receipt_count:stats.n}
}
export function readScopedProcurementDemand(key){
 const d=scopedDemand(key),projected=scopedDemandProjection(d)
 const rows=all('SELECT uid FROM procurement_orders WHERE demand_id=? ORDER BY created_at DESC,uid LIMIT 51',d.id)
 if(rows.length!==d.orders_count||rows.length>50)scopedProcIntegrity()
 const orders=rows.map(o=>scopedOrder(scopedOrderRow(o.uid),d))
 return {demand:projected,orders}
}
export function readScopedProcurementReceipts(key,orderUid,page){
 const d=scopedDemand(key)
 if(!get('SELECT 1 FROM procurement_orders WHERE uid=? AND demand_id=?',orderUid,d.id))scopedProcFail('custom_procurement_missing',404)
 const p=scopedOrderRow(orderUid),order=scopedOrder(p,d),total=order.receipt_count
 const rows=all(`SELECT e.revision,e.quantity_minor,CASE WHEN rev.id IS NULL THEN 'received' ELSE 'reversed' END status,e.created_at`+receiptFrom+' ORDER BY e.revision DESC LIMIT 25 OFFSET ?',orderUid,(page-1)*25)
 if(rows.some(r=>!safeProcCount(r.quantity_minor)||!r.quantity_minor||!Number.isSafeInteger(r.revision)||r.revision<1||!procDate(r.created_at)))scopedProcIntegrity()
 return {rows,total,page,pages:Math.max(1,Math.ceil(total/25))}
}

// One-time review token for a new internal draft. Canonical coverage is
// rechecked in the same transaction, including all event revisions and
// reversal history, so a net-zero change cannot silently reuse the review.
function scopedProcurementReviewEvidence(d,projected){
 const rows=all(`SELECT p.uid,p.revision,p.confirmed,p.cancelled,p.quantity_minor,p.received_minor,p.warehouse_id,
 (SELECT count(*) FROM procurement_events e JOIN inventory_documents r ON r.reversal_of=e.inventory_document_id WHERE e.order_uid=p.uid AND e.kind='receipt') reversal_count,
 (SELECT max(r.id) FROM procurement_events e JOIN inventory_documents r ON r.reversal_of=e.inventory_document_id WHERE e.order_uid=p.uid AND e.kind='receipt') reversal_last
 FROM procurement_current p WHERE p.demand_id=? ORDER BY p.uid LIMIT 51`,d.id)
 if(rows.length!==d.orders_count||rows.length>50)scopedProcIntegrity()
 const sourceLink=get(`SELECT l.id,l.event_id,l.spec_revision_id FROM spec_material_effective_links l WHERE l.demand_id=?
 OR l.demand_id=(SELECT original_demand_id FROM quarantine_replacements WHERE replacement_demand_id=?)`,d.id,d.id)
 const events=all('SELECT id,action FROM production_demand_events WHERE demand_id=? ORDER BY id',d.id)
 return [projected,rows,sourceLink??null,events]
}
export function readScopedProcurementDraftReview(key,accountUid){
 const d=scopedDemand(key),projected=scopedDemandProjection(d),evidence=scopedProcurementReviewEvidence(d,projected)
 const reason_code=d.demand_status!=='open'||projected.source_held?'custom_procurement_demand_closed':d.orders_count>=50?'custom_procurement_draft_limit':d.unplanned_minor<=0?'custom_procurement_draft_quantity':null
 const basis=reason_code?null:hash(['custom-procurement-draft-v1',accountUid,...evidence])
 return {demand:projected,basis,can_create:!reason_code,reason_code,previously_reviewed_supplier_only:true}
}


function scopedProcurementSupplierEvidence(orderUid){
 const supplier=supplierSnapshot(orderUid),supplierProof=get(`SELECT p.contact_generation,p.identity_sha256,c.updated_at,c.created_at FROM procurement_counterparties p
  JOIN contacts c ON c.id=p.contact_id JOIN procurement_contact_generation g ON g.contact_id=c.id AND g.generation=p.contact_generation WHERE p.order_uid=?`,orderUid)
 return {supplier,supplierProof}
}
// Confirmation is separate from creation: it records a previously placed
// external order for an existing exact internal draft, never sends an order.
export function readScopedProcurementConfirmationReview(key,orderUid,accountUid){
 const d=scopedDemand(key),projected=scopedDemandProjection(d)
 if(!get('SELECT 1 FROM procurement_orders WHERE uid=? AND demand_id=?',orderUid,d.id))scopedProcFail('custom_procurement_missing',404)
 const p=scopedOrderRow(orderUid),order=scopedOrder(p,d)
 const warehouse=get('SELECT id,revision,archived FROM inventory_warehouses WHERE id=?',p.warehouse_id)
 const {supplier,supplierProof}=scopedProcurementSupplierEvidence(p.uid)
 const reason_code=order.status!=='draft'||p.revision!==1?'custom_procurement_confirm_not_draft':
  d.demand_status!=='open'||projected.source_held?'custom_procurement_demand_closed':
  !warehouse||warehouse.archived?'custom_procurement_warehouse_stale':
  !supplier||!supplierProof||supplier.deleted||supplier.changed||!order.supplier_name?'custom_procurement_supplier_stale':null
 const basis=reason_code?null:hash(['custom-procurement-confirm-v1',accountUid,...scopedProcurementReviewEvidence(d,projected),order,p.revision,warehouse,supplierProof])
 return {demand:projected,order,revision:p.revision,warehouse_revision:warehouse?.revision??null,basis,can_confirm:!reason_code,reason_code}
}


// Physical receipt review. Quantity cannot be attached to a different
// warehouse/SKU. The stock position's revision is shown, not the raw balance.
export function readScopedProcurementReceiptReview(key,orderUid,accountUid){
 const d=scopedDemand(key),projected=scopedDemandProjection(d)
 if(!get('SELECT 1 FROM procurement_orders WHERE uid=? AND demand_id=?',orderUid,d.id))scopedProcFail('custom_procurement_missing',404)
 const p=scopedOrderRow(orderUid),order=scopedOrder(p,d)
 const warehouse=get('SELECT id,revision,archived FROM inventory_warehouses WHERE id=?',p.warehouse_id)
 const {supplier,supplierProof}=scopedProcurementSupplierEvidence(p.uid)
 const position=get('SELECT revision,quantity_minor,last_document_id FROM inventory_positions WHERE warehouse_id=? AND variant_id=?',p.warehouse_id,p.variant_id)
 if(position&&(!Number.isSafeInteger(position.revision)||position.revision<1||!safeProcCount(position.quantity_minor)))scopedProcIntegrity()
 const reason_code=!['confirmed','partial'].includes(order.status)||order.remaining_minor<=0?'custom_procurement_receipt_not_open':
  d.demand_status!=='open'||projected.source_held?'custom_procurement_demand_closed':
  !warehouse||warehouse.archived?'custom_procurement_warehouse_stale':
  !supplier||!supplierProof||supplier.deleted||supplier.changed||!order.supplier_name?'custom_procurement_supplier_stale':
  !position?'custom_procurement_receipt_opening':p.revision>=500?'custom_procurement_receipt_limit':null
 const basis=reason_code?null:hash(['custom-procurement-receipt-v1',accountUid,...scopedProcurementReviewEvidence(d,projected),order,p.revision,warehouse,supplierProof,position])
 return {demand:projected,order,revision:p.revision,warehouse_revision:warehouse?.revision??null,position_known:!!position,position_revision:position?.revision??null,basis,can_receive:!reason_code,reason_code}
}
// Replay returns the exact receipt's current reversal state, never another
// event or the canonical private document reference.
export function readScopedProcurementReceiptEvent(key,orderUid,eventId){
 const d=scopedDemand(key)
 if(!get('SELECT 1 FROM procurement_orders WHERE uid=? AND demand_id=?',orderUid,d.id))scopedProcFail('custom_procurement_missing',404)
 scopedOrder(scopedOrderRow(orderUid),d)
 const receipt=get(`SELECT e.revision,e.quantity_minor,CASE WHEN rev.id IS NULL THEN 'received' ELSE 'reversed' END status,e.created_at`+receiptFrom+` AND e.id=? AND (${receiptProof})`,orderUid,eventId)
 if(!receipt||!safeProcCount(receipt.quantity_minor)||!receipt.quantity_minor||!Number.isSafeInteger(receipt.revision)||receipt.revision<1||!procDate(receipt.created_at))scopedProcIntegrity()
 return receipt
}

// Cancelling an unreceived remainder is distinct from reversing a physical
// receipt. Held/inactive sources and archived warehouses may be explicitly
// cancelled: no inventory operation is performed and no new demand is made.
export function readScopedProcurementCancellationReview(key,orderUid,accountUid){
 const d=scopedDemand(key),projected=scopedDemandProjection(d)
 if(!get('SELECT 1 FROM procurement_orders WHERE uid=? AND demand_id=?',orderUid,d.id))scopedProcFail('custom_procurement_missing',404)
 const p=scopedOrderRow(orderUid),order=scopedOrder(p,d)
 const mode=order.status==='draft'?'discard_draft':['confirmed','partial'].includes(order.status)?'cancel_unreceived':null
 const warehouse=get('SELECT id,revision,archived FROM inventory_warehouses WHERE id=?',p.warehouse_id)
 const {supplier,supplierProof}=mode==='cancel_unreceived'?scopedProcurementSupplierEvidence(p.uid):{supplier:null,supplierProof:null}
 const reason_code=!mode||order.remaining_minor<=0?'custom_procurement_cancel_no_remainder':
  mode==='cancel_unreceived'&&(!supplier||!supplierProof||supplier.deleted||supplier.changed||!order.supplier_name)?'custom_procurement_supplier_stale':null
 const basis=reason_code?null:hash(['custom-procurement-cancel-v1',accountUid,...scopedProcurementReviewEvidence(d,projected),order,p.revision,warehouse,supplierProof,mode])
 return {demand:projected,order,revision:p.revision,mode,basis,can_cancel:!reason_code,reason_code}
}
