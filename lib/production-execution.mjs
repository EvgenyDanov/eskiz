import {routeFactProvenance} from './route-fact-proof.mjs'
import {routeRosterHints} from './department-roster.mjs'
import {departmentLabels} from './department-registry.mjs'
import {createHash,randomUUID} from 'node:crypto'
import {all,get,run,tx,now,rollupSizes,sizeSummary,SIZES,getDb} from './db.mjs'
import {appendTaskSchedule,canPlanTask,explicitShopTimezone,managerScheduleFields,plannedWindow,taskScheduleHistory} from './task-planning-window.mjs'
import {paymentReviewForRelease,releasePaymentProof} from './release-payment-policy.mjs'
import {materialDemandLink} from './spec-material-source.mjs'
import {getOpenDemand} from './production-demand.mjs'
import {getRouteRules} from './route-rule-service.mjs'
import {getSpecRevision,currentRecordedSpecRevisionForExecution} from './spec-revisions.mjs'
import {buildProductionRoute,productionRouteReadiness,ROUTE_LIMITS} from './production-route-engine.mjs'

const fail=(status,code,message)=>{throw Object.assign(Error(message),{status,code,expose:true})}
const invalid=()=>fail(400,'execution_invalid','Invalid execution request.')
const conflict=(code,message)=>fail(409,code,message)
const absent=()=>fail(404,'execution_missing','Execution plan not found.')
const int=x=>Number.isSafeInteger(x)&&x>0
const isObject=x=>!!x&&typeof x==='object'&&!Array.isArray(x)&&[Object.prototype,null].includes(Object.getPrototypeOf(x))
const only=(x,keys)=>{if(!isObject(x)||Object.keys(x).some(k=>!keys.includes(k)))invalid()}
const uid=x=>{if(typeof x!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x))invalid();return x}
const reqId=x=>{if(typeof x!=='string'||!/^[A-Za-z0-9._:-]{8,128}$/.test(x))invalid();return x}
const digest=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)
const normalize=x=>Array.isArray(x)?x.map(normalize):isObject(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,normalize(x[k])])):x
const canonical=x=>JSON.stringify(normalize(x))
const hash=x=>createHash('sha256').update(canonical(x)).digest('hex')
const note=x=>{if(typeof x!=='string'||!x.trim()||x.trim().length>500||/[\u0000-\u001f\u007f]/.test(x))invalid();return x.trim()}
const actor=c=>{if(!int(c.actor?.id))fail(403,'execution_auth_required','Authenticated employee required.');return c.actor}
const manager=c=>{actor(c);if(!c.manager)fail(403,'execution_forbidden','Manager access required.')}
const planByDemand=d=>get('SELECT p.* FROM production_execution_plans p JOIN production_demands d ON d.id=p.demand_id WHERE d.uid=?',uid(d))
const demandInfo=d=>({uid:d.uid,number:d.number,job_id:d.job_id,job_number:d.job_number,item_name:d.item_name,sku:d.sku,unit:d.unit,precision:d.precision,quantity_minor:d.quantity_minor,kind:d.kind,source:d.source})
function specFor(d,uploads,physicalProof=null,workRead=null){
 const {revision:r,source_hash}=currentRecordedSpecRevisionForExecution(d.job_id,{uploads,physicalProof,workRead})
 if(!r||r.status!=='recorded'||r.hash!==source_hash)
   conflict('execution_spec_stale','A current, recorded specification is required.')
 if(r.snapshot.position_source==='estimate_reference'||r.snapshot.warnings.length||r.snapshot.attachments.some(a=>a.integrity!=='verified'))
   conflict('execution_spec_incomplete','Review missing specification information or attachments before release.')
 return r
}
function matchesDemand(d,position){
 return !!position&&d.unit==='piece'&&d.precision===0&&int(position.qty)&&position.qty===d.quantity_minor&&
  Object.values(position.sizes).filter(v=>v>0).length<=1&&(!position.sku||position.sku===d.sku)&&(!position.catalog_variant_id||position.catalog_variant_id===d.variant_id)
}
function existingLegacy(jobId){
 return Boolean(get('SELECT 1 FROM production_tasks WHERE job_id=? LIMIT 1',jobId))
}
function snapshot(d,b,ctx){
 only(b,['ruleset_revision','facts','spec_revision_id','position_index','payment_attestation','fact_overrides'])
 if(!int(b.ruleset_revision)||!isObject(b.facts)||Object.keys(b.facts).length>120||
 Object.keys(b.facts).some(k=>['supply_source','demand_kind','variant_id'].includes(k)))invalid()
 if(d.kind==='job'){
   if(!int(b.spec_revision_id)||!Number.isSafeInteger(b.position_index)||b.position_index<0)invalid()
 }else if(b.spec_revision_id!==undefined||b.position_index!==undefined)invalid()
 const saved=getRouteRules(b.ruleset_revision)
 const kind=d.kind==='job'?'customer_order':'stock_replenishment'
 let position=null,rev=null
 if(d.kind==='job'){
   if(existingLegacy(d.job_id))conflict('execution_legacy_tasks','This order already uses the previous workflow.')
   rev=specFor(d,ctx.uploads)
   if(b.spec_revision_id!==rev.id)conflict('execution_spec_stale','A current, recorded specification is required.')
   position=rev.snapshot.positions[b.position_index]
   const link=materialDemandLink(d.id)
   if(link&&(link.spec_revision_id!==rev.id||link.spec_sha256!==rev.hash||link.position_index!==b.position_index||link.raw_position_sha256!==rev.snapshot.raw_position_fingerprints?.[b.position_index]||link.position_sha256!==hash(position)))conflict('execution_spec_demand_mapping','Use the exact recorded position linked to this material demand.')
   // Pilot supports one explicitly matched complete position, one SKU and integer pieces.
   // Split sizes, several demands per position and cross-revision rebinding require an allocation model.
   if(!matchesDemand(d,position))
     conflict('execution_position_quantity','Match a complete single-size position to the exact demand quantity in pieces.')
   const other=get(`SELECT 1 FROM production_execution_plans p JOIN production_demands d ON d.id=p.demand_id
     LEFT JOIN production_execution_rebindings e ON e.id=(SELECT id FROM production_execution_rebindings WHERE plan_id=p.id ORDER BY id DESC LIMIT 1)
     WHERE d.job_id=? AND (coalesce(e.to_spec_revision_id,p.spec_revision_id)<>? OR (coalesce(e.to_spec_revision_id,p.spec_revision_id)=? AND coalesce(e.to_position_index,p.position_index)=?)) LIMIT 1`,d.job_id,rev.id,rev.id,b.position_index)
   if(other)conflict('execution_position_used','This position or a previous version is already released.')
 }
 const provenance=routeFactProvenance({ruleset:saved.ruleset,facts:b.facts,overrides:b.fact_overrides,source:{variantParameters:d.variant_parameters,position,positionEligible:position!==null},actor:ctx.actor})
 const payment=releasePaymentProof(d,rev,b.payment_attestation,ctx.actor)
 const binding={demand_uid:d.uid,demand_revision:d.revision,kind,variant_id:d.variant_id,
   spec_revision_id:rev?.id??null,spec_sha256:rev?.hash??null,position_index:rev?b.position_index:null,
   position_sha256:position?hash(position):null,...(provenance.length?{fact_provenance:provenance}:{}),...(payment?{release_payment:payment}:{}),...(position&&rev.snapshot.schema_version===2&&rev.snapshot.raw_position_fingerprints?{raw_position_sha256:rev.snapshot.raw_position_fingerprints[b.position_index]}:{})}
 const line={id:d.uid,facts:{...b.facts,supply_source:d.source,demand_kind:kind,variant_id:d.variant_id},
   quantity:{unit:d.unit,precision:d.precision,quantity_minor:d.quantity_minor}}
 const plan=buildProductionRoute({demand_kind:kind,demand_ref:d.uid,
   spec_sha256:rev?.hash??hash({scope:'internal-stock',binding,line}),lines:[line],ruleset:saved.ruleset})
 if(saved.sha256!==plan.ruleset_sha256)conflict('execution_rules_integrity','Stored rules failed integrity verification.')
 return {binding,line,plan,position,ready:productionRouteReadiness(plan,{plan_sha256:plan.plan_sha256,completed:[]}),
   review_sha256:hash({binding,line,plan})}
}
export function executionInputs(key,ctx){
 manager(ctx)
 return tx(()=>{
   if(planByDemand(key))conflict('execution_exists','Demand already has an execution plan.')
   const d=getOpenDemand(key)
   const rev=d.kind==='job'?specFor(d,ctx.uploads):null
   return {demand:{...demandInfo(d),variant_id:d.variant_id},variant_parameters:d.variant_parameters,release_payment:paymentReviewForRelease(d,rev),
    specification:rev?{id:rev.id,number:rev.number,hash:rev.hash,positions:rev.snapshot.positions,
      matching_position_indices:rev.snapshot.positions.flatMap((position,i)=>{const l=materialDemandLink(d.id);return matchesDemand(d,position)&&(!l||l.spec_revision_id===rev.id&&l.position_index===i&&l.position_sha256===hash(position))?[i]:[]})}:null}
 })
}
export function prepareExecution(key,b,ctx){
 manager(ctx)
 return tx(()=>{
   if(planByDemand(key))conflict('execution_exists','Demand already has an execution plan.')
   const d=getOpenDemand(key),p=snapshot(d,b,ctx)
   return {mode:'release_preview',demand:demandInfo(d),...p}
 })
}
function taskState(p){
 let plan;try{plan=JSON.parse(p.plan)}catch{conflict('execution_integrity','Saved execution plan failed its integrity check.')}
 if(!isObject(plan)||!Array.isArray(plan.nodes)||plan.nodes.some(n=>!isObject(n))||plan.plan_sha256!==p.plan_sha256)conflict('execution_integrity','Saved execution plan failed its integrity check.')
 const rows=all('SELECT * FROM production_execution_tasks WHERE plan_id=? ORDER BY id',p.id)
 if(rows.length!==plan.nodes.length||rows.some((r,i)=>r.node_id!==plan.nodes[i].id))
   conflict('execution_integrity','Saved execution tasks failed their integrity check.')
 const events=all('SELECT e.* FROM production_execution_events e JOIN production_execution_tasks t ON t.id=e.task_id WHERE t.plan_id=? ORDER BY e.id',p.id)
 const tasks=rows.map((r,i)=>({...plan.nodes[i],task_id:r.id,assigned_id:null,completed_minor:0,running:false,started_at:null,revision:0,events:[]}))
 const byId=new Map(tasks.map(t=>[t.task_id,t]))
 for(const event of events){
   const t=byId.get(event.task_id)
   if(event.action==='assign')t.assigned_id=event.assignee_id
   else if(event.action==='start'){t.running=true;t.started_at=event.created_at}
   else if(event.action==='pause'||event.action==='finish'){
     t.running=false;t.started_at=null
     if(event.action==='finish')t.completed_minor+=event.reported_minor
   }
   t.revision=event.id
   const {request_id,request_hash,...safe}=event
   t.events.push(safe)
 }
 const ready=productionRouteReadiness(plan,{plan_sha256:plan.plan_sha256,completed:tasks.map(t=>({node_id:t.id,quantity_minor:t.completed_minor}))})
 return {plan,tasks:tasks.map((t,i)=>({...t,readiness:ready[i]}))}
}
// A rebinding records new authorization for the same unchanged input. It never rewrites the
// original plan, task identifiers, dependencies, facts or reports.
const MAX_REBIND_CHAIN=20
function effectiveBinding(p){
 const r=get('SELECT * FROM production_execution_rebindings WHERE plan_id=? ORDER BY id DESC LIMIT 1',p.id)
 if(!r)return {event_id:null,spec_revision_id:p.spec_revision_id,spec_sha256:p.spec_sha256,position_index:p.position_index,position_sha256:p.position_sha256,number:p.spec_revision_id?get('SELECT number FROM spec_revisions WHERE id=?',p.spec_revision_id)?.number??null:null}
 const review=JSON.parse(r.review)
 if(!isObject(review)||!isObject(review.to)||hash(review)!==r.review_sha256||review.plan_uid!==p.uid||review.plan_sha256!==p.plan_sha256||
   review.to.id!==r.to_spec_revision_id||review.to.hash!==r.to_spec_sha256||review.to.index!==r.to_position_index||
   review.raw_position_sha256!==r.raw_position_sha256||r.position_sha256!==p.position_sha256)
   conflict('execution_integrity','Saved execution rebinding failed integrity verification.')
 return {event_id:r.id,spec_revision_id:r.to_spec_revision_id,spec_sha256:r.to_spec_sha256,position_index:r.to_position_index,
   position_sha256:r.position_sha256,raw_position_sha256:r.raw_position_sha256,number:review.to.number}
}
function requireV2(s){
 if(s.schema_version!==2||s.position_source!=='job_lines'||!Array.isArray(s.raw_position_fingerprints)||
   s.raw_position_fingerprints.length!==s.positions.length||!s.raw_position_fingerprints.every(digest))
   conflict('execution_rebind_legacy','The earlier specification has no exact source fingerprints. The position cannot be safely rebound.')
 if(s.warnings.length||s.attachments.some(a=>a.integrity!=='verified'))
   conflict('execution_spec_incomplete','Review missing specification information or attachments before release.')
}
function sharedFingerprint(s){
 // Due date/rush and commercial terms are reviewed explicitly, not used as physical process facts.
 // The combined size grid can change with another position only when proven to be a derived summary.
 const {due_date,rush,sizes,quantities,...fields}=s.fields
 const rolled=rollupSizes(s.positions),positive=Object.fromEntries(Object.entries(sizes).filter(([,n])=>n>0))
 const aggregate=Object.keys(rolled).length&&hash(positive)===hash(rolled)&&quantities===sizeSummary(rolled)?
   {derived:true}:{derived:false,sizes,quantities}
 return hash({position_source:s.position_source,fields,aggregate,attachments:s.attachments})
}
function matchInRevision(r,rawSha,positionSha,d,shared){
 requireV2(r.snapshot)
 if(sharedFingerprint(r.snapshot)!==shared)
   conflict('execution_rebind_shared','Shared production data or unassigned files changed; this position cannot be isolated safely.')
 const rawMatches=r.snapshot.raw_position_fingerprints.map((v,i)=>v===rawSha?i:-1).filter(i=>i>=0)
 const visibleMatches=r.snapshot.positions.map((v,i)=>hash(v)===positionSha?i:-1).filter(i=>i>=0)
 if(!rawMatches.length||!visibleMatches.length)conflict('execution_rebind_changed','The exact position changed or disappeared.')
 if(rawMatches.length!==1||visibleMatches.length!==1||rawMatches[0]!==visibleMatches[0])
   conflict('execution_rebind_ambiguous','Several positions match; their identity cannot be established unambiguously.')
 const index=rawMatches[0],position=r.snapshot.positions[index]
 if(!matchesDemand(d,position))conflict('execution_position_quantity','Match a complete single-size position to the exact demand quantity in pieces.')
 return {id:r.id,number:r.number,hash:r.hash,index}
}
// Single continuity proof for execution and material review. The stored source
// approval and every intervening revision must identify the same unique raw and
// visible position; callers additionally enforce their own SKU/source fences.
export function proveApprovedPositionContinuity(d,from,positionSha,ctx){
 const target=specFor(d,ctx.uploads)
 if(target.id===from.spec_revision_id)conflict('execution_rebind_current','This position already matches the current recorded specification.')
 const source=getSpecRevision('job',d.job_id,from.spec_revision_id,{manager:true}).revision
 if(source.status!=='recorded'||source.hash!==from.spec_sha256||hash(source.snapshot.positions[from.position_index]??null)!==positionSha)
   conflict('execution_integrity','Saved position binding failed its integrity check.')
 requireV2(source.snapshot)
 const shared=sharedFingerprint(source.snapshot),rawSha=source.snapshot.raw_position_fingerprints[from.position_index]
 if(!digest(rawSha)||(from.raw_position_sha256&&from.raw_position_sha256!==rawSha))
   conflict('execution_integrity','Saved position binding failed its integrity check.')
 const fromRef=matchInRevision(source,rawSha,positionSha,d,shared)
 if(fromRef.index!==from.position_index||target.number<=source.number)
   conflict('execution_rebind_history','The specification history cannot prove continuity.')
 const chain=[];let cursor=target
 while(cursor.id!==source.id){
   if(chain.length>=MAX_REBIND_CHAIN||!cursor.parent_id||cursor.number<=source.number)
     conflict('execution_rebind_history','The specification history cannot prove continuity.')
   chain.push(matchInRevision(cursor,rawSha,positionSha,d,shared))
   const parent=getSpecRevision('job',d.job_id,cursor.parent_id,{manager:true}).revision
   if(parent.number!==cursor.number-1)conflict('execution_rebind_history','The specification history cannot prove continuity.')
   cursor=parent
 }
 const next=chain[0]
 return {from:fromRef,to:next,chain:chain.reverse(),raw_position_sha256:rawSha,shared_sha256:shared,position_sha256:positionSha,
   commercial_changed:hash(source.snapshot.commercial)!==hash(target.snapshot.commercial),
   schedule_changed:source.snapshot.fields.due_date!==target.snapshot.fields.due_date||source.snapshot.fields.rush!==target.snapshot.fields.rush,
   position:target.snapshot.positions[next.index]}
}
function rebindCandidate(p,d,ctx){
 if(d.kind!=='job'||!p.spec_revision_id)conflict('execution_rebind_legacy','Only a specification-linked customer order route can be rebound.')
 if(existingLegacy(d.job_id))conflict('execution_legacy_tasks','This order already uses the previous workflow.')
 const from=effectiveBinding(p)
 const {position,...proof}=proveApprovedPositionContinuity(d,from,p.position_sha256,ctx),next=proof.to
 if(!next||get('SELECT 1 FROM production_execution_plans WHERE spec_revision_id=? AND position_index=? AND id<>? LIMIT 1',next.id,next.index,p.id)||
   get('SELECT 1 FROM production_execution_rebindings WHERE to_spec_revision_id=? AND to_position_index=? AND plan_id<>? LIMIT 1',next.id,next.index,p.id))
   conflict('execution_position_used','This position or a previous version is already released.')
 const review={plan_uid:p.uid,plan_sha256:p.plan_sha256,previous_event_id:from.event_id,...proof}
 return {review,review_sha256:hash(review),position}
}
export function previewExecutionRebind(key,ctx){
 manager(ctx)
 return tx(()=>{
   const p=planByDemand(key);if(!p)absent()
   const d=getOpenDemand(key)
   return {mode:'rebind_preview',...rebindCandidate(p,d,ctx)}
 })
}
function insertExecutionRebinding(p,candidate,by,reason,request,signature){
 const r=candidate.review
 return Number(run(`INSERT INTO production_execution_rebindings(plan_id,previous_event_id,from_spec_revision_id,from_spec_sha256,from_position_index,to_spec_revision_id,to_spec_sha256,to_position_index,raw_position_sha256,position_sha256,review,review_sha256,actor_id,actor,reason,created_at,request_id,request_hash)
 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,p.id,r.previous_event_id,r.from.id,r.from.hash,r.from.index,r.to.id,r.to.hash,r.to.index,r.raw_position_sha256,r.position_sha256,
 canonical(r),candidate.review_sha256,by.id,by.name,reason,now(),request,signature).lastInsertRowid)
}
// Internal-only material review path. The demand service has checked lifecycle,
// exact SKU and current approval; the only bypass of getOpenDemand is its stale
// material authorization itself. The same candidate proof is required and the
// material receipt is committed in the enclosing transaction, or both roll back.
export function materialRouteRebindCandidate(d,materialProof,ctx){
 manager(ctx)
 const p=planByDemand(d.uid);if(!p)return null
 const c=rebindCandidate(p,d,ctx),r=c.review,proof=materialProof
 if(hash(r.from)!==hash(proof.from)||hash(r.to)!==hash(proof.to)||hash(r.chain)!==hash(proof.chain)||r.position_sha256!==proof.position_sha256||r.raw_position_sha256!==proof.raw_position_sha256||r.shared_sha256!==proof.shared_sha256)
   conflict('execution_rebind_history','Material and route bindings do not have the same proven position lineage.')
 return {id:p.id,plan_uid:p.uid,review:c.review,review_sha256:c.review_sha256}
}
export function commitMaterialRouteRebind(d,materialProof,expectedReview,why,materialRequest,ctx){
 manager(ctx)
 const route=materialRouteRebindCandidate(d,materialProof,ctx)
 if(!route||route.review_sha256!==expectedReview)conflict('execution_review_changed','The reviewed material route changed. Calculate it again.')
 const p=planByDemand(d.uid),candidate={review:route.review,review_sha256:route.review_sha256},by=actor(ctx),request='material-rebind:'+hash([d.uid,materialRequest])
 return insertExecutionRebinding(p,candidate,by,why,request,hash({materialRequest,demand_uid:d.uid,review:expectedReview,actor:by.id,why}))
}
export function rebindExecution(key,b,ctx){
 manager(ctx);only(b,['review_sha256','verified_rebind','reason','request_id'])
 if(!digest(b.review_sha256)||b.verified_rebind!==true)invalid()
 const request=reqId(b.request_id),reason=note(b.reason),by=actor(ctx)
 const signature=hash({key,...b,reason,actor:by.id})
 return tx(()=>{
   const p=planByDemand(key);if(!p)absent()
   const prior=get('SELECT * FROM production_execution_rebindings WHERE request_id=?',request)
   if(prior){
     if(prior.plan_id!==p.id||prior.request_hash!==signature)conflict('execution_request_conflict','Request identifier already used.')
     return {execution:projection(p,ctx),replayed:true}
   }
   const d=getOpenDemand(key),candidate=rebindCandidate(p,d,ctx),r=candidate.review
   if(b.review_sha256!==candidate.review_sha256)conflict('execution_review_changed','The reviewed plan changed. Calculate it again.')
   insertExecutionRebinding(p,candidate,by,reason,request,signature)
   return {execution:projection(p,ctx),replayed:false}
 })
}
export function holdReason(p,ctx){
 const d=get('SELECT * FROM production_demands WHERE id=?',p.demand_id)
 if(!d)return 'demand_missing'
 try{
   getOpenDemand(d.uid)
   if(d.kind==='job'){
     if(existingLegacy(d.job_id))return 'legacy_tasks'
     const v=specFor(d,ctx.uploads,null,ctx.workRead)
     const binding=effectiveBinding(p)
     if(v.id!==binding.spec_revision_id||v.hash!==binding.spec_sha256||hash(v.snapshot.positions[binding.position_index]??null)!==binding.position_sha256||
       (binding.raw_position_sha256&&v.snapshot.raw_position_fingerprints?.[binding.position_index]!==binding.raw_position_sha256))return 'spec_changed'
   }
 }catch(e){if(e.status)return e.code||'source_changed';throw e}
 return null
}
const workerAssignment=(taskId,memberId,identity)=>!!get(`SELECT 1 FROM production_worker_assignment_proofs proof
 WHERE proof.event_id=(SELECT id FROM production_execution_events WHERE task_id=? AND action='assign' ORDER BY id DESC LIMIT 1)
 AND proof.member_id=? AND proof.worker_uid=?`,taskId,memberId,identity)
const assignedTo=(t,ctx,me)=>t.assigned_id===me.id&&(!ctx.workerIdentity||workerAssignment(t.task_id,me.id,ctx.workerIdentity))
// Artwork has its own bounded entry point. Check exact task/assignment via
// indexed records before reading a possibly oversized plan or task event log.
function artworkTaskReference(key,taskId,ctx){
 const p=get('SELECT p.id,p.uid,d.uid demand_uid,t.id task_id FROM production_execution_plans p JOIN production_demands d ON d.id=p.demand_id JOIN production_execution_tasks t ON t.plan_id=p.id WHERE d.uid=? AND t.id=?',uid(key),taskId)
 if(!p||!ctx.manager&&!workerAssignment(taskId,ctx.actor.id,ctx.workerIdentity))absent()
 return p
}
function boundedArtworkPlan(key,taskId,ctx){
 const ref=artworkTaskReference(key,taskId,ctx)
 const limit=()=>conflict('custom_task_artwork_unavailable','Current artwork is unavailable.')
 const lengths=get('SELECT length(CAST(plan AS BLOB)) plan_bytes,length(CAST(binding AS BLOB)) binding_bytes FROM production_execution_plans WHERE id=?',ref.id)
 const rebinding=get('SELECT length(CAST(review AS BLOB)) bytes FROM production_execution_rebindings WHERE plan_id=? ORDER BY id DESC LIMIT 1',ref.id)
 if(!lengths||lengths.plan_bytes>1024*1024||lengths.binding_bytes>1024*1024||rebinding?.bytes>1024*1024)limit()
 const tasks=get('SELECT count(*) n FROM (SELECT id FROM production_execution_tasks WHERE plan_id=? LIMIT 501)',ref.id)
 if(tasks.n>500)limit()
 const events=get(`SELECT count(*) n,coalesce(sum(bytes),0) bytes FROM (
  SELECT length(CAST(e.actor AS BLOB))+length(CAST(e.action AS BLOB))+length(CAST(e.created_at AS BLOB))+length(CAST(e.request_id AS BLOB))+length(CAST(e.request_hash AS BLOB)) bytes
  FROM production_execution_events e JOIN production_execution_tasks t ON t.id=e.task_id WHERE t.plan_id=? LIMIT 5001)`,ref.id)
 if(events.n>5000||events.bytes>4*1024*1024)limit()
 return get('SELECT * FROM production_execution_plans WHERE id=?',ref.id)
}
// Только структурированные сведения одной назначенной операции. Не выдаём
// исходный снимок, общие поля заказа, вложения, факты маршрута или реквизиты.
function taskSpecificationEvidence(key,taskId,ctx,ownerReview=false){
 const me=actor(ctx)
 if(ownerReview? !ctx.manager : ctx.manager||! /^[a-f0-9]{32}$/.test(ctx.workerIdentity||''))fail(403,'execution_forbidden','Personal assignment required.')
 if(!int(taskId))invalid()
 const unavailable=()=>conflict('custom_task_spec_unavailable','Current approved technical position is unavailable.')
 return tx(()=>{
   const p=ctx.artworkProof?boundedArtworkPlan(key,taskId,ctx):planByDemand(key);if(!p)absent()
   const {tasks}=taskState(p),task=tasks.find(t=>t.task_id===taskId)
   if(!task||!ownerReview&&!assignedTo(task,ctx,me))absent()
   if(ownerReview){
     const identity=task.assigned_id&&ctx.workerIdentityFor?.(task.assigned_id)
     if(!identity||!workerAssignment(task.task_id,task.assigned_id,identity))unavailable()
   }
   if(task.completed_minor>=task.quantity.quantity_minor)unavailable()
   const d=get('SELECT * FROM production_demands WHERE id=?',p.demand_id)
   if(!d||d.kind!=='job'||p.original_job_id!==d.job_id||task.line_id!==d.uid||existingLegacy(d.job_id))unavailable()
   // Проверка текущего записанного источника включает проверку содержимого
   // всех файлов манифеста, но никаких сведений о них не возвращает.
   let v
   try{getOpenDemand(key);v=specFor(d,ctx.uploads,ctx.physicalProof||null)}catch(e){if(e.status)unavailable();throw e}
   const binding=effectiveBinding(p),original=JSON.parse(p.binding)
   if(original.demand_uid!==d.uid||original.variant_id!==d.variant_id||original.kind!=='customer_order'||
      original.spec_revision_id!==p.spec_revision_id||original.spec_sha256!==p.spec_sha256||
      original.position_index!==p.position_index||original.position_sha256!==p.position_sha256)unavailable()
   const rawSha=binding.event_id?binding.raw_position_sha256:original.raw_position_sha256
   const index=binding.position_index,s=v.snapshot,position=s.positions[index]
   if(s.schema_version!==2||s.scope?.kind!=='job'||s.scope.id!==d.job_id||s.position_source!=='job_lines'||
      !Array.isArray(s.raw_position_fingerprints)||s.raw_position_fingerprints.length!==s.positions.length||
      !s.raw_position_fingerprints.every(digest)||!digest(rawSha)||original.raw_position_sha256!==rawSha||!Number.isSafeInteger(index)||index<0||
      binding.spec_revision_id!==v.id||binding.spec_sha256!==v.hash||
      s.raw_position_fingerprints[index]!==rawSha||s.raw_position_fingerprints.filter(x=>x===rawSha).length!==1||
      hash(position??null)!==binding.position_sha256||
      s.positions.filter(x=>hash(x)===binding.position_sha256).length!==1||
      !matchesDemand(d,position)||position.source!=='job_lines'||position.catalog_variant_id!==d.variant_id||position.sku!==d.sku)unavailable()
   const variant=get('SELECT sku FROM inventory_variants WHERE id=?',d.variant_id)
   if(!variant||variant.sku!==d.sku||typeof d.sku!=='string'||!d.sku.length||d.sku.length>160||/[\u0000-\u001f\u007f]/.test(d.sku))unavailable()
   const sizes=position.sizes
   if(!isObject(sizes)||Object.entries(sizes).some(([k,n])=>!SIZES.includes(k)||!Number.isSafeInteger(n)||n<0)||
      Object.values(sizes).reduce((a,b)=>a+b,0)!==position.qty)unavailable()
   if(!int(v.number))unavailable()
   const publicPosition={specification_number:v.number,job_number:d.job_number,sku:d.sku,quantity_minor:d.quantity_minor,unit:d.unit,precision:d.precision,sizes}
   return {publicPosition,job_id:d.job_id,demand_uid:d.uid,task_id:task.task_id,task_title:task.title,node_id:task.id,task_revision:task.revision,assignment_event_id:task.events.filter(e=>e.action==='assign').at(-1)?.id??null,plan_uid:p.uid,plan_sha256:p.plan_sha256,binding_event_id:binding.event_id,spec_revision_id:v.id,spec_sha256:v.hash,position_index:index,position_sha256:binding.position_sha256,raw_position_sha256:rawSha,attachments:s.attachments}
 })
}
export function readOwnTaskSpecification(key,taskId,ctx){
 return taskSpecificationEvidence(key,taskId,ctx).publicPosition
}
// Internal owner-review evidence only. Never return this object on an employee endpoint.
export function taskArtworkReviewEvidence(key,taskId,ctx){
 return taskSpecificationEvidence(key,taskId,{...ctx,artworkProof:true},true)
}
export function ownTaskArtworkEvidence(key,taskId,ctx){
 return taskSpecificationEvidence(key,taskId,{...ctx,artworkProof:true},false)
}
export function assertOwnArtworkTask(key,taskId,ctx){
 actor(ctx)
 if(ctx.manager||! /^[a-f0-9]{32}$/.test(ctx.workerIdentity||''))fail(403,'execution_forbidden','Personal assignment required.')
 if(!int(taskId))invalid()
 const p=artworkTaskReference(key,taskId,ctx)
 return {plan_uid:p.uid,demand_uid:key,task_id:taskId}
}
export function assertArtworkTask(key,taskId,ctx){
 manager(ctx)
 if(!int(taskId))invalid()
 // The owner must be able to revoke a recorded review even if the current
 // execution source is held, oversized, incomplete or no longer verifiable.
 const p=artworkTaskReference(key,taskId,ctx)
 return {plan_uid:p.uid,demand_uid:key,task_id:taskId}
}

function projection(p,ctx){
 const me=actor(ctx)
 const {plan,tasks}=taskState(p),visible=ctx.manager?tasks:tasks.filter(t=>assignedTo(t,ctx,me))
 if(!ctx.manager&&!visible.length)absent()
 const d=get('SELECT * FROM production_demands WHERE id=?',p.demand_id)
 const dInfo=demandInfo({...d,number:'PD-'+String(d.id).padStart(6,'0')})
 const held=holdReason(p,ctx),effective=effectiveBinding(p)
 const safe={uid:p.uid,demand:dInfo,spec_revision_id:p.spec_revision_id,position_index:p.position_index,plan_sha256:p.plan_sha256,
   ruleset_revision:plan.ruleset_revision,created_at:p.created_at,held_reason:held,can_manage:ctx.manager,actor_id:me.id,
   effective_spec_revision_id:effective.spec_revision_id,effective_position_index:effective.position_index,effective_spec_number:effective.number??null}
 if(ctx.manager)Object.assign(safe,{release_note:p.release_note,binding:JSON.parse(p.binding),created_by:p.actor,schedule_timezone:explicitShopTimezone(),members:routeRosterHints(ctx.members,plan.nodes.map(n=>n.department_id)),
   rebind_history:all('SELECT actor,reason,created_at,review FROM production_execution_rebindings WHERE plan_id=? ORDER BY id DESC LIMIT 100',p.id).map(r=>{const {review,...e}=r;const v=JSON.parse(review);return {...e,from:v.from,to:v.to,commercial_changed:v.commercial_changed,schedule_changed:v.schedule_changed}})})
 const labels=departmentLabels()
 return {...safe,tasks:visible.map(t=>({...t,department_name:labels.get('route:'+t.department_id)?.name??null,actual_last_report_at:t.events.filter(e=>e.action==='finish'&&(ctx.manager||e.actor_id===me.id)).at(-1)?.created_at??null,...(ctx.manager?{...managerScheduleFields(t.task_id),can_schedule:canPlanTask(p,t),...(ctx.scopedMembers?.has(t.assigned_id)?{assignment_needs_confirmation:!workerAssignment(t.task_id,t.assigned_id,ctx.workerIdentityFor?.(t.assigned_id)||'')}:{} )}:{planned_window:plannedWindow(t.task_id)}),prerequisite_titles:Object.fromEntries(t.requires.map(d=>[d.node_id,tasks.find(n=>n.id===d.node_id)?.title||d.node_id])),events:ctx.manager?t.events:t.events.filter(e=>e.actor_id===me.id)}))}
}
// Narrow server-internal evidence for reviewed stock receipt. No new stock decision
// is made here; use the same validated route/task state and hold check as execution.
export function manufacturedOutputEvidence(key,ctx){
 manager(ctx)
 const p=planByDemand(key);if(!p)absent()
 const d=get('SELECT * FROM production_demands WHERE id=?',p.demand_id)
 if(!d||d.kind!=='stock_replenishment'||d.source!=='manufactured')conflict('manufactured_receipt_scope','Only an internal manufactured stock demand is eligible.')
 if(get('SELECT count(*) n FROM (SELECT e.id FROM production_execution_events e JOIN production_execution_tasks t ON t.id=e.task_id WHERE t.plan_id=? LIMIT 5001)',p.id).n>5000)
   conflict('manufactured_receipt_limit','The execution history needs separate review.')
 const {plan,tasks}=taskState(p),used=new Set(tasks.flatMap(t=>t.requires.map(r=>r.node_id))),terminals=tasks.filter(t=>!used.has(t.id))
 // Conservative pilot: every operation uses the same demand quantity and unit.
 // A single terminal means all reported output belongs to the reviewed line.
 const exact=terminals.length===1&&tasks.every(t=>t.line_id===d.uid&&t.quantity.unit===d.unit&&t.quantity.precision===d.precision&&t.quantity.quantity_minor===d.quantity_minor)
 const terminal=exact?terminals[0]:null
 return {demand:{...demandInfo({...d,number:'PD-'+String(d.id).padStart(6,'0')}),id:d.id,variant_id:d.variant_id},plan_id:p.id,plan_uid:p.uid,plan_sha256:p.plan_sha256,created_at:p.created_at,
   held_reason:holdReason(p,ctx),terminal:terminal?{task_id:terminal.task_id,title:terminal.title,revision:terminal.revision,completed_minor:terminal.readiness.completed_minor}:null}
}
export function getExecution(key,ctx){
 actor(ctx)
 return tx(()=>{const p=planByDemand(key);if(!p)absent();return projection(p,ctx)})
}
export function activateExecution(key,b,ctx){
 manager(ctx)
 only(b,['ruleset_revision','facts','spec_revision_id','position_index','payment_attestation','fact_overrides','request_id','review_sha256','verified_release','release_note'])
 if(!digest(b.review_sha256)||b.verified_release!==true)invalid()
 const request=reqId(b.request_id),releaseNote=note(b.release_note),by=actor(ctx)
 const signature=hash({key,...b,release_note:releaseNote,actor:by.id})
 return tx(()=>{
   const prior=get('SELECT * FROM production_execution_plans WHERE request_id=?',request)
   if(prior){
     if(prior.request_hash!==signature)conflict('execution_request_conflict','Request identifier already used.')
     return {execution:projection(prior,ctx),replayed:true}
   }
   if(planByDemand(key))conflict('execution_exists','Demand already has an execution plan.')
   const d=getOpenDemand(key),{request_id,review_sha256,verified_release,release_note,...inputs}=b
   const p=snapshot(d,inputs,ctx)
   if(p.review_sha256!==review_sha256)conflict('execution_review_changed','The reviewed plan changed. Calculate it again.')
   const binding={...p.binding,line:p.line}
   const id=Number(run(`INSERT INTO production_execution_plans(uid,demand_id,original_job_id,spec_revision_id,spec_sha256,position_index,position_sha256,binding,plan,plan_sha256,actor_id,actor,release_note,created_at,request_id,request_hash)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,randomUUID(),d.id,d.original_job_id,p.binding.spec_revision_id,p.binding.spec_sha256,
    p.binding.position_index,p.binding.position_sha256,canonical(binding),canonical(p.plan),p.plan.plan_sha256,by.id,by.name,releaseNote,now(),request,signature).lastInsertRowid)
   for(const node of p.plan.nodes)run('INSERT INTO production_execution_tasks(plan_id,node_id) VALUES(?,?)',id,node.id)
   return {execution:projection(get('SELECT * FROM production_execution_plans WHERE id=?',id),ctx),replayed:false}
 })
}
export function getExecutionTaskSchedule(key,taskId,ctx){
 manager(ctx)
 if(!int(taskId))invalid()
 return tx(()=>{const p=planByDemand(key);if(!p)absent();const t=taskState(p).tasks.find(x=>x.task_id===taskId);if(!t)absent();return taskScheduleHistory(taskId)})
}
export function setExecutionTaskSchedule(key,taskId,b,ctx){
 manager(ctx)
 if(!int(taskId))invalid()
 return tx(()=>{const p=planByDemand(key);if(!p)absent();const t=taskState(p).tasks.find(x=>x.task_id===taskId);if(!t)absent()
  const result=appendTaskSchedule(p,t,b,actor(ctx));return {...result,execution:projection(p,ctx)}
 })
}
// Restricted department assignment: exact immutable route department mapping, in the
// same tenant transaction as the canonical event. Display metadata is not authority.
function assignmentDepartments(ctx){
 actor(ctx)
 const a=ctx.departmentAssignment
 if(ctx.manager||!a||!['department','all'].includes(a.scope)||!Array.isArray(a.department_codes)||typeof a.members!=='function')fail(403,'execution_forbidden','Department assignment access required.')
 const mapped=all("SELECT code,name,route_department_id FROM department_registry WHERE archived=0 AND route_department_id IS NOT NULL AND route_department_id<>'' ORDER BY code")
  .filter(d=>a.scope==='all'||a.department_codes.includes(d.code))
 if(a.scope==='department'&&!mapped.length)fail(403,'execution_forbidden','Department assignment access required.')
 return mapped
}
function assignmentDemand(p){
 const d=get(`SELECT d.uid,d.job_number,d.item_name,d.sku,d.id FROM production_demands d LEFT JOIN jobs j ON j.id=d.job_id WHERE d.id=?
  AND (d.kind='stock_replenishment' OR j.status='active') AND NOT EXISTS(SELECT 1 FROM production_demand_events c WHERE c.demand_id=d.id AND c.action='cancelled')`,p.demand_id)
 if(!d)absent()
 return d
}
function departmentAssignmentState(p,t,ctx,departments=assignmentDepartments(ctx),candidates=null,held=undefined){
 const dept=departments.find(d=>d.route_department_id===t.department_id)
 if(!dept)absent()
 const d=assignmentDemand(p)
 const members=candidates??ctx.departmentAssignment.members(dept.code)
 if(!Array.isArray(members)||members.length>500||members.some(m=>!int(m.id)||m.id===ctx.actor.id||typeof m.name!=='string'||! /^[a-f0-9]{32}$/.test(m.identity||'')))conflict('execution_integrity','Assignment candidates could not be verified.')
 const current=members.find(m=>m.id===t.assigned_id&&workerAssignment(t.task_id,m.id,m.identity))
 const safeMembers=members.map(({id,name})=>({id,name}))
 const blocked=held===undefined?Boolean(holdReason(p,ctx)):held
 return {task:{demand_uid:d.uid,task_id:t.task_id,department_code:dept.code,department_name:dept.name,title:t.title,sku:d.sku,item_name:d.item_name,
  job_number:d.job_number||('PD-'+String(d.id).padStart(6,'0')),quantity:{unit:t.quantity.unit,precision:t.quantity.precision,quantity_minor:t.quantity.quantity_minor},
  completed_minor:t.readiness.completed_minor,remaining_minor:t.readiness.remaining_minor,revision:t.revision,running:!!t.running,held:blocked,
  assigned:t.assigned_id!==null,assignee:current?{id:current.id,name:current.name}:null,
  can_assign:!blocked&&!t.running&&t.readiness.remaining_minor>0&&members.some(m=>m.id!==current?.id)},
  candidates:safeMembers,identities:members}
}
const restrictedProjection=(p,taskId,ctx)=>{
 const t=taskState(p).tasks.find(t=>t.task_id===taskId);if(!t)absent()
 const {identities,...safe}=departmentAssignmentState(p,t,ctx)
 return safe
}
export function readDepartmentAssignment(key,taskId,ctx){
 if(!int(taskId))invalid()
 return tx(()=>{const p=planByDemand(key);if(!p)absent();return restrictedProjection(p,taskId,ctx)})
}
export function listDepartmentAssignments(ctx,page){
 if(!Number.isSafeInteger(page)||page<1||page>9999)invalid()
 return tx(()=>{
  const departments=assignmentDepartments(ctx),ids=JSON.stringify(departments.map(d=>d.route_department_id))
  const sql=` FROM production_execution_tasks t JOIN production_execution_plans p ON p.id=t.plan_id JOIN production_demands d ON d.id=p.demand_id
   LEFT JOIN jobs j ON j.id=d.job_id JOIN json_each(p.plan,'$.nodes') n ON json_extract(n.value,'$.id')=t.node_id
   WHERE json_extract(n.value,'$.department_id') IN (SELECT value FROM json_each(?))
   AND (d.kind='stock_replenishment' OR j.status='active') AND NOT EXISTS(SELECT 1 FROM production_demand_events c WHERE c.demand_id=d.id AND c.action='cancelled')
   AND COALESCE((SELECT sum(e.reported_minor) FROM production_execution_events e WHERE e.task_id=t.id AND e.action='finish'),0)<json_extract(n.value,'$.quantity.quantity_minor')`
  const total=get('SELECT count(*) n'+sql,ids).n,rows=all('SELECT p.id plan_id,t.id task_id'+sql+' ORDER BY t.id LIMIT 25 OFFSET ?',ids,25*(page-1))
  const plans=new Map(),members=new Map()
  return {page,pages:Math.max(1,Math.ceil(total/25)),total,rows:rows.map(r=>{
   if(!plans.has(r.plan_id)){const p=get('SELECT * FROM production_execution_plans WHERE id=?',r.plan_id);if(!p)absent();plans.set(r.plan_id,{p,tasks:taskState(p).tasks,held:Boolean(holdReason(p,ctx))})}
   const {p,tasks,held}=plans.get(r.plan_id),t=tasks.find(t=>t.task_id===r.task_id),dept=departments.find(d=>d.route_department_id===t?.department_id)
   if(!t||!dept)absent()
   if(!members.has(dept.code))members.set(dept.code,ctx.departmentAssignment.members(dept.code))
   return departmentAssignmentState(p,t,ctx,departments,members.get(dept.code),held).task
  })}
 })
}
export function changeExecutionTask(key,taskId,b,ctx){
 const by=actor(ctx),restricted=!!ctx.departmentAssignment
 only(b,['request_id','revision','action','assigned_id','quantity_minor'])
 if(!int(taskId)||!Number.isSafeInteger(b.revision)||b.revision<0||!['assign','start','pause','finish'].includes(b.action))invalid()
 const request=reqId(b.request_id),signature=hash({key,taskId,...b,actor:by.id})
 if(restricted){if(b.action!=='assign'||!int(b.assigned_id)||b.assigned_id===by.id||Object.hasOwn(b,'quantity_minor'))invalid()}
 else if(b.action==='assign'){
   manager(ctx);if(!(b.assigned_id===null||int(b.assigned_id))||Object.hasOwn(b,'quantity_minor'))invalid()
 }else if(Object.hasOwn(b,'assigned_id')||(b.action==='finish'?!int(b.quantity_minor):Object.hasOwn(b,'quantity_minor')))invalid()
 return tx(()=>{
   const p=planByDemand(key);if(!p)absent()
   const task=taskState(p).tasks.find(t=>t.task_id===taskId)
   if(!task||(!restricted&&!ctx.manager&&!assignedTo(task,ctx,by)))absent()
   const scoped=restricted?departmentAssignmentState(p,task,ctx):null
   const target=restricted?scoped.identities.find(m=>m.id===b.assigned_id):null
   if(restricted&&!target)invalid()
   const response=replayed=>restricted?{assignment:restrictedProjection(p,taskId,ctx),replayed}:{execution:projection(p,ctx),replayed}
   const prior=get('SELECT * FROM production_execution_events WHERE request_id=?',request)
   if(prior){
     if(prior.request_hash!==signature)conflict('execution_request_conflict','Request identifier already used.')
     return response(true)
   }
   if(task.revision!==b.revision)conflict('execution_task_stale','Task changed; reload before continuing.')
   if(task.readiness.remaining_minor===0)conflict('execution_task_complete','Task is complete.')
   const held=holdReason(p,ctx)
   // Pause is always permitted if the assigned employee has already started: no additional output.
   if(held&&b.action!=='pause')conflict('execution_held','Execution is on hold. Review the source.')
   let workerUid=null
   if(b.action==='assign'){
     if(restricted)workerUid=target.identity
     else if(b.assigned_id!==null&&!ctx.members.some(m=>m.id===b.assigned_id))invalid()
     if(!restricted&&ctx.scopedMembers?.has(b.assigned_id)){
       workerUid=ctx.workerIdentityFor?.(b.assigned_id)
       if(!/^[a-f0-9]{32}$/.test(workerUid||''))invalid()
     }
     if(task.running||(task.assigned_id===b.assigned_id&&(!workerUid||workerAssignment(taskId,b.assigned_id,workerUid))))conflict('execution_assignment','Pause first or select another assignee.')
   }else{
     if(task.assigned_id!==by.id&&!(ctx.manager&&b.action==='pause'))fail(403,'execution_forbidden','Only the assigned employee can report work.')
     if(b.action==='start'){
       if(task.running||!task.readiness.dependency_ceiling_minor)conflict('execution_blocked','Task is running or its prerequisites are incomplete.')
     }else{
       if(!task.running)conflict('execution_not_running','Start the operation first.')
       if(b.action==='finish'&&b.quantity_minor>task.readiness.dependency_ceiling_minor)conflict('execution_quantity','Reported quantity exceeds dependency readiness.')
     }
   }
   const eventId=Number(run('INSERT INTO production_execution_events(task_id,action,assignee_id,reported_minor,actor_id,actor,created_at,request_id,request_hash) VALUES(?,?,?,?,?,?,?,?,?)',
     taskId,b.action,b.assigned_id??null,b.quantity_minor??0,by.id,by.name,now(),request,signature).lastInsertRowid)
   if(workerUid)run('INSERT INTO production_worker_assignment_proofs(event_id,member_id,worker_uid) VALUES(?,?,?)',eventId,b.assigned_id,workerUid)
   return response(false)
 })
}
// A completed-history rank is granted only after the same canonical route
// readiness validation used for the live projection. Missing, damaged or oversized
// evidence ranks with current work. The result is never an authorization or UI status.
const queueRankRegistered=new WeakSet()
function registerQueueHistoryRank(){
 const db=getDb();if(queueRankRegistered.has(db))return
 // Completed evidence is immutable in normal use. Cache only exact successful
 // validation inputs, bounded to 512 entries / 2M characters per connection.
 // A changed plan, output observation or current own task set misses this cache.
 const verified=new Map();let cachedChars=0
 function remember(key){
  if(key.length>65536)return
  while(verified.size>=512||cachedChars+key.length>2*1024*1024){const oldest=verified.keys().next().value;verified.delete(oldest);cachedChars-=oldest.length}
  verified.set(key,true);cachedChars+=key.length
 }
 db.function('eskiz_verified_queue_history',{deterministic:true,directOnly:true},(planText,planSha,rowsText,ownText)=>{
  try{
   if(typeof planText!=='string'||planText.length>2*1024*1024||typeof rowsText!=='string'||typeof ownText!=='string')return 0
   const cacheKey=planSha+'\0'+planText+'\0'+rowsText+'\0'+ownText
   if(verified.has(cacheKey))return 1
   const plan=JSON.parse(planText),rows=JSON.parse(rowsText),own=JSON.parse(ownText)
   if(!isObject(plan)||!Array.isArray(plan.nodes)||plan.plan_sha256!==planSha||
      !Array.isArray(rows)||rows.length!==plan.nodes.length||!Array.isArray(own)||!own.length)return 0
   if(rows.some((r,i)=>r.node_id!==plan.nodes[i].id||!int(r.task_id)||!Number.isSafeInteger(r.completed_minor)))return 0
   const readiness=productionRouteReadiness(plan,{plan_sha256:planSha,completed:rows.map(r=>({node_id:r.node_id,quantity_minor:r.completed_minor}))})
   const ownSet=new Set(own),wanted=rows.map((r,i)=>({r,q:readiness[i]})).filter(x=>ownSet.has(x.r.task_id))
   if(wanted.length!==ownSet.size||!wanted.every(({r,q})=>r.last_action==='finish'&&q.remaining_minor===0))return 0
   remember(cacheKey);return 1
  }catch{return 0}
 })
 queueRankRegistered.add(db)
}
export function listAssignedExecutions(ctx,query={}){
 const by=actor(ctx)
 const page=query.page===undefined?1:Number(query.page),pageSize=25
 if(!Number.isSafeInteger(page)||page<1||page>10000||Array.isArray(query.page))invalid()
 // The queue is a bounded read-only projection of the SAME plan, task state and
 // hold check used to authorize start/finish. Never expose another assignee's tasks,
 // event history, specification evidence, financial fields or management metadata.
 return tx(()=>{
   registerQueueHistoryRank()
   // Only the employee's exact current assignments determine this prefix. A
   // recent start/pause/assignment cannot be complete, so history validation
   // is needed only for plans whose own operations all last reported a finish.
   // Ranking precedes LIMIT/OFFSET: an old open order cannot be buried behind history.
   const rows=all(`WITH owned AS (
     SELECT t.plan_id,json_group_array(t.id) own_tasks,max(CASE WHEN
      (SELECT e.action FROM production_execution_events e WHERE e.task_id=t.id ORDER BY e.id DESC LIMIT 1)='finish' THEN 0 ELSE 1 END) current_hint
     FROM production_execution_tasks t
     WHERE (SELECT e.assignee_id FROM production_execution_events e WHERE e.task_id=t.id AND e.action='assign' ORDER BY e.id DESC LIMIT 1)=?
     ${ctx.workerIdentity?`AND EXISTS(SELECT 1 FROM production_worker_assignment_proofs proof WHERE proof.event_id=(SELECT id FROM production_execution_events WHERE task_id=t.id AND action='assign' ORDER BY id DESC LIMIT 1) AND proof.member_id=? AND proof.worker_uid=?)`:''}
     GROUP BY t.plan_id
   )
   SELECT d.uid,d.job_number,d.item_name,d.sku,d.id,d.kind,j.due_date,j.rush,p.id plan_id,
    CASE WHEN owned.current_hint=1 OR length(p.plan)>2097152 THEN 0 ELSE eskiz_verified_queue_history(p.plan,p.plan_sha256,
     (SELECT json_group_array(json_object('task_id',q.id,'node_id',q.node_id,'completed_minor',q.completed_minor,'last_action',q.last_action))
      FROM (SELECT t.id,t.node_id,
       (SELECT total(e.reported_minor) FROM production_execution_events e WHERE e.task_id=t.id AND e.action='finish') completed_minor,
       (SELECT e.action FROM production_execution_events e WHERE e.task_id=t.id ORDER BY e.id DESC LIMIT 1) last_action
       FROM production_execution_tasks t WHERE t.plan_id=owned.plan_id ORDER BY t.id LIMIT ${ROUTE_LIMITS.nodes+1}) q),owned.own_tasks)
    END history_rank
   FROM owned JOIN production_execution_plans p ON p.id=owned.plan_id JOIN production_demands d ON d.id=p.demand_id
   LEFT JOIN jobs j ON j.id=d.job_id
   ORDER BY history_rank,COALESCE(j.rush,0) DESC,CASE WHEN j.due_date IS NULL OR j.due_date='' THEN 1 ELSE 0 END,j.due_date,d.id DESC,p.id DESC LIMIT ? OFFSET ?`,by.id,...(ctx.workerIdentity?[by.id,ctx.workerIdentity]:[]),pageSize+1,(page-1)*pageSize)
   const labels=departmentLabels()
   return {page,page_size:pageSize,truncated:rows.length>pageSize,rows:rows.slice(0,pageSize).map(d=>{
     const {plan_id,history_rank,...safe}=d,head={...safe,number:'PD-'+String(d.id).padStart(6,'0')}
     const p=get('SELECT * FROM production_execution_plans WHERE id=?',plan_id)
     try{
       const {tasks}=taskState(p),matching=tasks.filter(t=>assignedTo(t,ctx,by))
       // Completed personal history has zero remaining/available quantity regardless
       // of later order/file holds. Do not rehash unrelated completed artwork in a queue.
       const held=matching.some(t=>t.readiness.remaining_minor>0)&&Boolean(holdReason(p,ctx))
       return {...head,tasks:matching.map(t=>{
         const r=t.readiness
         const state=!r.remaining_minor?'complete':held?'held':t.running?'running':r.dependency_ceiling_minor?'candidate':'blocked'
         return {task_id:t.task_id,title:t.title,department_id:t.department_id,department_name:labels.get('route:'+t.department_id)?.name??null,quantity:t.quantity,completed_minor:r.completed_minor,remaining_minor:r.remaining_minor,
           available_minor:held?0:r.dependency_ceiling_minor,state,running:t.running,planned_window:plannedWindow(t.task_id),actual_started_at:t.started_at,actual_last_report_at:t.events.filter(e=>e.action==='finish'&&e.actor_id===by.id).at(-1)?.created_at??null}
       })}
     }catch(e){if(!e.status)throw e;return {...head,unavailable:true,tasks:[]}}
   })}
 })
}

