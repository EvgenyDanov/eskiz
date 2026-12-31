import {createHash} from 'node:crypto'
import {get,run,tx} from './db.mjs'
import {procurementCommand,readScopedProcurementDemand,readScopedProcurementReceiptReview,readScopedProcurementReceiptEvent} from './procurement.mjs'
const base='/api/custom-workspace/procurement/demands',uuid='[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}'
const exact=new RegExp('^'+base+'/'+uuid+'/orders/'+uuid+'/receive$')
export const customProcurementReceivePath=(method,path)=>['GET','POST'].includes(method)&&exact.test(path)
const fail=(code,status=400)=>{throw Object.assign(Error(code),{code,status})}
const invalid=()=>fail('custom_procurement_receipt_invalid')
const integer=v=>Number.isSafeInteger(v)&&v>0
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex')
const digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)
const validUid=v=>typeof v==='string'&&new RegExp('^'+uuid+'$').test(v)
const strict=(b,fields)=>b&&typeof b==='object'&&!Array.isArray(b)&&Object.keys(b).length===fields.length&&fields.every(k=>Object.hasOwn(b,k))
const text=(v,max)=>typeof v==='string'&&v.trim()&&v.length<=max&&!/[\u0000-\u001f\u007f]/.test(v)
function normalize(b){
 if(!strict(b,['request_id','basis','revision','warehouse_id','warehouse_revision','position_revision','sku','unit','precision','quantity_minor','receipt_reference','physical_receipt_confirmed'])||
 typeof b.request_id!=='string'||!/^[A-Za-z0-9._:-]{16,120}$/.test(b.request_id)||!digest(b.basis)||!integer(b.revision)||!integer(b.warehouse_id)||!integer(b.warehouse_revision)||!integer(b.position_revision)||
 !text(b.sku,160)||!text(b.unit,12)||!Number.isInteger(b.precision)||b.precision<0||b.precision>3||
 !integer(b.quantity_minor)||b.quantity_minor>1e12||b.physical_receipt_confirmed!==true||!text(b.receipt_reference,240))invalid()
 const reference=b.receipt_reference.normalize('NFKC').trim()
 if(!reference||reference.length>240)invalid()
 return {request_id:b.request_id,basis:b.basis,revision:b.revision,warehouse_id:b.warehouse_id,warehouse_revision:b.warehouse_revision,position_revision:b.position_revision,
  sku:b.sku,unit:b.unit,precision:b.precision,quantity_minor:b.quantity_minor,receipt_reference:reference,physical_receipt_confirmed:true}
}
export function registerCustomProcurementReceiveRoutes(app,{access,wrap,securedMember,freshWorker,broadcast}){
 const handle=fn=>wrap(req=>req.role==='custom'&&securedMember(req),(req,res)=>{
  const result=access.withProcurementReceiveAccess(req.tenant.id,req.member.id,()=>freshWorker(req),scope=>tx(()=>{
   if(Object.keys(req.query).length||!validUid(req.params.uid)||!validUid(req.params.order_uid))invalid()
   return fn(req,scope,{id:req.member.id,name:req.member.name,tenant:req.tenant.slug})
  }))
  if(result.created)broadcast?.('inventory',{})
  res.status(result.status||200).json(result.body)
 })
 const path=base+'/:uid/orders/:order_uid/receive'
 app.get(path,handle((req,scope)=>({body:readScopedProcurementReceiptReview(req.params.uid,req.params.order_uid,scope.account_uid)})))
 app.post(path,handle((req,scope,actor)=>{
  const uid=req.params.uid,orderUid=req.params.order_uid,b=normalize(req.body),key='custom-procurement-receive:'+hash([scope.account_uid,uid,orderUid,b.request_id]),fingerprint=hash([scope.account_uid,uid,orderUid,b])
  const prior=get('SELECT e.id,e.order_uid,e.kind,d.uid demand_uid FROM procurement_events e JOIN procurement_orders p ON p.uid=e.order_uid JOIN production_demands d ON d.id=p.demand_id WHERE e.request_id=?',key)
  if(prior){
   const proof=get('SELECT * FROM procurement_custom_receipt_proofs WHERE event_id=?',prior.id)
   if(prior.kind!=='receipt'||prior.demand_uid!==uid||prior.order_uid!==orderUid||!proof||proof.actor_id!==scope.member_id||proof.account_uid!==scope.account_uid||proof.request_fingerprint!==fingerprint)fail('custom_procurement_receipt_conflict',409)
   const summary=readScopedProcurementDemand(uid),order=summary.orders.find(o=>o.uid===orderUid)
   if(!order)fail('custom_procurement_integrity',409)
   return {body:{order,summary,receipt:readScopedProcurementReceiptEvent(uid,orderUid,prior.id),replayed:true}}
  }
  const review=readScopedProcurementReceiptReview(uid,orderUid,scope.account_uid)
  if(!review.can_receive)fail(review.reason_code,409)
  if(review.basis!==b.basis||review.revision!==b.revision||review.warehouse_revision!==b.warehouse_revision||review.position_revision!==b.position_revision)fail('custom_procurement_receipt_stale',409)
  if(b.warehouse_id!==review.order.warehouse_id||b.sku!==review.demand.sku||b.unit!==review.demand.unit||b.precision!==review.demand.precision)fail('custom_procurement_receipt_identity',409)
  if(b.quantity_minor>review.order.remaining_minor)fail('custom_procurement_receipt_quantity',409)
  // Actual physically received quantity, exact existing order. The canonical
  // command creates one warehouse receipt and its one exact movement; no
  // address placement, finance, reserve, workflow or other business action.
  const result=procurementCommand('receipt',orderUid,{request_id:key,revision:b.revision,reference:b.receipt_reference,confirmed:true,quantity_minor:b.quantity_minor,position_revision:b.position_revision},actor)
  if(result.replayed||!integer(result.inventory_document_id))fail('custom_procurement_integrity',409)
  const event=get("SELECT id FROM procurement_events WHERE request_id=? AND kind='receipt' AND order_uid=? AND inventory_document_id=?",key,orderUid,result.inventory_document_id)
  if(!event)fail('custom_procurement_integrity',409)
  run('INSERT INTO procurement_custom_receipt_proofs(event_id,actor_id,account_uid,position_revision_before,request_fingerprint) VALUES(?,?,?,?,?)',event.id,scope.member_id,scope.account_uid,b.position_revision,fingerprint)
  const summary=readScopedProcurementDemand(uid),order=summary.orders.find(o=>o.uid===orderUid),receipt=readScopedProcurementReceiptEvent(uid,orderUid,event.id)
  if(!order||receipt.status!=='received'||receipt.quantity_minor!==b.quantity_minor)fail('custom_procurement_integrity',409)
  return {status:201,created:true,body:{order,summary,receipt,replayed:false}}
 }))
}
