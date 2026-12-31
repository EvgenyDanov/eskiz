import {allocateOrderCode,orderCode,lookupOrderCode} from './order-code.mjs'
import crypto from 'node:crypto'
import { all, get, run, tx, now } from './db.mjs'
import {projectOrderStage} from './order-tracking-schema.mjs'

const err=(status,code,message)=>Object.assign(Error(message),{status,code,expose:true})
const fail=(status,code,message)=>{throw err(status,code,message)}
const validId=id=>Number.isSafeInteger(id)&&id>0
const publicId=/^[a-f0-9]{32}$/
const tokenFormat=/^[A-Za-z0-9_-]{43}$/
const HISTORY_LIMIT=50
const findJob=id=>{
  if(!validId(id))fail(400,'tracking_bad_request','Invalid order reference.')
  const j=get('SELECT j.id,j.job_number,j.contact_id,c.id AS customer_id FROM jobs j LEFT JOIN contacts c ON c.id=j.contact_id WHERE j.id=?',id)
  if(!j)fail(404,'tracking_not_found','Order not found.')
  return j
}
const findLink=id=>get('SELECT * FROM order_tracking_links WHERE job_id=?',id)
const expired=r=>r.expires_at<=now()
const canShare=j=>Boolean(j.customer_id&&String(j.job_number||'').trim())
const active=(r,j)=>r&&!r.revoked_at&&!expired(r)&&r.contact_id===j.customer_id&&canShare(j)
const events=link=>link?all('SELECT e.generation,e.action,e.actor_id,e.actor,e.at,EXISTS(SELECT 1 FROM order_tracking_work_scopes s WHERE s.link_id=e.link_id AND s.generation=e.generation) work_activity_enabled FROM order_tracking_events e WHERE e.link_id=? ORDER BY e.generation DESC LIMIT 50',link.id):[]
const workEnabled=r=>!!(r&&get('SELECT 1 FROM order_tracking_work_scopes WHERE link_id=? AND generation=?',r.id,r.generation))
// Full HMAC with a dedicated purpose, a random durable public identifier and per-generation nonce.
// No raw bearer in SQLite, events, jobs, generic exports or existing portal links.
const secretToken=(r,{secret,slug})=>crypto.createHmac('sha256',secret).update(JSON.stringify(['eskiz:order-status:v1',slug,r.public_id,r.nonce,r.generation])).digest('base64url')
const keyDigest=key=>crypto.createHash('sha256').update(key).digest('hex')
const pathFor=(r,ctx)=>{
 const unified=orderCode(r.job_id,ctx)
 if(unified?.generation===r.generation)return '/'+unified.code
 const key=secretToken(r,ctx)
 // A pre-upgrade link (or a restored/cloned database with a different tenant slug/key)
 // retains its long route. GET must never create a new capability or index.
 const indexed=get('SELECT 1 FROM order_tracking_compact_keys WHERE link_id=? AND generation=? AND digest=?',r.id,r.generation,keyDigest(key))
 return `${indexed?'/p/o':'/p/order-status/'+r.public_id}${ctx.slug?`?s=${encodeURIComponent(ctx.slug)}`:''}#k=${key}`
}
const model=(j,r,ctx)=>({
  state:!r?'absent':r.revoked_at?'revoked':r.contact_id!==j.customer_id?'customer_changed':expired(r)?'expired':'active',
  generation:r?.generation||0,
  can_create:canShare(j),
  show_work_activity:workEnabled(r),
  number:String(j.job_number||'').slice(0,200),
  changed_at:r?.changed_at||null,
  expires_at:r?.expires_at||null,
  path:active(r,j)?pathFor(r,ctx):null,
  events:events(r)
})
export const orderTracking=(id,ctx)=>{const j=findJob(id);return model(j,findLink(id),ctx)}

// Expected generation protects a second manager from silently rotating a link that somebody just
// copied. Revoke/rotate are explicit, not click-to-read side effects. Changes and audit are atomic.
export function changeOrderTracking(id, body, ctx) {
  if(!body||typeof body!=='object'||Array.isArray(body)||!['create','rotate','revoke'].includes(body.action)||!Number.isSafeInteger(body.generation)||body.generation<0||Object.keys(body).some(k=>!['action','generation','show_work_activity'].includes(k))||Object.hasOwn(body,'show_work_activity')&&(typeof body.show_work_activity!=='boolean'||body.action==='revoke'))fail(400,'tracking_bad_request','Choose an action and the current link generation.')
  return tx(()=>{
    const j=findJob(id), r=findLink(id), action=body.action
    if((r?.generation||0)!==body.generation)fail(409,'tracking_changed','The link has changed. Refresh and try again.')
    if(action==='create'&&r||action!=='create'&&!r||action==='revoke'&&r.revoked_at)fail(409,'tracking_changed','The link has changed. Refresh and try again.')
    if(action!=='revoke'&&!canShare(j))fail(409,'tracking_customer_required','The order must have a number and customer before a tracking link can be issued.')
    const generation=body.generation+1, at=now(), expiresAt=new Date(Date.now()+180*864e5).toISOString().replace('T',' ').slice(0,19)
    if(action==='create')run('INSERT INTO order_tracking_links(job_id,public_id,nonce,contact_id,generation,created_at,changed_at,expires_at) VALUES(?,?,?,?,?,?,?,?)',id,crypto.randomBytes(16).toString('hex'),crypto.randomBytes(32).toString('hex'),j.customer_id,generation,at,at,expiresAt)
    else if(action==='rotate')run('UPDATE order_tracking_links SET nonce=?,generation=?,contact_id=?,changed_at=?,expires_at=?,revoked_at=NULL WHERE id=?',crypto.randomBytes(32).toString('hex'),generation,j.customer_id,at,expiresAt,r.id)
    else run('UPDATE order_tracking_links SET nonce=?,generation=?,changed_at=?,revoked_at=? WHERE id=?',crypto.randomBytes(32).toString('hex'),generation,at,at,r.id)
    const current=findLink(id)
    if(action!=='revoke'){
      const unified=allocateOrderCode(id,ctx,{rotate:action==='rotate',publicGeneration:generation})
      if(!unified)run('INSERT INTO order_tracking_compact_keys(link_id,generation,digest) VALUES(?,?,?)',current.id,current.generation,keyDigest(secretToken(current,ctx)))
    }
    if(body.show_work_activity===true){if(!validId(ctx.actor?.id))fail(403,'tracking_work_auth','Authenticated manager required.');run('INSERT INTO order_tracking_work_scopes(link_id,generation,event_floor,actor_id,at) VALUES(?,?,(SELECT COALESCE(max(id),0) FROM production_execution_events),?,?)',current.id,generation,ctx.actor.id,at)}
    run('INSERT INTO order_tracking_events(link_id,generation,action,actor_id,actor,order_number,at) VALUES(?,?,?,?,?,?,?)',current.id,generation,action,validId(ctx.actor?.id)?ctx.actor.id:null,String(ctx.actor?.name||'Shop operator').slice(0,200),String(j.job_number||'').slice(0,200),at)
    return model(j,current,ctx)
  })
}

