import crypto from 'node:crypto'
import {get,run,tx,now,all} from './db.mjs'

const alphabet='0123456789ABCDEFGHJKMNPQRSTVWXYZ'
export const orderCodePattern=/^E(?:[0-9A-HJKMNP-TV-Z]{22}|[0-9A-HJKMNP-TV-Z]{31}[048CGMRW])$/
export const validOrderCode=v=>typeof v==='string'&&orderCodePattern.test(v)
export const orderCodeLocator=v=>validOrderCode(v)?v.slice(1,7):null
export function crockford(bytes){
 let word=0,bits=0,out=''
 for(const b of bytes){word=(word<<8)|b;bits+=8;while(bits>=5){bits-=5;out+=alphabet[(word>>>bits)&31]}}
 if(bits)out+=alphabet[(word<<(5-bits))&31]
 return out
}
const digest=code=>crypto.createHash('sha256').update(code).digest('hex')
const rowFor=id=>get('SELECT * FROM order_code_identities WHERE job_id=?',id)
// Twenty-three characters: version + unchanged tenant locator + 80-bit HMAC.
 // Earlier 33-character v1 identities remain valid; the stored digest determines
 // which derivation to use, without schema changes or read-time writes.
const derive=(r,ctx,v=2)=>'E'+r.locator+crockford(crypto.createHmac('sha256',ctx.secret).update(JSON.stringify(['eskiz:order-code:v'+v,ctx.slug,r.locator,r.job_id,r.nonce])).digest().subarray(0,v===1?16:10))
const equal=(a,b)=>a.length===b.length&&crypto.timingSafeEqual(Buffer.from(a),Buffer.from(b))
const verifiedCode=(r,ctx)=>[derive(r,ctx),derive(r,ctx,1)].find(value=>equal(digest(value),r.digest))
import {normalizeOrderSuffix} from '../public/js/shared/order-code-format.js'
export {normalizeOrderSuffix}
// Keyed per-tenant index; no plaintext partial bearer, no new user-facing
// identifier. A different installation secret/tenant invalidates the index.
const suffixKeyId=ctx=>crypto.createHmac('sha256',ctx.secret).update(JSON.stringify(['eskiz:order-suffix-index:v1',ctx.slug,ctx.locator])).digest('hex')
const suffixDigest=(value,ctx)=>crypto.createHmac('sha256',ctx.secret).update(JSON.stringify(['eskiz:order-suffix:v1',ctx.slug,ctx.locator,value])).digest('hex')
const indexIdentity=(r,code,ctx,key=suffixKeyId(ctx))=>run(`INSERT INTO order_code_suffix_index(job_id,identity_digest,key_id,suffix_digest) VALUES(?,?,?,?)
 ON CONFLICT(job_id) DO UPDATE SET identity_digest=excluded.identity_digest,key_id=excluded.key_id,suffix_digest=excluded.suffix_digest`,r.job_id,r.digest,key,code?suffixDigest(code.slice(-4),ctx):null)
