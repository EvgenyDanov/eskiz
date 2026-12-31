import {createHash} from 'node:crypto'
import {extname} from 'node:path'
import {get,all,run,tx,now} from './db.mjs'
import {getArtProduction} from './art-production.mjs'
import {ART_ASSET_EXTENSIONS,ART_ASSET_LIMIT} from './art-file-validation.mjs'
import {assertArtworkTask,taskArtworkReviewEvidence} from './production-execution.mjs'

const fail=(code,status=400)=>{throw Object.assign(Error(code),{code,status})}
const invalid=()=>fail('custom_task_artwork_invalid')
const integer=n=>Number.isSafeInteger(n)&&n>0
const sha=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)
const normalize=x=>Array.isArray(x)?x.map(normalize):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,normalize(x[k])])):x
const hash=x=>createHash('sha256').update(JSON.stringify(normalize(x))).digest('hex')
const exact=(b,fields)=>b&&typeof b==='object'&&!Array.isArray(b)&&Object.keys(b).length===fields.length&&fields.every(k=>Object.hasOwn(b,k))
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/
const latest=(tenant,task)=>get('SELECT * FROM task_artwork_review_events WHERE tenant_id=? AND task_id=? ORDER BY id DESC LIMIT 1',tenant,task)
const publicEvent=r=>{
 const evidence=r.evidence?JSON.parse(r.evidence):null
 return {revision:r.id,action:r.action,created_at:r.created_at,actor_id:r.actor_id,reason:r.reason,
  ...(evidence?{specification_number:evidence.specification_number,release_id:evidence.release_id,files:evidence.files.map(({id,size,extension})=>({id,size,extension}))}:{})}
}
// System checks both immutable manifests and the current bytes via the same v2
// source proof as personal task specification. A human must still review purpose/content.
function candidate(key,taskId,ctx){
 const p=taskArtworkReviewEvidence(key,taskId,ctx)
 const art=getArtProduction(p.job_id),r=art.release
 if(!art.technical_ready||!r||!integer(r.id)||!integer(r.proof_id)||!integer(art.appearance?.version)||
    r.job_id!==p.job_id||r.proof_id!==art.appearance.id||r.art_revision!==art.revision||r.revoked_at||!Array.isArray(r.production_manifest))return null
 const proof=p.attachments.filter(a=>a.role==='proof'&&a.id===r.proof_id)
 if(proof.length!==1||proof[0].version!==art.appearance.version||proof[0].status!=='approved'||proof[0].integrity!=='verified'||!sha(proof[0].sha256))return null
 const files=r.production_manifest.map(a=>{
   const matching=p.attachments.filter(x=>x.role==='production'&&x.id===a.id)
   const m=matching[0],extension=extname(a.original_name||'').toLowerCase()
   if(matching.length!==1||a.role!=='production'||a.job_id!==p.job_id||!integer(a.id)||!integer(a.size)||a.size>ART_ASSET_LIMIT||!sha(a.sha256)||
      !ART_ASSET_EXTENSIONS.includes(extension)||m.integrity!=='verified'||m.recorded_sha256!==a.sha256||m.sha256!==a.sha256||
      m.size!==a.size||m.mime!==a.mime||m.original_name!==a.original_name||m.created_at!==a.created_at)return null
   return {id:a.id,role:'production',size:a.size,sha256:a.sha256,mime:a.mime,extension,original_name:a.original_name}
 }).filter(Boolean)
 if(!files.length||files.length!==r.production_manifest.length||files.length>20||new Set(files.map(x=>x.id)).size!==files.length)return null
 const {publicPosition,attachments,task_title,...binding}=p
 const basis={...binding,specification_number:publicPosition.specification_number,release_id:r.id,art_revision:r.art_revision,proof_id:r.proof_id,proof_version:art.appearance.version,
  approval_sha256:proof[0].sha256,release_manifest_sha256:hash(r.production_manifest),release_snapshot_sha256:hash(r.proof_snapshot)}
 return {basis,files,position:publicPosition,task_title}
}
function review(key,taskId,ctx){
 const task=assertArtworkTask(key,taskId,ctx)
 const prior=latest(ctx.tenant,taskId),history=all('SELECT * FROM task_artwork_review_events WHERE tenant_id=? AND task_id=? ORDER BY id DESC LIMIT 50',ctx.tenant,taskId).map(publicEvent)
 let c
 try{c=candidate(key,taskId,ctx)}catch(e){if(!e.status||e.status>=500)throw e;c=null}
 const revision=prior?.id??0
 // Saved history is an owner review, not an access grant. Returning to old bytes
 // must never be treated as an automatic serving authorization by future readers.
 return {task,revision,history,eligible:!!c,review_sha256:c?hash({tenant:ctx.tenant,revision,basis:c.basis,files:c.files}):null,
  ...(c?{position:c.position,position_index:c.basis.position_index,release_id:c.basis.release_id,proof_version:c.basis.proof_version,
    candidates:c.files.map(({id,size,extension,original_name})=>({id,size,extension,original_name}))}:{candidates:[]}),
  // Never claim an active binding/worker permission in this owner-only stage.
  worker_downloads_enabled:false,can_revoke:prior?.action==='bind'}
}
function change(key,taskId,ctx,b){
 const task=assertArtworkTask(key,taskId,ctx)
 const bind=b?.action==='bind',revoke=b?.action==='revoke'
 if(!bind&&!revoke||!exact(b,bind?['action','revision','review_sha256','file_ids','reviewed_confirmed','reason','request_id']:['action','revision','reason','request_id'])||
    !Number.isSafeInteger(b.revision)||b.revision<0||typeof b.reason!=='string'||!b.reason.trim().length||b.reason.length>500||/[\u0000-\u001f\u007f]/.test(b.reason)||
    typeof b.request_id!=='string'||(!uuid.test(b.request_id)&&! /^[a-f0-9]{32}$/.test(b.request_id)))invalid()
 if(bind&&(!sha(b.review_sha256)||b.reviewed_confirmed!==true||!Array.isArray(b.file_ids)||!b.file_ids.length||b.file_ids.length>20||
   !b.file_ids.every(integer)||new Set(b.file_ids).size!==b.file_ids.length))invalid()
 const signature=hash({tenant:ctx.tenant,actor:ctx.actor.id,key,taskId,body:b})
 const replay=get('SELECT * FROM task_artwork_review_events WHERE request_id=?',b.request_id)
 if(replay){
  if(replay.tenant_id!==ctx.tenant||replay.task_id!==taskId||replay.plan_uid!==task.plan_uid||replay.request_sha256!==signature)fail('custom_task_artwork_conflict',409)
  return {event:publicEvent(replay),replayed:true,worker_downloads_enabled:false}
 }
 const prior=latest(ctx.tenant,taskId)
 if((prior?.id??0)!==b.revision)fail('custom_task_artwork_changed',409)
 let evidence=null
 if(bind){
  let c
  try{c=candidate(key,taskId,ctx)}catch(e){if(!e.status||e.status>=500)throw e}
  if(!c||hash({tenant:ctx.tenant,revision:b.revision,basis:c.basis,files:c.files})!==b.review_sha256)fail('custom_task_artwork_changed',409)
  const files=b.file_ids.map(id=>c.files.find(f=>f.id===id))
  if(files.some(f=>!f))invalid()
  evidence={...c.basis,files:files.map(({original_name,...f})=>f),review_sha256:b.review_sha256}
 }else if(prior?.action!=='bind')fail('custom_task_artwork_changed',409)
 run('INSERT INTO task_artwork_review_events(tenant_id,task_id,plan_uid,previous_id,action,evidence,actor_id,reason,created_at,request_id,request_sha256) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
   ctx.tenant,taskId,task.plan_uid,prior?.id??null,b.action,evidence?JSON.stringify(evidence):null,ctx.actor.id,b.reason.trim(),now(),b.request_id,signature)
 return {event:publicEvent(latest(ctx.tenant,taskId)),replayed:false,worker_downloads_enabled:false}
}
export function registerCustomTaskArtworkRoutes(app,{access,owner,freshOwner,uploads}){
 const manage=fn=>owner((req,res)=>{
  if(Object.keys(req.query).length||!uuid.test(req.params.uid)||! /^[1-9][0-9]{0,15}$/.test(req.params.task)||!integer(Number(req.params.task)))invalid()
  const t=req.tenant.id,c={tenant:t,actor:{id:req.member.id},manager:true,uploads,workerIdentityFor:id=>access.workIdentity(t,id)}
  const out=access.withTaskArtworkOwnerAccess(t,req.member.id,()=>freshOwner(req),()=>tx(()=>fn(req,c,Number(req.params.task))))
  res.status(req.method==='POST'&&!out.replayed?201:200).json(out)
 })
 const base='/api/custom-access/production-task-artwork/:uid/:task'
 app.get(base,manage((req,c,id)=>review(req.params.uid,id,c)))
 app.post(base,manage((req,c,id)=>change(req.params.uid,id,c,req.body)))
}
