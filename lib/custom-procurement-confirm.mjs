import {createHash} from 'node:crypto'
import {get,run,tx} from './db.mjs'
import {procurementCommand,readScopedProcurementDemand,readScopedProcurementConfirmationReview} from './procurement.mjs'
const base='/api/custom-workspace/procurement/demands',uuid='[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}'
const exact=new RegExp('^'+base+'/'+uuid+'/orders/'+uuid+'/confirm$')
export const customProcurementConfirmPath=(method,path)=>['GET','POST'].includes(method)&&exact.test(path)
const fail=(code,status=400)=>{throw Object.assign(Error(code),{code,status})}
const invalid=()=>fail('custom_procurement_confirm_invalid')
const integer=v=>Number.isSafeInteger(v)&&v>0
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex')
const digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)
const validUid=v=>typeof v==='string'&&new RegExp('^'+uuid+'$').test(v)
const strict=(b,fields)=>b&&typeof b==='object'&&!Array.isArray(b)&&Object.keys(b).length===fields.length&&fields.every(k=>Object.hasOwn(b,k))
function normalize(b){
 if(!strict(b,['request_id','basis','revision','warehouse_revision','quantity_minor','external_order_reference','external_order_already_placed'])||
 typeof b.request_id!=='string'||!/^[A-Za-z0-9._:-]{16,120}$/.test(b.request_id)||!digest(b.basis)||!integer(b.revision)||!integer(b.warehouse_revision)||
 !integer(b.quantity_minor)||b.quantity_minor>1e12||b.external_order_already_placed!==true||
 typeof b.external_order_reference!=='string'||/[\u0000-\u001f\u007f]/.test(b.external_order_reference)||b.external_order_reference.length>240)invalid()
 const reference=b.external_order_reference.normalize('NFKC').trim()
 if(!reference||reference.length>240)invalid()
 return {request_id:b.request_id,basis:b.basis,revision:b.revision,warehouse_revision:b.warehouse_revision,quantity_minor:b.quantity_minor,
  external_order_reference:reference,external_order_already_placed:true}
}
export function registerCustomProcurementConfirmRoutes(app,{access,wrap,securedMember,freshWorker}){
 const handle=fn=>wrap(req=>req.role==='custom'&&securedMember(req),(req,res)=>{
  const result=access.withProcurementConfirmAccess(req.tenant.id,req.member.id,()=>freshWorker(req),scope=>tx(()=>{
   if(Object.keys(req.query).length||!validUid(req.params.uid)||!validUid(req.params.order_uid))invalid()
   return fn(req,scope,{id:req.member.id,name:req.member.name,tenant:req.tenant.slug})
  }))
  res.status(result.status||200).json(result.body)
 })
 const path=base+'/:uid/orders/:order_uid/confirm'
 app.get(path,handle((req,scope)=>({body:readScopedProcurementConfirmationReview(req.params.uid,req.params.order_uid,scope.account_uid)})))
 app.post(path,handle((req,scope,actor)=>{
  const uid=req.params.uid,orderUid=req.params.order_uid,b=normalize(req.body),key='custom-procurement-confirm:'+hash([scope.account_uid,uid,orderUid,b.request_id]),fingerprint=hash([scope.account_uid,uid,orderUid,b])
  const prior=get('SELECT e.id,e.order_uid,e.kind,d.uid demand_uid FROM procurement_events e JOIN procurement_orders p ON p.uid=e.order_uid JOIN production_demands d ON d.id=p.demand_id WHERE e.request_id=?',key)
  if(prior){
   const proof=get('SELECT * FROM procurement_custom_confirmation_proofs WHERE event_id=?',prior.id)
   if(prior.kind!=='confirmed'||prior.demand_uid!==uid||prior.order_uid!==orderUid||!proof||proof.actor_id!==scope.member_id||proof.account_uid!==scope.account_uid||proof.request_fingerprint!==fingerprint)fail('custom_procurement_confirm_conflict',409)
   const summary=readScopedProcurementDemand(uid),order=summary.orders.find(o=>o.uid===orderUid)
   if(!order)fail('custom_procurement_integrity',409)
   return {body:{order,summary,replayed:true}}
  }
  const review=readScopedProcurementConfirmationReview(uid,orderUid,scope.account_uid)
  if(!review.can_confirm)fail(review.reason_code,409)
  if(review.basis!==b.basis||review.revision!==b.revision||review.warehouse_revision!==b.warehouse_revision)fail('custom_procurement_confirm_stale',409)
  if(b.quantity_minor!==review.order.quantity_minor)fail('custom_procurement_confirm_quantity',409)
  // Already placed externally, attested by actor. The canonical command only
  // records the confirmed event; no external purchase, notification or receipt.
  const result=procurementCommand('confirmed',orderUid,{request_id:key,revision:b.revision,reference:b.external_order_reference,confirmed:true},actor)
  if(result.replayed||result.inventory_document_id!==null)fail('custom_procurement_integrity',409)
  const event=get("SELECT id FROM procurement_events WHERE request_id=? AND kind='confirmed' AND order_uid=?",key,orderUid)
  if(!event)fail('custom_procurement_integrity',409)
  run('INSERT INTO procurement_custom_confirmation_proofs(event_id,actor_id,account_uid,request_fingerprint) VALUES(?,?,?,?)',event.id,scope.member_id,scope.account_uid,fingerprint)
  const summary=readScopedProcurementDemand(uid),order=summary.orders.find(o=>o.uid===orderUid)
  if(!order||order.status!=='confirmed')fail('custom_procurement_integrity',409)
  return {status:201,body:{order,summary,replayed:false}}
 }))
}
