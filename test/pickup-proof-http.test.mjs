import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync,readFileSync,readdirSync,rmSync,mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { createHttpTestServer } from './helpers/http-test-server.mjs'
import { readDemoEmail } from './helpers/demo-credentials.mjs'
import {initOrderTrackingSchema,projectOrderStage} from '../lib/order-tracking-schema.mjs'

test('manager pickup proof is tenant-bound, verified explicitly, revocable and single-use without changing logistics',{timeout:120000},async()=>{
 const temp=mkdtempSync(join(tmpdir(),'eskiz-pickup-proof-')),dest=join(temp,'demo'),server=await createHttpTestServer();let db,control,other
 try{
  const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:90000});assert.equal(built.status,0,built.stderr)
  const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000';env.PSC_CUSTOMER_LANGUAGE='ru'
  const slug=readdirSync(join(dest,'data/tenants'))[0]
  control=new DatabaseSync(join(dest,'data/control.db'));control.exec('PRAGMA busy_timeout=5000')
  db=new DatabaseSync(join(dest,'data/tenants',slug,'eskiz.db'));db.exec('PRAGMA busy_timeout=5000;PRAGMA foreign_keys=ON')
  const member=control.prepare('SELECT * FROM members LIMIT 1').get()
  const token=(tenant,role,name)=>{const memberId=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(tenant,name,name+'@example.test',member.password_hash,role,'active').lastInsertRowid);const key='tracking-fixture-'+name;control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(key,tenant,memberId,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19));return 'psc_session='+key}
  const staff=token(member.tenant_id,'staff','tracking-staff'),manager=token(member.tenant_id,'manager','tracking-manager')
  const contact=Number(db.prepare('INSERT INTO contacts(name,email,notes) VALUES(?,?,?)').run('PICKUP_PRIVATE_CUSTOMER','secret@example.test','PICKUP_PRIVATE_CONTACT_NOTE').lastInsertRowid)
  const otherContact=Number(db.prepare('INSERT INTO contacts(name) VALUES(?)').run('PICKUP_PRIVATE_OTHER_CUSTOMER').lastInsertRowid)
  const job=Number(db.prepare('INSERT INTO jobs(contact_id,job_number,title,status,stage,notes,assigned_to) VALUES(?,?,?,?,?,?,?)').run(contact,'JOB-PICKUP','PICKUP_PRIVATE_TITLE','active','production','PICKUP_PRIVATE_NOTE','PICKUP_PRIVATE_STAFF').lastInsertRowid)
  const noCustomer=Number(db.prepare('INSERT INTO jobs(job_number,title) VALUES(?,?)').run('TRACK-NO-CUSTOMER','Internal').lastInsertRowid)
  const jobRows=()=>JSON.stringify(db.prepare('SELECT * FROM jobs ORDER BY id').all())
  await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
  const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password:readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/Password: (.+)/)[1]})});assert.equal(login.status,200)
  const owner=login.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ')
  const request=(path,{cookie=owner,body,method=body?'POST':'GET',headers={}}={})=>fetch(new URL(path,server.base),{method,redirect:'manual',headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{}),...headers},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(10000)})
  const ep='/api/jobs/'+job+'/pickup-proof',verifyPath=ep+'/verify'
  const status=async(p=ep,cookie=manager)=>{const r=await request(p,{cookie});assert.equal(r.status,200,await r.clone().text());assert.match(r.headers.get('cache-control'),/no-store/);return r.json()}
  const mutate=(action,generation,extra={},cookie=manager)=>request(ep,{cookie,body:{action,generation,request_id:'pickup-'+action+'-'+generation,...extra}})
  const verification=(code,generation,cookie=manager,p=verifyPath)=>request(p,{cookie,body:{code,generation}})
  const parseOk=async r=>{assert.equal(r.status,200,await r.clone().text());return r.json()}
  assert.equal((await request(ep,{cookie:null})).status,401)
  assert.equal((await request(ep,{cookie:staff})).status,403)
  assert.equal((await verification('PK-AAAA-AAAA-AAAA-AAAA',1,staff)).status,403)
  assert.equal((await mutate('issue',0,{customer_id:contact,customer_checked:true},staff)).status,403)
  let state=await status();assert.equal(state.state,'absent');assert.equal(state.reason_code,'pickup_not_ready');assert.equal(state.can_issue,false)
  assert.equal((await mutate('issue',0,{customer_id:contact,customer_checked:true})).status,409)
  const moved=await request('/api/jobs/'+job+'/stage',{cookie:manager,method:'PATCH',body:{stage:'shipping'}});assert.equal(moved.status,200,await moved.clone().text())
  assert.equal((await status()).can_issue,true)
  const missingIdentity=await mutate('issue',0,{customer_id:contact,customer_checked:false});assert.equal(missingIdentity.status,400)
  const wrongCustomer=await mutate('issue',0,{customer_id:otherContact,customer_checked:true});assert.equal(wrongCustomer.status,409)
  const created=await parseOk(await mutate('issue',0,{customer_id:contact,customer_checked:true}))
  assert.equal(created.state,'active');assert.match(created.code,/^PK-(?:[0-9A-F]{4}-){3}[0-9A-F]{4}$/);assert.match(created.qr,/^data:image\/svg\+xml;base64,/);assert.equal(created.generation,1)
  assert.equal((await status()).code,undefined);assert.equal((await status()).qr,undefined)
  const repeatIssue=await parseOk(await mutate('issue',0,{customer_id:contact,customer_checked:true}))
  assert.equal(repeatIssue.replayed,true);assert.equal(repeatIssue.code,created.code)
  assert.equal((await verification('PK-FFFF-FFFF-FFFF-FFFF',1)).status,403)
  assert.equal((await verification('A'.repeat(43),1)).status,400)
  const publicStatus=await parseOk(await request('/api/jobs/'+job+'/order-tracking',{body:{action:'create',generation:0}}))
  const trackingBearer=new URLSearchParams(new URL(publicStatus.url).hash.slice(1)).get('k')
  assert.equal((await verification(trackingBearer,1,owner)).status,400)
  const publicURL=new URL(publicStatus.url)
  assert.equal((await request(publicURL.pathname+publicURL.search,{cookie:null,body:{k:created.code}})).status,404)
  const noCustomerIssue=await request('/api/jobs/'+noCustomer+'/pickup-proof',{body:{action:'issue',generation:0,request_id:'missing-customer',customer_id:contact,customer_checked:true}})
  assert.equal(noCustomerIssue.status,409)

  assert.equal((await verification(created.code,0)).status,409)
  const good=await parseOk(await verification('ESKIZ-PICKUP:'+created.code,1));assert.equal(good.verified,true)
  assert.equal(db.prepare('SELECT count(*) n FROM pickup_receipts').get().n,0)
  assert.equal(db.prepare('SELECT consumed_at FROM pickup_challenges WHERE job_id=?').get(job).consumed_at,null)
  // Clone exact challenge to another tenant, then verify the same code. Tenant HMAC must fail.
  const second=Number(control.prepare('INSERT INTO tenants(slug,shop_name,owner_email,password_hash,embed_key) VALUES(?,?,?,?,?)').run('pickup-other','Other fixture','pickup-other@example.test',member.password_hash,'pickup-other-key').lastInsertRowid)
  const otherCookie=token(second,'owner','pickup-other-owner');mkdirSync(join(dest,'data/tenants/pickup-other'))
  db.prepare('VACUUM INTO ?').run(join(dest,'data/tenants/pickup-other/eskiz.db'))
  assert.equal((await status(ep,otherCookie)).state,'active');assert.equal((await verification(created.code,1,otherCookie)).status,403)
  const rotated=await parseOk(await mutate('rotate',1,{customer_id:contact,customer_checked:true}))
  assert.equal(rotated.generation,2);assert.notEqual(rotated.code,created.code)
  assert.equal((await verification(created.code,2)).status,403)
  assert.equal((await mutate('revoke',1)).status,409)
  const revoked=await parseOk(await mutate('revoke',2));assert.equal(revoked.state,'revoked')
  assert.equal((await verification(rotated.code,2)).status,409)
  let current=await parseOk(await mutate('rotate',3,{customer_id:contact,customer_checked:true}))
  db.prepare('UPDATE jobs SET contact_id=? WHERE id=?').run(otherContact,job)
  db.prepare('UPDATE jobs SET contact_id=? WHERE id=?').run(contact,job)
  assert.equal((await status()).state,'revoked');assert.equal((await verification(current.code,current.generation)).status,409)
  current=await parseOk(await mutate('rotate',(await status()).generation,{customer_id:contact,customer_checked:true}))
  db.prepare("UPDATE jobs SET stage='prepress' WHERE id=?").run(job)
  db.prepare("UPDATE jobs SET stage='shipping' WHERE id=?").run(job)
  assert.equal((await status()).state,'revoked');assert.equal((await verification(current.code,current.generation)).status,409)
  // Expiry remains fail-closed and independent of the customer status bearer.
  current=await parseOk(await mutate('rotate',(await status()).generation,{customer_id:contact,customer_checked:true}))
  db.prepare("UPDATE pickup_challenges SET expires_at='2001-01-01 00:00:00' WHERE job_id=?").run(job)
  assert.equal((await status()).state,'expired');assert.equal((await verification(current.code,current.generation)).status,409)
  current=await parseOk(await mutate('rotate',(await status()).generation,{customer_id:contact,customer_checked:true}))
  const jobBefore=jobRows(),shippingBefore=db.prepare('SELECT count(*) n FROM shipping_records').get().n,stockBefore=db.prepare('SELECT count(*) n FROM inventory_documents').get().n,paymentBefore=db.prepare('SELECT count(*) n FROM payments').get().n
  const confirmBody={customer_id:contact,code:current.code,recipient_checked:true,actual_collection:true}
  assert.equal((await mutate('confirm',current.generation,{...confirmBody,actual_collection:false})).status,400)
  assert.equal((await mutate('confirm',current.generation,{...confirmBody,code:'PK-FFFF-FFFF-FFFF-FFFF'})).status,403)
  const collection=await parseOk(await mutate('confirm',current.generation,confirmBody))
  assert.equal(collection.state,'collected');assert.match(collection.receipt.number,/^REC-/);assert.equal(collection.receipt.identity_checked,true);assert.equal(collection.code,null)
  const again=await parseOk(await mutate('confirm',current.generation,confirmBody));assert.equal(again.replayed,true);assert.deepEqual(again.receipt,collection.receipt)
  assert.equal((await mutate('confirm',current.generation,{...confirmBody,request_id:'another-confirm'})).status,409)
  assert.equal((await mutate('rotate',current.generation,{customer_id:contact,customer_checked:true})).status,409)
  assert.equal((await verification(current.code,current.generation)).status,409)
  assert.equal(db.prepare('SELECT count(*) n FROM pickup_receipts').get().n,1)
  assert.equal(jobRows(),jobBefore);assert.equal(db.prepare('SELECT count(*) n FROM shipping_records').get().n,shippingBefore);assert.equal(db.prepare('SELECT count(*) n FROM inventory_documents').get().n,stockBefore);assert.equal(db.prepare('SELECT count(*) n FROM payments').get().n,paymentBefore)
  const allPickupTables=['pickup_challenges','pickup_receipts','pickup_events','pickup_requests']
  for(const table of allPickupTables){const serialized=JSON.stringify(db.prepare('SELECT * FROM '+table).all());for(const code of [created.code,rotated.code,current.code])assert(!serialized.includes(code),table)}
  assert.throws(()=>db.prepare('DELETE FROM pickup_receipts').run(),/immutable/)
  assert.throws(()=>db.prepare('UPDATE pickup_events SET actor=?').run('Other'),/immutable/)
  // An existing dated logistics pickup invalidates a pending challenge and
  // blocks the new proof rather than claiming the same full handover twice.
  const job2=Number(db.prepare("INSERT INTO jobs(contact_id,job_number,title,status,stage) VALUES(?, 'PICKUP-LOGISTICS','Other','active','shipping')").run(contact).lastInsertRowid)
  const ep2='/api/jobs/'+job2+'/pickup-proof',g2=await parseOk(await request(ep2,{body:{action:'issue',generation:0,request_id:'pickup-logistics-issue',customer_id:contact,customer_checked:true}}))
  db.prepare('INSERT INTO shipping_scopes(scope,revision) VALUES(?,1)').run('job:'+job2)
  db.prepare("INSERT INTO shipping_records(scope,job_id,kind,tracking_number,dispatched_on,status) VALUES(?,?,'pickup','LOGISTICS-REC','2026-01-01','recorded')").run('job:'+job2,job2)
  const duplicate=await status(ep2);assert.equal(duplicate.state,'revoked');assert.equal(duplicate.reason_code,'pickup_already_recorded');assert.equal(duplicate.can_issue,false)
  assert.equal((await verification(g2.code,g2.generation,owner,ep2+'/verify')).status,409)
  assert.equal((await request(ep2,{body:{action:'rotate',generation:duplicate.generation,request_id:'pickup-logistics-rotate',customer_id:contact,customer_checked:true}})).status,409)
  const job3=Number(db.prepare("INSERT INTO jobs(contact_id,job_number,title,status,stage) VALUES(?, 'PICKUP-DELETE','Delete fixture','active','shipping')").run(contact).lastInsertRowid),ep3='/api/jobs/'+job3+'/pickup-proof'
  const g3=await parseOk(await request(ep3,{body:{action:'issue',generation:0,request_id:'pickup-delete-issue',customer_id:contact,customer_checked:true}}))
  db.prepare('DELETE FROM jobs WHERE id=?').run(job3)
  db.prepare("INSERT INTO jobs(id,contact_id,job_number,title,status,stage) VALUES(?,?,'PICKUP-REUSED','Reused fixture','active','shipping')").run(job3,contact)
  assert.equal((await status(ep3)).state,'absent');assert.equal((await verification(g3.code,g3.generation,owner,ep3+'/verify')).status,409)
  assert.equal(db.prepare("SELECT count(*) n FROM pickup_events WHERE reason='job_deleted'").get().n,1)
  let limited=false;for(let i=0;i<35;i++){const r=await verification('PK-AAAA-AAAA-AAAA-AAAA',1,owner);if(r.status===429){assert.match(r.headers.get('cache-control'),/no-store/);assert(r.headers.get('retry-after'));limited=true;break}assert([400,403,409].includes(r.status))}
  assert(limited,'authenticated code verification is rate limited across jobs')

 }finally{other?.close();db?.close();control?.close();await server.close();rmSync(temp,{recursive:true,force:true,maxRetries:10,retryDelay:200})}
})
