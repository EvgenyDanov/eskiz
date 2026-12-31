import {createHash} from 'node:crypto'
import {get,run,tx} from './db.mjs'
import {readWarehouseReplacement,requestWarehouseReplacement,projectWarehouseReplacement} from './defect-replacement.mjs'

const base='/api/custom-workspace/defects/reports'
const uuid='[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}'
const exact=new RegExp('^'+base+'/'+uuid+'/replacements$')
export const customDefectReplacementPath=(method,path)=>['GET','POST'].includes(method)&&exact.test(path)
const fail=(code,status=400)=>{throw Object.assign(Error(code),{code,status})}
const invalid=()=>fail('custom_replacement_invalid')
const integer=n=>Number.isSafeInteger(n)&&n>=1
const requestKey=v=>typeof v==='string'&&/^[A-Za-z0-9._:-]{16,120}$/.test(v)
const validUid=v=>typeof v==='string'&&new RegExp('^'+uuid+'$').test(v)
const validReason=v=>typeof v==='string'&&v.trim().length>0&&v.trim().length<=500&&!/[\u0000-\u001f\u007f]/.test(v)
const strict=(b,fields)=>b&&typeof b==='object'&&!Array.isArray(b)&&Object.keys(b).length===fields.length&&fields.every(k=>Object.hasOwn(b,k))
const hash=values=>createHash('sha256').update(JSON.stringify(values)).digest('hex')
function normalize(b,scope,uid){
 if(!strict(b,['request_id','report_revision','original_demand_uid','basis','quantity_minor','source','reason','confirmed'])||!requestKey(b.request_id)||
 !integer(b.report_revision)||!validUid(b.original_demand_uid)||typeof b.basis!=='string'||!/^[a-f0-9]{64}$/.test(b.basis)||!integer(b.quantity_minor)||b.quantity_minor>1e12||
 !['from_stock','manufactured','purchased'].includes(b.source)||!validReason(b.reason)||b.confirmed!==true)invalid()
 const review={report_revision:b.report_revision,original_demand_uid:b.original_demand_uid,basis:b.basis}
 const input={request_id:'custom-replacement:'+hash([scope.account_uid,uid,b.request_id]),quantity_minor:b.quantity_minor,source:b.source,reason:b.reason.trim()}
 return {review,input,fingerprint:hash([scope.account_uid,uid,review,input])}
}
export function registerCustomDefectReplacementRoutes(app,{access,wrap,securedMember,freshWorker,broadcast}){
 const handle=fn=>wrap(req=>req.role==='custom'&&securedMember(req),(req,res)=>{
  const result=access.withDefectReplacementAccess(req.tenant.id,req.member.id,()=>freshWorker(req),scope=>tx(()=>{
   if(Object.keys(req.query).length||!validUid(req.params.uid))invalid()
   return fn(req,scope,{actor:{id:req.member.id,name:req.member.name,active:true},manager:false})
  }))
  if(result.write&&!result.body.replayed)broadcast?.('inventory',{})
  res.status(result.status||200).json(result.body)
 })
 app.get(base+'/:uid/replacements',handle(req=>({body:readWarehouseReplacement(req.params.uid)})))
 app.post(base+'/:uid/replacements',handle((req,scope,ctx)=>{
  const uid=req.params.uid,{review,input,fingerprint}=normalize(req.body,scope,uid)
  // Establish exact report existence in this tenant before looking up replay.
  readWarehouseReplacement(uid)
  const prior=get('SELECT id FROM quarantine_replacements WHERE request_id=?',input.request_id)
  if(prior){
   const p=get('SELECT * FROM quarantine_custom_replacement_proofs WHERE replacement_id=?',prior.id)
   if(!p||p.account_uid!==scope.account_uid||p.actor_id!==scope.member_id||p.request_fingerprint!==fingerprint)fail('custom_replacement_conflict',409)
  }
  const result=requestWarehouseReplacement(uid,input,ctx,review)
  if(!result.replayed)run('INSERT INTO quarantine_custom_replacement_proofs(replacement_id,actor_id,account_uid,request_fingerprint) VALUES(?,?,?,?)',result.replacement.id,scope.member_id,scope.account_uid,fingerprint)
  return {status:result.replayed?200:201,write:true,body:{replacement:projectWarehouseReplacement(result.replacement),summary:readWarehouseReplacement(uid),replayed:result.replayed}}
 }))
}