// Migration is not supported online. This bounded read only describes current
// assignments and reported state; held/cancelled unfinished operations still count.
// Never interpret an exception, cap or incomplete history as zero pending tasks.
// Only internal sequence consistency, not a proof of historical identity, role
// or timestamps. Manager pause is permitted by existing actions, so its actor
// may differ. Reassigning the same numeric member is also legitimate when a
// scoped assignment proof is renewed.
function migrationSequenceConsistent(t){
 let assignee=null,running=false,remaining=t.quantity.quantity_minor,last=0
 const positive=x=>Number.isSafeInteger(x)&&x>0
 for(const e of t.events){
  if(!positive(e.id)||e.id<=last||!positive(e.actor_id)||remaining===0)return false
  last=e.id
  if(e.action==='assign'){
   if(running||!(e.assignee_id===null||positive(e.assignee_id)))return false
   assignee=e.assignee_id
  }else if(e.action==='start'){
   if(running||assignee===null||e.actor_id!==assignee)return false
   running=true
  }else if(e.action==='pause'){
   if(!running||assignee===null)return false
   running=false
  }else if(e.action==='finish'){
   if(!running||assignee===null||e.actor_id!==assignee||!positive(e.reported_minor)||e.reported_minor>remaining)return false
   running=false;remaining-=e.reported_minor
  }else return false
 }
 return assignee===t.assigned_id&&running===t.running&&remaining===t.readiness.remaining_minor
}
export function staffMigrationExecutionEvidence(memberId){
 const unknown={pending:null,unverified:null}
 try {
  const rows=all(`SELECT t.id,t.plan_id FROM production_execution_tasks t
   WHERE (SELECT e.assignee_id FROM production_execution_events e WHERE e.task_id=t.id AND e.action='assign' ORDER BY e.id DESC LIMIT 1)=?
   ORDER BY t.id LIMIT 101`,memberId)
  const plans=new Map()
  for(const r of rows){const wanted=plans.get(r.plan_id)||[];wanted.push(r.id);plans.set(r.plan_id,wanted)}
  if(rows.length>100||plans.size>12)return unknown
  let pending=0,unverified=0
  for(const [id,wanted] of plans){
   try {
    const n=get('SELECT count(*) n FROM (SELECT e.id FROM production_execution_events e JOIN production_execution_tasks t ON t.id=e.task_id WHERE t.plan_id=? LIMIT 5001)',id)?.n
    const p=get('SELECT * FROM production_execution_plans WHERE id=? AND length(plan)<=1000000',id)
    if(!p||!Number.isSafeInteger(n)||n>5000)throw Error('bounded read')
    const {tasks}=taskState(p)
    const matching=tasks.filter(t=>wanted.includes(t.task_id))
    if(matching.length!==wanted.length||matching.some(t=>t.assigned_id!==memberId))throw Error('assignment changed')
    for(const t of matching){
      if(!migrationSequenceConsistent(t)||t.running&&t.readiness.remaining_minor===0)unverified++
      else if(t.readiness.remaining_minor>0)pending++
    }
   } catch {unverified+=wanted.length}
  }
  return {pending,unverified}
 }catch{return unknown}
}

