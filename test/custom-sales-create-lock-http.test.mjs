import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'
import {dirname,join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'

test('custom order creation fresh session and role lock serialize with tenant commit and retry',{timeout:150000},async()=>{
 const f=await makeStatsFixture({ESKIZ_CUSTOM_ACCESS_PILOT:'1'});let control
 try{
  const path=f.db.prepare('PRAGMA database_list').all().find(x=>x.name==='main').file
  control=new DatabaseSync(join(dirname(path),'../..','control.db'));control.exec('PRAGMA busy_timeout=0')
  const call=async(method,path,body,cookie)=>fetch(f.server.base+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)})
  const roleReply=await call('POST','/api/custom-access/roles',{name:'Lock sales',grants:[{id:'sales.orders.read',scope:'own'},{id:'sales.contacts.read',scope:'own'},{id:'sales.orders.create',scope:'own'}]},f.owner);assert.equal(roleReply.status,201)
  const role=(await roleReply.json()).role,password='Synthetic-Lock-Create-Password-27',email='lock-sales@example.test'
  const accountReply=await call('POST','/api/custom-access/accounts',{name:'Lock sales',email,password,role_id:role.id,department_codes:[]},f.owner);assert.equal(accountReply.status,201)
  const account=(await accountReply.json()).account,uid=f.db.prepare('SELECT contact_uid FROM sales_contact_identities ORDER BY contact_id LIMIT 1').get().contact_uid
  assert.equal((await call('PATCH','/api/custom-access/contacts/'+uid+'/responsibility',{revision:0,member_id:account.id,department_code:null},f.owner)).status,200)
  const login=async()=>{const r=await call('POST','/api/auth/login',{email,password},'');assert.equal(r.status,200);return r.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]}
  const token=cookie=>cookie.split('=')[1]
  const url='/api/custom-workspace/orders'
  const body={request_id:randomUUID(),contact_uid:uid,title:'Synthetic locked order',line_sizes:[{catalog_variant_id:f.variant.id,sku:'PRIVATE-STATS-SKU',sizes:{M:1}}]}
  const jobs=f.db.prepare('SELECT count(*) n FROM jobs').get().n
  const c1=await login()
  control.exec('BEGIN IMMEDIATE')
  control.prepare('DELETE FROM sessions WHERE token=?').run(token(c1))
  const stale=call('POST',url,body,c1)
  await delay(250)
  control.exec('COMMIT')
  assert.ok([401,403].includes((await stale).status))
  assert.equal(f.db.prepare('SELECT count(*) n FROM jobs').get().n,jobs)
  assert.equal(f.db.prepare('SELECT count(*) n FROM custom_sales_order_creations WHERE request_id=?').get(body.request_id).n,0)
  const c2=await login()
  f.db.exec('BEGIN IMMEDIATE')
  const pending=call('POST',url,body,c2)
  let blocked=false
  for(let n=0;n<40&&!blocked;n++){
   await delay(50)
   try{control.exec('BEGIN IMMEDIATE');control.exec('ROLLBACK')}catch(e){if(!/database is locked/.test(e.message))throw e;blocked=true}
  }
  assert(blocked,'creation must hold control lock while tenant write waits')
  assert.throws(()=>control.prepare('DELETE FROM sessions WHERE token=?').run(token(c2)),/database is locked/)
  f.db.exec('COMMIT')
  const committed=await pending;assert.equal(committed.status,201,await committed.clone().text())
  const order=(await committed.json()).order
  assert.equal(control.prepare('DELETE FROM sessions WHERE token=?').run(token(c2)).changes,1)
  assert.equal(f.db.prepare('SELECT count(*) n FROM jobs').get().n,jobs+1)
  assert.ok([401,403].includes((await call('POST',url,body,c2)).status))
  const c3=await login()
  const retry=await call('POST',url,body,c3);assert.equal(retry.status,200)
  assert.deepEqual((await retry.json()).order,order)
  const newBody={...body,request_id:randomUUID()}
  const parallel=await Promise.all([call('POST',url,newBody,c3),call('POST',url,newBody,c3)])
  assert.deepEqual(parallel.map(r=>r.status).sort(),[200,201])
  const payloads=await Promise.all(parallel.map(r=>r.json()))
  assert.equal(payloads[0].order.order_uid,payloads[1].order.order_uid)
  assert.equal(f.db.prepare('SELECT count(*) n FROM jobs').get().n,jobs+2)
 }finally{
  try{control?.exec('ROLLBACK')}catch{};try{f.db.exec('ROLLBACK')}catch{}
  control?.close();await f.close()
 }
})
