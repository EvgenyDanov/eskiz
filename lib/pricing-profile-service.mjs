// Configuration and preview are deliberately separate from legacy pricing and documents.
import {all,get,run,tx,now,getSettings} from './db.mjs'
import {pricingFail,pricingId,pricingName,pricingRevision,pricingRequestId,pricingSha,pricingCurrencyDigits,
 validatePricingConfig,calculatePricingProfile} from './pricing-profile-engine.mjs'

const MAX_PROFILES=100,MAX_HISTORY_BYTES=64*1024*1024,MAX_CURRENT_BYTES=8*1024*1024
const invalid=()=>pricingFail(400,'pricing_profile_invalid','Invalid pricing profile configuration.')
const keys=(obj,required)=>{
 if(!obj||typeof obj!=='object'||Array.isArray(obj)||Object.keys(obj).some(k=>!required.includes(k))||required.some(k=>!Object.hasOwn(obj,k)))invalid()
}
const missing=()=>pricingFail(404,'pricing_profile_missing','Pricing profile not found.')
const corrupt=()=>pricingFail(409,'pricing_profile_corrupt','The saved pricing profile did not pass integrity verification.')
const stale=()=>pricingFail(409,'pricing_profile_stale','The pricing profile changed. Reload before saving or calculating.')
const limit=()=>pricingFail(422,'pricing_profile_limit','Pricing profile history or storage limit reached.')
const currentRow=id=>get('SELECT * FROM pricing_profile_current WHERE id=?',id)
const publicProfile=row=>{
 if(!row)missing()
 let config
 try{config=validatePricingConfig(JSON.parse(row.config_json))}catch{corrupt()}
 if(pricingSha(config)!==row.config_sha256)corrupt()
 return {id:row.id,name:row.name,revision:row.revision,archived:!!row.archived,config,updated_at:row.updated_at,config_sha256:row.config_sha256}
}
export function listPricingProfiles(q={}){
 keys(q,[])
 const rows=all('SELECT * FROM pricing_profile_current ORDER BY archived,name COLLATE NOCASE,id LIMIT ?',MAX_PROFILES+1)
 if(rows.length>MAX_PROFILES)limit()
 const current_currency=getSettings().currency
 return {profiles:rows.map(publicProfile),current_currency,currency_digits:pricingCurrencyDigits(current_currency)}
}
export function pricingProfileDetail(id,q={}){
 if(!pricingId(id)||Object.keys(q).some(k=>k!=='revision'))invalid()
 const current=currentRow(id)
 if(!current)missing()
 const revision=q.revision===undefined?current.revision:(typeof q.revision==='string'&&/^([1-9][0-9]?|100)$/.test(q.revision)?+q.revision:null)
 if(!pricingRevision(revision,1))invalid()
 const row=get('SELECT * FROM pricing_profile_versions WHERE id=? AND revision=?',id,revision)
 if(!row)missing()
 return {profile:publicProfile(row),current_revision:current.revision,
  history:all('SELECT revision,name,archived,config_sha256,updated_at,actor_id,actor FROM pricing_profile_versions WHERE id=? ORDER BY revision DESC LIMIT 100',id)
   .map(r=>({...r,archived:!!r.archived}))}
}
const actorInfo=actor=>{
 const id=actor?.id
 if(id!==null&&(!Number.isSafeInteger(id)||id<1))pricingFail(403,'pricing_profile_forbidden','Authenticated manager required.')
 // Local single-tenant mode is represented explicitly by a null actor ID.
 return {id,name:String(actor?.name||'Local manager').slice(0,160)}
}
function replay(request_id,fingerprint){
 const prior=get('SELECT * FROM pricing_profile_versions WHERE request_id=?',request_id)
 if(!prior)return null
 if(prior.fingerprint!==fingerprint)pricingFail(409,'pricing_profile_request_conflict','Request ID belongs to another operation.')
 return {profile:publicProfile(prior),replayed:true}
}
function checkStorage(configJson,current,archived){
 const bytes=Buffer.byteLength(configJson,'utf8')
 const history=get('SELECT coalesce(sum(length(CAST(config_json AS BLOB))),0) n FROM pricing_profile_versions').n
 const activeBytes=get('SELECT coalesce(sum(length(CAST(config_json AS BLOB))),0) n FROM pricing_profile_current').n
 const currentAfter=activeBytes-(current?Buffer.byteLength(current.config_json,'utf8'):0)+bytes
 if(currentAfter>MAX_CURRENT_BYTES)limit()
 // Keep capacity for an archival revision of every current profile even after
 // the history limit is otherwise reached. An operator must still be able to archive.
 if(history+bytes+(archived?0:currentAfter)>MAX_HISTORY_BYTES)limit()
}
function append({id,revision,name,archived,config,request_id,fingerprint,actor,prior}){
 const configJson=JSON.stringify(config)
 checkStorage(configJson,prior,archived)
 run('INSERT INTO pricing_profile_versions(id,revision,name,archived,config_json,config_sha256,actor_id,actor,updated_at,request_id,fingerprint) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
   id,revision,name,archived?1:0,configJson,pricingSha(config),actor.id,actor.name,now(),request_id,fingerprint)
 return {profile:publicProfile(currentRow(id)),replayed:false}
}
export function savePricingProfile(body,actor){
 keys(body,['id','name','config','expected_revision','request_id'])
 if(!pricingId(body.id)||!pricingName(body.name)||!pricingRevision(body.expected_revision)||!pricingRequestId(body.request_id))invalid()
 actor=actorInfo(actor)
 const config=validatePricingConfig(body.config),{id,name,expected_revision,request_id}=body
 const fingerprint=pricingSha(['save',id,name,config,expected_revision,actor.id])
 return tx(()=>{
  const priorReplay=replay(request_id,fingerprint)
  if(priorReplay)return priorReplay
  const prior=currentRow(id)
  if((prior?.revision??0)!==expected_revision)stale()
  if(prior?.archived)pricingFail(409,'pricing_profile_archived','The pricing profile is archived.')
  if(prior?.revision>=99)limit() // reserve final revision for archival
  if(!prior&&get('SELECT count(*) n FROM pricing_profile_current').n>=MAX_PROFILES)limit()
  // Verify old data before extending its immutable revision lineage.
  if(prior)publicProfile(prior)
  return append({id,revision:expected_revision+1,name,archived:false,config,request_id,fingerprint,actor,prior})
 })
}
export function archivePricingProfile(id,body,actor){
 keys(body,['expected_revision','request_id'])
 if(!pricingId(id)||!pricingRevision(body.expected_revision,1)||!pricingRequestId(body.request_id))invalid()
 actor=actorInfo(actor)
 const {expected_revision,request_id}=body,fingerprint=pricingSha(['archive',id,expected_revision,actor.id])
 return tx(()=>{
  const priorReplay=replay(request_id,fingerprint)
  if(priorReplay)return priorReplay
  const prior=currentRow(id)
  if(!prior)missing()
  if(prior.revision!==expected_revision)stale()
  if(prior.archived)pricingFail(409,'pricing_profile_archived','The pricing profile is archived.')
  if(prior.revision>=100)limit()
  const profile=publicProfile(prior)
  return append({id,revision:expected_revision+1,name:profile.name,archived:true,config:profile.config,request_id,fingerprint,actor,prior})
 })
}
export function previewPricingProfile(id,body){
 if(!pricingId(id))invalid()
 const profile=publicProfile(currentRow(id))
 return calculatePricingProfile(profile,body,getSettings().currency)
}