// Home inbox: use the same canonical task state and hold check as task execution,
// but only current assignments with unfinished quantities. Bound plan inspection and
// explicitly signal that a sample is incomplete rather than misreporting zero.
export function personalOpenExecutionSample(ctx,limit=6){
 const by=actor(ctx),MAX_PLANS=8
 const rows=all(`SELECT DISTINCT p.id plan_id,d.uid,d.id demand_number,d.job_id,d.job_number,d.sku,d.item_name,j.due_date,j.rush
 FROM production_execution_tasks t JOIN production_execution_plans p ON p.id=t.plan_id
 JOIN production_demands d ON d.id=p.demand_id LEFT JOIN jobs j ON j.id=d.job_id
 LEFT JOIN json_each(p.plan,'$.nodes') n ON json_extract(n.value,'$.id')=t.node_id
 WHERE (SELECT e.assignee_id FROM production_execution_events e WHERE e.task_id=t.id AND e.action='assign' ORDER BY e.id DESC LIMIT 1)=?
 AND (n.key IS NULL OR json_extract(n.value,'$.quantity.quantity_minor') IS NULL OR
 coalesce((SELECT sum(e.reported_minor) FROM production_execution_events e WHERE e.task_id=t.id AND e.action='finish'),0)<json_extract(n.value,'$.quantity.quantity_minor'))
 ORDER BY COALESCE(j.rush,0) DESC,CASE WHEN j.due_date IS NULL OR j.due_date='' THEN 1 ELSE 0 END,j.due_date,d.id DESC LIMIT ?`,by.id,MAX_PLANS+1)
 const out=[];let inspected=0
 for(const d of rows.slice(0,MAX_PLANS)){
   if(out.length>=limit)break
   inspected++
   const p=get('SELECT * FROM production_execution_plans WHERE id=?',d.plan_id)
   try{
    if(get('SELECT count(*) n FROM (SELECT e.id FROM production_execution_events e JOIN production_execution_tasks t ON t.id=e.task_id WHERE t.plan_id=? LIMIT 5001)',p.id).n>5000)conflict('execution_inbox_limit','Open the task to review the full history.')
    const {tasks}=taskState(p)
    let held=false,review=false
    try{
     getOpenDemand(d.uid)
     if(d.job_id&&existingLegacy(d.job_id))held=true
     // Home must not automatically rehash potentially hundreds of MB of attachments.
     // A file-bearing route is explicitly unverified until its actual task is opened.
     else if(d.job_id&&(get('SELECT 1 FROM art_versions WHERE job_id=? LIMIT 1',d.job_id)||get('SELECT 1 FROM art_assets WHERE job_id=? LIMIT 1',d.job_id)))review=true
     else held=Boolean(holdReason(p,ctx))
    }catch(e){if(!e.status)throw e;held=true}
    for(const t of tasks.filter(t=>t.assigned_id===by.id&&t.readiness.remaining_minor>0)){
     const r=t.readiness,state=held?'held':review?'review_required':t.running?'running':r.dependency_ceiling_minor?'ready':'blocked'
     out.push({uid:d.uid,task_id:t.task_id,code:d.job_number??('PD-'+String(d.demand_number).padStart(6,'0')),title:t.title,sku:d.sku,quantity_minor:r.remaining_minor,unit:t.quantity.unit,precision:t.quantity.precision,state})
    }
   }catch(e){if(!e.status)throw e;out.push({uid:d.uid,task_id:null,code:d.job_number??('PD-'+String(d.demand_number).padStart(6,'0')),title:d.item_name,sku:d.sku,state:'unavailable'})}
 }
 return {rows:out.slice(0,limit),more:rows.length>inspected||out.length>limit}
}

