import {randomUUID,randomBytes,createHmac,timingSafeEqual} from 'node:crypto'
import {all,get,run,tx,now} from './db.mjs'
const TTL=24*60*60*1000
const fail=(code,status=400)=>{throw Object.assign(Error('Pickup verification unavailable or invalid.'),{code,status,expose:true})}
const validId=n=>Number.isSafeInteger(n)&&n>0
const actor=ctx=>{if(!validId(ctx.actor?.id))fail('pickup_auth_required',403);return ctx.actor}
const fields=(b,allowed)=>{if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).some(k=>!allowed.includes(k)))fail('pickup_invalid');return b}
const key=v=>{if(typeof v!=='string'||!/^[A-Za-z0-9._:-]{8,128}$/.test(v))fail('pickup_invalid');return v}
const generation=v=>{if(!Number.isSafeInteger(v)||v<0)fail('pickup_invalid');return v}
const normalizeCode=v=>{
 if(typeof v!=='string'||v.length>80||/[\u0000-\u001f\u007f]/.test(v))fail('pickup_code_invalid')
 const raw=v.trim().toUpperCase().replace(/^ESKIZ-PICKUP:/,'')
 if(!/^PK-(?:[0-9A-F]{4}-){3}[0-9A-F]{4}$/.test(raw))fail('pickup_code_invalid')
 return raw
}
const getJob=id=>{
 if(!validId(id))fail('pickup_invalid')
 const j=get(`SELECT j.id,j.job_number,j.contact_id,j.estimate_id,j.stage,j.status,c.id customer_id,c.name customer_name,e.id estimate_exists,e.contact_id estimate_contact
 FROM jobs j LEFT JOIN contacts c ON c.id=j.contact_id LEFT JOIN estimates e ON e.id=j.estimate_id WHERE j.id=?`,id)
 if(!j)fail('pickup_missing',404)
 return j
}
const challenge=id=>get('SELECT * FROM pickup_challenges WHERE job_id=?',id)
const receipt=c=>c?get('SELECT id,generation,order_number,collected_at,actor,identity_checked,method FROM pickup_receipts WHERE challenge_id=?',c.id):null
const existingPickup=j=>!!get(`SELECT 1 FROM shipping_records WHERE kind='pickup' AND status='recorded' AND trim(dispatched_on)<>'' AND
 (job_id=? OR (job_id IS NULL AND estimate_id=?)) LIMIT 1`,j.id,j.estimate_id??null)
