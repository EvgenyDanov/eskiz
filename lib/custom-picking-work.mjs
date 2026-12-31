import {createHash} from 'node:crypto'
import {get,run,tx} from './db.mjs'
import {readWarehousePickingTasks,readWarehousePickingTask,listUnits,taskCommand} from './picking.mjs'
import {currentPickingProof} from './custom-picking-proof.mjs'

const work='/api/custom-workspace/my-picking/tasks',manage='/api/custom-access/picking/tasks'
const uuid='[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}'
const exact=new RegExp('^'+work+'/'+uuid+'$'),unitsPath=new RegExp('^'+work+'/'+uuid+'/units$'),commandPath=new RegExp('^'+work+'/'+uuid+'/commands$')
export const customPickingWorkPath=(method,path)=>method==='GET'&&(path===work||exact.test(path)||unitsPath.test(path))||method==='POST'&&commandPath.test(path)
const fail=(code,status=400)=>{throw Object.assign(Error(code),{code,status})}
const invalid=()=>fail('custom_picking_invalid')
const integer=(n,min=1)=>Number.isSafeInteger(n)&&n>=min
const requestKey=v=>typeof v==='string'&&/^[A-Za-z0-9._:-]{16,120}$/.test(v)
const validUid=v=>typeof v==='string'&&new RegExp('^'+uuid+'$').test(v)
const validReason=v=>typeof v==='string'&&v.trim().length>0&&v.trim().length<=500&&!/[\u0000-\u001f\u007f]/.test(v)
const strict=(b,fields)=>b&&typeof b==='object'&&!Array.isArray(b)&&Object.keys(b).length===fields.length&&fields.every(k=>Object.hasOwn(b,k))
const hashed=(prefix,values)=>prefix+createHash('sha256').update(JSON.stringify(values)).digest('hex')
const emptyQuery=req=>{if(Object.keys(req.query).length||!validUid(req.params.uid))invalid()}
function paging(q){
 if(Object.keys(q).some(k=>!['page','status'].includes(k))||q.page!==undefined&&(typeof q.page!=='string'||!/^[1-9][0-9]{0,3}$/.test(q.page))||q.status!==undefined&&!['open','closed'].includes(q.status))invalid()
 return {page:Number(q.page||1),status:q.status}
}
function own(req,scope){emptyQuery(req);return readWarehousePickingTask(req.params.uid,scope)}
function commandBody(b,scope,uid,proofRevision){
 const keys=['request_id','revision','assignment_revision','line_uid','line_revision','stock_revision','quantity_minor','reason','physical_confirmed']
 if(!b||!integer(b.quantity_minor,0)||b.quantity_minor>1e12)invalid()
 const extras=b.quantity_minor===0?[]:b.new_container===true?['new_container']:['unit_id','unit_revision','custody_revision']
 if(!strict(b,[...keys,...extras])||!requestKey(b.request_id)||!integer(b.revision)||!integer(b.assignment_revision)||!validUid(b.line_uid)||!integer(b.line_revision)||!integer(b.stock_revision)||!validReason(b.reason)||b.physical_confirmed!==true)invalid()
 if(b.quantity_minor>0&&b.new_container!==true&&(!validUid(b.unit_id)||!integer(b.unit_revision)||!integer(b.custody_revision,0)))invalid()
 if(b.assignment_revision!==proofRevision)fail('custom_picking_assignment_stale',409)
 return {kind:'pick',request_id:hashed('custom-pick:',[scope.account_uid,uid,proofRevision,b.request_id]),revision:b.revision,line_uid:b.line_uid,line_revision:b.line_revision,
  stock_revision:b.stock_revision,quantity_minor:b.quantity_minor,reason:b.reason,...(b.quantity_minor>0&&b.new_container!==true?{unit_id:b.unit_id,unit_revision:b.unit_revision,custody_revision:b.custody_revision}:{})}
}
export function registerCustomPickingWorkRoutes(app,{access,wrap,securedMember,freshWorker,owner,freshOwner,broadcast}){
 const worker=fn=>wrap(req=>req.role==='custom'&&securedMember(req),(req,res)=>{
  const result=access.withPickingWorkAccess(req.tenant.id,req.member.id,()=>freshWorker(req),scope=>tx(()=>fn(req,scope,{actor:{id:req.member.id,name:req.member.name,active:true},manager:false,members:[]})))
  if(result.write&&!result.body.replayed)broadcast?.('inventory',{})
  res.status(result.status||200).json(result.body)
 })
 app.get(work,worker((req,scope)=>({body:readWarehousePickingTasks(paging(req.query),scope)})))
 app.get(work+'/:uid',worker((req,scope)=>({body:own(req,scope)})))
 app.get(work+'/:uid/units',worker((req,scope,ctx)=>{
  own(req,scope)
  return {body:listUnits(req.params.uid,ctx)}
 }))
 app.post(work+'/:uid/commands',worker((req,scope,ctx)=>{
  const {task}=own(req,scope),input=commandBody(req.body,scope,req.params.uid,task.assignment_revision)
  const result=taskCommand(req.params.uid,input,ctx)
  // Never expose canonical receipt history or assignee IDs. Replay is still
  // validated by canonical operation, but display the fresh scoped projection.
  return {status:result.replayed?200:201,write:true,body:{...own(req,scope),replayed:result.replayed}}
 }))
 const manageRoute=fn=>owner((req,res)=>{
  const result=access.withPickingOwnerAccess(req.tenant.id,req.member.id,()=>freshOwner(req),()=>tx(()=>fn(req,access.pickingWorkMembers(req.tenant.id))))
  if(result.write&&!result.body.replayed)broadcast?.('inventory',{})
  res.status(result.status||200).json(result.body)
 })
 function assignment(uid,candidates){
  const task=readWarehousePickingTask(uid).task,proof=currentPickingProof(uid)
  const current=get('SELECT assigned_id,assigned_name FROM picking_current WHERE uid=?',uid)
  const target=proof&&candidates.find(a=>a.id===proof.assigned_id&&a.identity===proof.account_uid)
  return {task,assignment:{kind:proof?'custom':'legacy',member_id:current.assigned_id,name:current.assigned_name,active:proof?!!target:null,assignment_revision:proof?.assignment_revision??null},
   candidates:candidates.map(({id,name})=>({id,name}))}
 }
 app.get(manage,manageRoute((req)=>({body:readWarehousePickingTasks(paging(req.query))})))
 app.get(manage+'/:uid/assignment',manageRoute((req,candidates)=>{emptyQuery(req);return {body:assignment(req.params.uid,candidates)}}))
 app.post(manage+'/:uid/assignment',manageRoute((req,candidates)=>{
  emptyQuery(req)
  const b=req.body
  if(!strict(b,['revision','request_id','member_id','reason'])||!integer(b.revision)||!requestKey(b.request_id)||!integer(b.member_id)||!validReason(b.reason))invalid()
  const target=candidates.find(a=>a.id===b.member_id)
  if(!target)fail('custom_picking_member_missing',409)
  const uid=req.params.uid,key=hashed('custom-pick-assign:',[req.member.id,uid,b.request_id])
  const input={kind:'reassign',request_id:key,revision:b.revision,assigned_id:target.id,reason:b.reason}
  const prior=get('SELECT id,task_uid FROM picking_commands WHERE request_id=?',key)
  if(prior){
   const proof=currentPickingProof(uid)
   if(!proof||proof.command_id!==prior.id||proof.account_uid!==target.identity||prior.task_uid!==uid)fail('custom_picking_assignment_stale',409)
  }
  // This is the actual owner, not a custom employee promoted to manager.
  const ctx={actor:{id:req.member.id,name:req.member.name,active:true},manager:true,members:[{id:target.id,name:target.name}]}
  const result=taskCommand(uid,input,ctx)
  if(!result.replayed){
   const command=get('SELECT id FROM picking_commands WHERE request_id=? AND task_uid=? AND kind=\'reassign\'',key,uid)
   if(!command)fail('custom_picking_integrity',409)
   run('INSERT INTO picking_custom_assignment_proofs(command_id,task_uid,assigned_id,account_uid,owner_id) VALUES(?,?,?,?,?)',command.id,uid,target.id,target.identity,req.member.id)
  }
  return {status:result.replayed?200:201,write:true,body:{...assignment(uid,candidates),replayed:result.replayed}}
 }))
}
