import {withTaskArtworkResponseSlot} from './task-artwork-response-slot.mjs'
import {createHash,randomUUID} from 'node:crypto'
import {extname} from 'node:path'
import {get,all,run,tx,now} from './db.mjs'
import {getArtProduction} from './art-production.mjs'
import {ART_ASSET_EXTENSIONS,ART_ASSET_LIMIT} from './art-file-validation.mjs'
import {assertArtworkTask,taskArtworkReviewEvidence,ownTaskArtworkEvidence,assertOwnArtworkTask} from './production-execution.mjs'
import {TASK_ARTWORK_DOWNLOAD_LIMIT,taskArtworkFileProofSupported} from './task-artwork-file-proof.mjs'

const fail=(code,status=400)=>{throw Object.assign(Error(code),{code,status})}
const invalid=()=>fail('custom_task_artwork_invalid')
const unavailable=()=>fail('custom_task_artwork_unavailable',409)
const integer=n=>Number.isSafeInteger(n)&&n>0
const sha=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)
const normalize=x=>Array.isArray(x)?x.map(normalize):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,normalize(x[k])])):x
const hash=x=>createHash('sha256').update(JSON.stringify(normalize(x))).digest('hex')
const exact=(b,fields)=>b&&typeof b==='object'&&!Array.isArray(b)&&Object.keys(b).length===fields.length&&fields.every(k=>Object.hasOwn(b,k))
const uuidPattern='[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}'
const uuid=new RegExp('^'+uuidPattern+'$')
const ownPath=new RegExp('^/api/custom-workspace/my-tasks/'+uuidPattern+'/[1-9][0-9]{0,15}/artwork(?:/files/'+uuidPattern+')?$')
export const customOwnArtworkPath=(method,path)=>method==='GET'&&ownPath.test(path)
const latest=(tenant,task)=>get('SELECT * FROM task_artwork_review_events WHERE tenant_id=? AND task_id=? ORDER BY id DESC LIMIT 1',tenant,task)
const publicEvent=r=>{
 const evidence=r.evidence?JSON.parse(r.evidence):null
 return {revision:r.id,action:r.action,created_at:r.created_at,actor_id:r.actor_id,reason:r.reason,
  ...(evidence?{specification_number:evidence.specification_number,release_id:evidence.release_id,files:evidence.files.map(({id,size,extension})=>({id,size,extension}))}:{})}
}

