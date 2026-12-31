import {createHash,randomUUID} from 'node:crypto'
import {getDb,tx,SIZE_KEY} from './db.mjs'
import {createJobRecord} from './job-create.mjs'
import {previewConstructorManifest} from './constructor-manifest-preview.mjs'

const MAX_REQUESTS=200,MAX_STORAGE=64*1024*1024,MAX_PREVIEW=256*1024,PAGE_SIZE=30
export const CONSTRUCTOR_INTAKE_LIMITS=Object.freeze({requests:MAX_REQUESTS,storage_bytes:MAX_STORAGE,preview_bytes:MAX_PREVIEW,page_size:PAGE_SIZE})
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SHA=/^[a-f0-9]{64}$/
const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
const object=x=>!!x&&typeof x==='object'&&!Array.isArray(x)
const posint=n=>Number.isSafeInteger(n)&&n>0
const db=()=>getDb()
const row=(sql,...args)=>db().prepare(sql).get(...args)
const rows=(sql,...args)=>db().prepare(sql).all(...args)
const run=(sql,...args)=>db().prepare(sql).run(...args)
const at=()=>new Date().toISOString()
export class ConstructorIntakeError extends Error {
  constructor(code,status=400,details=null){super(code);this.code=code;this.status=status;this.details=details}
}
const fail=(code,status,details)=>{throw new ConstructorIntakeError(code,status,details)}
const person=actor=>{
  if(!posint(actor?.id))fail('constructor_manifest_auth_required',403)
  return {id:actor.id,name:typeof actor.name==='string'&&actor.name.trim()?actor.name.trim().slice(0,200):'Shop operator'}
}
const current=(id)=>row('SELECT revision,action,at FROM constructor_intake_events WHERE request_id=? ORDER BY revision DESC LIMIT 1',id)
const normalized=action=>action==='saved'?'pending':action
const orderLink=id=>row('SELECT * FROM constructor_intake_order_links WHERE intake_id=?',id)
const linkSummary=link=>link?{job_id:link.job_id,job_number:link.job_number,available:link.job_id!==null,created_at:link.created_at,actor:link.actor}:null
const summary=(r,e,link=null)=>({
  uid:r.uid,source_label:r.source_label,source_order_id:r.source_order_id,source_draft_id:r.source_draft_id,source_sha256:r.source_sha256,
  source_size:r.source_size,source_authenticity_verified:false,positions:r.positions,quantity:r.quantity,unpriced_positions:r.unpriced_positions,
  state:link?'linked':normalized(e.action),revision:link?e.revision+1:e.revision,last_event_at:link?link.created_at:e.at,created_at:r.created_at,created_by:r.created_by,
  eskiz_order_id:link?.job_id??null,linked_order:linkSummary(link)
})
function detailRow(r){
  const events=rows('SELECT revision,action,actor,at,note FROM constructor_intake_events WHERE request_id=? ORDER BY revision',r.id)
  if(!events.length||events[0].revision!==1||events[0].action!=='saved'||events.length>3)
    fail('constructor_intake_integrity',409)
  const raw=Buffer.from(r.source_bytes)
  if(raw.length!==r.source_size||hash(raw)!==r.source_sha256||Buffer.byteLength(r.preview_json)!==r.preview_size||hash(r.preview_json)!==r.preview_sha256)
    fail('constructor_intake_integrity',409)
  let p
  try{p=JSON.parse(r.preview_json)}catch{fail('constructor_intake_integrity',409)}
  if(p?.read_only!==true||p?.can_import!==false||p?.summary?.eskiz_price!==null||p?.source?.authenticity_verified!==false||
    p.source.instance_label!==r.source_label||p.source.order_id!==r.source_order_id||p.source.draft_id!==r.source_draft_id||p.source.sha256!==r.source_sha256||
    p.source.bytes!==r.source_size||p.summary.positions!==r.positions||p.summary.quantity!==r.quantity||p.summary.source_unpriced_positions!==r.unpriced_positions)
    fail('constructor_intake_integrity',409)
  const link=orderLink(r.id)
  if(link&&(link.source_sha256!==r.source_sha256||hash(link.proposal_json)!==link.proposal_sha256||events.length!==2||events.at(-1).action!=='reviewed'))
    fail('constructor_intake_integrity',409)
  const history=link?[...events,{revision:events.length+1,action:'order_created',actor:link.actor,at:link.created_at,note:link.job_number}]:events
  return {request:summary(r,events.at(-1),link),preview:p,history,read_only_source:true,actual_order_created:!!link}
}
function requireRecord(uid){
  if(typeof uid!=='string'||!UUID.test(uid))fail('constructor_intake_not_found',404)
  const r=row('SELECT * FROM constructor_intake_requests WHERE uid=?',uid)
  if(!r)fail('constructor_intake_not_found',404)
  return r
}

