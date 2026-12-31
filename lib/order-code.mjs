import crypto from 'node:crypto'
import {get,run,tx,now} from './db.mjs'

const alphabet='0123456789ABCDEFGHJKMNPQRSTVWXYZ'
export const orderCodePattern=/^E[0-9A-HJKMNP-TV-Z]{6}[0-9A-HJKMNP-TV-Z]{25}[048CGMRW]$/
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
const derive=(r,ctx)=>'E'+r.locator+crockford(crypto.createHmac('sha256',ctx.secret).update(JSON.stringify(['eskiz:order-code:v1',ctx.slug,r.locator,r.job_id,r.nonce])).digest().subarray(0,16))
const equal=(a,b)=>a.length===b.length&&crypto.timingSafeEqual(Buffer.from(a),Buffer.from(b))
export function orderCode(id,ctx){
 const r=rowFor(id);if(!r||!ctx?.secret||!ctx?.slug||!ctx.locator||r.locator!==ctx.locator)return null
 const code=derive(r,ctx)
 if(!equal(digest(code),r.digest))return null
 return {code,generation:r.public_generation}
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
  const r={job_id:id,locator:ctx.locator,nonce:crypto.randomBytes(32).toString('hex')}
  const code=derive(r,ctx)
  if(prev)run('UPDATE order_code_identities SET locator=?,nonce=?,digest=?,public_generation=?,changed_at=? WHERE job_id=?',r.locator,r.nonce,digest(code),publicGeneration,now(),id)
  else run('INSERT INTO order_code_identities(job_id,locator,nonce,digest,public_generation,changed_at) VALUES(?,?,?,?,?,?)',id,r.locator,r.nonce,digest(code),publicGeneration,now())
  return {code,generation:publicGeneration}
 })
}
export function lookupOrderCode(code,ctx){
 if(!validOrderCode(code)||!ctx?.secret||!ctx?.slug)return null
 const r=get(`SELECT c.*,j.job_number,j.title FROM order_code_identities c JOIN jobs j ON j.id=c.job_id WHERE c.locator=? AND c.digest=?`,orderCodeLocator(code),digest(code))
 if(!r||!equal(derive(r,ctx),code))return null
 return {id:r.job_id,code,number:r.job_number,title:r.title,generation:r.public_generation}
}
