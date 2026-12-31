import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'
import {tenantStore} from '../lib/db.mjs'
import {initOrderCodeSchema} from '../lib/order-code-schema.mjs'
import {allocateOrderCode,orderCode,lookupOrderCode,crockford,validOrderCode,orderCodeLocator} from '../lib/order-code.mjs'
import {normalizeUnifiedOrderCode,groupUnifiedOrderCode} from '../public/js/shared/order-code-format.js'
import {parseInternalLookup} from '../public/js/shared/internal-lookup-code.js'
const ctx={secret:'synthetic-secret',slug:'test-shop',locator:'Q1W2E3'},oldNonce='de'.repeat(32)
const derive=(job,nonce,v)=>'E'+ctx.locator+crockford(crypto.createHmac('sha256',ctx.secret).update(JSON.stringify(['eskiz:order-code:v'+v,ctx.slug,ctx.locator,job,nonce])).digest().subarray(0,v===1?16:10))
const hash=code=>crypto.createHash('sha256').update(code).digest('hex')
test('short code keeps 80-bit Crockford bearer, legacy identities, exact lookup and bounded digest collision retries',()=>{
 const db=new DatabaseSync(':memory:')
 try{
  db.exec('PRAGMA foreign_keys=ON; CREATE TABLE jobs(id INTEGER PRIMARY KEY,job_number TEXT,title TEXT); INSERT INTO jobs VALUES(1,\'JOB-1\',\'Old\'),(2,\'JOB-2\',\'New\'),(3,\'JOB-3\',\'Collision\'),(4,\'JOB-4\',\'Exhausted\')')
  initOrderCodeSchema(db)
  const insert=(job,nonce,digest,generation=1)=>db.prepare("INSERT INTO order_code_identities(job_id,locator,nonce,digest,public_generation,changed_at) VALUES(?,?,?,?,?,CURRENT_TIMESTAMP)").run(job,ctx.locator,nonce,digest,generation)
  const old=derive(1,oldNonce,1);insert(1,oldNonce,hash(old))
  tenantStore.run({db},()=>{
   assert.equal(old.length,33);assert(validOrderCode(old));assert.equal(orderCode(1,ctx).code,old);assert.equal(allocateOrderCode(1,ctx,{publicGeneration:2}).code,old);assert.equal(lookupOrderCode(old,ctx).generation,2)
   const current=allocateOrderCode(1,ctx,{rotate:true,publicGeneration:3});assert.equal(current.code.length,23);assert(validOrderCode(current.code));assert.equal(lookupOrderCode(old,ctx),null)
   assert.equal(orderCodeLocator(current.code),ctx.locator);assert.equal(lookupOrderCode(current.code,ctx).id,1);assert.equal(lookupOrderCode(current.code,{...ctx,slug:'other'}),null)
   const grouped=groupUnifiedOrderCode(current.code);assert.equal(normalizeUnifiedOrderCode(grouped),current.code);assert.equal(normalizeUnifiedOrderCode(grouped.toLowerCase()),current.code)
   assert.deepEqual(parseInternalLookup('HTTPS://ESKIZ.EXAMPLE.COM/'+current.code,{origins:['https://eskiz.example.com']}),{type:'unified',value:current.code})
   assert.equal(parseInternalLookup('https://evil.example.com/'+current.code,{origins:['https://eskiz.example.com']}).error,'lookup_origin')
   // Preload the exact would-be digest from a deterministic random source, as if
   // another order hit the same truncated HMAC. The durable old record is not touched.
   const collidingNonce='ab'.repeat(32),freshNonce='cd'.repeat(32)
   insert(3,oldNonce,hash(derive(2,collidingNonce,2)))
   const randomBytes=crypto.randomBytes;let calls=0
   try{
    crypto.randomBytes=()=>Buffer.from(calls++===0?collidingNonce:freshNonce,'hex')
    const result=allocateOrderCode(2,ctx);assert.equal(calls,2);assert.equal(result.code,derive(2,freshNonce,2));assert.equal(lookupOrderCode(result.code,ctx).id,2)
    // An explicit rotation can never return the current code, even if the RNG
    // produces the same nonce repeatedly. Exhaustion leaves the original intact.
    calls=0;crypto.randomBytes=()=>{calls++;return Buffer.from(freshNonce,'hex')}
    assert.throws(()=>allocateOrderCode(2,ctx,{rotate:true}),/allocation failed/);assert.equal(calls,8);assert.equal(orderCode(2,ctx).code,result.code)
   }finally{crypto.randomBytes=randomBytes}
  })
 }finally{db.close()}
})
