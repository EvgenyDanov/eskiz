import {taskArtworkLocalDigest,taskArtworkFileIdentity} from './task-artwork-file-proof.mjs'
import { SIZES } from '../public/js/shared/pricing.js'
import { createHash } from 'node:crypto'
import { openSync, readSync, fstatSync, closeSync, lstatSync, constants } from 'node:fs'
import { join } from 'node:path'
import { all, get, run, tx, now, getSettings, getDb } from './db.mjs'

// Снимок ограничен, а не обрезан: нельзя считать неполную запись точной версией ТЗ.
const MAX_POSITIONS=100, MAX_FILES=50, MAX_TOTAL_BYTES=80*1024*1024, MAX_FILE_BYTES=40*1024*1024
const MAX_SNAPSHOT_BYTES=1024*1024, MAX_VERSIONS=200
const fail=(message,status=400,code='invalid_spec_revision')=>{throw Object.assign(Error(message),{status,code,expose:true})}
const conflict=(message,code='spec_revision_conflict')=>fail(message,409,code)
const validId=n=>Number.isSafeInteger(n)&&n>0
const own=(o,k)=>Object.hasOwn(o,k)
const isRecord=o=>o&&typeof o==='object'&&!Array.isArray(o)
const normalize=v=>Array.isArray(v)?v.map(normalize):isRecord(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,normalize(v[k])])):v
const canonical=v=>JSON.stringify(normalize(v))
const sha=v=>createHash('sha256').update(canonical(v)).digest('hex')
const toText=v=>v==null?null:typeof v==='string'?v:String(v)
const toNumber=v=>typeof v==='number'&&Number.isFinite(v)?v:null
const textFields=(row,fields)=>Object.fromEntries(fields.map(k=>[k,toText(row[k])]))
const rejectMalformed=()=>conflict('The current order contains malformed or oversized specification data. Correct the source before saving a version.','spec_source_invalid')
function parse(raw,fallback){if(raw==null||raw==='')return fallback;if(typeof raw!=='string'||raw.length>2_000_000)rejectMalformed();try{return JSON.parse(raw)}catch{rejectMalformed()}}
function grid(raw){
 if(!isRecord(raw)||Object.keys(raw).length>100)rejectMalformed()
 const entries=Object.entries(raw)
 for(const [k,v] of entries) if(k.length>40||['__proto__','constructor','prototype'].includes(k)||!Number.isSafeInteger(v)||v<0||v>1000000)rejectMalformed()
 return Object.fromEntries(entries.sort(([a],[b])=>a<b?-1:a>b?1:0))
}
function locationRows(item,financial=false){
 const p=item.decoration_pricing
 if(p==null)return null
 if(!isRecord(p)||!Array.isArray(p.locations)||p.locations.length>20)rejectMalformed()
 return {customer_supplied:Boolean(p.customer_supplied),locations:p.locations.map(l=>{
  if(!isRecord(l))rejectMalformed()
  const technical=textFields(l,['location','method'])
  return financial?{...technical,unit:toText(l.unit),price:toNumber(l.price),matrix:isRecord(l.matrix)?textFields(l.matrix,['name','row','col']):null}:technical
 }),...(financial?{garment_price:toNumber(p.garment_price),notes:toText(p.notes)}:{})}
}
function positions(raw,source){
 if(!Array.isArray(raw)||raw.length>MAX_POSITIONS)rejectMalformed()
 return raw.map(row=>{
  if(!isRecord(row))rejectMalformed()
  // Источник уже сохраняет позиции как массив без устойчивых идентификаторов. Не присваиваем ложные ID по индексу.
  const sizes=grid(row.sizes??{})
  const total=Object.values(sizes).reduce((a,b)=>a+b,0)
  return {...textFields(row,['description','garment','style','sku','color','garment_color','decoration']),...(source==='job_lines'&&Number.isSafeInteger(row.catalog_variant_id)&&row.catalog_variant_id>0?{catalog_variant_id:row.catalog_variant_id}:{}),detail:toText(row.detail),sizes,qty:total||toNumber(row.qty??row.quantity),decoration_locations:locationRows(row),source}
 })
}
function commercial(e,items){
 if(!e)return null
 return {estimate_id:e.id,estimate_number:e.estimate_number,commercial_revision:e.commercial_revision??0,subtotal:toNumber(e.subtotal),tax:toNumber(e.tax),total:toNumber(e.total),currency:getSettings().currency||null,terms_snapshot:toText(e.terms_snapshot),
  items:items.map(x=>({description:toText(x.description),qty:Object.values(grid(x.sizes??{})).reduce((a,b)=>a+b,0)||toNumber(x.qty??x.quantity),unit_price:toNumber(x.unit_price),taxable:x.taxable!==false,detail:toText(x.detail),decoration_pricing:locationRows(x,true)}))}
}
function scopeSource(kind,id,manager){
 if(!['job','estimate'].includes(kind)||!validId(id))fail('Invalid specification scope.')
 if(kind==='estimate'&&!manager)fail('This needs manager access.',403,'forbidden')
 const row=get(kind==='job'?'SELECT * FROM jobs WHERE id=?':'SELECT * FROM estimates WHERE id=?',id)
 if(!row)fail('Specification source not found.',404,'not_found')
 return row
}
const currentScope=(kind,id)=>get(kind==='job'?'SELECT * FROM spec_revision_scopes WHERE job_id=?':'SELECT * FROM spec_revision_scopes WHERE estimate_id=?',id)
const latest=scope=>scope?get('SELECT * FROM spec_revisions WHERE scope_id=? ORDER BY number DESC LIMIT 1',scope.id):null
const rowsFor=(kind,id)=>{
 const proofs=all(kind==='job'?'SELECT id,version,filename,original_name,mime,size,status,purpose,created_at FROM art_versions WHERE job_id=? ORDER BY version,id LIMIT ?':'SELECT id,version,filename,original_name,mime,size,status,purpose,created_at FROM art_versions WHERE estimate_id=? AND job_id IS NULL ORDER BY version,id LIMIT ?',id,MAX_FILES+1).map(r=>({...r,role:'proof'}))
 const assets=kind==='job'?all('SELECT id,role,filename,original_name,mime,size,sha256,created_at FROM art_assets WHERE job_id=? ORDER BY id LIMIT ?',id,MAX_FILES+1):[]
 if(proofs.length+assets.length>MAX_FILES)rejectMalformed()
 return [...proofs,...assets]
}
// Не загружаем файлы из внешних хранилищ и не раскрываем дисковые имена. Хеш локальных файлов ограничен по объёму.
function readLocalDigest(row,uploads,budget){
 const result={sha256:null,recorded_sha256:row.sha256??null,integrity:'unavailable'}
 if(!uploads||typeof row.filename!=='string'||!/^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/.test(row.filename)||row.filename.includes('..'))return result
 let fd
 try{
  const path=join(uploads,row.filename),before=lstatSync(path)
  if(!before.isFile()||before.isSymbolicLink())return result
  if(before.size>MAX_FILE_BYTES||before.size>budget.left)return {...result,integrity:'unverified'}
  fd=openSync(path,constants.O_RDONLY|(constants.O_NOFOLLOW||0)|(constants.O_NONBLOCK||0))
  const begin=fstatSync(fd)
  if(!begin.isFile()||begin.dev!==before.dev||begin.ino!==before.ino||begin.size!==before.size)return result
  budget.left-=begin.size
  const h=createHash('sha256'),buf=Buffer.allocUnsafe(128*1024);let read=0
  while(read<begin.size){const n=readSync(fd,buf,0,Math.min(buf.length,begin.size-read),null);if(!n)return {...result,integrity:'mismatch'};h.update(buf.subarray(0,n));read+=n}
  const end=fstatSync(fd)
  if(end.size!==begin.size||end.mtimeMs!==begin.mtimeMs||end.ctimeMs!==begin.ctimeMs)return {...result,integrity:'mismatch'}
  const digest=h.digest('hex')
  if((row.size!=null&&row.size!==begin.size)||(row.sha256&&row.sha256!==digest))return {...result,sha256:digest,integrity:'mismatch'}
  return {...result,sha256:digest,integrity:'verified'}
 }catch{return result}finally{if(fd!==undefined)closeSync(fd)}
}
// The only caller supplying workRead is the authorized personal task GET.
// Manual reads, releases, downloads and all mutations still hash file bytes.
// Cache successful digests, not attachment bytes or personalized projections.
const WORK_DIGEST_CACHE_LIMIT=1024,WORK_DIGEST_TTL_MS=45*60*1000,workDigestCaches=new WeakMap()
function workDigestCacheForTenant(){
 const db=getDb();let cache=workDigestCaches.get(db)
 if(!cache){cache=new Map();workDigestCaches.set(db,cache)}
 return cache
}
const workDigestUnavailable=row=>({sha256:null,recorded_sha256:row.sha256??null,integrity:'unverified'})
const workDigestKey=(row,identity)=>sha([identity.identity_sha256,row.sha256??null,row.size??null])
function rememberWorkDigest(cache,key,entry){
 cache.delete(key)
 if(cache.size>=WORK_DIGEST_CACHE_LIMIT)cache.delete(cache.keys().next().value)
 cache.set(key,entry)
}
function localDigest(row,uploads,budget,workRead=null){
 if(!workRead)return readLocalDigest(row,uploads,budget)
 const manual=()=>{workRead.autoRefresh=false;if(workRead.background)workRead.manualRequired=true}
 if(workRead.background&&workRead.manualRequired)return workDigestUnavailable(row)
 const identity=taskArtworkFileIdentity(row,uploads)
 if(!identity||row.size!==identity.size){manual();return workRead.background?workDigestUnavailable(row):readLocalDigest(row,uploads,budget)}
 if(identity.size>budget.left){manual();return workDigestUnavailable(row)}
 const key=workDigestKey(row,identity),cache=workDigestCacheForTenant()
 if(workRead.background){
  const cached=cache.get(key),checkedAt=Date.now()
  if(cached&&checkedAt>=cached.verifiedAt&&checkedAt-cached.verifiedAt<WORK_DIGEST_TTL_MS){
   budget.left-=identity.size
   rememberWorkDigest(cache,key,cached) // LRU touch, not a fresh byte verification.
   return {...cached.result}
  }
  cache.delete(key)
  // Cold/expired large files require manual verification; never stream an
  // unbounded page of artwork in the background.
  if(identity.size>workRead.hashBudget){manual();return workDigestUnavailable(row)}
 }
 // Seed a digest only from the same protected, verified descriptor which read
 // its bytes. The preliminary metadata identity is for cache lookup, never
 // proof that a separately opened file was the same one.
 const available=Math.min(budget.left,workRead.background?workRead.hashBudget:budget.left)
 const proofBudget={left:available},proof={captureId:null,entries:[]}
 const result=taskArtworkLocalDigest(row,uploads,proofBudget,proof),spent=available-proofBudget.left
 budget.left-=spent
 if(workRead.background)workRead.hashBudget-=spent
 const entry=proof.entries[0]
 if(result.integrity==='verified'&&proof.entries.length===1&&entry.id===row.id&&entry.role===row.role&&entry.size===row.size){
  rememberWorkDigest(cache,workDigestKey(row,entry),{result:{...result},verifiedAt:Date.now()})
  return result
 }
 manual()
 // A manual read on a file whose metadata proof couldn't even open/measure it
 // retains the old full-byte check, but no polling cache is seeded from it.
 if(!workRead.background&&spent===0)return readLocalDigest(row,uploads,budget)
 return result
}
// V2 fingerprints preserve the complete parsed row without exposing omitted fields.
function rawPositionFingerprints(rows){
 let remaining=50000
 function bounded(v,depth=0){
  if(--remaining<0||depth>24)rejectMalformed()
  if(v===null||typeof v==='string'||typeof v==='boolean')return
  if(typeof v==='number'){if(!Number.isFinite(v))rejectMalformed();return}
  if(Array.isArray(v)){for(const x of v)bounded(x,depth+1);return}
  if(!isRecord(v))rejectMalformed()
  for(const [k,x] of Object.entries(v)){
   if(['__proto__','constructor','prototype'].includes(k))rejectMalformed()
   bounded(x,depth+1)
  }
 }
 for(const row of rows)bounded(row)
 return rows.map(sha)
}
function sourceSnapshot(kind,id,row,uploads,schemaVersion=2,physicalProof=null,workRead=null){
 const warnings=[]
 const budget={left:MAX_TOTAL_BYTES}
 const attachments=rowsFor(kind,id).map(r=>{
  const d=physicalProof?taskArtworkLocalDigest(r,uploads,budget,physicalProof):localDigest(r,uploads,budget,workRead)
  if(d.integrity!=='verified')warnings.push('attachment_'+d.integrity)
  return {id:r.id,role:r.role,version:r.version??null,original_name:r.original_name,mime:r.mime,size:r.size,created_at:r.created_at,status:r.status??null,purpose:r.purpose??null,...d}
 })
 if(attachments.some(a=>a.integrity==='mismatch'))conflict('A stored attachment changed since upload. Restore it or upload a new file before capturing a specification.','spec_attachment_changed')
 let e=kind==='estimate'?row:(row.estimate_id?get('SELECT * FROM estimates WHERE id=? AND contact_id=?',row.estimate_id,row.contact_id):null)
 if(kind==='job'&&row.estimate_id&&!e)warnings.push('estimate_association_missing')
 const est=e?parse(e.items,[]):[]
 if(!Array.isArray(est)||est.length>MAX_POSITIONS||est.some(x=>!isRecord(x)))rejectMalformed()
 let fields,lines,position_source,rawLines=null
 if(kind==='estimate'){
  fields={title:row.estimate_number,notes:toText(row.notes),rush_days:toNumber(row.rush_days)}
  position_source='estimate';lines=positions(est,position_source)
 }else{
  fields={...textFields(row,['title','decoration','garment','quantities','due_date','notes']),rush:Boolean(row.rush),sizes:grid(parse(row.sizes,{}))}
  const stored=parse(row.line_sizes,[])
  if(!Array.isArray(stored))rejectMalformed()
  if(stored.length){position_source='job_lines';lines=positions(stored,position_source);rawLines=stored}
  else if(Object.keys(fields.sizes).length||row.garment||row.quantities){position_source='job_legacy';lines=positions([{description:row.garment,garment:row.garment,sizes:fields.sizes}],position_source);if(!Object.keys(fields.sizes).length)warnings.push('legacy_quantity_unstructured')}
  else if(e){position_source='estimate_reference';lines=positions(est,position_source);warnings.push('estimate_items_not_production_plan')}
  else {position_source='job_legacy';lines=[];warnings.push('items_unavailable')}
 }
 const snapshot={schema_version:schemaVersion,scope:{kind,id},position_identity:'ambiguous',position_source,fields,positions:lines,attachments,commercial:commercial(e,est),warnings:[...new Set(warnings)].sort(),...(schemaVersion===2?{raw_position_fingerprints:rawLines?rawPositionFingerprints(rawLines):null}:{})}
 if(Buffer.byteLength(canonical(snapshot))>MAX_SNAPSHOT_BYTES)rejectMalformed()
 return snapshot
}
const readSnapshot=row=>{
 const value=JSON.parse(row.snapshot)
 if(sha(value)!==row.hash)conflict('A saved specification failed its integrity check.','spec_history_integrity')
 return value
}
function projection(s,manager){
 if(manager)return s
 // Проекция ДО вычисления сравнения. Ни скрытые цены, ни заметки, ни данные подтверждения не доступны рабочему.
 const {notes,...fields}=s.fields
 const {raw_position_fingerprints,...safe}=s
 return {...safe,fields,positions:s.positions.map(({detail,...p})=>p),commercial:undefined}
}
const eventStatus=action=>action==='approve'?'recorded':action==='reject'?'rejected':action==='submit'?'submitted':'draft'
const statusFor=row=>eventStatus(get('SELECT action FROM spec_revision_events WHERE revision_id=? ORDER BY id DESC LIMIT 1',row.id)?.action)
const summary=(row,manager)=>({id:row.id,number:row.number,parent_id:row.parent_id,hash:manager?row.hash:null,status:eventStatus(own(row,'last_action')?row.last_action:get('SELECT action FROM spec_revision_events WHERE revision_id=? ORDER BY id DESC LIMIT 1',row.id)?.action),created_at:row.created_at,created_by:row.created_by,note:manager?row.note:''})
export function specificationDiff(before,after){
 const changes=[]
 const add=(path,a,b)=>{if(canonical(a)!==canonical(b))changes.push({path,before:a??null,after:b??null})}
 for(const key of [...new Set([...Object.keys(before?.fields||{}),...Object.keys(after.fields||{})])].sort())add('/fields/'+key,before?.fields?.[key],after.fields[key])
 add('/positions',before?.positions,after.positions);add('/position_source',before?.position_source,after.position_source)
 add('/attachments',before?.attachments,after.attachments)
 if(own(after,'raw_position_fingerprints'))add('/raw_position_fingerprints',before?.raw_position_fingerprints,after.raw_position_fingerprints)
 if(own(after,'commercial')&&after.commercial!==undefined)add('/commercial',before?.commercial,after.commercial)
 return {whole_order:true,changes}
}
function detail(scope,row,manager){
 const after=projection(readSnapshot(row),manager)
 const parent=row.parent_id?get('SELECT * FROM spec_revisions WHERE scope_id=? AND id=?',scope.id,row.parent_id):null
 if(row.parent_id&&!parent)conflict('Specification version has an invalid parent.','spec_history_integrity')
 const before=parent?projection(readSnapshot(parent),manager):null
 const events=all('SELECT action,actor,at,source,client_name,client_at,evidence FROM spec_revision_events WHERE scope_id=? AND revision_id=? ORDER BY id',scope.id,row.id).map(e=>manager?e:{action:e.action,actor:e.actor,at:e.at})
 return {revision:{...summary(row,manager),snapshot:after},diff:specificationDiff(before,after),events}
}
export function listSpecRevisions(kind,id,{manager=false,uploads}={}){
 const row=scopeSource(kind,id,manager),scope=currentScope(kind,id)
 const raw=scope?all('SELECT r.id,r.number,r.parent_id,r.hash,r.created_at,r.created_by,r.note, (SELECT action FROM spec_revision_events WHERE revision_id=r.id ORDER BY id DESC LIMIT 1) last_action FROM spec_revisions r WHERE scope_id=? ORDER BY number DESC LIMIT ?',scope.id,MAX_VERSIONS+1):[]
 let source_hash=null,warnings=[]
 if(manager){try{const current=sourceSnapshot(kind,id,row,uploads);source_hash=sha(current);warnings=current.warnings}catch(e){if(!e.status)throw e;warnings=[e.code||'spec_capture_unavailable']}}
 if(raw.length>MAX_VERSIONS)warnings.push('history_truncated')
 return {scope:{kind,id},capabilities:{write:manager,financial:manager},latest_id:raw[0]?.id??null,source_hash,revisions:raw.slice(0,MAX_VERSIONS).map(r=>summary(r,manager)),warnings}
}
export function getSpecRevision(kind,id,revisionId,{manager=false}={}){
 scopeSource(kind,id,manager)
 if(!validId(revisionId))fail('Invalid specification version.')
 const scope=currentScope(kind,id),row=scope&&get('SELECT * FROM spec_revisions WHERE scope_id=? AND id=?',scope.id,revisionId)
 if(!row)fail('Specification version not found.',404,'not_found')
 return detail(scope,row,manager)
}
// Internal execution read: verify the current source using the exact saved snapshot format.
 // A deployment introducing v2 cannot make an unchanged, previously approved v1 route stale.
