import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync,readFileSync,readdirSync,rmSync,mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { createHttpTestServer } from './helpers/http-test-server.mjs'
import { readDemoEmail } from './helpers/demo-credentials.mjs'

test('order tracking is explicitly shared, scoped, read-only, revocable and tenant-safe',{timeout:120000},async()=>{
 const temp=mkdtempSync(join(tmpdir(),'eskiz-tracking-')),dest=join(temp,'demo'),server=await createHttpTestServer();let db,control,other
 try{
  const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:90000});assert.equal(built.status,0,built.stderr)
  const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000';env.PSC_CUSTOMER_LANGUAGE='ru'
  const slug=readdirSync(join(dest,'data/tenants'))[0]
  control=new DatabaseSync(join(dest,'data/control.db'));control.exec('PRAGMA busy_timeout=5000')
  db=new DatabaseSync(join(dest,'data/tenants',slug,'eskiz.db'));db.exec('PRAGMA busy_timeout=5000;PRAGMA foreign_keys=ON')
  const member=control.prepare('SELECT * FROM members LIMIT 1').get()
  const token=(tenant,role,name)=>{const memberId=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(tenant,name,name+'@example.test',member.password_hash,role,'active').lastInsertRowid);const key='tracking-fixture-'+name;control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(key,tenant,memberId,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19));return 'psc_session='+key}
  const staff=token(member.tenant_id,'staff','tracking-staff'),manager=token(member.tenant_id,'manager','tracking-manager')
  const contact=Number(db.prepare('INSERT INTO contacts(name,email,notes) VALUES(?,?,?)').run('SECRET_CUSTOMER','secret@example.test','SECRET_CONTACT_NOTE').lastInsertRowid)
  const otherContact=Number(db.prepare('INSERT INTO contacts(name) VALUES(?)').run('SECRET_OTHER_CUSTOMER').lastInsertRowid)
  const job=Number(db.prepare('INSERT INTO jobs(contact_id,job_number,title,status,stage,notes,assigned_to) VALUES(?,?,?,?,?,?,?)').run(contact,'JOB-TRACK<&','SECRET_TITLE','active','production','SECRET_NOTE','SECRET_STAFF').lastInsertRowid)
  const noCustomer=Number(db.prepare('INSERT INTO jobs(job_number,title) VALUES(?,?)').run('TRACK-NO-CUSTOMER','Internal').lastInsertRowid)
  const jobRows=()=>JSON.stringify(db.prepare('SELECT * FROM jobs ORDER BY id').all())
  const orig=jobRows()
  await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
  const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password:readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/Password: (.+)/)[1]})});assert.equal(login.status,200)
  const owner=login.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ')
  const request=(path,{cookie=owner,body,method=body?'POST':'GET',headers={}}={})=>fetch(new URL(path,server.base),{method,redirect:'manual',headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{}),...headers},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(10000)})
  const ep='/api/jobs/'+job+'/order-tracking'
  const change=(action,generation,cookie=manager)=>request(ep,{cookie,body:{action,generation}})
  const json=async(p,opt)=>{const r=await request(p,opt);assert.equal(r.status,200,await r.clone().text());assert.match(r.headers.get('cache-control'),/no-store/);return r.json()}
  assert.equal((await request(ep,{cookie:null})).status,401)
  assert.equal((await request(ep,{cookie:staff})).status,403)
  assert.equal((await change('create',0,staff)).status,403)
  assert.equal((await request('/api/jobs/900000/order-tracking')).status,404)
  assert.equal((await request('/api/jobs/1.5/order-tracking')).status,400)
  const initial=await json(ep);assert.equal(initial.state,'absent');assert.equal(initial.url,null);assert.equal(initial.generation,0);assert.equal(db.prepare('SELECT count(*) n FROM order_tracking_links').get().n,0)
  assert.equal((await request('/api/jobs/'+noCustomer+'/order-tracking',{body:{action:'create',generation:0}})).status,409)
  assert.equal((await request(ep,{body:{action:'create',generation:0,customer:otherContact}})).status,400)
  assert.equal((await request(ep,{body:{action:'create',generation:0},headers:{'Sec-Fetch-Site':'cross-site'}})).status,403)
  const create=await change('create',0);assert.equal(create.status,200,await create.clone().text());let shared=await create.json()
  assert.equal(shared.state,'active');assert.equal(shared.generation,1);assert.equal(shared.number,'JOB-TRACK<&');assert.equal(shared.events[0].actor,'tracking-manager')
  assert.match(shared.qr,/^data:image\/svg\+xml;base64,/);assert.match(Buffer.from(shared.qr.split(',')[1],'base64').toString(),/<svg .*viewBox=/)
  const parse=url=>{const u=new URL(url);return {path:u.pathname+u.search,key:new URLSearchParams(u.hash.slice(1)).get('k'),url}}
  let link=parse(shared.url);assert.match(link.path,/\/p\/order-status\/[a-f0-9]{32}\?s=/);assert.match(link.key,/^[A-Za-z0-9_-]{43}$/);assert(!link.path.includes(link.key))
  assert.equal((await json(ep)).url,shared.url)
  assert.equal((await change('create',0)).status,409);assert.equal((await change('create',1)).status,409)
  const lookup=(l,opts={})=>request(l.path,{cookie:null,body:{k:l.key},...opts})
  const shell=await request(link.path,{cookie:null});assert.equal(shell.status,200);assert.match(shell.headers.get('content-security-policy'),/default-src 'none'/);assert.equal(shell.headers.get('referrer-policy'),'no-referrer');assert.match(shell.headers.get('x-robots-tag'),/noindex/);assert.match(shell.headers.get('cache-control'),/no-store/)
  const html=await shell.text();assert.match(html,/Статус заказа/);assert.match(html,/\/js\/order-tracking-public\.js/);assert(!html.includes('SECRET_'));assert(!html.includes(shared.number));assert(!html.includes(link.key))
  const status=await lookup(link);assert.equal(status.status,200);assert.deepEqual(await status.json(),{number:shared.number,stage:'production'});assert.match(status.headers.get('cache-control'),/no-store/)
  const bad={...link,key:'A'.repeat(43)},badResult=await lookup(bad);assert.equal(badResult.status,404);const generic=await badResult.text()
  for(const forged of [{...link,path:link.path.split('?')[0]},{...link,path:link.path+'&s='+slug},{...link,path:link.path.replace('s='+slug,'s=unknown-shop')},{...link,path:link.path.replace(/[a-f0-9]{32}/,'0'.repeat(32))},{...link,key:link.key+'x'}]){
   const r=await lookup(forged);assert.equal(r.status,404);assert.equal(await r.text(),generic)
  }
  // Existing portal/job access is not obtainable with the capability, even when the secret is presented as a query parameter.
  assert.equal((await request('/api/jobs/'+job+'?k='+link.key,{cookie:null})).status,401)
  assert.equal((await request('/p/ticket/'+job+'?s='+slug+'&k='+link.key,{cookie:null})).status,403)
  assert.equal(jobRows(),orig)
  const stored=db.prepare('SELECT * FROM order_tracking_links WHERE job_id=?').get(job)
  assert(!JSON.stringify(stored).includes(link.key));assert(!JSON.stringify(db.prepare('SELECT * FROM order_tracking_events').all()).includes(link.key))
  assert.throws(()=>db.prepare('UPDATE order_tracking_events SET actor=?').run('edited'),/immutable/)
  // Clone the exact link and job IDs to another shop: even a copied database does not permit the old bearer under that slug.
  const second=Number(control.prepare('INSERT INTO tenants(slug,shop_name,owner_email,password_hash,embed_key) VALUES(?,?,?,?,?)').run('tracking-other','Other fixture','tracking-other@example.test',member.password_hash,'tracking-other-key').lastInsertRowid)
  const otherCookie=token(second,'owner','tracking-other-owner');mkdirSync(join(dest,'data/tenants/tracking-other'))
  const otherPath=join(dest,'data/tenants/tracking-other/eskiz.db');db.prepare('VACUUM INTO ?').run(otherPath)
  other=new DatabaseSync(otherPath);other.exec('PRAGMA busy_timeout=5000')
  const crossLink={...link,path:link.path.replace('s='+slug,'s=tracking-other')}
  const cross=await lookup(crossLink);assert.equal(cross.status,404);assert.equal(await cross.text(),generic)
  assert.equal((await json(ep,{cookie:otherCookie})).state,'active');assert.notEqual((await json(ep,{cookie:otherCookie})).url,shared.url)
  assert.equal((await lookup(link,{cookie:otherCookie})).status,200,'valid capability resolves explicit tenant, not browser session')
  // Only an allowlisted broad current phase is available. Internal labels or inconsistent status are never shown as progress.
  db.prepare('UPDATE jobs SET stage=? WHERE id=?').run('SECRET_PRIVATE_STAGE',job)
  assert.deepEqual(await (await lookup(link)).json(),{number:shared.number,stage:'unknown'})
  db.prepare('UPDATE jobs SET stage=?,status=? WHERE id=?').run('complete','active',job)
  assert.equal((await (await lookup(link)).json()).stage,'unknown')
  db.prepare('UPDATE jobs SET status=? WHERE id=?').run('complete',job)
  assert.equal((await (await lookup(link)).json()).stage,'completed')
  // Rotate, revoke, and expire. Old bearer cannot revive; copy persists across GET; no implicit changes.
  const rotated=await change('rotate',1);assert.equal(rotated.status,200);const secondLink=parse((await rotated.json()).url)
  assert.notEqual(secondLink.key,link.key);assert.equal((await lookup(link)).status,404);assert.equal((await lookup(secondLink)).status,200)
  assert.equal((await change('revoke',1)).status,409)
  assert.equal((await change('revoke',2)).status,200);assert.equal((await lookup(secondLink)).status,404);assert.equal((await json(ep)).url,null)
  shared=await (await change('rotate',3)).json();link=parse(shared.url);assert.equal((await lookup(link)).status,200)
  db.prepare("UPDATE order_tracking_links SET expires_at='2001-01-01 00:00:00' WHERE job_id=?").run(job)
  assert.equal((await lookup(link)).status,404);assert.equal((await json(ep)).state,'expired')
  shared=await (await change('rotate',4)).json();link=parse(shared.url)
  db.prepare('UPDATE jobs SET contact_id=? WHERE id=?').run(otherContact,job)
  assert.equal((await lookup(link)).status,404);assert.equal((await json(ep)).state,'revoked')
  db.prepare('UPDATE jobs SET contact_id=? WHERE id=?').run(contact,job)
  assert.equal((await lookup(link)).status,404,'switching back does not revive leaked access')
  const finalGeneration=(await json(ep)).generation
  shared=await (await change('rotate',finalGeneration)).json();link=parse(shared.url);assert.equal((await lookup(link)).status,200)
  db.prepare('DELETE FROM jobs WHERE id=?').run(job)
  assert.equal((await lookup(link)).status,404)
  db.prepare('INSERT INTO jobs(id,contact_id,job_number,title,status,stage) VALUES(?,?,?,?,?,?)').run(job,contact,'REUSED-ID','Different','active','new')
  assert.equal((await lookup(link)).status,404);assert.equal((await json(ep)).state,'absent')
  assert.equal(db.prepare('SELECT job_id FROM order_tracking_links WHERE id=?').get(stored.id).job_id,null)
  assert.equal(db.prepare('SELECT action FROM order_tracking_events WHERE link_id=? ORDER BY generation DESC LIMIT 1').get(stored.id).action,'job_deleted')
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok')
  let limited=false;for(let i=0;i<65;i++){const r=await lookup(bad);if(r.status===429){assert.match(r.headers.get('cache-control'),/no-store/);assert(r.headers.get('retry-after'));limited=true;break}assert.equal(r.status,404)}assert(limited,'public status limiter must bind despite different invalid IDs')
 }finally{other?.close();db?.close();control?.close();await server.close();rmSync(temp,{recursive:true,force:true,maxRetries:10,retryDelay:200})}
})
