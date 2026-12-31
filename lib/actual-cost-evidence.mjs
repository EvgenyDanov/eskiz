// Read-only evidence review, never a valuation of inventory, payroll or job cost.
// Physical receipts and reviewed supplier declarations are not expenses consumed by an order.
import {all,get} from './db.mjs'
import {evidenceCurrencyPrecision} from '../public/js/shared/procurement-evidence-amount.js'

const fail=(status,code,message)=>{throw Object.assign(Error(message),{status,code,expose:true})}
const invalid=()=>fail(409,'cost_evidence_inconsistent','Receipt evidence is inconsistent; review the original procurement records.')
const bounded=(n)=>Number.isSafeInteger(n)&&n>=0&&n<=1e12
const idOf=v=>{
 if(typeof v!=='string'||!/^[1-9]\d*$/.test(v)||!Number.isSafeInteger(Number(v)))fail(400,'cost_evidence_invalid','Invalid order identifier.')
 return Number(v)
}
const MAX_DEMANDS=100,MAX_RECEIPTS=500
export function jobActualCostEvidence(id,q={}){
 const job=idOf(id)
 if(Object.keys(q).length)fail(400,'cost_evidence_invalid','Unsupported evidence filters.')
 if(!get('SELECT id FROM jobs WHERE id=?',job))fail(404,'cost_evidence_not_found','Order not found.')
 const demands=all(`SELECT d.id,d.uid,d.variant_id,d.source,d.sku,d.item_name,d.quantity_minor,d.unit,d.precision,
 EXISTS(SELECT 1 FROM production_demand_events x WHERE x.demand_id=d.id AND x.action='cancelled') cancelled
 FROM production_demands d WHERE d.job_id=? AND d.original_job_id=? AND d.kind='job' ORDER BY d.id LIMIT ?`,job,job,MAX_DEMANDS+1)
 if(demands.length>MAX_DEMANDS)fail(413,'cost_evidence_limit','Too many demand records for complete evidence review.')
 const rows=all(`SELECT e.id receipt_event_id,e.order_uid,e.inventory_document_id,e.quantity_minor,e.created_at,
 p.demand_id,p.variant_id,p.warehouse_id,p.supplier_reference,
 d.kind doc_kind,rv.id reversed_by,
 (SELECT count(*) FROM inventory_movements m WHERE m.document_id=e.inventory_document_id) movement_count,
 (SELECT count(*) FROM inventory_movements m WHERE m.document_id=e.inventory_document_id AND m.variant_id=p.variant_id AND m.warehouse_id=p.warehouse_id AND m.delta_minor=e.quantity_minor AND m.unit=dem.unit AND m.precision=dem.precision) exact_movements,
 v.revision evidence_revision,v.action evidence_action,v.document_reference,v.document_date,v.currency,v.precision evidence_precision,v.amount_minor
 FROM production_demands dem JOIN procurement_orders p ON p.demand_id=dem.id
 JOIN procurement_events e ON e.order_uid=p.uid AND e.kind='receipt'
 LEFT JOIN inventory_documents d ON d.id=e.inventory_document_id
 LEFT JOIN inventory_documents rv ON rv.reversal_of=d.id
 LEFT JOIN procurement_receipt_evidence v ON v.receipt_event_id=e.id AND v.revision=(SELECT max(x.revision) FROM procurement_receipt_evidence x WHERE x.receipt_event_id=e.id)
 WHERE dem.job_id=? AND dem.original_job_id=? AND dem.kind='job'
 ORDER BY e.id LIMIT ?`,job,job,MAX_RECEIPTS+1)
 if(rows.length>MAX_RECEIPTS)fail(413,'cost_evidence_limit','Too many receipt records for complete evidence review.')
 const byDemand=new Map(demands.map(d=>[d.id,{...d,cancelled:!!d.cancelled,received_minor:0,receipts:[]}]))
 const coverage={current_receipts:0,documented_receipts:0,missing_documents:0,void_documents:0,reversed_receipts:0}
 for(const row of rows){
  const d=byDemand.get(row.demand_id)
  if(!d||d.source!=='purchased'||row.variant_id!==d.variant_id||!bounded(row.quantity_minor)||row.quantity_minor===0||row.doc_kind!=='receipt'||row.movement_count!==1||row.exact_movements!==1)invalid()
  if(row.evidence_revision!==null){
   if(!Number.isInteger(row.evidence_revision)||row.evidence_revision<1||row.evidence_revision>100||!['record','correct','void'].includes(row.evidence_action))invalid()
   if(row.evidence_action!=='void'&&(!bounded(row.amount_minor)||evidenceCurrencyPrecision(row.currency)!==row.evidence_precision||row.evidence_precision===null||typeof row.document_reference!=='string'||!row.document_reference||typeof row.document_date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(row.document_date)))invalid()
  }
  let status
  if(row.reversed_by){coverage.reversed_receipts++;status='reversed'}
  else{
   coverage.current_receipts++
   d.received_minor+=row.quantity_minor
   if(!bounded(d.received_minor)||d.received_minor>d.quantity_minor)invalid()
   if(row.evidence_action==='void'){coverage.void_documents++;status='void'}
   else if(row.evidence_revision===null){coverage.missing_documents++;status='missing'}
   else {coverage.documented_receipts++;status='documented'}
  }
  d.receipts.push({receipt_event_id:row.receipt_event_id,order_uid:row.order_uid,inventory_document_id:row.inventory_document_id,quantity_minor:row.quantity_minor,
   received_at:row.created_at,supplier_reference:row.supplier_reference,status,evidence_revision:row.evidence_revision,
   // A reversed or voided receipt is not a current documentary source.
   document:status==='documented'?{reference:row.document_reference,date:row.document_date,currency:row.currency,precision:row.evidence_precision,amount_minor:row.amount_minor}:null})
 }
 return {job_id:job,coverage,demands:[...byDemand.values()],actual_cost:null,
  unknown_components:['stock_consumption_value','manufacturing_cost','labor_pay','consumables','freight_overhead']}
}