// A bearer authorizes only this tiny projection, never a document link, customer record, pickup
// or edit. Query never returns internal IDs or user-entered production fields. Tenant routing is
// done by the explicit public tenant gate before this routine is called.
export function publicOrderStatus(id,key,ctx) {
  if(typeof id!=='string'||!publicId.test(id)||typeof key!=='string'||!tokenFormat.test(key))return null
  const r=get(`SELECT l.id link_id,l.public_id,l.nonce,l.generation,j.job_number,j.stage,j.status FROM order_tracking_links l JOIN jobs j ON j.id=l.job_id AND j.contact_id=l.contact_id JOIN contacts c ON c.id=j.contact_id WHERE l.public_id=? AND l.revoked_at IS NULL AND l.expires_at>?`,id,now())
  if(!r||!String(r.job_number||'').trim())return null
  if(!crypto.timingSafeEqual(Buffer.from(key),Buffer.from(secretToken(r,ctx))))return null
  // Do not infer completion from contradictory imported rows; the public view is not evidence of
  // physical delivery or collection. Unknown/inconsistent stage produces a neutral status.
  // Read current phase and its events in one SQLite snapshot, rechecking
  // generation/nonce/contact/expiry after HMAC verification. Concurrent rotation
  // cannot return history belonging to the next customer or link generation.
  const current=get(`SELECT j.job_number,j.stage,j.status,
    (SELECT json_group_array(json_object('kind',e.kind,'stage',e.stage,'at',e.at))
     FROM (SELECT kind,stage,at FROM order_tracking_stage_events
       WHERE link_id=l.id AND generation=l.generation ORDER BY id DESC LIMIT ?) e) history,
    CASE WHEN EXISTS(SELECT 1 FROM order_tracking_work_scopes s WHERE s.link_id=l.id AND s.generation=l.generation)
     THEN (SELECT json_group_array(json_object('kind',w.kind,'day',w.day)) FROM (SELECT kind,day FROM order_tracking_work_events WHERE link_id=l.id AND generation=l.generation ORDER BY execution_event_id) w) ELSE NULL END work_activity
    FROM order_tracking_links l JOIN jobs j ON j.id=l.job_id AND j.contact_id=l.contact_id
    JOIN contacts c ON c.id=j.contact_id
    WHERE l.id=? AND l.public_id=? AND l.generation=? AND l.nonce=? AND l.revoked_at IS NULL AND l.expires_at>?`,
    HISTORY_LIMIT+1,r.link_id,r.public_id,r.generation,r.nonce,now())
  if(!current||!String(current.job_number||'').trim())return null
  const stage=projectOrderStage(current.stage,current.status)
  // Return no internal IDs, actor, original stage, customer data or bearer material.
  const history=JSON.parse(current.history||'[]')
  return {number:String(current.job_number||'').slice(0,200),stage,history:history.slice(0,HISTORY_LIMIT),history_truncated:history.length>HISTORY_LIMIT,...(current.work_activity===null?{}:{work_activity:{events:JSON.parse(current.work_activity||'[]')}})}
}

// The shorter route removes the public identifier from the customer's QR, not the
// bearer entropy. A digest hit is only a lookup: the same HMAC and generation,
// contact, expiration/revocation recheck and existing projection remain authoritative.
export function compactPublicOrderStatus(key,ctx){
 if(typeof key!=='string'||!tokenFormat.test(key))return null
 const r=get(`SELECT l.public_id FROM order_tracking_compact_keys k JOIN order_tracking_links l
   ON l.id=k.link_id AND l.generation=k.generation
   WHERE k.digest=? AND l.revoked_at IS NULL AND l.expires_at>?`,keyDigest(key),now())
 return r?publicOrderStatus(r.public_id,key,ctx):null
}

// Root order codes authorize the same status projection only for their exact bound
// generation. Internal identification can continue after public expiry/revocation.
export function unifiedPublicOrderStatus(code,ctx){
 const found=lookupOrderCode(code,ctx)
 if(!found||found.generation===null)return null
 const r=get('SELECT * FROM order_tracking_links WHERE job_id=? AND generation=? AND revoked_at IS NULL AND expires_at>?',found.id,found.generation,now())
 if(!r)return null
 const status=publicOrderStatus(r.public_id,secretToken(r,ctx),ctx)
 return status?{...status,number:code}:null
}
