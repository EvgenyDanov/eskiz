import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdirSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import {makeIdentityFixture} from './helpers/order-identity-fixture.mjs'
import {tenantStore} from '../lib/db.mjs'
import {lookupOrderSuffix} from '../lib/order-code.mjs'
import {insertSuffixCollision} from './helpers/order-suffix-fixture.mjs'
test('last four are a manager-only collision-aware tenant search, never a public credential or pickup proof',{timeout:120000},async()=>{
 const f=await makeIdentityFixture('https://eskiz.example.com')
 try{
  const path='/api/internal-lookup/suffix',job=await f.expect(200,'/api/jobs',{contact_id:f.contact,title:'Synthetic original customer order'})
  const identity=await f.expect(200,'/api/jobs/'+job.id+'/order-identity'),suffix=identity.number.slice(-4),lookup=(s,cookie=f.manager)=>f.expect(200,path,{suffix:s},cookie)
  assert.equal(identity.number.length,23)
  assert.equal((await f.req(path,{suffix},null)).status,401)
  assert.equal((await f.req(path,{suffix},f.staff)).status,403)
  for(const s of ['123','12345','U123','<b>1','abc\nD',identity.number])assert.equal((await f.req(path,{suffix:s})).status,400)
  assert.equal((await f.req(path+'?shop=other',{suffix})).status,400)
  assert.equal((await f.req(path,{suffix,shop:'other'})).status,400)
  assert.equal((await f.req('/p/order-code',{code:suffix},null)).status,404)
  assert.equal((await f.req('/api/internal-lookup/code',{code:suffix})).status,400)
  assert([400,409].includes((await f.req('/api/jobs/'+job.id+'/pickup-proof/verify',{generation:1,code:suffix})).status))
  const result=await f.req(path,{suffix:suffix.slice(0,2).toLowerCase()+'-'+suffix.slice(2)})
  assert.equal(result.status,200);assert.match(result.headers.get('cache-control'),/no-store/);assert.equal(result.headers.get('referrer-policy'),'no-referrer')
  const single=await result.json();assert.equal(single.matches.length,1);assert.equal(single.matches[0].href,'#/work-order/job/'+job.id);assert.equal(single.matches[0].customer,'PRIVATE_SYNTHETIC_CLIENT');assert(!JSON.stringify(single).includes(identity.number))
  const stored=f.db.prepare('SELECT * FROM order_code_suffix_index WHERE job_id=?').get(job.id);assert.equal(stored.suffix_digest.length,64);assert.notEqual(stored.suffix_digest,suffix)
  const collision=insertSuffixCollision(f,identity.number.slice(1,7))
  const ids=JSON.stringify(f.db.prepare('SELECT * FROM order_code_identities ORDER BY job_id').all())
  assert.equal(f.db.prepare('SELECT count(*) n FROM order_code_suffix_index').get().n,1)
  const ctx={secret:JSON.parse(readFileSync(join(f.dir,'demo','demo-env.json'),'utf8')).PSC_SECRET,slug:f.slug,locator:identity.number.slice(1,7)}
  tenantStore.run({db:f.db,slug:f.slug},()=>{
   assert.deepEqual(lookupOrderSuffix(collision.suffix,ctx,{scanLimit:1}),{matches:[],truncated:true},'partial backfill never presents a sole match')
   assert.deepEqual(lookupOrderSuffix(collision.suffix,ctx,{resultLimit:1}),{matches:[],truncated:true},'result cap never presents a partial match')
  })
  // Simulate older on-disk state that needs backfill after startup.
  for(const row of collision.rows)f.db.prepare('DELETE FROM order_code_suffix_index WHERE job_id=?').run(row.job)
  await f.restart('https://eskiz.example.com')
  assert.equal((await f.expect(200,'/api/jobs/'+job.id+'/order-identity')).public_url,identity.public_url)
  const multiple=await lookup(collision.suffix);assert.equal(multiple.matches.length,2);assert.equal(multiple.truncated,false)
  assert.deepEqual(multiple.matches.map(x=>x.code).sort(),['SUFFIX-A','SUFFIX-B']);assert.deepEqual(multiple.matches.map(x=>x.customer).sort(),['PRIVATE_SYNTHETIC_CLIENT','Synthetic second customer'])
  assert(multiple.matches.every(x=>x.created_at&&x.stage==='production'))
  for(const row of collision.rows)assert(!JSON.stringify(multiple).includes(row.code))
  assert.equal(JSON.stringify(f.db.prepare('SELECT * FROM order_code_identities ORDER BY job_id').all()),ids,'index migration never changes old identities')
  assert.equal(f.db.prepare('SELECT count(*) n FROM order_code_suffix_index').get().n,3)
  // Same copied shop DB/IDs in a different organization never authorize its original locator.
  const owner=f.control.prepare('SELECT * FROM members LIMIT 1').get()
  const t=Number(f.control.prepare('INSERT INTO tenants(slug,shop_name,owner_email,password_hash,embed_key) VALUES(?,?,?,?,?)').run('suffix-other','Other tenant','other-suffix@example.test',owner.password_hash,'other-suffix-key').lastInsertRowid)
  const m=Number(f.control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(t,'Other Owner','suffix-other-owner@example.test',owner.password_hash,'owner','active').lastInsertRowid)
  const key='suffix-other-fixture';f.control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(key,t,m,'2099-01-01 00:00:00');mkdirSync(join(f.dir,'demo','data','tenants','suffix-other'));f.db.prepare('VACUUM INTO ?').run(join(f.dir,'demo','data','tenants','suffix-other','eskiz.db'))
  assert.deepEqual(await lookup(collision.suffix,'psc_session='+key),{matches:[],truncated:false})
  const stateBefore=f.db.prepare('SELECT count(*) n FROM pickup_receipts').get().n
  await f.expect(200,'/api/jobs/'+job.id+'/order-tracking',{action:'revoke',generation:1})
  assert.equal((await lookup(suffix)).matches.some(x=>x.href==='#/work-order/job/'+job.id),true)
  const rotated=await f.expect(200,'/api/jobs/'+job.id+'/order-tracking',{action:'rotate',generation:2})
  assert.notEqual(rotated.number,identity.number)
  if(rotated.number.slice(-4)!==suffix)assert.equal((await lookup(suffix)).matches.some(x=>x.href==='#/work-order/job/'+job.id),false)
  assert.equal((await lookup(rotated.number.slice(-4))).matches.some(x=>x.href==='#/work-order/job/'+job.id),true)
  assert.equal((await f.req('/p/order-code',{code:identity.number},null)).status,404)
  assert.equal((await f.expect(200,'/p/order-code',{code:rotated.number},null)).number,rotated.number)
  assert.equal(f.db.prepare('SELECT count(*) n FROM pickup_receipts').get().n,stateBefore)
 }finally{await f.close()}
})