export function currentRecordedSpecRevisionForExecution(jobId,{uploads,physicalProof=null,workRead=null}={}){
 const row=scopeSource('job',jobId,true),scope=currentScope('job',jobId),r=latest(scope)
 if(!r)return {revision:null,source_hash:null}
 const revision={...summary(r,true),snapshot:readSnapshot(r)}
 if(![1,2].includes(revision.snapshot.schema_version))conflict('Unsupported saved specification format.','spec_history_integrity')
 const current=revision.status==='recorded'?sourceSnapshot('job',jobId,row,uploads,revision.snapshot.schema_version,physicalProof,workRead):null
 return {revision,source_hash:current?sha(current):null}
}
// Dashboard follow-ups: only the latest submitted job version is a candidate. Compare the
// current saved order and attachment metadata without opening local files. File-byte integrity
// is still checked in the specification detail/release flows; this read model must remain bounded.
export function listJobSpecFollowups({manager=false,limit=50}={}){
 if(!manager)return {waiting:[],review:[],has_more:false}
 const bound=Number.isSafeInteger(limit)&&limit>0&&limit<=50?limit:50
 const rows=all(`SELECT j.id job_id,j.job_number,j.title job_title,j.due_date,c.name contact_name,
  r.id revision_id,r.number revision_number,r.hash,ev.at submitted_at,
  (SELECT count(*) FROM spec_revision_events e WHERE e.revision_id=r.id) event_count
  FROM spec_revision_scopes sc JOIN jobs j ON j.id=sc.job_id
  JOIN spec_revisions r ON r.id=(SELECT id FROM spec_revisions WHERE scope_id=sc.id ORDER BY number DESC LIMIT 1)
  JOIN spec_revision_events ev ON ev.id=(SELECT id FROM spec_revision_events WHERE revision_id=r.id ORDER BY id DESC LIMIT 1)
  LEFT JOIN contacts c ON c.id=j.contact_id
  WHERE sc.kind='job' AND j.status='active' AND j.stage!='complete' AND ev.scope_id=sc.id AND ev.action='submit'
  ORDER BY ev.at,j.id LIMIT ?`,bound+1)
 const waiting=[],review=[]
 const metadata=s=>({...s,attachments:s.attachments.map(({sha256,integrity,...a})=>a),warnings:s.warnings.filter(w=>!String(w).startsWith('attachment_'))})
 for(const {event_count,hash,...candidate} of rows.slice(0,bound)){
  let state='review'
  try{
   const stored=get('SELECT * FROM spec_revisions WHERE id=? AND length(CAST(snapshot AS BLOB))<=?',candidate.revision_id,MAX_SNAPSHOT_BYTES)
   if(!stored||event_count!==1||!validId(candidate.revision_number)||!safeDateTime(candidate.submitted_at))conflict('Invalid specification history.','spec_history_integrity')
   const saved=readSnapshot(stored)
   if(hash!==stored.hash||![1,2].includes(saved.schema_version)||saved.scope?.kind!=='job'||saved.scope.id!==candidate.job_id||
      !Array.isArray(saved.attachments)||!Array.isArray(saved.warnings))conflict('Invalid specification history.','spec_history_integrity')
   const current=sourceSnapshot('job',candidate.job_id,scopeSource('job',candidate.job_id,true),undefined,saved.schema_version)
   state=sha(metadata(saved))===sha(metadata(current))?'waiting':'changed'
  }catch(e){if(!e.status&&!(e instanceof SyntaxError)&&!(e instanceof TypeError)&&!(e instanceof RangeError))throw e}
  if(state==='waiting')waiting.push(candidate)
  else review.push({...candidate,reason:state})
 }
 return {waiting,review,has_more:rows.length>bound}
}

