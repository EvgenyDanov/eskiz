import {createHash} from 'node:crypto'
import {all,get,run,tx,now} from './db.mjs'
import {evidenceCurrencyPrecision} from '../public/js/shared/procurement-evidence-amount.js'
const fail=(message,code='receipt_evidence_invalid',status=400)=>{throw Object.assign(Error(message),{code,status})}
const integer=v=>{if(typeof v!=='string'||!/^[1-9]\d*$/.test(v)||!Number.isSafeInteger(Number(v)))fail('Invalid receipt identifier.');return Number(v)}
const uid=v=>{if(typeof v!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v))fail('Invalid order identifier.');return v}
const text=(v,max)=>{if(typeof v!=='string'||/[\u0000-\u001f\u007f]/.test(v))fail('Invalid evidence text.');const s=v.normalize('NFKC').trim();if(!s||s.length>max)fail('Evidence text is required.');return s}
const date=v=>{if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v))fail('Invalid document date.');const dt=new Date(v+'T00:00:00Z');if(!Number.isFinite(+dt)||dt.toISOString().slice(0,10)!==v||v>new Date().toISOString().slice(0,10))fail('Invalid document date.');return v}
const current=id=>get('SELECT revision,action,document_reference,document_date,currency,precision,amount_minor,reason,actor,created_at FROM procurement_receipt_evidence WHERE receipt_event_id=? ORDER BY revision DESC LIMIT 1',id)??null
export const receiptEvidenceSummary=id=>current(id)
function receipt(order,id){
 const r=get(`SELECT e.id,e.order_uid,e.inventory_document_id,e.quantity_minor,e.reference,e.created_at,
 r.id reversed_by,o.supplier_reference,o.variant_id,o.warehouse_id,d.sku,d.item_name,d.unit,d.precision
 FROM procurement_events e JOIN procurement_orders o ON o.uid=e.order_uid JOIN production_demands d ON d.id=o.demand_id
 JOIN inventory_documents i ON i.id=e.inventory_document_id AND i.kind='receipt'
 LEFT JOIN inventory_documents r ON r.reversal_of=i.id WHERE e.id=? AND e.order_uid=? AND e.kind='receipt'`,integer(id),uid(order))
 if(!r)fail('Receipt not found.','receipt_evidence_not_found',404)
 return r
}
export function receiptEvidenceDetail(order,id){
 const r=receipt(order,id),evidence=current(r.id)
 return {receipt:r,evidence,history:all('SELECT revision,action,document_reference,document_date,currency,precision,amount_minor,reason,actor,created_at FROM procurement_receipt_evidence WHERE receipt_event_id=? ORDER BY revision DESC',r.id),
  can_record:!r.reversed_by&&(evidence?.revision??0)<99,can_void:!!evidence&&evidence.action!=='void'&&evidence.revision<100}
}
export function recordReceiptEvidence(order,id,b,actor){
 const receiptId=integer(id);uid(order)
 if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).some(k=>!['action','expected_revision','request_id','document_reference','document_date','currency','amount_minor','reason','verified'].includes(k)))fail('Invalid evidence request.')
 if(!['record','correct','void'].includes(b.action)||!Number.isSafeInteger(b.expected_revision)||b.expected_revision<0||b.expected_revision>100||b.verified!==true||typeof b.request_id!=='string'||!/^[A-Za-z0-9._:-]{8,128}$/.test(b.request_id))fail('Explicit review and revision are required.')
 const action=b.action,reason=text(b.reason,500)
 let document_reference=null,document_date=null,currency=null,precision=null,amount_minor=null
 if(action==='void'){
  if(['document_reference','document_date','currency','amount_minor'].some(k=>b[k]!==undefined))fail('Void does not accept a replacement amount.')
 }else{
  document_reference=text(b.document_reference,240);document_date=date(b.document_date);currency=b.currency;precision=evidenceCurrencyPrecision(currency);amount_minor=b.amount_minor
  if(precision===null||!Number.isSafeInteger(amount_minor)||amount_minor<0||amount_minor>1e12)fail('Invalid document amount or currency.')
 }
 const fp=createHash('sha256').update(JSON.stringify({actor:actor.id??null,order,receiptId,action,expected_revision:b.expected_revision,document_reference,document_date,currency,amount_minor,reason})).digest('hex')
 return tx(()=>{
  const r=receipt(order,id),prior=get('SELECT fingerprint FROM procurement_receipt_evidence WHERE request_id=?',b.request_id)
  if(prior){if(prior.fingerprint!==fp)fail('Request ID already has another evidence outcome.','receipt_evidence_request_conflict',409);return {...receiptEvidenceDetail(order,id),replayed:true}}
  const v=current(r.id),revision=(v?.revision??0)
  if(revision!==b.expected_revision)fail('Evidence changed. Review the current revision.','receipt_evidence_stale',409)
  if(action==='void'){
   if(!v||v.action==='void'||revision>=100)fail('No current evidence to void.','receipt_evidence_state',409)
  }else if(r.reversed_by||revision>=99||(action==='record')!==(!v))fail('Receipt reversed or evidence revision invalid.','receipt_evidence_state',409)
  run('INSERT INTO procurement_receipt_evidence(receipt_event_id,revision,action,request_id,fingerprint,document_reference,document_date,currency,precision,amount_minor,reason,actor_id,actor,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
   receiptId,revision+1,action,b.request_id,fp,document_reference,document_date,currency,precision,amount_minor,reason,actor.id??null,String(actor.name||'Shop operator').slice(0,160),now())
  return {...receiptEvidenceDetail(order,id),replayed:false}
 })
}
