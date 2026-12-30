import {createHash,randomUUID} from 'node:crypto'
import {all,get,run,tx,now} from './db.mjs'
import {createDemand} from './production-demand.mjs'
import {currentRecordedSpecRevisionForExecution} from './spec-revisions.mjs'
import {proveApprovedPositionContinuity,materialRouteRebindCandidate,commitMaterialRouteRebind} from './production-execution.mjs'
import {materialDemandSourceOpen,materialDemandLink,materialDemandReceiptValid} from './spec-material-source.mjs'
const fail=(msg,code='spec_demand_invalid',status=400)=>{throw Object.assign(Error(msg),{code,status,expose:true})}
const conflict=(msg,code='spec_demand_stale')=>fail(msg,code,409)
const integer=(v,min=1,max=Number.MAX_SAFE_INTEGER)=>{if(!Number.isSafeInteger(v)||v<min||v>max)fail('Invalid material demand identifier.');return v}
const manager=ctx=>{if(!ctx.manager)fail('Manager access is required.','forbidden',403)}
const actor=ctx=>{manager(ctx);if(!Number.isSafeInteger(ctx.actor?.id)||ctx.actor.id<1)fail('Authenticated manager required.','forbidden',403);return ctx.actor}
const digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)
const reason=v=>{if(typeof v!=='string'||/[\u0000-\u001f\u007f]/.test(v)||!v.trim()||v.trim().length>500)fail('A material demand reason is required.');return v.trim()}
const requestId=v=>{if(typeof v!=='string'||!/^[A-Za-z0-9._:-]{8,128}$/.test(v))fail('Invalid material demand request ID.');return v}
const normal=x=>Array.isArray(x)?x.map(normal):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,normal(x[k])])):x
const hash=x=>createHash('sha256').update(JSON.stringify(normal(x))).digest('hex')
const variant=(id)=>get(`SELECT v.id,v.sku,v.parameters,v.revision variant_revision,v.archived variant_archived,i.name item_name,i.revision item_revision,i.archived item_archived,i.unit,i.precision,coalesce(m.product_type,'stock') product_type
 FROM inventory_variants v JOIN inventory_items i ON i.id=v.item_id LEFT JOIN catalog_item_details m ON m.item_id=i.id WHERE v.id=?`,id)
const linkSelect=`SELECT l.id,l.spec_revision_id,l.spec_sha256,l.position_index,l.position_sha256,l.raw_position_sha256,l.demand_id,l.variant_id,l.quantity_minor,l.size,l.source,l.actor,l.reason,l.created_at,
 d.uid demand_uid,d.job_id,d.job_number,d.sku,d.item_name,d.unit,d.precision
 FROM spec_material_demands l JOIN production_demands d ON d.id=l.demand_id`