const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
const digest=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value)
function only(body,keys){if(!isRecord(body)||Object.keys(body).some(k=>!keys.includes(k)))fail('Unknown specification request field.')}
function inputText(value,max,required=false){if(value===undefined&&!required)return '';if(typeof value!=='string'||value.length>max||required&&!value.trim()||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value))fail('Provide valid specification notes or approval evidence.');return value.trim()}
const who=actor=>({id:validId(actor?.id)?actor.id:null,name:typeof actor?.name==='string'&&actor.name.trim()?actor.name.trim().slice(0,200):'Shop operator'})
function replay(row,signature,actor){if(row.request_hash!==signature||row.actor_id!==actor.id)conflict('This request identifier was already used for a different operation.','spec_request_conflict')}
export function createSpecRevision(kind,id,body,{manager=false,actor,uploads}={}){
 if(!manager)fail('This needs manager access.',403,'forbidden')
 only(body,['base_id','source_hash','request_id','note'])
 if(!(body.base_id===null||validId(body.base_id))||!digest(body.source_hash)||!uuid(body.request_id))fail('Provide the current base, source fingerprint and request identifier.')
 const note=inputText(body.note,4000),by=who(actor),signature=sha({base_id:body.base_id,source_hash:body.source_hash,note})
 return tx(()=>{
  const source=scopeSource(kind,id,true);let scope=currentScope(kind,id)
  if(scope){const old=get('SELECT * FROM spec_revisions WHERE scope_id=? AND request_id=?',scope.id,body.request_id);if(old){replay(old,signature,by);return detail(scope,old,true)}}
  const previous=latest(scope)
  if((previous?.id??null)!==body.base_id)conflict('A newer specification version exists. Reload the history before saving.')
  const snapshot=sourceSnapshot(kind,id,source,uploads),hash=sha(snapshot)
  if(hash!==body.source_hash)conflict('The order changed since preview. Reload it before capturing a version.','spec_source_changed')
  if(!scope){const out=run('INSERT INTO spec_revision_scopes(kind,job_id,estimate_id) VALUES(?,?,?)',kind,kind==='job'?id:null,kind==='estimate'?id:null);scope=get('SELECT * FROM spec_revision_scopes WHERE id=?',Number(out.lastInsertRowid))}
  const out=run('INSERT INTO spec_revisions(scope_id,number,parent_id,hash,snapshot,created_at,actor_id,created_by,note,request_id,request_hash) VALUES(?,?,?,?,?,?,?,?,?,?,?)',scope.id,(previous?.number||0)+1,previous?.id??null,hash,canonical(snapshot),now(),by.id,by.name,note,body.request_id,signature)
  return detail(scope,get('SELECT * FROM spec_revisions WHERE id=?',Number(out.lastInsertRowid)),true)
 })
}
const sources=new Set(['email','messenger','phone','document','in_person','other'])
export function recordSpecRevisionEvent(kind,id,revisionId,body,{manager=false,actor}={}){
 if(!manager)fail('This needs manager access.',403,'forbidden')
 only(body,['action','expected_status','hash','request_id','source','client_name','client_at','evidence'])
 if(!validId(revisionId)||!['submit','approve','reject'].includes(body.action)||!['draft','submitted'].includes(body.expected_status)||!digest(body.hash)||!uuid(body.request_id))fail('Provide the reviewed version, status and request identifier.')
 let source=null,client_name=null,client_at=null,evidence=null
 if(body.action==='submit'){
  if(['source','client_name','client_at','evidence'].some(k=>own(body,k)))fail('Marking for review does not record a customer decision.')
 }else{
  if(!sources.has(body.source))fail('Select the source of the manual customer decision.')
  source=body.source;client_name=inputText(body.client_name,200,true);evidence=inputText(body.evidence,4000,true)
  if(typeof body.client_at!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(body.client_at)||!Number.isFinite(Date.parse(body.client_at))||Date.parse(body.client_at)>Date.now()+60_000)fail('Enter a valid past customer decision timestamp in UTC.')
  client_at=new Date(body.client_at).toISOString()
  if(client_at.slice(0,19)!==body.client_at.slice(0,19))fail('Enter a valid calendar date for the customer decision.')
 }
 const by=who(actor),signature=sha({revisionId,action:body.action,expected_status:body.expected_status,hash:body.hash,source,client_name,client_at,evidence})
 return tx(()=>{
  scopeSource(kind,id,true);const scope=currentScope(kind,id),row=scope&&get('SELECT * FROM spec_revisions WHERE scope_id=? AND id=?',scope.id,revisionId)
  if(!row)fail('Specification version not found.',404,'not_found')
  const old=get('SELECT * FROM spec_revision_events WHERE scope_id=? AND request_id=?',scope.id,body.request_id)
  if(old){replay(old,signature,by);return detail(scope,row,true)}
  readSnapshot(row)
  if(latest(scope)?.id!==row.id||row.hash!==body.hash||statusFor(row)!==body.expected_status)conflict('This version or its review state changed. Reload the history before recording your decision.')
  if(body.action==='submit'?body.expected_status!=='draft':body.expected_status!=='submitted')conflict('This review action is not available in the current state.')
  run('INSERT INTO spec_revision_events(scope_id,revision_id,action,actor_id,actor,at,source,client_name,client_at,evidence,request_id,request_hash) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',scope.id,row.id,body.action,by.id,by.name,now(),source,client_name,client_at,evidence,body.request_id,signature)
  return detail(scope,row,true)
 })
}

