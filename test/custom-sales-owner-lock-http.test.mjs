import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {dirname,join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {readFileSync} from 'node:fs'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'

test('owner responsibility reassignment serializes exact session revocation with tenant commit',{timeout:150000},async()=>{
 const f=await makeStatsFixture({ESKIZ_CUSTOM_ACCESS_PILOT:'1'});let control
 try{
  const path=f.db.prepare('PRAGMA database_list').all().find(x=>x.name==='main').file
  control=new DatabaseSync(join(dirname(path),'../..','control.db'));control.exec('PRAGMA busy_timeout=0')
  const call=async(method,path,body,cookie)=>fetch(f.server.base+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)})
  const ownerEmail=control.prepare("SELECT email FROM members WHERE role='owner' ORDER BY id LIMIT 1").get().email
  const login=async()=>{const r=await call('POST','/api/auth/login',{email:ownerEmail,password:f.secrets[1]},'');assert.equal(r.status,200);return r.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]}
  const token=cookie=>cookie.split('=')[1]
  const uid=f.db.prepare('SELECT order_uid FROM sales_order_identities ORDER BY job_id LIMIT 1').get().order_uid
  await f.expect(201,'/production/departments',{code:'SALE-LOCK',name:'Sales lock'})
  const url='/api/custom-access/orders/'+uid+'/responsibility'
  const body={revision:0,member_id:null,department_code:'SALE-LOCK'}
  // External writer already owns control lock and revokes before authorization obtains it.
  const owner1=await login()
  control.exec('BEGIN IMMEDIATE')
  control.prepare('DELETE FROM sessions WHERE token=?').run(token(owner1))
  const stale=call('PATCH',url,body,owner1)
  await delay(250)
  control.exec('COMMIT')
  assert.ok([401,403].includes((await stale).status))
  assert.equal(f.db.prepare('SELECT count(*) n FROM sales_order_responsibility WHERE order_uid=?').get(uid).n,0)
  assert.equal(f.db.prepare('SELECT count(*) n FROM sales_order_responsibility_events WHERE order_uid=?').get(uid).n,0)

  // A fresh request holds control while waiting for the tenant lock. An independent
  // connection cannot revoke the session between validation and canonical tenant commit.
  const owner2=await login()
  f.db.exec('BEGIN IMMEDIATE')
  const pending=call('PATCH',url,body,owner2)
  let blocked=false
  for(let n=0;n<40&&!blocked;n++){
   await delay(50)
   try{control.exec('BEGIN IMMEDIATE');control.exec('ROLLBACK')}catch(e){if(!/database is locked/.test(e.message))throw e;blocked=true}
  }
  assert(blocked,'responsibility request must hold control lock while tenant write waits')
  assert.throws(()=>control.prepare('DELETE FROM sessions WHERE token=?').run(token(owner2)),/database is locked/)
  f.db.exec('COMMIT')
  const committed=await pending;assert.equal(committed.status,200,await committed.clone().text())
  assert.equal((await committed.json()).responsibility.revision,1)
  assert.equal(control.prepare('DELETE FROM sessions WHERE token=?').run(token(owner2)).changes,1)
  assert.equal(f.db.prepare('SELECT revision FROM sales_order_responsibility WHERE order_uid=?').get(uid).revision,1)
  assert.equal(f.db.prepare('SELECT count(*) n FROM sales_order_responsibility_events WHERE order_uid=?').get(uid).n,1)
  const denied=await call('PATCH',url,{revision:1,member_id:null,department_code:null},owner2)
  assert.ok([401,403].includes(denied.status))
  assert.equal(f.db.prepare('SELECT revision FROM sales_order_responsibility WHERE order_uid=?').get(uid).revision,1)
 }finally{
  try{control?.exec('ROLLBACK')}catch{};try{f.db.exec('ROLLBACK')}catch{}
  control?.close();await f.close()
 }
})