// Backfill only incomplete/stale derived index entries; old full codes remain
// completely unchanged. A NULL suffix marks an identity that fails verification
// for this key, and will be rechecked if the key/identity changes. Bounded batches
// keep historic migrations safe and incomplete searches fail closed.
export function backfillOrderSuffixIndex(ctx,{limit=20000}={}){
 if(!ctx?.secret||!ctx?.slug||!ctx.locator)return true
 const key=suffixKeyId(ctx)
 return tx(()=>{
  const rows=all(`SELECT c.* FROM order_code_identities c LEFT JOIN order_code_suffix_index i ON i.job_id=c.job_id
   WHERE c.locator=? AND (i.job_id IS NULL OR i.identity_digest<>c.digest OR i.key_id<>?) ORDER BY c.job_id LIMIT ?`,ctx.locator,key,limit+1)
  for(const r of rows.slice(0,limit))indexIdentity(r,verifiedCode(r,ctx)||null,ctx,key)
  return rows.length<=limit
 })
}
// Last four are only a search hint, never a credential. Query the hashed
// index, verify every candidate against the actual full code/HMAC and expose
// only operational descriptions, not the bearer. No partial ambiguous result.
export function lookupOrderSuffix(value,ctx,{scanLimit=20000,resultLimit=50}={}){
 const suffix=normalizeOrderSuffix(value),matches=[]
 if(!suffix||!ctx?.secret||!ctx?.slug||!ctx.locator)return {matches,truncated:false}
 if(!backfillOrderSuffixIndex(ctx,{limit:scanLimit}))return {matches,truncated:true}
 const rows=all(`SELECT c.*,j.job_number,j.title,j.stage,j.status,j.created_at,co.name AS customer
    FROM order_code_suffix_index i JOIN order_code_identities c ON i.job_id=c.job_id AND i.identity_digest=c.digest
    JOIN jobs j ON j.id=c.job_id LEFT JOIN contacts co ON co.id=j.contact_id
    WHERE i.key_id=? AND i.suffix_digest=? AND c.locator=? ORDER BY c.job_id DESC LIMIT ?`,suffixKeyId(ctx),suffixDigest(suffix,ctx),ctx.locator,resultLimit+1)
 if(rows.length>resultLimit)return {matches:[],truncated:true}
 for(const r of rows){
   const code=verifiedCode(r,ctx)
   if(!code||code.slice(-4)!==suffix)return {matches:[],truncated:true}
   matches.push({kind:'order',code:String(r.job_number??'').slice(0,200),label:String(r.title??'').slice(0,200),customer:String(r.customer??'').slice(0,200),stage:r.stage,status:r.status,created_at:r.created_at,href:'#/work-order/job/'+r.job_id})
 }
 return {matches,truncated:false}
}
export function orderCode(id,ctx){
 const r=rowFor(id);if(!r||!ctx?.secret||!ctx?.slug||!ctx.locator||r.locator!==ctx.locator)return null
 const code=verifiedCode(r,ctx)
 return code?{code,generation:r.public_generation}:null
}
// The caller's job/tracking transaction contains this write. A missing registry
// locator prevents allocation; existing identities are never mutated by a read.
export function allocateOrderCode(id,ctx,{rotate=false,publicGeneration=null}={}){
 if(!ctx?.secret||!ctx?.slug||typeof ctx.locator!=='string'||!/^[0-9A-HJKMNP-TV-Z]{6}$/.test(ctx.locator))return null
 return tx(()=>{
  const prev=rowFor(id)
  if(prev&&!rotate){
   const current=orderCode(id,ctx)
   if(!current)return null
   if(publicGeneration!==null)run('UPDATE order_code_identities SET public_generation=? WHERE job_id=?',publicGeneration,id)
   indexIdentity(prev,current.code,ctx)
   return orderCode(id,ctx)
  }
  for(let attempt=0;attempt<8;attempt++){
   const r={job_id:id,locator:ctx.locator,nonce:crypto.randomBytes(32).toString('hex')}
   const code=derive(r,ctx),hash=digest(code)
   // Even an astronomically unlikely collision must not alias an order or
   // return the same code after explicit rotation. The UNIQUE index and the
   // surrounding immediate transaction provide the final concurrency guard.
   if(get('SELECT 1 FROM order_code_identities WHERE digest=?',hash))continue
   if(prev)run('UPDATE order_code_identities SET locator=?,nonce=?,digest=?,public_generation=?,changed_at=? WHERE job_id=?',r.locator,r.nonce,hash,publicGeneration,now(),id)
   else run('INSERT INTO order_code_identities(job_id,locator,nonce,digest,public_generation,changed_at) VALUES(?,?,?,?,?,?)',id,r.locator,r.nonce,hash,publicGeneration,now())
   indexIdentity({...r,digest:hash},code,ctx)
   return {code,generation:publicGeneration}
  }
  throw Error('Order code allocation failed.')
 })
}
export function lookupOrderCode(code,ctx){
 if(!validOrderCode(code)||!ctx?.secret||!ctx?.slug)return null
 const r=get(`SELECT c.*,j.job_number,j.title FROM order_code_identities c JOIN jobs j ON j.id=c.job_id WHERE c.locator=? AND c.digest=?`,orderCodeLocator(code),digest(code))
 if(!r||!equal(derive(r,ctx,code.length===33?1:2),code))return null
 return {id:r.job_id,code,number:r.job_number,title:r.title,generation:r.public_generation}
}
