import {createHash} from 'node:crypto'
import {get,run,tx} from './db.mjs'
import {procurementCommand,readScopedProcurementDemand,readScopedProcurementCancellationReview} from './procurement.mjs'
const base='/api/custom-workspace/procurement/demands',uuid='[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}'
const exact=new RegExp('^'+base+'/'+uuid+'/orders/'+uuid+'/cancel$')
export const customProcurementCancelPath=(method,path)=>['GET','POST'].includes(method)&&exact.test(path)
const fail=(code,status=400)=>{throw Object.assign(Error(code),{code,status})}
const invalid=()=>fail('custom_procurement_cancel_invalid')
const integer=v=>Number.isSafeInteger(v)&&v>0
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex')
const digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)
const validUid=v=>typeof v==='string'&&new RegExp('^'+uuid+'$').test(v)
const strict=(b,fields)=>b&&typeof b==='object'&&!Array.isArray(b)&&Object.keys(b).length===fields.length&&fields.every(k=>Object.hasOwn(b,k))
function text(v){
 if(typeof v!=='string'||!v.trim()||v.length>240||/[\u0000-\u001f\u007f]/.test(v))invalid()
 const value=v.normalize('NFKC').trim()
 if(!value||value.length>240)invalid()
 return value
}
function normalize(b){
 const fields=['request_id','basis','revision','received_minor','remaining_minor','mode','reason']
 const extras=b?.mode==='discard_draft'?['discard_confirmed']:b?.mode==='cancel_unreceived'?['external_remainder_cancelled','external_cancellation_reference']:null
 if(!extras||!strict(b,[...fields,...extras])||typeof b.request_id!=='string'||!/^[A-Za-z0-9._:-]{16,120}$/.test(b.request_id)||!digest(b.basis)||!integer(b.revision)||
 !Number.isSafeInteger(b.received_minor)||b.received_minor<0||b.received_minor>1e12||
 !integer(b.remaining_minor)||b.remaining_minor>1e12||
 (b.mode==='discard_draft'?b.discard_confirmed!==true:b.external_remainder_cancelled!==true))invalid()
 return {request_id:b.request_id,basis:b.basis,revision:b.revision,received_minor:b.received_minor,remaining_minor:b.remaining_minor,mode:b.mode,reason:text(b.reason),
  ...(b.mode==='discard_draft'?{discard_confirmed:true}:{external_remainder_cancelled:true,external_cancellation_reference:text(b.external_cancellation_reference)})}
}
function receipt(event,proof){
 return {revision:event.revision,mode:proof.mode,received_minor:proof.received_minor,remaining_minor:proof.remaining_minor,created_at:event.created_at}
}
export function registerCustomProcurementCancelRoutes(app,{access,wrap,securedMember,freshWorker}){
 const handle=fn=>wrap(req=>req.role==='custom'&&securedMember(req),(req,res)=>{
  const result=access.withProcurementCancelAccess(req.tenant.id,req.member.id,()=>freshWorker(req),scope=>tx(()=>{
   if(Object.keys(req.query).length||!validUid(req.params.uid)||!validUid(req.params.order_uid))invalid()
   return fn(req,scope,{id:req.member.id,name:req.member.name,tenant:req.tenant.slug})
  }))
  res.status(result.status||200).json(result.body)
 })
 const path=base+'/:uid/orders/:order_uid/cancel'
 app.get(path,handle((req,scope)=>({body:readScopedProcurementCancellationReview(req.params.uid,req.params.order_uid,scope.account_uid)})))
 app.post(path,handle((req,scope,actor)=>{
  const uid=req.params.uid,orderUid=req.params.order_uid,b=normalize(req.body),key='custom-procurement-cancel:'+hash([scope.account_uid,uid,orderUid,b.request_id]),fingerprint=hash([scope.account_uid,uid,orderUid,b])
  const prior=get('SELECT e.id,e.order_uid,e.kind,e.revision,e.created_at,d.uid demand_uid FROM procurement_events e JOIN procurement_orders p ON p.uid=e.order_uid JOIN production_demands d ON d.id=p.demand_id WHERE e.request_id=?',key)
  if(prior){
   const proof=get('SELECT * FROM procurement_custom_cancellation_proofs WHERE event_id=?',prior.id)
   if(prior.kind!=='cancelled'||prior.demand_uid!==uid||prior.order_uid!==orderUid||!proof||proof.actor_id!==scope.member_id||proof.account_uid!==scope.account_uid||proof.request_fingerprint!==fingerprint)fail('custom_procurement_cancel_conflict',409)
   const summary=readScopedProcurementDemand(uid),order=summary.orders.find(o=>o.uid===orderUid)
   if(!order||order.status!=='cancelled')fail('custom_procurement_integrity',409)
   return {body:{order,summary,cancellation:receipt(prior,proof),replayed:true}}
  }
  const review=readScopedProcurementCancellationReview(uid,orderUid,scope.account_uid)
  if(!review.can_cancel)fail(review.reason_code,409)
  if(review.basis!==b.basis||review.revision!==b.revision||review.mode!==b.mode)fail('custom_procurement_cancel_stale',409)
  if(b.received_minor!==review.order.received_minor||b.remaining_minor!==review.order.remaining_minor)fail('custom_procurement_cancel_quantity',409)
  // Discard an unconfirmed draft, or record the prior external cancellation
  // of only the outstanding remainder. No receipt reversal/external action.
  const result=procurementCommand('cancelled',orderUid,{request_id:key,revision:b.revision,received_minor:b.received_minor,reference:b.mode==='discard_draft'?b.reason:b.external_cancellation_reference,confirmed:true},actor)
  if(result.replayed||result.inventory_document_id!==null)fail('custom_procurement_integrity',409)
  const event=get("SELECT id,revision,created_at FROM procurement_events WHERE request_id=? AND kind='cancelled' AND order_uid=?",key,orderUid)
  if(!event)fail('custom_procurement_integrity',409)
  run('INSERT INTO procurement_custom_cancellation_proofs(event_id,actor_id,account_uid,mode,received_minor,remaining_minor,reason,request_fingerprint) VALUES(?,?,?,?,?,?,?,?)',event.id,scope.member_id,scope.account_uid,b.mode,b.received_minor,b.remaining_minor,b.reason,fingerprint)
  const summary=readScopedProcurementDemand(uid),order=summary.orders.find(o=>o.uid===orderUid)
  if(!order||order.status!=='cancelled'||order.received_minor!==b.received_minor||order.cancelled_minor!==b.remaining_minor)fail('custom_procurement_integrity',409)
  return {status:201,body:{order,summary,cancellation:receipt(event,b),replayed:false}}
 }))
}