// A generated demand stays bound to its exact recorded approved source. For stock operations
// we can verify current canonical order/attachment metadata without reading file bytes. Actual
// file integrity is verified at demand generation and at reviewed execution release.
export function specMaterialSourceCurrent(jobId,revisionId,expectedHash){
 try{
  const row=scopeSource('job',jobId,true),scope=currentScope('job',jobId),r=latest(scope)
  if(!r||r.id!==revisionId||r.hash!==expectedHash||statusFor(r)!=='recorded'||row.status!=='active')return false
  const saved=readSnapshot(r)
  if(saved.schema_version!==2||saved.position_source!=='job_lines'||saved.warnings.length||saved.attachments.some(a=>a.integrity!=='verified'))return false
  const metadata=s=>({...s,attachments:s.attachments.map(({sha256,integrity,...a})=>a),warnings:s.warnings.filter(w=>w!=='attachment_unavailable')})
  const current=sourceSnapshot('job',jobId,row,undefined,2)
  return sha(metadata(current))===sha(metadata(saved))
 }catch(e){if(e.status)return false;throw e}
}

// Scoped custom sales reader. The caller has already checked both exact order
// predicates under the control and tenant transaction. Do not reuse the broad
// legacy projection: it still includes file metadata, names and arbitrary text.
const restrictedSpecFail=(code,status=400)=>{throw Object.assign(Error(code),{code,status})}
const safeDateTime=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z?$/.test(v)&&Number.isFinite(Date.parse(v))?v:null
const scopedIntegrity=()=>restrictedSpecFail('custom_spec_history_integrity',409)
function scopedSummary(row,scope){
 if(!validId(row.number)||row.scope_id!==scope.id||!safeDateTime(row.created_at))scopedIntegrity()
 const parent=row.parent_id?get('SELECT number FROM spec_revisions WHERE scope_id=? AND id=?',scope.id,row.parent_id):null
 if(row.number===1?row.parent_id!==null:parent?.number!==row.number-1)scopedIntegrity()
 const events=all('SELECT action,at FROM spec_revision_events WHERE scope_id=? AND revision_id=? ORDER BY id LIMIT 3',scope.id,row.id)
 if(events.length>2||events.some((e,i)=>!safeDateTime(e.at)||!(i===0?e.action==='submit':['approve','reject'].includes(e.action))))scopedIntegrity()
 return {number:row.number,parent_number:parent?.number??null,status:eventStatus(events.at(-1)?.action),created_at:row.created_at,events}
}
export function listScopedSpecHistory(jobId,page){
 const scope=currentScope('job',jobId)
 if(!scope)return {rows:[],total:0,page,pages:1,latest_number:null,last_recorded_number:null}
 const count=get('SELECT count(*) n,max(number) latest FROM spec_revisions WHERE scope_id=?',scope.id)
 const rows=all('SELECT id,scope_id,number,parent_id,created_at FROM spec_revisions WHERE scope_id=? ORDER BY number DESC LIMIT 25 OFFSET ?',scope.id,(page-1)*25)
 // Historical last recorded, never a certification that the live order or files match.
 const recorded=get(`SELECT r.id,r.scope_id,r.number,r.parent_id,r.created_at FROM spec_revisions r WHERE r.scope_id=?
 AND EXISTS(SELECT 1 FROM spec_revision_events e WHERE e.scope_id=r.scope_id AND e.revision_id=r.id AND e.action='approve')
 ORDER BY r.number DESC LIMIT 1`,scope.id)
 if(recorded&&scopedSummary(recorded,scope).status!=='recorded')scopedIntegrity()
 return {rows:rows.map(r=>scopedSummary(r,scope)),total:count.n,page,pages:Math.max(1,Math.ceil(count.n/25)),latest_number:count.latest,last_recorded_number:recorded?.number??null}
}
function restrictedPositions(row,jobId){
 // Reject invalid hashes, unknown schema versions and a snapshot copied from a
 // different source. Read stored bytes only; no file reads or live regeneration.
 let s
 try{s=readSnapshot(row)}catch{scopedIntegrity()}
 return restrictedPositionProjection(s,jobId)
}
function restrictedPositionProjection(s,jobId){
 if(![1,2].includes(s?.schema_version)||s.scope?.kind!=='job'||s.scope.id!==jobId||!Array.isArray(s.positions)||s.positions.length>MAX_POSITIONS||
 !['job_lines','job_legacy','estimate_reference'].includes(s.position_source))scopedIntegrity()
 const positions=s.positions.map((p,index)=>{
  if(!isRecord(p)||p.source!==s.position_source||!isRecord(p.sizes))scopedIntegrity()
  let sizes
  try{sizes=grid(p.sizes)}catch{scopedIntegrity()}
  // Unknown free-text size labels and arbitrary SKU strings can contain private
  // notes. Only standard sizes and exact immutable catalog identity are shown.
  const visible=Object.fromEntries(Object.entries(sizes).filter(([k])=>SIZES.includes(k)))
  const total=Object.values(sizes).reduce((a,b)=>a+b,0)
  const quantity=typeof p.qty==='number'&&Number.isFinite(p.qty)&&p.qty>=0&&p.qty<=100000000?p.qty:null
  if(total&&quantity!==total)scopedIntegrity()
  const variant=validId(p.catalog_variant_id)?get('SELECT sku FROM inventory_variants WHERE id=?',p.catalog_variant_id):null
  const sku=variant&&variant.sku===p.sku&&typeof p.sku==='string'&&p.sku.length<=160&&!/[\u0000-\u001f\u007f]/.test(p.sku)?p.sku:null
  return {position:index+1,sku,quantity,sizes:visible,identity_verified:sku!==null,size_grid_incomplete:Object.keys(visible).length!==Object.keys(sizes).length}
 })
 return {position_source:s.position_source,positions,position_identity:'ambiguous'}
}
export function readScopedSpecHistory(jobId,number){
 const scope=currentScope('job',jobId)
 const row=scope&&get('SELECT * FROM spec_revisions WHERE scope_id=? AND number=?',scope.id,number)
 if(!row)restrictedSpecFail('custom_spec_missing',404)
 const revision=scopedSummary(row,scope),snapshot=restrictedPositions(row,jobId)
 const parent=row.parent_id?get('SELECT * FROM spec_revisions WHERE scope_id=? AND id=?',scope.id,row.parent_id):null
 const before=parent?restrictedPositions(parent,jobId):null
 return {revision:{...revision,...snapshot},comparison:{parent_number:revision.parent_number,whole_order:true,visible_only:true,changes:visiblePositionChanges(before,snapshot)}}
}
function visiblePositionChanges(before,snapshot){
 // Only projected facts may participate in comparisons. A hidden-only change is
 // not represented as a visible diff, and equal projections do not prove equality.
 const changes=[]
 if(before&&JSON.stringify(before.positions)!==JSON.stringify(snapshot.positions))changes.push({field:'positions',before:before.positions,after:snapshot.positions})
 if(before&&before.position_source!==snapshot.position_source)changes.push({field:'position_source',before:before.position_source,after:snapshot.position_source})
 return changes
}
// This is an explicitly incomplete live position review, not a canonical
// source snapshot. It deliberately never queries estimates, attachment records
// or file contents and cannot yield a capture hash or write permission.
export function previewScopedSpecPositions(jobId){
 const source=get('SELECT line_sizes FROM jobs WHERE id=?',jobId)
 if(!source)restrictedSpecFail('custom_spec_missing',404)
 const scope=currentScope('job',jobId),row=latest(scope)
 const baseline=row?{...scopedSummary(row,scope),...restrictedPositions(row,jobId)}:null
 let current=null,current_reason=null
 try{
  const raw=parse(source.line_sizes,[])
  if(!Array.isArray(raw))scopedIntegrity()
  if(raw.length){
   // Share the canonical position normalizer, not its commercial/file capture.
   current=restrictedPositionProjection({schema_version:2,scope:{kind:'job',id:jobId},position_source:'job_lines',positions:positions(raw,'job_lines')},jobId)
  }else current_reason='custom_spec_preview_requires_structured'
 }catch(e){if(!e.status)throw e;current_reason='custom_spec_preview_invalid'}
 return {current,current_reason,baseline,comparison:current&&baseline?{baseline_number:baseline.number,whole_order:true,visible_only:true,changes:visiblePositionChanges(baseline,current)}:null,
  projection_complete:false,approval_verified:false,can_capture:false,capture_reason:'custom_spec_capture_requires_full_review'}
}
