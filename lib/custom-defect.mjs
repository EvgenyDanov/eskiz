import {createHash} from 'node:crypto'
import {get,run,tx} from './db.mjs'
import {readWarehouseDefects,readWarehouseDefect,readWarehouseDefectSources,acceptWarehouseReport} from './quarantine.mjs'

const base='/api/custom-workspace/defects/reports'
const uuid='[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}'
const exact=new RegExp('^'+base+'/'+uuid+'$'),sources=new RegExp('^'+base+'/'+uuid+'/sources$'),command=new RegExp('^'+base+'/'+uuid+'/accept$')
export const customDefectPath=(method,path)=>method==='GET'&&(path===base||exact.test(path)||sources.test(path))||method==='POST'&&command.test(path)
const fail=(code,status=400)=>{throw Object.assign(Error(code),{code,status})}
const invalid=()=>fail('custom_defect_invalid')
const integer=(n,min=1)=>Number.isSafeInteger(n)&&n>=min
const requestKey=v=>typeof v==='string'&&/^[A-Za-z0-9._:-]{16,120}$/.test(v)
const validUid=v=>typeof v==='string'&&new RegExp('^'+uuid+'$').test(v)
const validReason=v=>typeof v==='string'&&v.trim().length>0&&v.trim().length<=500&&!/[\u0000-\u001f\u007f]/.test(v)
const strict=(b,fields)=>b&&typeof b==='object'&&!Array.isArray(b)&&Object.keys(b).length===fields.length&&fields.every(k=>Object.hasOwn(b,k))
const hashed=(prefix,values)=>prefix+createHash('sha256').update(JSON.stringify(values)).digest('hex')
const emptyQuery=req=>{if(Object.keys(req.query).length||!validUid(req.params.uid))invalid()}
function paging(q){
 if(Object.keys(q).some(k=>!['page','status'].includes(k))||q.page!==undefined&&(typeof q.page!=='string'||!/^[1-9][0-9]{0,3}$/.test(q.page))||
 q.status!==undefined&&!['reported','quarantine','repair','closed','rejected'].includes(q.status))invalid()
 return {page:Number(q.page||1),status:q.status}
}
function normalize(b,scope,report){
 const common=['request_id','revision','quantity_minor','reason','source_kind','source_revision','physical_confirmed']
 if(!b||!['unassigned','cell','handling'].includes(b.source_kind))invalid()
 const extras=b.source_kind==='unassigned'?[]:b.source_kind==='cell'?['source_uid']:['source_uid','custody_revision']
 if(!strict(b,[...common,...extras])||!requestKey(b.request_id)||!integer(b.revision)||!integer(b.quantity_minor)||b.quantity_minor>1e12||
  !integer(b.source_revision)||!validReason(b.reason)||b.physical_confirmed!==true||b.source_kind!=='unassigned'&&!validUid(b.source_uid)||
  b.source_kind==='handling'&&!integer(b.custody_revision,0))invalid()
 if(b.quantity_minor!==report.reported_minor)fail('custom_defect_quantity',409)
 return {kind:'accept',request_id:hashed('custom-defect-accept:',[scope.account_uid,report.uid,b.request_id]),revision:b.revision,reason:b.reason,
  source_kind:b.source_kind,source_revision:b.source_revision,...(b.source_kind!=='unassigned'?{source_uid:b.source_uid}:{}),...(b.source_kind==='handling'?{custody_revision:b.custody_revision}:{})}
}
export function registerCustomDefectRoutes(app,{access,wrap,securedMember,freshWorker,broadcast}){
 const handle=(accept,fn)=>wrap(req=>req.role==='custom'&&securedMember(req),(req,res)=>{
  const result=access.withDefectAccess(req.tenant.id,req.member.id,()=>freshWorker(req),accept,scope=>tx(()=>fn(req,scope,{actor:{id:req.member.id,name:req.member.name,active:true},manager:false})))
  if(result.write&&!result.body.replayed)broadcast?.('inventory',{})
  res.status(result.status||200).json(result.body)
 })
 app.get(base,handle(false,(req,scope)=>({body:readWarehouseDefects(paging(req.query),scope.accept)})))
 app.get(base+'/:uid',handle(false,(req,scope)=>{emptyQuery(req);return {body:readWarehouseDefect(req.params.uid,scope.accept)}}))
 app.get(base+'/:uid/sources',handle(true,req=>{emptyQuery(req);return {body:readWarehouseDefectSources(req.params.uid)}}))
 app.post(base+'/:uid/accept',handle(true,(req,scope,ctx)=>{
  emptyQuery(req);const uid=req.params.uid,{report}=readWarehouseDefect(uid,true),input=normalize(req.body,scope,report)
  const prior=get('SELECT c.id,r.uid FROM quarantine_commands c JOIN quarantine_reports r ON r.id=c.report_id WHERE c.request_id=?',input.request_id)
  if(prior){
   const proof=get('SELECT * FROM quarantine_custom_accept_proofs WHERE command_id=?',prior.id)
   if(!proof||proof.account_uid!==scope.account_uid||proof.actor_id!==scope.member_id||prior.uid!==uid)fail('custom_defect_conflict',409)
  }
  const result=acceptWarehouseReport(uid,input,ctx)
  if(!result.replayed){
   const id=get("SELECT id FROM quarantine_commands WHERE request_id=? AND kind='accept'",input.request_id)?.id
   if(!id)fail('custom_defect_integrity',409)
   run('INSERT INTO quarantine_custom_accept_proofs(command_id,actor_id,account_uid) VALUES(?,?,?)',id,scope.member_id,scope.account_uid)
  }
  return {status:result.replayed?200:201,write:true,body:{...readWarehouseDefect(uid,true),replayed:result.replayed}}
 }))
}