function blocked(j,c){
 if(c?.consumed_at||receipt(c))return 'pickup_collected'
 if(!validId(j.customer_id)||!String(j.customer_name||'').trim()||!String(j.job_number||'').trim()||String(j.job_number).length>200)return 'pickup_customer_required'
 if(j.estimate_id!=null&&(j.estimate_exists==null||j.estimate_contact!==j.contact_id))return 'pickup_association_changed'
 if(!((j.stage==='shipping'&&j.status==='active')||(j.stage==='complete'&&j.status==='complete')))return 'pickup_not_ready'
 if(existingPickup(j))return 'pickup_already_recorded'
 return null
}
const active=(j,c)=>!!c&&!c.revoked_at&&!c.consumed_at&&c.customer_id===j.customer_id&&c.expires_at>now()&&!blocked(j,c)
function pickupCode(c,ctx){
 const hex=createHmac('sha256',ctx.secret).update(JSON.stringify(['eskiz:pickup-proof:v1',ctx.slug,c.uid,c.job_id,c.customer_id,c.nonce,c.generation])).digest('hex').slice(0,16).toUpperCase()
 return 'PK-'+hex.match(/.{4}/g).join('-')
}
const codeMatches=(c,ctx,code)=>timingSafeEqual(Buffer.from(code),Buffer.from(pickupCode(c,ctx)))
const publicReceipt=r=>r?{number:'REC-'+String(r.id).padStart(6,'0'),order_number:r.order_number,collected_at:r.collected_at,actor:r.actor,identity_checked:r.identity_checked===1,method:r.method}:null
function model(j,c){
 const r=receipt(c),reason=blocked(j,c)
 const state=r?'collected':!c?'absent':c.revoked_at?'revoked':c.expires_at<=now()?'expired':'active'
 return {number:j.job_number??'',customer:j.customer_id?{id:j.customer_id,name:j.customer_name??''}:null,
   state,generation:c?.generation??0,expires_at:c?.expires_at??null,
   can_issue:!reason,can_verify:active(j,c),can_revoke:!!c&&!c.consumed_at&&!c.revoked_at,
   reason_code:reason,receipt:publicReceipt(r),
   history:c?all('SELECT generation,action,actor,reason,at FROM pickup_events WHERE challenge_id=? ORDER BY id DESC LIMIT 50',c.id):[]}
}
export function readPickup(jobId,ctx){actor(ctx);const j=getJob(jobId);return model(j,challenge(jobId))}
function expectVerified(j,c,b,ctx){
 if(!c||!active(j,c))fail(blocked(j,c)||'pickup_stale',409)
 if(c.generation!==generation(b.generation))fail('pickup_stale',409)
 const code=normalizeCode(b.code)
 if(!codeMatches(c,ctx,code))fail('pickup_code_invalid',403)
}
export function verifyPickup(jobId,input,ctx){
 actor(ctx);const b=fields(input,['generation','code'])
 return tx(()=>{const j=getJob(jobId),c=challenge(jobId);expectVerified(j,c,b,ctx);return {verified:true,number:j.job_number,generation:c.generation,expires_at:c.expires_at}})
}
const fingerprint=(ctx,who,jobId,b)=>createHmac('sha256',ctx.secret).update(JSON.stringify(['eskiz:pickup-request:v1',ctx.slug,who.id,jobId,b])).digest('hex')
const event=(c,action,who,at,reason='')=>run('INSERT INTO pickup_events(challenge_id,generation,action,actor_id,actor,reason,at) VALUES(?,?,?,?,?,?,?)',c.id,c.generation,action,who.id,String(who.name||'Manager').slice(0,160),reason,at)
export function changePickup(jobId,input,ctx){
 const who=actor(ctx),action=input?.action,b=fields(input,['action','generation','request_id','customer_id','customer_checked','code','recipient_checked','actual_collection'])
 if(!['issue','rotate','revoke','confirm'].includes(action))fail('pickup_invalid')
 const request_id=key(b.request_id),gen=generation(b.generation),canonical={action,generation:gen}
 if(action==='issue'||action==='rotate'){
  fields(b,['action','generation','request_id','customer_id','customer_checked'])
  if(!validId(b.customer_id)||b.customer_checked!==true)fail('pickup_identity_required')
  canonical.customer_id=b.customer_id;canonical.customer_checked=true
 }else if(action==='confirm'){
  fields(b,['action','generation','request_id','customer_id','code','recipient_checked','actual_collection'])
  if(!validId(b.customer_id)||b.recipient_checked!==true||b.actual_collection!==true)fail('pickup_identity_required')
  Object.assign(canonical,{customer_id:b.customer_id,code:normalizeCode(b.code),recipient_checked:true,actual_collection:true})
 }else fields(b,['action','generation','request_id'])
 const fp=fingerprint(ctx,who,jobId,canonical)
 return tx(()=>{
  const j=getJob(jobId);let c=challenge(jobId)
  const prior=get('SELECT fingerprint,challenge_id,generation,action FROM pickup_requests WHERE actor_id=? AND request_id=?',who.id,request_id)
  if(prior){
   if(prior.fingerprint!==fp||!c||prior.challenge_id!==c.id)fail('pickup_request_conflict',409)
   const result=model(j,c),show=(prior.action==='issue'||prior.action==='rotate')&&prior.generation===c.generation&&active(j,c)
   return {...result,code:show?pickupCode(c,ctx):null,replayed:true}
  }
  if((c?.generation??0)!==gen)fail('pickup_stale',409)
  const at=now()
  if(action==='issue'||action==='rotate'){
   if(action==='issue'&&c||action==='rotate'&&!c)fail('pickup_stale',409)
   const reason=blocked(j,c);if(reason)fail(reason,409)
   if(b.customer_id!==j.customer_id)fail('pickup_customer_changed',409)
   const expires=new Date(Date.now()+TTL).toISOString().replace('T',' ').slice(0,19),nonce=randomBytes(32).toString('hex')
   if(c)run('UPDATE pickup_challenges SET customer_id=?,nonce=?,generation=?,issued_at=?,expires_at=?,revoked_at=NULL WHERE id=?',j.customer_id,nonce,gen+1,at,expires,c.id)
   else run('INSERT INTO pickup_challenges(uid,job_id,customer_id,nonce,generation,issued_at,expires_at) VALUES(?,?,?,?,?,?,?)',randomUUID(),j.id,j.customer_id,nonce,1,at,expires)
   c=challenge(jobId);event(c,action,who,at,'customer_checked')
  }else if(action==='revoke'){
   if(!c||c.revoked_at||c.consumed_at)fail('pickup_stale',409)
   run('UPDATE pickup_challenges SET revoked_at=?,generation=generation+1,nonce=? WHERE id=?',at,randomBytes(32).toString('hex'),c.id)
   c=challenge(jobId);event(c,'revoke',who,at)
  }else{
   if(b.customer_id!==j.customer_id)fail('pickup_customer_changed',409)
   expectVerified(j,c,canonical,ctx)
   // This receipt proves the manager confirmed the actual handover and recipient
   // check with a valid code. It does NOT post a shipment, stock or payment.
   run('UPDATE pickup_challenges SET consumed_at=? WHERE id=?',at,c.id)
   c=challenge(jobId)
   run('INSERT INTO pickup_receipts(challenge_id,generation,order_number,customer_id,actor_id,actor,collected_at,identity_checked,method) VALUES(?,?,?,?,?,?,?,?,?)',c.id,c.generation,String(j.job_number).slice(0,200),j.customer_id,who.id,String(who.name||'Manager').slice(0,160),at,1,'single_use_code')
   event(c,'collect',who,at,'recipient_checked_actual_collection')
  }
  run('INSERT INTO pickup_requests(actor_id,request_id,fingerprint,challenge_id,generation,action) VALUES(?,?,?,?,?,?)',who.id,request_id,fp,c.id,c.generation,action)
  return {...model(j,c),code:['issue','rotate'].includes(action)?pickupCode(c,ctx):null,replayed:false}
 })
}
