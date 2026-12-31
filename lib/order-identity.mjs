import {isIP} from 'node:net'
import {get} from './db.mjs'
import {orderTracking,changeOrderTracking} from './order-tracking.mjs'
import {qrLabelSvg} from './qr.mjs'

// A customer bearer must never be embedded into a link learned from a request Host, or
// into a local/office address. An explicitly configured public HTTPS domain is the
// operator's assertion of the real URL; no DNS probe or external request is performed.
export function configuredOrderTrackingOrigin(raw,{demoLoopback=false}={}){
 if(typeof raw!=='string'||!raw||raw!==raw.trim()||raw.length>512)return null
 try{
  const u=new URL(raw),host=u.hostname.toLowerCase(),bare=host.replace(/\.$/,'')
  if(u.username||u.password||u.pathname!=='/'||u.search||u.hash||u.origin==='null')return null
  if(demoLoopback&&['127.0.0.1','localhost'].includes(bare)&&['http:','https:'].includes(u.protocol))return u.origin
  if(u.protocol!=='https:'||isIP(bare)||bare.startsWith('[')||!bare.includes('.')||/\.(?:localhost|local|localdomain|lan|internal|home|arpa|invalid|test|example|onion)$/i.test(bare)||!bare.split('.').every(p=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(p)))return null
  return u.origin
 }catch{return null}
}
// Caller is a newly-created, manager-owned transaction. Never invoked on a replay,
// an old GET, import, existing-link rotation, or a request without an eligible origin.
export function issueNewOrderStatus(job,ctx){
 if(!job?.id||!job.contact_id||!job.job_number||!ctx.actor?.id||!ctx.origin)return false
 const state=orderTracking(job.id,ctx)
 if(state.state!=='absent'||!state.can_create)return false
 changeOrderTracking(job.id,{action:'create',generation:0,show_work_activity:false},ctx)
 return true
}
export function orderIdentity(id,{manager,origin,trackingCtx}){
 const row=get('SELECT id,job_number FROM jobs WHERE id=?',id)
 if(!row)return null
 const number=String(row.job_number||'')
 if(!number||number.length>200)return {number,kind:'unavailable',qr:null,public_url:null}
 const tracking=manager?orderTracking(id,trackingCtx):null
 const url=origin&&tracking?.state==='active'&&tracking.path?origin+tracking.path:null
 const kind=url?'public':'internal',payload=url||number
 return {number,kind,qr:'data:image/svg+xml;base64,'+Buffer.from(qrLabelSvg(payload,number,{publicStatus:kind==='public'})).toString('base64'),public_url:url,
   ...(manager?{public_state:tracking.state,public_available:!!origin,can_create:tracking.can_create,expires_at:url?tracking.expires_at:null,show_work_activity:!!(url&&tracking.show_work_activity)}:{})}
}
