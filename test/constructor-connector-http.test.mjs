import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {mkdtempSync,readFileSync,readdirSync,rmSync,mkdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
const source=readFileSync(new URL('./fixtures/constructor-manifest-v1.synthetic.json',import.meta.url))
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const envelope=bytes=>({manifest_base64:bytes.toString('base64'),sha256:sha(bytes)})
test('constructor submit-only key is exact source-bound, tenant-isolated and replay-safe; no order is created',{timeout:120000},async()=>{
 const temp=mkdtempSync(join(tmpdir(),'eskiz-constructor-connector-')),dest=join(temp,'instance'),server=await createHttpTestServer();let db,control,other
 try{
  const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:90000});assert.equal(built.status,0,built.stderr)
  const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000'
  control=new DatabaseSync(join(dest,'data/control.db'));control.exec('PRAGMA busy_timeout=5000')
  db=new DatabaseSync(join(dest,'data/tenants',readdirSync(join(dest,'data/tenants'))[0],'eskiz.db'));db.exec('PRAGMA busy_timeout=5000;PRAGMA foreign_keys=ON;UPDATE automations SET enabled=0')
  const member=control.prepare('SELECT * FROM members LIMIT 1').get()
  const token=(tenant,role,name)=>{const uid=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(tenant,name,name+'@example.test',member.password_hash,role,'active').lastInsertRowid)
   const key='fixture-connector-'+name
   control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(key,tenant,uid,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19));return {cookie:'psc_session='+key,uid}}
  const manager=token(member.tenant_id,'manager','connector-manager'),staff=token(member.tenant_id,'staff','connector-staff')
  const tenant2=Number(control.prepare('INSERT INTO tenants(slug,shop_name,owner_email,password_hash,embed_key) VALUES(?,?,?,?,?)').run('constructor-connector-other','Other fixture','constructor-connector-other@example.test',member.password_hash,'constructor-connector-other-key').lastInsertRowid)
  const neighbor=token(tenant2,'owner','other-connector-owner'),otherDir=join(dest,'data/tenants/constructor-connector-other');mkdirSync(otherDir)
  const otherPath=join(otherDir,'eskiz.db');db.prepare('VACUUM INTO ?').run(otherPath);other=new DatabaseSync(otherPath)
  const tables=['jobs','contacts','estimates','invoices','payments','inventory_items','inventory_variants','inventory_documents','inventory_movements','production_jobs','production_tasks','production_demands','spec_revisions','spec_revision_events']
  const state=database=>Object.fromEntries(tables.map(t=>[t,sha(JSON.stringify(database.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()))]))
  const before=state(db),beforeOther=state(other),beforeFiles=readdirSync(join(dest,'public/uploads'),{recursive:true}).sort()
  await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
  const req=async(path,{method='GET',cookie=null,key=null,body}={})=>{const r=await fetch(server.base+path,{method,headers:{...(cookie?{Cookie:cookie}:{}),...(key?{Authorization:'Bearer '+key}:{}),...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})});return {status:r.status,headers:r.headers,body:await r.json()}}
  const provision=async(name,scopes=['constructor:intake'],cookie=manager.cookie,status=201)=>{const r=await req('/api/developers/agents',{method:'POST',cookie,body:{name,scopes,expires_days:90}});assert.equal(r.status,status);return r.body}
  await provision('Human display name',['constructor:intake'],manager.cookie,400)
  await provision('labs-test',['constructor:intake','customers:read'],manager.cookie,400)
  await provision('labs-test',['constructor:intake'],staff.cookie,403)
  const a=await provision('labs-test'),b=await provision('repost-test'),otherKey=await provision('labs-test',['constructor:intake'],neighbor.cookie)
  const read=await provision('Read only',['jobs:read'])
  const submit=(key=null,body=envelope(source),cookie=null)=>req('/api/v1/constructor/intake',{method:'POST',key,body,cookie})
  assert.equal((await submit(null)).status,401)
  assert.equal((await submit(null,envelope(source),manager.cookie)).status,403)
  assert.equal((await submit(read.token)).status,403)
  assert.equal((await req('/api/v1/jobs',{key:a.token,cookie:manager.cookie})).status,403)
  assert.equal((await req('/api/integrations/constructor/intake',{key:a.token,cookie:manager.cookie})).status,403)
  // The submit-only credential must not inherit a browser's manager authority
  // on any of the newly integrated operational and finance surfaces.
  const fake='123e4567-e89b-42d3-a456-426614174000'
  for(const path of ['/api/v1/customers','/api/v1/estimates','/api/v1/invoices','/api/v1/payments','/api/v1/pricing','/api/v1/production/queue','/api/v1/production/team',
    '/api/inventory/replenishment','/api/procurement/demands','/api/procurement/orders/'+fake+'/receipts/1/evidence',
    '/api/production/departments','/api/production/departments/qa/roster',
    '/api/storage/counts/'+fake,'/api/storage/receipt-placement/1',
    '/api/jobs/1/pickup-proof','/api/costing/jobs/1/recorded-time','/api/production-demands/'+fake+'/execution',
    '/api/storage/locations/'+fake+'/qr','/api/internal-lookup?code=QA','/api/auth/me',
    '/api/export/all.json','/api/export/contacts.csv','/api/export/quickbooks.iif','/api/xero/invoices.csv',
    '/api/catalog/export.xlsx','/api/handling-groups','/api/handling-groups/'+fake+'/label.svg']){
    const r=await req(path,{key:a.token,cookie:manager.cookie})
    assert.equal(r.status,403,path)
    assert.equal(r.body.code,'agent_scope_denied',path)
    assert(!JSON.stringify(r.body).includes('constructor-connector-other'))
  }
  for(const path of ['/api/storage/counts','/api/storage/receipt-placement','/api/jobs/1/pickup-proof',
    '/api/procurement/orders/'+fake+'/receipts/1/evidence','/api/production/departments/qa/roster']){
    const r=await req(path,{method:'POST',key:a.token,cookie:neighbor.cookie,body:{request_id:'blocked-test-credential'}})
    assert.equal(r.status,403,path);assert.equal(r.body.code,'agent_scope_denied')
  }

  assert.equal((await submit(a.token,{...envelope(source),source:'fake'})).status,400)
  assert.equal((await submit(a.token,{...envelope(source),manifest_base64:source.toString('base64')+'!'})).status,400)
  assert.equal((await submit(a.token,{...envelope(source),sha256:'0'.repeat(64)})).status,409)
  assert.equal((await submit(a.token,envelope(Buffer.alloc(512*1024+4)))).status,413)
  assert.equal(db.prepare('SELECT count(*) n FROM constructor_intake_requests').get().n,0)
  const pair=await Promise.all([submit(a.token,envelope(source),neighbor.cookie),submit(a.token)])
  assert.deepEqual(pair.map(r=>r.status).sort(),[200,201]);const saved=pair.find(r=>r.status===201).body,replay=pair.find(r=>r.status===200).body
  assert.deepEqual(Object.keys(saved).sort(),['replayed','request_id','sha256']);assert.equal(saved.sha256,sha(source));assert.equal(saved.request_id,replay.request_id);assert.equal(replay.replayed,true)
  const altered=Buffer.concat([source,Buffer.from('\n')]),conflict=await submit(a.token,envelope(altered));assert.equal(conflict.status,409);assert(!JSON.stringify(conflict.body).includes(saved.request_id))
  const second=await submit(b.token);assert.equal(second.status,201);assert.notEqual(second.body.request_id,saved.request_id)
  assert.equal(other.prepare('SELECT count(*) n FROM constructor_intake_requests').get().n,0)
  const otherSaved=await submit(otherKey.token,envelope(source),manager.cookie);assert.equal(otherSaved.status,201)
  const queue=await req('/api/integrations/constructor/intake',{cookie:manager.cookie})
  assert.equal(queue.status,200);assert.equal(queue.body.items.length,2)
  assert.deepEqual(queue.body.items.map(i=>i.source_label).sort(),['labs-test','repost-test'])
  assert(queue.body.items.every(i=>i.state==='pending'&&i.source_authenticity_verified===false))
  assert.equal((await req('/api/integrations/constructor/intake/'+otherSaved.body.request_id,{cookie:manager.cookie})).status,404)
  const raw=db.prepare('SELECT source_bytes,source_label,created_by FROM constructor_intake_requests WHERE uid=?').get(saved.request_id)
  assert(Buffer.from(raw.source_bytes).equals(source));assert.equal(raw.source_label,'labs-test');assert.match(raw.created_by,/Constructor key #\d+ · labs-test/)
  const history=await req('/api/developers/agents/'+a.key.id+'/audit',{cookie:manager.cookie});assert.equal(history.status,200);assert(history.body.requests.some(r=>r.path==='/api/v1/constructor/intake'&&r.status===201));assert(!JSON.stringify(history.body).includes(a.token))
  const revoked=await req('/api/developers/agents/'+a.key.id,{cookie:manager.cookie,method:'DELETE'});assert.equal(revoked.status,200);assert.equal((await submit(a.token,envelope(source),manager.cookie)).status,401)
  control.prepare("UPDATE members SET role='staff' WHERE id=?").run(manager.uid);assert.equal((await submit(b.token)).status,401)
  assert.deepEqual(state(db),before);assert.deepEqual(state(other),beforeOther);assert.deepEqual(readdirSync(join(dest,'public/uploads'),{recursive:true}).sort(),beforeFiles)
 }finally{db?.close();control?.close();other?.close();await server.close();rmSync(temp,{recursive:true,force:true})}
})
