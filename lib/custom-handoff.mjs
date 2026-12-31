import {createHash} from 'node:crypto'
import {get,run,tx} from './db.mjs'
import {command,readOwnCustomHandoffs,readOwnCustomHandoff,projectOwnerCustomDispatch} from './handling-custody.mjs'

const base='/api/custom-workspace/my-handoffs',ownerBase='/api/custom-access/handling-handoffs'
const uuid='[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}'
const detail=new RegExp('^'+base+'/[1-9][0-9]{0,15}$'),byUnit=new RegExp('^'+base+'/for-unit/'+uuid+'$'),receivePath=new RegExp('^'+base+'/[1-9][0-9]{0,15}/receive$')
export const customHandoffPath=(method,path)=>method==='GET'&&(path===base||detail.test(path)||byUnit.test(path))||method==='POST'&&receivePath.test(path)
const fail=(code,status=400)=>{throw Object.assign(Error(code),{code,status})}
const invalid=()=>fail('custom_handoff_invalid')
const integer=(n,min=1)=>Number.isSafeInteger(n)&&n>=min
const requestKey=v=>typeof v==='string'&&/^[A-Za-z0-9._:-]{16,120}$/.test(v)
const validUid=v=>typeof v==='string'&&new RegExp('^'+uuid+'$').test(v)
const validReason=v=>typeof v==='string'&&v.trim().length>0&&v.trim().length<=500&&!/[\u0000-\u001f\u007f]/.test(v)
const strict=(b,fields)=>b&&typeof b==='object'&&!Array.isArray(b)&&Object.keys(b).length===fields.length&&fields.every(k=>Object.hasOwn(b,k))
const hashed=(prefix,values)=>prefix+createHash('sha256').update(JSON.stringify(values)).digest('hex')
const emptyQuery=req=>{if(Object.keys(req.query).length)invalid()}
function numeric(raw){
 if(typeof raw!=='string'||!/^[1-9][0-9]{0,15}$/.test(raw)||!integer(Number(raw)))invalid()
 return Number(raw)
}
function paging(q){
 if(Object.keys(q).some(k=>!['page','status'].includes(k))||q.page!==undefined&&(typeof q.page!=='string'||!/^[1-9][0-9]{0,3}$/.test(q.page))||
 q.status!==undefined&&!['in_transit','received','returned'].includes(q.status))invalid()
 return {page:Number(q.page||1),status:q.status}
}
export function registerCustomHandoffRoutes(app,{access,wrap,securedMember,freshWorker,owner,freshOwner}){
 const worker=(write,fn)=>wrap(req=>req.role==='custom'&&securedMember(req),(req,res)=>{
  const result=access.withHandoffAccess(req.tenant.id,req.member.id,()=>freshWorker(req),write,scope=>tx(()=>fn(req,scope,{actor:{id:req.member.id,name:req.member.name},manager:false,members:[]})))
  res.status(result.status||200).json(result.body)
 })
 app.get(base,worker(false,(req,scope)=>({body:readOwnCustomHandoffs(paging(req.query),scope)})))
 app.get(base+'/for-unit/:uid',worker(false,(req,scope)=>{
  emptyQuery(req);if(!validUid(req.params.uid))invalid()
  return {body:readOwnCustomHandoff(req.params.uid,scope,true)}
 }))
 app.get(base+'/:id',worker(false,(req,scope)=>{
  emptyQuery(req);return {body:readOwnCustomHandoff(numeric(req.params.id),scope)}
 }))
 app.post(base+'/:id/receive',worker(true,(req,scope,ctx)=>{
  emptyQuery(req);const id=numeric(req.params.id),b=req.body
  const {transfer}=readOwnCustomHandoff(id,scope)
  if(!strict(b,['request_id','stock_revision','custody_revision','quantity_minor','reason','physical_confirmed'])||!requestKey(b.request_id)||
   !integer(b.stock_revision)||!integer(b.custody_revision)||!integer(b.quantity_minor)||b.quantity_minor>1e12||!validReason(b.reason)||b.physical_confirmed!==true)invalid()
  // The immutable dispatch stock revision is part of the confirmed manifest.
  if(b.stock_revision!==transfer.stock_revision)fail('custody_stale',409)
  const result=command({kind:'receive',request_id:hashed('custom-receive:',[scope.account_uid,id,b.request_id]),dispatch_id:id,custody_revision:b.custody_revision,quantity_minor:b.quantity_minor,reason:b.reason},ctx)
  return {status:result.replayed?200:201,body:{...readOwnCustomHandoff(id,scope),replayed:result.replayed}}
 }))
 const manage=fn=>owner((req,res)=>{
  const result=access.withHandoffOwnerAccess(req.tenant.id,req.member.id,()=>freshOwner(req),()=>tx(()=>fn(req,access.handoffRecipients(req.tenant.id))))
  res.status(result.status||200).json(result.body)
 })
 app.get(ownerBase+'/recipients',manage((req,candidates)=>{
  emptyQuery(req);return {body:{members:candidates.map(({id,name})=>({id,name}))}}
 }))
 app.post(ownerBase+'/dispatch',manage((req,candidates)=>{
  emptyQuery(req);const b=req.body
  if(!strict(b,['request_id','unit_id','stock_revision','custody_revision','to_location_id','receiver_id','reason','physical_confirmed'])||!requestKey(b.request_id)||!validUid(b.unit_id)||
   !integer(b.stock_revision)||!integer(b.custody_revision,0)||!integer(b.to_location_id)||!integer(b.receiver_id)||!validReason(b.reason)||b.physical_confirmed!==true)invalid()
  const target=candidates.find(a=>a.id===b.receiver_id)
  if(!target)fail('custom_handoff_receiver_missing',409)
  const key=hashed('custom-dispatch:',[req.member.id,b.unit_id,b.request_id])
  const prior=get('SELECT id FROM handling_custody_events WHERE request_id=?',key)
  if(prior){
   const proof=get('SELECT * FROM handling_custom_recipient_proofs WHERE dispatch_id=?',prior.id)
   if(!proof||proof.account_uid!==target.identity||proof.receiver_id!==target.id||proof.owner_id!==req.member.id)fail('custom_handoff_conflict',409)
  }
  // Real verified owner, no custom account is mapped to a manager.
  const ctx={actor:{id:req.member.id,name:req.member.name},manager:true,members:[{id:target.id,name:target.name}]}
  const result=command({kind:'dispatch',request_id:key,unit_id:b.unit_id,stock_revision:b.stock_revision,custody_revision:b.custody_revision,to_location_id:b.to_location_id,receiver_id:target.id,reason:b.reason},ctx)
  if(!result.replayed)run('INSERT INTO handling_custom_recipient_proofs(dispatch_id,receiver_id,account_uid,owner_id) VALUES(?,?,?,?)',result.transfer.id,target.id,target.identity,req.member.id)
  return {status:result.replayed?200:201,body:{...projectOwnerCustomDispatch(result.transfer.id),replayed:result.replayed}}
 }))
}