function response(id,replayed){
 const link=get(linkSelect+' WHERE l.id=?',id)
 if(!link)conflict('Saved material demand link missing.','spec_demand_integrity')
 const d=get(`SELECT d.*,EXISTS(SELECT 1 FROM production_demand_events e WHERE e.demand_id=d.id AND e.action='cancelled') cancelled FROM production_demands d WHERE d.id=?`,link.demand_id)
 const demand={id:d.id,uid:d.uid,number:'PD-'+String(d.id).padStart(6,'0'),job_id:d.job_id,job_number:d.job_number,variant_id:d.variant_id,sku:d.sku,item_name:d.item_name,unit:d.unit,precision:d.precision,quantity_minor:d.quantity_minor,source:d.source,status:d.cancelled?'cancelled':d.job_id===null?'detached':'open',revision:d.cancelled?2:1,spec_material_source_open:materialDemandSourceOpen(d.id)}
 return {demand,link,effective_link:materialDemandLink(link.demand_id),replayed}
}
function proof(jobId,revisionId,ctx){
 manager(ctx);integer(jobId);integer(revisionId)
 const j=get('SELECT id,status,job_number,line_sizes FROM jobs WHERE id=?',jobId)
 if(!j)fail('Job not found.','spec_demand_not_found',404)
 if(j.status!=='active'||!j.job_number)conflict('Only active jobs can create a material demand.')
 let current
 try{current=currentRecordedSpecRevisionForExecution(jobId,{uploads:ctx.uploads})}catch(e){if(e.status)conflict('Current specification or attachment could not be verified.','spec_demand_incomplete');throw e}
 const r=current.revision
 if(!r||r.id!==revisionId||r.status!=='recorded'||r.hash!==current.source_hash)conflict('A current recorded and unchanged specification is required.')
 const s=r.snapshot
 if(s.schema_version!==2||s.position_source!=='job_lines'||s.warnings.length||s.attachments.some(a=>a.integrity!=='verified')||
 !Array.isArray(s.raw_position_fingerprints)||s.raw_position_fingerprints.length!==s.positions.length||!s.raw_position_fingerprints.every(digest))
  conflict('Review the exact structured order, source metadata and verified attachments before creating a material demand.','spec_demand_incomplete')
 const scope=get('SELECT id FROM spec_revision_scopes WHERE kind=\'job\' AND job_id=?',jobId)
 if(!scope)conflict('Specification scope is missing.','spec_demand_integrity')
 let raw;try{raw=JSON.parse(j.line_sizes)}catch{conflict('Structured order source is invalid.','spec_demand_incomplete')}
 if(!Array.isArray(raw)||raw.length!==s.positions.length)conflict('Structured order source is invalid.','spec_demand_incomplete')
 return {j,r,s,scope,raw}
}
function candidateRows(p){
 const prior=all(linkSelect+' WHERE l.scope_id=? LIMIT 101',p.scope.id)
 const count=raw=>p.s.raw_position_fingerprints.filter(x=>x===raw).length
 const priorUnresolved=prior.length>100||prior.some(l=>count(l.raw_position_sha256)!==1)
 return p.s.positions.map((position,position_index)=>{
  const raw_position_sha256=p.s.raw_position_fingerprints[position_index],position_sha256=hash(position),variant_id=position.catalog_variant_id??null
  const grid=Object.entries(position.sizes||{}).filter(([,n])=>n>0),size=grid.length===1?grid[0][0]:null,quantity_minor=grid.length===1?grid[0][1]:null
  const v=Number.isSafeInteger(variant_id)&&variant_id>0?variant(variant_id):null,linked=prior.find(l=>l.raw_position_sha256===raw_position_sha256)
  let reason_code=null,existing_demand_uid=null,manual_count=0
  if(count(raw_position_sha256)!==1)reason_code='spec_demand_duplicate_position'
  else if(linked){reason_code='spec_demand_already_linked';existing_demand_uid=linked.demand_uid}
  else if(priorUnresolved)reason_code='spec_demand_prior_version'
  else if(!Number.isSafeInteger(variant_id)||variant_id<1||!position.sku)reason_code='spec_demand_variant_missing'
  else if(['description','garment','style','color','garment_color','decoration','detail','sku'].some(k=>p.raw[position_index][k]!=null&&typeof p.raw[position_index][k]!=='string'))reason_code='spec_demand_variant_invalid'
  else if(!v||v.variant_archived||v.item_archived||v.unit!=='piece'||v.precision!==0||v.product_type!=='stock'||v.sku!==position.sku)reason_code='spec_demand_variant_invalid'
  else if(grid.length!==1||typeof size!=='string'||!size.trim()||!Number.isSafeInteger(quantity_minor)||quantity_minor<1||quantity_minor>1e12||quantity_minor!==position.qty)reason_code='spec_demand_quantity'
  else{
   // A manual demand of the same SKU is ambiguous even if quantity matches or it was
   // cancelled: it may already have warehousing/purchasing/production history.
   const manualWhere=` FROM production_demands d WHERE d.job_id=? AND d.variant_id=? AND d.kind='job'
    AND NOT EXISTS(SELECT 1 FROM spec_material_demands l WHERE l.demand_id=d.id)
    AND NOT EXISTS(SELECT 1 FROM quarantine_replacements l WHERE l.replacement_demand_id=d.id)`
   manual_count=get('SELECT count(*) n'+manualWhere,p.j.id,variant_id).n
   if(manual_count){reason_code='spec_demand_manual_conflict';if(manual_count===1)existing_demand_uid=get('SELECT d.uid'+manualWhere,p.j.id,variant_id).uid}
  }
  const eligible=!reason_code
  const row={position_index,raw_position_sha256,position_sha256,variant_id,sku:position.sku||null,item_name:v?.item_name??null,unit:v?.unit??null,precision:v?.precision??null,quantity_minor,size,eligible,reason_code,existing_demand_uid,manual_count}
  return {...row,review_sha256:eligible?hash({scope_id:p.scope.id,spec_revision_id:p.r.id,spec_sha256:p.r.hash,position_index,raw_position_sha256,position_sha256,variant:v,quantity_minor,size}):null}
 })
}
export function materialDemandCandidates(jobId,revisionId,ctx){
 const p=proof(jobId,revisionId,ctx)
 return {job_id:p.j.id,revision_id:p.r.id,spec_sha256:p.r.hash,number:p.r.number,positions:candidateRows(p)}
}
export function confirmMaterialDemand(jobId,revisionId,b,ctx){
 const a=actor(ctx);integer(jobId);integer(revisionId)
 if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).some(k=>!['request_id','spec_sha256','position_index','review_sha256','source','reason','verified'].includes(k)))fail('Unsupported material demand fields.')
 const key=requestId(b.request_id),position_index=integer(b.position_index,0,99),why=reason(b.reason),source=b.source
 if(!digest(b.spec_sha256)||!digest(b.review_sha256)||b.verified!==true||!['from_stock','manufactured','purchased'].includes(source))fail('Explicitly review the exact position and choose a supply source.')
 const fingerprint=hash({actor:a.id,jobId,revisionId,position_index,spec_sha256:b.spec_sha256,review_sha256:b.review_sha256,source,why})
 return tx(()=>{
  const prior=get('SELECT l.id,l.fingerprint,l.spec_revision_id,s.job_id FROM spec_material_demands l JOIN spec_revision_scopes s ON s.id=l.scope_id WHERE l.request_id=?',key)
  if(prior){if(prior.fingerprint!==fingerprint||prior.job_id!==jobId||prior.spec_revision_id!==revisionId)conflict('Request identifier was used for another material demand.','spec_demand_request_conflict');return response(prior.id,true)}
  const p=proof(jobId,revisionId,ctx),candidate=candidateRows(p)[position_index]
  if(p.r.hash!==b.spec_sha256||!candidate)conflict('Specification or selected position changed.')
  if(!candidate.eligible)conflict('Selected position requires manual review before creating a demand.',candidate.reason_code)
  if(candidate.review_sha256!==b.review_sha256)conflict('Reviewed position or catalog data changed.')
  // Ordinary demand creation with a new internal key and authoritative server-derived values.
  const created=createDemand('job',String(jobId),{request_id:'spec-material:'+randomUUID(),variant_id:candidate.variant_id,quantity_minor:candidate.quantity_minor,source,purpose:'Specification '+p.r.number+' / position '+(position_index+1)+': '+why.slice(0,420)},a).demand
  const id=Number(run(`INSERT INTO spec_material_demands(scope_id,spec_revision_id,spec_sha256,position_index,position_sha256,raw_position_sha256,demand_id,variant_id,quantity_minor,size,source,request_id,fingerprint,review_sha256,actor_id,actor,reason,created_at)
  VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,p.scope.id,p.r.id,p.r.hash,position_index,candidate.position_sha256,candidate.raw_position_sha256,created.id,candidate.variant_id,candidate.quantity_minor,candidate.size,source,key,fingerprint,candidate.review_sha256,a.id,a.name,why,now()).lastInsertRowid)
  return response(id,false)
 })
}

// Reviewed rebinding is an authorization event, not a new demand or allocation.
function rebindProof(p,linkId,ctx){
 const l=get(`SELECT l.*,d.uid,d.kind,d.job_id,d.original_job_id,d.sku,d.unit,d.precision,d.variant_id demand_variant_id,d.quantity_minor demand_qty,d.source demand_source,
 EXISTS(SELECT 1 FROM production_demand_events e WHERE e.demand_id=d.id AND e.action='cancelled') cancelled
 FROM spec_material_effective_links l JOIN production_demands d ON d.id=l.demand_id WHERE l.id=? AND l.scope_id=?`,linkId,p.scope.id)
 if(!l)fail('Material requirement not found.','spec_demand_not_found',404)
 if(!materialDemandReceiptValid(l))conflict('Previous material review failed integrity verification.','spec_demand_integrity')
 if(l.kind!=='job'||l.job_id!==p.j.id||l.original_job_id!==p.j.id||l.cancelled||l.variant_id!==l.demand_variant_id||l.quantity_minor!==l.demand_qty||l.source!==l.demand_source||l.unit!=='piece'||l.precision!==0)conflict('Original requirement is not open or no longer matches.','spec_demand_rebind_inactive')
 if(get('SELECT 1 FROM quarantine_replacements WHERE original_demand_id=? OR replacement_demand_id=? LIMIT 1',l.demand_id,l.demand_id))conflict('Replacement requirements need separate review.','spec_demand_rebind_replacements')
 const v=variant(l.variant_id)
 if(!v||v.variant_archived||v.item_archived||v.unit!=='piece'||v.precision!==0||v.product_type!=='stock'||v.sku!==l.sku)conflict('Catalog variant unavailable or ineligible.','spec_demand_variant_invalid')
 const d={id:l.demand_id,uid:l.uid,kind:l.kind,job_id:l.job_id,sku:l.sku,variant_id:l.variant_id,quantity_minor:l.quantity_minor,unit:l.unit,precision:l.precision,source:l.source}
 const {position,...continuity}=proveApprovedPositionContinuity(d,l,l.position_sha256,ctx)
 if(continuity.to.id!==p.r.id||continuity.to.hash!==p.r.hash||position.catalog_variant_id!==l.variant_id||position.sku!==l.sku||position.qty!==l.quantity_minor||position.sizes?.[l.size]!==l.quantity_minor||Object.values(position.sizes).filter(n=>n>0).length!==1)conflict('Exact approved SKU, size and quantity changed.','spec_demand_rebind_changed')
 const event=r=>get("SELECT id FROM spec_revision_events WHERE revision_id=? AND action='approve' ORDER BY id DESC LIMIT 1",r)
 const fromApproval=event(continuity.from.id),toApproval=event(continuity.to.id)
 if(!fromApproval||!toApproval)conflict('Required customer approvals missing.','spec_demand_rebind_inactive')
 const route=materialRouteRebindCandidate(d,continuity,ctx)
 const review={previous_event_id:l.event_id,link_id:l.id,demand_uid:l.uid,variant:v,quantity_minor:l.quantity_minor,size:l.size,source:l.source,sku:l.sku,
 ...continuity,from_approval_id:fromApproval.id,to_approval_id:toApproval.id,execution:route?{plan_uid:route.plan_uid,review_sha256:route.review_sha256}:null}
 return {l,d,review,review_sha256:hash(review)}
}
function rebindCandidates(p,ctx){
 const links=all('SELECT l.id,l.spec_revision_id,l.position_index,l.quantity_minor,l.size,l.source,d.uid,d.sku FROM spec_material_effective_links l JOIN production_demands d ON d.id=l.demand_id WHERE l.scope_id=? AND l.spec_revision_id<>? ORDER BY l.id LIMIT 101',p.scope.id,p.r.id)
 if(links.length>100)conflict('Too many linked requirements for review.','spec_demand_incomplete')
 return links.map(l=>{
  try{const c=rebindProof(p,l.id,ctx);const r=c.review;return {link_id:l.id,demand_uid:l.uid,eligible:true,from:r.from,to:r.to,sku:r.sku,size:r.size,quantity_minor:r.quantity_minor,source:r.source,execution:r.execution!==null,commercial_changed:r.commercial_changed,schedule_changed:r.schedule_changed,review_sha256:c.review_sha256}}
  catch(e){if(!e.status||e.status>=500)throw e;return {link_id:l.id,demand_uid:l.uid,sku:l.sku,size:l.size,quantity_minor:l.quantity_minor,source:l.source,eligible:false,reason_code:e.code||'spec_demand_stale'}}
 })
}
export function materialDemandRebindPreview(jobId,revisionId,ctx){
 const p=proof(jobId,revisionId,ctx)
 const history=all(`SELECT e.id,e.actor,e.reason,e.created_at,e.from_position_index,e.to_position_index,f.number from_number,t.number to_number,d.uid demand_uid,d.sku,l.quantity_minor,l.size,e.execution_rebinding_id IS NOT NULL execution
 FROM spec_material_rebindings e JOIN spec_material_demands l ON l.id=e.link_id JOIN production_demands d ON d.id=l.demand_id JOIN spec_revisions f ON f.id=e.from_spec_revision_id JOIN spec_revisions t ON t.id=e.to_spec_revision_id WHERE l.scope_id=? ORDER BY e.id DESC LIMIT 100`,p.scope.id)
 return {job_id:p.j.id,revision_id:p.r.id,spec_sha256:p.r.hash,read_only:true,requirements:rebindCandidates(p,ctx),history}
}
export function confirmMaterialDemandRebind(jobId,revisionId,b,ctx){
 const a=actor(ctx);integer(jobId);integer(revisionId)
 if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).some(k=>!['link_id','request_id','review_sha256','verified','reason'].includes(k)))fail('Unsupported material review fields.')
 const linkId=integer(b.link_id),key=requestId(b.request_id),why=reason(b.reason)
 if(!digest(b.review_sha256)||b.verified!==true)fail('Explicitly review the unchanged requirement and any linked route.')
 const requestHash=hash({actor:a.id,jobId,revisionId,linkId,review_sha256:b.review_sha256,why})
 return tx(()=>{
  const old=get('SELECT e.id,e.link_id,e.request_hash FROM spec_material_rebindings e JOIN spec_material_demands l ON l.id=e.link_id JOIN spec_revision_scopes s ON s.id=l.scope_id WHERE e.request_id=? AND s.job_id=?',key,jobId)
  if(old){if(old.link_id!==linkId||old.request_hash!==requestHash)conflict('Request identifier was used for another review.','spec_demand_request_conflict');return {...response(linkId,true),rebind_id:old.id}}
  if(get('SELECT 1 FROM spec_material_rebindings WHERE request_id=?',key))conflict('Request identifier was used for another review.','spec_demand_request_conflict')
  const p=proof(jobId,revisionId,ctx),c=rebindProof(p,linkId,ctx),r=c.review
  if(c.review_sha256!==b.review_sha256)conflict('Reviewed requirement or route changed.')
  const executionId=r.execution?commitMaterialRouteRebind(c.d,r,r.execution.review_sha256,why,key,ctx):null
  const id=Number(run(`INSERT INTO spec_material_rebindings(link_id,previous_event_id,from_spec_revision_id,from_spec_sha256,from_position_index,to_spec_revision_id,to_spec_sha256,to_position_index,from_approval_id,to_approval_id,execution_rebinding_id,review,review_sha256,actor_id,actor,reason,created_at,request_id,request_hash)
 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,linkId,r.previous_event_id,r.from.id,r.from.hash,r.from.index,r.to.id,r.to.hash,r.to.index,r.from_approval_id,r.to_approval_id,executionId,JSON.stringify(normal(r)),c.review_sha256,a.id,a.name,why,now(),key,requestHash).lastInsertRowid)
  if(materialDemandSourceOpen(c.d.id)!==true)conflict('Reviewed source could not be released.','spec_demand_rebind_inactive')
  return {...response(linkId,false),rebind_id:id}
 })
}