// Department wallboard projection. Only a selected, exact node department_id can contribute.
// The existing staff visibility boundary (assigned tasks) also applies here. Task counts and
// per-task quantities are different concepts; no physical pieces or financial totals are emitted.
export function departmentExecutionRows(department,{manager,memberId,uploads,from,to,maxTasks=5000}){
 const MAX_PLANS=200,tooLarge=()=>fail(422,'tv_department_limit','Department snapshot exceeds its safe size limit.')
 if(!manager&&!int(memberId))return {rows:[],completed_week:0}
 const assignee='(SELECT e.assignee_id FROM production_execution_events e WHERE e.task_id=t.id AND e.action=\'assign\' ORDER BY e.id DESC LIMIT 1)'
 const plans=all(`SELECT DISTINCT p.*,d.uid demand_uid,d.id demand_number,d.job_number,j.rush,
 CASE WHEN (d.kind='stock_replenishment' OR j.status='active') AND NOT EXISTS(
 SELECT 1 FROM production_demand_events c WHERE c.demand_id=d.id AND c.action='cancelled') THEN 1 ELSE 0 END active
 FROM production_execution_plans p JOIN production_demands d ON d.id=p.demand_id LEFT JOIN jobs j ON j.id=d.job_id
 JOIN production_execution_tasks t ON t.plan_id=p.id JOIN json_each(p.plan,'$.nodes') n ON json_extract(n.value,'$.id')=t.node_id
 WHERE json_extract(n.value,'$.department_id')=? AND (?=1 OR ${assignee}=?)
 AND (((d.kind='stock_replenishment' OR j.status='active') AND NOT EXISTS(SELECT 1 FROM production_demand_events c WHERE c.demand_id=d.id AND c.action='cancelled')
 AND COALESCE((SELECT SUM(e.reported_minor) FROM production_execution_events e WHERE e.task_id=t.id AND e.action='finish'),0)<json_extract(n.value,'$.quantity.quantity_minor'))
 OR EXISTS(SELECT 1 FROM production_execution_events e WHERE e.task_id=t.id AND e.action='finish' AND e.created_at>=? AND e.created_at<?))
 ORDER BY p.id LIMIT ?`,department,manager?1:0,memberId,from,to,MAX_PLANS+1)
 if(plans.length>MAX_PLANS)tooLarge()
 const rows=[];let completed_week=0
 for(const p of plans){
  const plan=JSON.parse(p.plan)
  if(plan.plan_sha256!==p.plan_sha256)conflict('execution_integrity','Saved execution plan failed its integrity check.')
  const tasks=all(`SELECT t.id,t.node_id,${assignee} assigned_id,
   COALESCE((SELECT SUM(e.reported_minor) FROM production_execution_events e WHERE e.task_id=t.id AND e.action='finish'),0) completed_minor,
   (SELECT e.action FROM production_execution_events e WHERE e.task_id=t.id ORDER BY e.id DESC LIMIT 1) last_action,
   (SELECT e.created_at FROM production_execution_events e WHERE e.task_id=t.id AND e.action='finish' ORDER BY e.id DESC LIMIT 1) last_finish
   FROM production_execution_tasks t WHERE t.plan_id=? ORDER BY t.id LIMIT 2001`,p.id)
  if(tasks.length!==plan.nodes.length||tasks.some((t,i)=>t.node_id!==plan.nodes[i].id))conflict('execution_integrity','Saved execution tasks failed their integrity check.')
  const states=productionRouteReadiness(plan,{plan_sha256:p.plan_sha256,completed:tasks.map(t=>({node_id:t.node_id,quantity_minor:t.completed_minor}))})
  let held=null
  for(const [i,t] of tasks.entries()){
   const node=plan.nodes[i],st=states[i]
   if(node.department_id!==department||!manager&&t.assigned_id!==memberId)continue
   if(st.status==='complete'){
    if(t.last_finish&&t.last_finish>=from&&t.last_finish<to)completed_week++
    continue
   }
   if(!p.active)continue
   if(rows.length>=maxTasks)tooLarge()
   if(held===null)held=Boolean(holdReason(p,{uploads}))
   const running=t.last_action==='start',stage=held?'waiting':running?'running':st.dependency_ceiling_minor>0&&t.assigned_id!==null?'ready':'waiting'
   rows.push({id:'route:'+t.id,job_number:p.job_number||'PD-'+String(p.demand_number).padStart(6,'0'),title:node.title,stage,
    due_date:null,late:null,rush:!!p.rush,pieces:null,held,running,
    task_units:{...node.quantity,completed_minor:t.completed_minor}})
  }
 }
 return {rows,completed_week}
}