const epochs=jobId=>{
 const source=get('SELECT revision FROM task_artwork_source_epochs WHERE source_job_key=?',jobId)?.revision??0
 const currency=get('SELECT revision FROM task_artwork_currency_epoch WHERE id=1')?.revision
 if(!Number.isSafeInteger(source)||source<0||!Number.isSafeInteger(currency)||currency<0)unavailable()
 return {source_epoch:source,currency_epoch:currency}
}
// Review is for an operation, not a person. Assignment/progress revisions protect
// the review token but a fresh verified assignment of the same active operation
// may consume a binding. Mutable production source epochs are never ignored.
const sourceBasis=b=>Object.fromEntries(Object.entries(b).filter(([k])=>!['task_revision','assignment_event_id'].includes(k)))
function isServingRecord(r){
 if(r?.action!=='bind'||!r.evidence)return false
 const e=JSON.parse(r.evidence)
 return e.serving_schema===1&&sha(e.binding_source_sha256)&&Array.isArray(e.files)&&e.files.length>0&&e.files.length<=20&&
  e.files.every(f=>uuid.test(f.uid||'')&&integer(f.id)&&f.role==='production'&&integer(f.size)&&f.size<=TASK_ARTWORK_DOWNLOAD_LIMIT&&sha(f.sha256)&&ART_ASSET_EXTENSIONS.includes(f.extension))&&
  new Set(e.files.map(f=>f.id)).size===e.files.length&&new Set(e.files.map(f=>f.uid)).size===e.files.length
}
// System checks both immutable manifests and current source. Linux mode also
// pins all attachment identities and optionally captures the exact opened bytes.
function candidate(key,taskId,ctx,captureId=null){
 const physical=taskArtworkFileProofSupported()?{entries:[],captureId}:null
 if(!ctx.manager&&!physical)return null
 const p=(ctx.manager?taskArtworkReviewEvidence:ownTaskArtworkEvidence)(key,taskId,{...ctx,physicalProof:physical})
 // Replacement child demands may depend on a different mutable origin. They
 // remain owner review only until their complete source epoch can be proven.
 const replacement=!!get('SELECT 1 FROM quarantine_replacements r JOIN production_demands d ON d.id=r.replacement_demand_id WHERE d.uid=?',key)
 if(!ctx.manager&&replacement)return null
 const art=getArtProduction(p.job_id),r=art.release
 if(!art.technical_ready||!r||!integer(r.id)||!integer(r.proof_id)||!integer(art.appearance?.version)||
    r.job_id!==p.job_id||r.proof_id!==art.appearance.id||r.art_revision!==art.revision||r.revoked_at||!Array.isArray(r.production_manifest))return null
 const proof=p.attachments.filter(a=>a.role==='proof'&&a.id===r.proof_id)
 if(proof.length!==1||proof[0].version!==art.appearance.version||proof[0].status!=='approved'||proof[0].integrity!=='verified'||!sha(proof[0].sha256))return null
 const allFiles=r.production_manifest.map(a=>{
   const matching=p.attachments.filter(x=>x.role==='production'&&x.id===a.id)
   const m=matching[0],extension=extname(a.original_name||'').toLowerCase()
   if(matching.length!==1||a.role!=='production'||a.job_id!==p.job_id||!integer(a.id)||!integer(a.size)||a.size>ART_ASSET_LIMIT||!sha(a.sha256)||
      !ART_ASSET_EXTENSIONS.includes(extension)||m.integrity!=='verified'||m.recorded_sha256!==a.sha256||m.sha256!==a.sha256||
      m.size!==a.size||m.mime!==a.mime||m.original_name!==a.original_name||m.created_at!==a.created_at)return null
   return {id:a.id,role:'production',size:a.size,sha256:a.sha256,mime:a.mime,extension,original_name:a.original_name}
 }).filter(Boolean)
 if(!allFiles.length||allFiles.length!==r.production_manifest.length||allFiles.length>20||new Set(allFiles.map(x=>x.id)).size!==allFiles.length)return null
 if(physical&&(physical.entries.length!==p.attachments.length||physical.entries.some((f,i)=>f.id!==p.attachments[i].id||f.role!==p.attachments[i].role||f.sha256!==p.attachments[i].sha256||f.size!==p.attachments[i].size||!sha(f.identity_sha256))))return null
 const serving=Boolean(physical&&!replacement)
 const files=serving?allFiles.filter(f=>f.size<=TASK_ARTWORK_DOWNLOAD_LIMIT):allFiles
 if(!files.length)return null
 const {publicPosition,attachments,task_title,...binding}=p
 const basis={...binding,specification_number:publicPosition.specification_number,release_id:r.id,art_revision:r.art_revision,proof_id:r.proof_id,proof_version:art.appearance.version,
  approval_sha256:proof[0].sha256,release_manifest_sha256:hash(r.production_manifest),release_snapshot_sha256:hash(r.proof_snapshot),
  ...epochs(p.job_id),...(serving?{serving_schema:1,physical_manifest_sha256:hash(physical.entries)}:{})}
 return {basis,files,position:publicPosition,task_title,excluded_oversize:allFiles.length-files.length,bytes:physical?.bytes}
}
function verifyBinding(prior,c){
 if(!isServingRecord(prior)||!c||c.basis.serving_schema!==1)return null
 const e=JSON.parse(prior.evidence),basis=sourceBasis(c.basis)
 if(e.binding_source_sha256!==hash(basis)||hash(Object.fromEntries(Object.keys(basis).map(k=>[k,e[k]])))!==e.binding_source_sha256)return null
 for(const file of e.files){
  const current=c.files.find(f=>f.id===file.id)
  if(!current)return null
  const {uid,...saved}=file,{original_name,...fresh}=current
  if(hash(saved)!==hash(fresh))return null
 }
 return e
}
function review(key,taskId,ctx){
 const task=assertArtworkTask(key,taskId,ctx)
 const prior=latest(ctx.tenant,taskId),history=all('SELECT * FROM task_artwork_review_events WHERE tenant_id=? AND task_id=? ORDER BY id DESC LIMIT 50',ctx.tenant,taskId).map(publicEvent)
 let c
 try{c=candidate(key,taskId,ctx)}catch(e){if(!e.status||e.status>=500)throw e;c=null}
 const revision=prior?.id??0
 return {task:{...task,task_title:c?.task_title??null},revision,history,eligible:!!c,review_sha256:c?hash({tenant:ctx.tenant,revision,basis:c.basis,files:c.files}):null,
  ...(c?{position:c.position,position_index:c.basis.position_index,release_id:c.basis.release_id,proof_version:c.basis.proof_version,
    candidates:c.files.map(({id,size,extension,original_name})=>({id,size,extension,original_name})),excluded_oversize:c.excluded_oversize}:{candidates:[]}),
  // Serving-ready means current owner proof, not an actual employee grant.
  worker_downloads_supported:c?.basis.serving_schema===1,worker_downloads_enabled:!!verifyBinding(prior,c),can_revoke:prior?.action==='bind'}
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
  // Historical receipts are not current authorization. Owner refreshes after replay.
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
  evidence={...c.basis,files:files.map(({original_name,...f})=>({...f,...(c.basis.serving_schema===1?{uid:randomUUID()}:{})})),review_sha256:b.review_sha256,
    ...(c.basis.serving_schema===1?{binding_source_sha256:hash(sourceBasis(c.basis))}:{})}
 }else if(prior?.action!=='bind')fail('custom_task_artwork_changed',409)
 run('INSERT INTO task_artwork_review_events(tenant_id,task_id,plan_uid,previous_id,action,evidence,actor_id,reason,created_at,request_id,request_sha256) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
   ctx.tenant,taskId,task.plan_uid,prior?.id??null,b.action,evidence?JSON.stringify(evidence):null,ctx.actor.id,b.reason.trim(),now(),b.request_id,signature)
 return {event:publicEvent(latest(ctx.tenant,taskId)),replayed:false,worker_downloads_enabled:evidence?.serving_schema===1}
}
const publicFiles=e=>e.files.map((f,i)=>({uid:f.uid,number:i+1,size:f.size,extension:f.extension}))
function workerReview(key,taskId,ctx,fileUid=null){
 const task=assertOwnArtworkTask(key,taskId,ctx)
 const prior=latest(ctx.tenant,taskId)
 if(!prior||prior.plan_uid!==task.plan_uid||!isServingRecord(prior))unavailable()
 const saved=JSON.parse(prior.evidence),file=fileUid?saved.files.find(f=>f.uid===fileUid):null
 if(fileUid&&!file)fail('custom_task_artwork_missing',404)
 let c
 try{c=candidate(key,taskId,ctx,file?.id??null)}catch(e){if(!e.status||e.status>=500)throw e;unavailable()}
 const current=verifyBinding(prior,c)
 if(!current)unavailable()
 if(!fileUid)return {files:publicFiles(current)}
 const selected=publicFiles(current).find(f=>f.uid===fileUid)
 if(!selected||!Buffer.isBuffer(c.bytes)||c.bytes.length!==selected.size||createHash('sha256').update(c.bytes).digest('hex')!==file.sha256)unavailable()
 return {bytes:c.bytes,filename:'artwork-'+selected.number+selected.extension}
}
export function registerCustomTaskArtworkRoutes(app,{access,owner,wrap,securedMember,freshOwner,freshWorker,uploads}){
 const params=req=>{
  if(Object.keys(req.query).length||!uuid.test(req.params.uid)||! /^[1-9][0-9]{0,15}$/.test(req.params.task)||!integer(Number(req.params.task)))invalid()
  return Number(req.params.task)
 }
 const sameOrigin=req=>{const site=String(req.headers['sec-fetch-site']||'').toLowerCase();if(site&&!['same-origin','none'].includes(site))fail('custom_access_forbidden',403)}
 const manage=fn=>owner((req,res)=>{
  sameOrigin(req)
  res.set('Cross-Origin-Resource-Policy','same-origin')
  const id=params(req),t=req.tenant.id,c={tenant:t,actor:{id:req.member.id},manager:true,uploads,workerIdentityFor:id=>access.workIdentity(t,id)}
  const go=()=>{const out=access.withTaskArtworkOwnerAccess(t,req.member.id,()=>freshOwner(req),()=>tx(()=>fn(req,c,id)))
   res.status(req.method==='POST'&&!out.replayed?201:200).json(out)}
  // Revocation does not hash files and must remain usable during a slow download.
  if(req.method==='POST'&&req.body?.action==='revoke')return go()
  return withTaskArtworkResponseSlot(res,go)
 })
 const base='/api/custom-access/production-task-artwork/:uid/:task'
 app.get(base,manage((req,c,id)=>review(req.params.uid,id,c)))
 app.post(base,manage((req,c,id)=>change(req.params.uid,id,c,req.body)))
 const worker=(file)=>wrap(req=>req.role==='custom'&&securedMember(req),(req,res)=>{
  const id=params(req),fileUid=file?req.params.file:null
  sameOrigin(req)
  res.set('Cross-Origin-Resource-Policy','same-origin')
  if(file&&!uuid.test(fileUid)||req.headers.range!==undefined)invalid()
  const t=req.tenant.id
  return withTaskArtworkResponseSlot(res,()=>access.withOwnTaskArtworkAccess(t,req.member.id,()=>freshWorker(req),workerIdentity=>tx(()=>{
   const c={tenant:t,actor:{id:req.member.id},manager:false,workerIdentity,uploads}
   const r=workerReview(req.params.uid,id,c,fileUid)
   // No await or re-opening between the final fresh session check and issuance.
   // Hold both control and tenant transaction locks until response is queued.
   if(!freshWorker(req))fail('custom_access_forbidden',403)
   if(req.aborted||res.destroyed||req.socket.destroyed)return
   if(!file)return res.json(r)
   res.status(200).set({'Cache-Control':'private, no-store','Content-Type':'application/octet-stream',
    'Content-Disposition':'attachment; filename="'+r.filename+'"','Content-Length':String(r.bytes.length),
    'X-Content-Type-Options':'nosniff','Content-Security-Policy':"sandbox; default-src 'none'",'Accept-Ranges':'none','Referrer-Policy':'no-referrer'})
   res.end(r.bytes)
  })))
 })
 const workerBase='/api/custom-workspace/my-tasks/:uid/:task/artwork'
 app.get(workerBase,worker(false))
 app.get(workerBase+'/files/:file',worker(true))
}
