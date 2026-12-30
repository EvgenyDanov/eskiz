import {createHash,randomUUID} from 'node:crypto'
import {getDb,tx} from './db.mjs'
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
const summary=(r,e)=>({
  uid:r.uid,source_label:r.source_label,source_order_id:r.source_order_id,source_draft_id:r.source_draft_id,source_sha256:r.source_sha256,
  source_size:r.source_size,source_authenticity_verified:false,positions:r.positions,quantity:r.quantity,unpriced_positions:r.unpriced_positions,
  state:normalized(e.action),revision:e.revision,last_event_at:e.at,created_at:r.created_at,created_by:r.created_by,
  eskiz_order_id:null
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
  return {request:summary(r,events.at(-1)),preview:p,history:events,read_only_source:true,actual_order_created:false}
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
  if(!['all','pending','reviewed','discarded'].includes(state))fail('constructor_intake_invalid')
  const before=query.before===undefined?Number.MAX_SAFE_INTEGER:Number(query.before)
  if(!posint(before)||query.before!==undefined&&(typeof query.before!=='string'&&!posint(query.before)||!/^\d+$/.test(String(query.before))))fail('constructor_intake_invalid')
  const action=state==='pending'?'saved':state
  const items=rows(`SELECT r.id,r.uid,r.source_label,r.source_order_id,r.source_draft_id,r.source_sha256,r.source_size,r.positions,r.quantity,r.unpriced_positions,r.created_at,r.created_by,
      e.revision,e.action,e.at FROM constructor_intake_requests r
      JOIN constructor_intake_events e ON e.request_id=r.id AND e.revision=(SELECT MAX(revision) FROM constructor_intake_events WHERE request_id=r.id)
      WHERE r.id<? AND (?='all' OR e.action=?) ORDER BY r.id DESC LIMIT ?`,before,state,action,PAGE_SIZE+1)
  const page=items.slice(0,PAGE_SIZE)
  return {items:page.map(r=>summary(r,r)),next_before:items.length>PAGE_SIZE?page.at(-1).id:null,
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
    const e=current(r.id),state=normalized(e.action)
    if(e.revision!==body.expected_revision||state==='discarded'||body.action==='reviewed'&&state!=='pending')
      fail('constructor_intake_stale',409)
    run('INSERT INTO constructor_intake_events(request_id,revision,action,actor_id,actor,at,note,request_key,request_hash) VALUES(?,?,?,?,?,?,?,?,?)',
      r.id,e.revision+1,body.action,by.id,by.name,at(),normalizedNote,key,signature)
    return {...detailRow(r),replayed:false}
  })
}
