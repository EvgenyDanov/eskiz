import crypto from 'node:crypto'
import {get,run,tx,now} from './db.mjs'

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
export function orderCode(id,ctx){
 const r=rowFor(id);if(!r||!ctx?.secret||!ctx?.slug||!ctx.locator||r.locator!==ctx.locator)return null
 const code=[derive(r,ctx),derive(r,ctx,1)].find(value=>equal(digest(value),r.digest))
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
