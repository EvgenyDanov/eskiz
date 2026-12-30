import {createHash,randomUUID} from 'node:crypto'
import {all,get,run,tx,now} from './db.mjs'
import {createDemand} from './production-demand.mjs'
import {currentRecordedSpecRevisionForExecution} from './spec-revisions.mjs'
import {materialDemandSourceOpen} from './spec-material-source.mjs'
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
 return {demand,link,replayed}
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