export function saveConstructorIntake(bytes,label,expectedSha,confirm,actor){
  const by=person(actor)
  if(typeof expectedSha!=='string'||!SHA.test(expectedSha)||confirm!=='true')fail('constructor_intake_confirmation_required',400)
  const p=previewConstructorManifest(bytes,label)
  if(p.source.sha256!==expectedSha)fail('constructor_intake_source_changed',409)
  const json=JSON.stringify(p),previewSize=Buffer.byteLength(json)
  if(previewSize>MAX_PREVIEW)fail('constructor_intake_capacity',413)
  return tx(()=>{
    const existing=row('SELECT * FROM constructor_intake_requests WHERE source_label=? AND source_order_id=?',p.source.instance_label,p.source.order_id)
    if(existing){
      const recorded=detailRow(existing)
      if(existing.source_sha256!==p.source.sha256||!Buffer.from(existing.source_bytes).equals(bytes))
        fail('constructor_intake_conflict',409,{existing_uid:existing.uid,existing_sha256:existing.source_sha256,received_sha256:p.source.sha256})
      return {...recorded,replayed:true}
    }
    const totals=row('SELECT COUNT(*) AS count,COALESCE(SUM(source_size+preview_size),0) AS bytes FROM constructor_intake_requests')
    if(totals.count>=MAX_REQUESTS||totals.bytes+bytes.length+previewSize>MAX_STORAGE)fail('constructor_intake_capacity',413)
    const uid=randomUUID(),time=at()
    const out=run(`INSERT INTO constructor_intake_requests
      (uid,source_label,source_order_id,source_draft_id,source_sha256,source_bytes,source_size,preview_json,preview_sha256,preview_size,positions,quantity,unpriced_positions,created_at,created_by_id,created_by)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      uid,p.source.instance_label,p.source.order_id,p.source.draft_id,p.source.sha256,bytes,bytes.length,json,hash(json),previewSize,p.summary.positions,p.summary.quantity,p.summary.source_unpriced_positions,time,by.id,by.name)
    const id=Number(out.lastInsertRowid)
    run('INSERT INTO constructor_intake_events(request_id,revision,action,actor_id,actor,at,request_hash) VALUES(?,1,?,?,?,?,?)',id,'saved',by.id,by.name,time,hash(JSON.stringify([uid,p.source.sha256])))
    return {...detailRow(requireRecord(uid)),replayed:false}
  })
}
export function listConstructorIntake(query={}){
  const state=query.state===undefined?'all':query.state
  if(!['all','pending','reviewed','discarded','linked'].includes(state))fail('constructor_intake_invalid')
  const before=query.before===undefined?Number.MAX_SAFE_INTEGER:Number(query.before)
  if(!posint(before)||query.before!==undefined&&(typeof query.before!=='string'&&!posint(query.before)||!/^\d+$/.test(String(query.before))))fail('constructor_intake_invalid')
  const action=state==='pending'?'saved':state
  const items=rows(`SELECT r.id,r.uid,r.source_label,r.source_order_id,r.source_draft_id,r.source_sha256,r.source_size,r.positions,r.quantity,r.unpriced_positions,r.created_at,r.created_by,
      e.revision,e.action,e.at,l.id AS link_id,l.job_id,l.job_number,l.created_at AS link_created_at,l.actor AS link_actor FROM constructor_intake_requests r
      JOIN constructor_intake_events e ON e.request_id=r.id AND e.revision=(SELECT MAX(revision) FROM constructor_intake_events WHERE request_id=r.id)
      LEFT JOIN constructor_intake_order_links l ON l.intake_id=r.id
      WHERE r.id<? AND (?='all' OR (?='linked' AND l.id IS NOT NULL) OR (l.id IS NULL AND e.action=?)) ORDER BY r.id DESC LIMIT ?`,before,state,state,action,PAGE_SIZE+1)
  const page=items.slice(0,PAGE_SIZE)
  return {items:page.map(r=>summary(r,r,r.link_id?{job_id:r.job_id,job_number:r.job_number,created_at:r.link_created_at,actor:r.link_actor}:null)),next_before:items.length>PAGE_SIZE?page.at(-1).id:null,
    read_only_source:true,actual_order_created:false}
}
export const getConstructorIntake=uid=>detailRow(requireRecord(uid))

export function reviewConstructorIntake(uid,body,actor){
  const by=person(actor)
  if(!object(body)||Object.keys(body).some(k=>!['action','expected_revision','request_id','note'].includes(k))||
    !['reviewed','discarded'].includes(body.action)||!posint(body.expected_revision)||body.expected_revision>3||
    typeof body.request_id!=='string'||!UUID.test(body.request_id))fail('constructor_intake_invalid')
  const note=body.note===undefined?'':body.note
  if(typeof note!=='string'||note.length>500||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(note)||body.action==='discarded'&&!note.trim())
    fail('constructor_intake_invalid')
  const normalizedNote=note.trim(),key=body.request_id.toLowerCase(),signature=hash(JSON.stringify([uid,body.action,body.expected_revision,normalizedNote,by.id]))
  return tx(()=>{
    const r=requireRecord(uid),detail=detailRow(r)
    const old=row('SELECT request_hash,actor_id FROM constructor_intake_events WHERE request_id=? AND request_key=?',r.id,key)
    if(old){
      if(old.request_hash!==signature||old.actor_id!==by.id)fail('constructor_intake_stale',409)
      return {...detail,replayed:true}
    }
    if(detail.actual_order_created)fail('constructor_order_linked',409,{linked_order:detail.request.linked_order})
    const e=current(r.id),state=normalized(e.action)
    if(e.revision!==body.expected_revision||state==='discarded'||body.action==='reviewed'&&state!=='pending')
      fail('constructor_intake_stale',409)
    run('INSERT INTO constructor_intake_events(request_id,revision,action,actor_id,actor,at,note,request_key,request_hash) VALUES(?,?,?,?,?,?,?,?,?)',
      r.id,e.revision+1,body.action,by.id,by.name,at(),normalizedNote,key,signature)
    return {...detailRow(r),replayed:false}
  })
}

// Manager-controlled human size mapping, never a catalog/supplier mapping. The
// quantities come exclusively from the immutable source, not a caller's count.
const keys=(value,allowed)=>object(value)&&Object.keys(value).every(k=>allowed.includes(k))
const validText=(value,max)=>typeof value==='string'&&value.trim()&&value.length<=max&&!/[\u0000-\u001f\u007f]/.test(value)
const mappingError=(position)=>fail('constructor_order_mapping_invalid',400,position?{position}:null)
const sourceRows=item=>item.size_quantities===null
  ? [{source_size:null,selected_size:item.selected_size,quantity:item.quantity}]
  : item.size_quantities.filter(r=>r.quantity>0).map(r=>({source_size:r.size,selected_size:null,quantity:r.quantity}))
const mapKey=x=>x===null?'null':'size:'+x
function normalizeOrderInput(body,confirm=false){
  const allowed=['contact_id','title','expected_revision','source_sha256','size_map',...(confirm?['confirmation_token','confirm','request_id']:[])]
  if(!keys(body,allowed)||!posint(body.contact_id)||!validText(body.title,300)||body.expected_revision!==2||
    typeof body.source_sha256!=='string'||!SHA.test(body.source_sha256)||!Array.isArray(body.size_map)||body.size_map.length<1||body.size_map.length>10)
    fail('constructor_order_invalid')
  if(confirm&&(body.confirm!==true||typeof body.confirmation_token!=='string'||!SHA.test(body.confirmation_token)||
    typeof body.request_id!=='string'||!UUID.test(body.request_id)))fail('constructor_order_confirmation_required')
  const seen=new Set(),mappings=body.size_map.map(m=>{
    if(!keys(m,['source_line_id','targets'])||typeof m.source_line_id!=='string'||!UUID.test(m.source_line_id)||
      seen.has(m.source_line_id)||!Array.isArray(m.targets)||!m.targets.length||m.targets.length>40)mappingError()
    seen.add(m.source_line_id)
    const sourceKeys=new Set(),targetKeys=new Set(),targets=m.targets.map(t=>{
      if(!keys(t,['source_size','target_size'])||!(t.source_size===null||validText(t.source_size,128))||
        typeof t.target_size!=='string'||!SIZE_KEY.test(t.target_size.trim().toUpperCase()))mappingError()
      const key=mapKey(t.source_size),target=t.target_size.trim().toUpperCase()
      if(sourceKeys.has(key)||targetKeys.has(target))mappingError()
      sourceKeys.add(key);targetKeys.add(target)
      return {source_size:t.source_size,target_size:target}
    }).sort((a,b)=>mapKey(a.source_size).localeCompare(mapKey(b.source_size),'en'))
    return {source_line_id:m.source_line_id,targets}
  }).sort((a,b)=>a.source_line_id.localeCompare(b.source_line_id,'en'))
  return {contact_id:body.contact_id,title:body.title.trim(),expected_revision:body.expected_revision,source_sha256:body.source_sha256,size_map:mappings,
    ...(confirm?{confirmation_token:body.confirmation_token,request_id:body.request_id.toLowerCase()}: {})}
}
const JOB_TECH_REVIEW='Технология требует проверки'
function proposalFor(r,d,input,by){
  if(d.actual_order_created)fail('constructor_order_linked',409,{linked_order:d.request.linked_order})
  if(d.request.state!=='reviewed'||d.request.revision!==input.expected_revision)fail('constructor_order_review_required',409)
  if(r.source_sha256!==input.source_sha256)fail('constructor_intake_source_changed',409)
  const customer=row('SELECT id,name,company FROM contacts WHERE id=?',input.contact_id)
  if(!customer)fail('constructor_order_customer_missing',404)
  const p=d.preview,byId=new Map(input.size_map.map(m=>[m.source_line_id,m.targets]))
  if(byId.size!==p.items.length)mappingError()
  const view=[],lines=[]
  for(const item of p.items){
    const targets=byId.get(item.source_line_id),sources=sourceRows(item)
    if(!targets||targets.length!==sources.length||!sources.length)mappingError(item.position)
    const targetBySource=new Map(targets.map(t=>[mapKey(t.source_size),t.target_size])),sizes={}
    const map=sources.map(s=>{
      const target=targetBySource.get(mapKey(s.source_size))
      if(!target||Object.hasOwn(sizes,target)||!posint(s.quantity))mappingError(item.position)
      sizes[target]=s.quantity
      return {...s,target_size:target}
    })
    if(Object.values(sizes).reduce((a,b)=>a+b,0)!==item.quantity)mappingError(item.position)
    if(!validText(item.product_name,300)||item.technique_label.length>120)mappingError(item.position)
    // Keep source color/article as technical information, never as a supplier
    // SKU, catalog variant, supplier color selection or confirmed quote.
    const notes=[item.option_label,item.supplier_color?.code?'Артикул цвета поставщика: '+item.supplier_color.code:'',
      item.appearance?.display_swatch?.hex?'Цвет отображения: '+item.appearance.display_swatch.hex:'',
      item.appearance?.colorway_name?'Расцветка: '+item.appearance.colorway_name:''].filter(Boolean).join(' · ')
    if(notes.length>2000)mappingError(item.position)
    const line={description:item.product_name,garment:'',sizes,garment_color:item.appearance.body_hex,decoration:item.technique_label,detail:notes,
      constructor_source_line_id:item.source_line_id,constructor_source_position:item.position}
    lines.push(line)
    view.push({position:item.position,source_line_id:item.source_line_id,description:line.description,quantity:item.quantity,
      size_mapping:map,sizes,body_color:line.garment_color,technique:line.decoration,technical_note:line.detail,eskiz_sku_id:null})
  }
  if(lines.length!==r.positions||view.reduce((sum,v)=>sum+v.quantity,0)!==r.quantity)mappingError()
  const proposed={intake_uid:r.uid,source_sha256:r.source_sha256,revision:d.request.revision,customer:{id:customer.id,name:customer.name,company:customer.company},
    title:input.title,stage:'new',decoration:JOB_TECH_REVIEW,requires_art_review:true,positions:r.positions,quantity:r.quantity,items:view,
    price:null,invoice_id:null,estimate_id:null,production_route_assigned:false,external_files_loaded:false}
  const fingerprint=hash(JSON.stringify({actor_id:by.id,proposed,lines}))
  return {proposed,lines,fingerprint}
}

export function previewConstructorOrder(uid,body,actor){
  const by=person(actor),input=normalizeOrderInput(body),r=requireRecord(uid),d=detailRow(r)
  const {proposed,fingerprint}=proposalFor(r,d,input,by)
  return {read_only:true,can_create:true,actual_order_created:false,confirmation_token:fingerprint,proposed}
}
export function createConstructorOrder(uid,body,actor,onCreate=()=>{}){
  const by=person(actor),input=normalizeOrderInput(body,true)
  const signature=hash(JSON.stringify([uid,input.contact_id,input.title,input.expected_revision,input.source_sha256,input.size_map,input.confirmation_token,by.id]))
  return tx(()=>{
    const r=requireRecord(uid),d=detailRow(r),old=orderLink(r.id)
    if(old){
      if(old.request_hash===signature&&old.actor_id===by.id)return {...d,replayed:true}
      fail('constructor_order_linked',409,{linked_order:d.request.linked_order})
    }
    const {proposed,lines,fingerprint}=proposalFor(r,d,input,by)
    if(fingerprint!==input.confirmation_token)fail('constructor_order_preview_changed',409)
    const job=createJobRecord({contactId:proposed.customer.id,title:proposed.title,stage:'new',decoration:proposed.decoration,
      garment:null,lines,requiresArtReview:true})
    onCreate(job)
    const json=JSON.stringify(proposed)
    run(`INSERT INTO constructor_intake_order_links (intake_id,job_id,original_job_id,job_number,contact_id_at_creation,source_sha256,proposal_json,proposal_sha256,request_key,request_hash,actor_id,actor,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,r.id,job.id,job.id,job.job_number,proposed.customer.id,r.source_sha256,json,hash(json),input.request_id,signature,by.id,by.name,at())
    return {...detailRow(r),replayed:false}
  })
}

/** Only an internal source pointer for the manager's actual order workspace.
 * No raw manifest, external URL, contact data, quote amount or access token. */
export function constructorOrderSource(jobId){
  if(!posint(jobId))return null
  const found=row(`SELECT r.uid,r.source_label,r.source_order_id,l.created_at FROM constructor_intake_order_links l
    JOIN constructor_intake_requests r ON r.id=l.intake_id WHERE l.job_id=?`,jobId)
  return found?{intake_uid:found.uid,source_label:found.source_label,source_order_id:found.source_order_id,linked_at:found.created_at,source_authenticity_verified:false}:null
}
