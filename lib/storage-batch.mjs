// Generate typed address identities only. No movement, receipt, allocation, picking or stock state.
import {createHash} from 'node:crypto'
import {get,run,tx,now} from './db.mjs'
import {createLocation,readLocation} from './storage.mjs'
import {qrSvg} from './qr.mjs'
const MAX_BATCH=200,MAX_ADDRESSES=10000,MAX_NUMBER=999999,MAX_LABEL_BYTES=4*1024*1024
export const STORAGE_BATCH_LIMITS=Object.freeze({cells:MAX_BATCH,addresses:MAX_ADDRESSES,number:MAX_NUMBER,padding:6,labels:MAX_BATCH})
const uid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex')
const fail=(code,status=400)=>{throw Object.assign(Error(code),{code,status})}
const baseFields=['warehouse_id','parent_uid','prefix','from','to','padding','name_prefix']
const strict=(b,fields)=>{
 if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).length!==fields.length||fields.some(k=>!Object.hasOwn(b,k)))fail('storage_batch_invalid')
 return b
}
const integer=(v,min,max)=>{if(!Number.isSafeInteger(v)||v<min||v>max)fail('storage_batch_invalid');return v}
const prefixText=(v,max)=>{
 if(typeof v!=='string'||/[\u0000-\u001f\u007f]/.test(v))fail('storage_batch_invalid')
 const n=v.normalize('NFKC').trim();if(n.length>max)fail('storage_batch_invalid');return n
}
function parse(b){
 strict(b,baseFields)
 const warehouse_id=integer(b.warehouse_id,1,Number.MAX_SAFE_INTEGER)
 if(b.parent_uid!==null&&(typeof b.parent_uid!=='string'||!uid.test(b.parent_uid)))fail('storage_batch_scope')
 const parent_uid=b.parent_uid,prefix=prefixText(b.prefix,40),name_prefix=prefixText(b.name_prefix,150)
 if(/[\/\\]/.test(prefix))fail('storage_batch_invalid')
 const from=integer(b.from,0,MAX_NUMBER),to=integer(b.to,0,MAX_NUMBER),padding=integer(b.padding,1,6)
 if(to<from)fail('storage_batch_range')
 if(to-from+1>MAX_BATCH)fail('storage_batch_limit',413)
 const rows=Array.from({length:to-from+1},(_,i)=>{
  const serial=String(from+i).padStart(padding,'0'),code=prefix+serial,name=name_prefix?name_prefix+' '+serial:code
  if(code.length>40||name.length>160)fail('storage_batch_length')
  return {number:from+i,serial,code,name}
 })
 return {input:{warehouse_id,parent_uid,prefix,from,to,padding,name_prefix},rows}
}
function evaluate(parsed,context){
 const b=parsed.input
 const w=get('SELECT id,code,name,archived,revision FROM inventory_warehouses WHERE id=?',b.warehouse_id)
 if(!w)fail('storage_batch_scope',404)
 const p=b.parent_uid?get('SELECT uid,warehouse_id,parent_uid,kind,code,name,path,archived,revision FROM storage_locations WHERE uid=?',b.parent_uid):null
 if(w.archived||b.parent_uid&&(!p||p.archived||p.kind==='bin'||p.warehouse_id!==w.id))fail('storage_batch_scope',409)
 const rows=parsed.rows.map(r=>{
  const path=(p?p.path:w.code)+' / '+r.code
  if(path.length>400)fail('storage_batch_length')
  const existing=get('SELECT uid,code,name,path,kind,archived,revision FROM storage_locations WHERE warehouse_id=? AND coalesce(parent_uid,\'\')=? AND code_key=?',w.id,p?.uid??'',r.code.toLowerCase())||null
  return {...r,path,existing:existing?{...existing,archived:!!existing.archived}:null}
 })
 const used=get('SELECT count(*) n FROM storage_locations').n,available=Math.max(0,MAX_ADDRESSES-used),collisions=rows.filter(r=>r.existing).length,can_create=collisions===0&&rows.length<=available
 const preview_sha256=hash(['storage-location-batch-v1',context,b,w,p,used,rows])
 return {preview_sha256,input:b,warehouse:w,parent:p,rows,summary:{count:rows.length,collisions,archived_collisions:rows.filter(r=>r.existing?.archived).length,available,can_create},limits:STORAGE_BATCH_LIMITS}
}
export const previewLocationBatch=(input,context)=>evaluate(parse(input),context)
export function createLocationBatch(body,context,actor){
 strict(body,[...baseFields,'request_id','preview_sha256','confirmed'])
 if(body.confirmed!==true||typeof body.request_id!=='string'||!uid.test(body.request_id)||typeof body.preview_sha256!=='string'||!/^[a-f0-9]{64}$/.test(body.preview_sha256))fail('storage_batch_confirmation')
 const parsed=parse(Object.fromEntries(baseFields.map(k=>[k,body[k]]))),fingerprint=hash([context,parsed.input,body.preview_sha256])
 return tx(()=>{
  const prior=get('SELECT fingerprint,result FROM storage_location_batches WHERE request_id=?',body.request_id)
  if(prior){if(prior.fingerprint!==fingerprint)fail('storage_batch_request_conflict',409);return {...JSON.parse(prior.result),replayed:true}}
  const review=evaluate(parsed,context)
  if(review.preview_sha256!==body.preview_sha256)fail('storage_batch_stale',409)
  if(!review.summary.can_create)fail(review.summary.collisions?'storage_batch_collision':'storage_batch_capacity',409)
  const locations=review.rows.map(r=>{
   const {location}=createLocation({warehouse_id:parsed.input.warehouse_id,parent_uid:parsed.input.parent_uid,kind:'bin',code:r.code,name:r.name})
   if(location.code!==r.code||location.path!==r.path||location.kind!=='bin')throw Error('Created address did not match its reviewed identity.')
   return location
  })
  const result={request_id:body.request_id,created:locations.length,locations,replayed:false}
  if(Number(run('INSERT INTO storage_location_batches(request_id,fingerprint,preview_sha256,actor_id,actor,created_at,scope,result) VALUES(?,?,?,?,?,?,?,?)',body.request_id,fingerprint,body.preview_sha256,actor.id??null,String(actor.name||'Shop operator').slice(0,160),now(),JSON.stringify(parsed.input),JSON.stringify(result)).changes)!==1)throw Error('Missing storage batch receipt')
  return result
 })
}
export function batchLocationLabels(body,rawOrigin,tenantSlug=''){
 strict(body,['uids'])
 const ids=body.uids
 if(!Array.isArray(ids)||!ids.length||ids.length>MAX_BATCH||new Set(ids).size!==ids.length||ids.some(x=>typeof x!=='string'||!uid.test(x)))fail('storage_batch_labels_invalid')
 let origin
 try{const u=new URL(rawOrigin);if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.pathname!=='/'||u.search||u.hash||u.origin.length>300)throw Error();origin=u.origin}
 catch{fail('storage_batch_origin',409)}
 const shop=typeof tenantSlug==='string'&&/^[a-zA-Z0-9_-]{1,80}$/.test(tenantSlug)?'?shop='+encodeURIComponent(tenantSlug):''
 let size=0
 const labels=ids.map(id=>{
  const l=readLocation(id)
  if(l.kind!=='bin'||l.archived||l.warehouse_archived)fail('storage_batch_labels_scope',409)
  const url=origin+'/#/storage/'+l.uid+shop
  const image='data:image/svg+xml;base64,'+Buffer.from(qrSvg(url,{size:180,label:l.path})).toString('base64')
  size+=Buffer.byteLength(image)
  if(size>MAX_LABEL_BYTES)fail('storage_batch_labels_limit',413)
  return {uid:l.uid,code:l.code,name:l.name,path:l.path,url,image}
 })
 return {labels}
}
