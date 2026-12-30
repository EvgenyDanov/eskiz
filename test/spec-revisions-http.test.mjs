import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync,readFileSync,readdirSync,rmSync,mkdirSync,writeFileSync } from 'node:fs'
import { createHash,randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { createHttpTestServer } from './helpers/http-test-server.mjs'
import { readDemoEmail } from './helpers/demo-credentials.mjs'

test('specification revision history is immutable, scoped, manually recorded and independent of existing workflow',{timeout:120000},async()=>{
 const temp=mkdtempSync(join(tmpdir(),'eskiz-spec-http-')),dest=join(temp,'demo'),server=await createHttpTestServer();let db,control,other
 try {
  const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:90000});assert.equal(built.status,0,built.stderr)
  const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000'
  control=new DatabaseSync(join(dest,'data/control.db'));control.exec('PRAGMA busy_timeout=5000')
  const slug=readdirSync(join(dest,'data/tenants'))[0];db=new DatabaseSync(join(dest,'data/tenants',slug,'eskiz.db'));db.exec('PRAGMA busy_timeout=5000;PRAGMA foreign_keys=ON')
  // Simulate an existing pre-module database; opening it must create only new schema, not rewrite records.
  db.exec('DROP TABLE spec_revision_events; DROP TABLE spec_revisions; DROP TABLE spec_revision_scopes;')
  const member=control.prepare('SELECT * FROM members LIMIT 1').get()
  const token=(tenant,role,name)=>{const memberId=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(tenant,name,name+'@example.test',member.password_hash,role,'active').lastInsertRowid);const key='spec-fixture-'+name;control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(key,tenant,memberId,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19));return 'psc_session='+key}
  const staff=token(member.tenant_id,'staff','spec-staff'),manager=token(member.tenant_id,'manager','spec-manager')
  const contact=Number(db.prepare('INSERT INTO contacts(name,email,notes) VALUES(?,?,?)').run('Fixture buyer','PRIVATE-CONTACT@example.test','SECRET_CONTACT').lastInsertRowid)
  const lines=[{description:'Custom tee',sizes:{M:3,L:2},unit_price:777,detail:'SECRET_ITEM_DETAIL',private_token:'SECRET_RAW_TOKEN',decoration_pricing:{version:1,customer_supplied:false,garment_price:500,notes:'SECRET_LOCATION_NOTE',locations:[{location:'Front',method:'Screen Print',unit:'piece',price:277,matrix:{name:'PRIVATE MATRIX',row:'50+',col:'1 ink'}}]}},{description:'Custom hoodie',sizes:{XL:4},unit_price:999}]
  const estimate=Number(db.prepare('INSERT INTO estimates(contact_id,estimate_number,status,items,total,notes) VALUES(?,?,?,?,?,?)').run(contact,'SPEC-EST','approved',JSON.stringify(lines),1234.56,'SECRET_EST_NOTE').lastInsertRowid)
  const invoice=Number(db.prepare('INSERT INTO invoices(contact_id,estimate_id,invoice_number,status,amount_due,amount_paid) VALUES(?,?,?,?,?,?)').run(contact,estimate,'SPEC-INV','partial',1234.56,100).lastInsertRowid)
  const job=Number(db.prepare('INSERT INTO jobs(contact_id,estimate_id,invoice_id,job_number,title,status,stage,line_sizes,sizes,notes) VALUES(?,?,?,?,?,?,?,?,?,?)').run(contact,estimate,invoice,'SPEC-JOB','Original job','active','production',JSON.stringify(lines),JSON.stringify({M:3,L:2,XL:4}),'SECRET_JOB_NOTE').lastInsertRowid)
  const otherJob=Number(db.prepare('INSERT INTO jobs(contact_id,job_number,title,sizeS) VALUES(?,?,?,?)').run(contact,'SPEC-OTHER','Unrelated job','{}').lastInsertRowid)
  const legacy=Number(db.prepare('INSERT INTO jobs(contact_id,job_number,title,quantities) VALUES(?,?,?,?)').run(contact,'SPEC-LEGACY','Legacy','T-shirts unstructured').lastInsertRowid)
  const file='spec-fixture-asset.png',bytes=Buffer.from('test-only image fixture'),filePath=join(dest,'public','uploads',file)
  mkdirSync(join(dest,'public','uploads'),{recursive:true});writeFileSync(filePath,bytes)
  db.prepare('INSERT INTO art_assets(job_id,role,filename,original_name,mime,size,sha256,created_by) VALUES(?,?,?,?,?,?,?,?)').run(job,'source',file,'design.png','image/png',bytes.length,createHash('sha256').update(bytes).digest('hex'),'Operator')
  db.prepare('INSERT INTO art_versions(job_id,version,filename,original_name,mime,size,status) VALUES(?,?,?,?,?,?,?)').run(job,1,'missing-proof.png','proof.png','image/png',100,'draft')
  db.prepare('INSERT INTO production_jobs(job_id) VALUES(?)').run(job)
  db.prepare('INSERT INTO production_tasks(job_id,title,department,stage,position,status) VALUES(?,?,?,?,?,?)').run(job,'Print','Screen','production',1,'completed')
  const second=Number(control.prepare('INSERT INTO tenants(slug,shop_name,owner_email,password_hash,embed_key) VALUES(?,?,?,?,?)').run('spec-other','Other fixture','spec-other@example.test',member.password_hash,'spec-other-key').lastInsertRowid)
  const otherCookie=token(second,'owner','spec-other-owner');mkdirSync(join(dest,'data/tenants/spec-other'))
  const otherPath=join(dest,'data/tenants/spec-other/eskiz.db');db.prepare('VACUUM INTO ?').run(otherPath)
  other=new DatabaseSync(otherPath);other.prepare('UPDATE jobs SET title=? WHERE id=?').run('Other tenant overlapping job',job);other.close();other=null
  const tables=['jobs','estimates','invoices','payments','contacts','production_tasks','production_events','production_jobs','art_versions','art_assets','art_releases','purchase_orders','po_lines','shipping_records','estimate_approval_history']
  const business=()=>JSON.stringify(tables.map(t=>db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()))
  const beforeMigration=business()
  await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
  const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password:readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/Password: (.+)/)[1]})});assert.equal(login.status,200)
  const owner=login.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ')
  const base=(kind,id)=>'/api/order-workspace/'+kind+'/'+id+'/spec-revisions',path=base('job',job)
  const req=async(p=path,{cookie=owner,method='GET',body}={})=>{const r=await fetch(server.base+p,{method,headers:{...(cookie?{Cookie:cookie}:{}),'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)});return {status:r.status,headers:r.headers,body:await r.json()}}
  const ok=async(...args)=>{const r=await req(...args);assert.equal(r.status,200,JSON.stringify(r.body));return r.body}
  assert.equal(business(),beforeMigration,'pre-module business rows remain byte-equivalent after migration')
  assert.equal((await req(path,{cookie:null})).status,401)
  assert.equal((await req(base('estimate',estimate),{cookie:staff})).status,403)
  const empty=await req(path,{cookie:manager});assert.equal(empty.status,200);assert.equal(empty.body.latest_id,null);assert.equal(empty.body.revisions.length,0);assert.match(empty.headers.get('cache-control'),/no-store/);assert(empty.body.warnings.includes('attachment_unavailable'))
  assert.equal(db.prepare('SELECT count(*) n FROM spec_revision_scopes').get().n,0,'preview GET does not create scopes or revisions')
  const sourceHash=empty.body.source_hash;assert.match(sourceHash,/^[a-f0-9]{64}$/)
  const capture={base_id:null,source_hash:sourceHash,request_id:randomUUID(),note:'SECRET_CAPTURE_NOTE'}
  assert.equal((await req(path,{cookie:staff,method:'POST',body:capture})).status,403)
  db.prepare('UPDATE jobs SET title=? WHERE id=?').run('First revision title',job)
  assert.equal((await req(path,{cookie:manager,method:'POST',body:capture})).status,409,'stale source cannot be captured')
  capture.source_hash=(await ok(path,{cookie:manager})).source_hash
  const before=business(),race=await Promise.all([req(path,{cookie:manager,method:'POST',body:capture}),req(path,{cookie:manager,method:'POST',body:{...capture,request_id:randomUUID()}})])
  assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);const first=race.find(r=>r.status===200).body,v1=first.revision
  assert.equal(v1.status,'draft');assert.equal(v1.parent_id,null);assert.equal(v1.number,1);assert.equal(v1.snapshot.position_identity,'ambiguous');assert.equal(v1.snapshot.positions.length,2);assert.equal(v1.snapshot.commercial.total,1234.56);assert.equal(v1.snapshot.positions[0].qty,5);assert.deepEqual(v1.snapshot.positions[0].decoration_locations.locations[0],{location:'Front',method:'Screen Print'});assert.equal(v1.snapshot.commercial.items[0].decoration_pricing.locations[0].price,277);assert.equal(v1.snapshot.attachments.find(a=>a.role==='source').integrity,'verified');assert.equal(v1.snapshot.attachments.find(a=>a.role==='proof').integrity,'unavailable')
  assert(!JSON.stringify(first).includes('SECRET_RAW_TOKEN'));assert(!JSON.stringify(first).includes('PRIVATE-CONTACT'));assert(!JSON.stringify(first).includes(file))
  const winning=await ok(path,{cookie:manager});const winnerId=winning.latest_id;assert.equal(winnerId,v1.id)
  // Obtain the successful request id from the database, replay exactly and check no duplicate row.
  capture.request_id=db.prepare('SELECT request_id FROM spec_revisions WHERE id=?').get(v1.id).request_id
  assert.equal((await ok(path,{cookie:manager,method:'POST',body:capture})).revision.id,v1.id)
  assert.equal((await req(path,{cookie:manager,method:'POST',body:{...capture,note:'changed'}})).status,409)
  assert.equal((await req(base('job',otherJob)+'/'+v1.id)).status,404)
  assert.equal((await req(path+'/'+v1.id,{cookie:otherCookie})).status,404)
  assert.equal((await ok(path,{cookie:otherCookie})).revisions.length,0)
  const staleEvent={action:'submit',expected_status:'draft',hash:'0'.repeat(64),request_id:randomUUID()}
  assert.equal((await req(path+'/'+v1.id+'/events',{cookie:manager,method:'POST',body:staleEvent})).status,409)
  assert.equal((await req(path+'/'+v1.id+'/events',{cookie:staff,method:'POST',body:{...staleEvent,hash:v1.hash}})).status,403)
  const submit={action:'submit',expected_status:'draft',hash:v1.hash,request_id:randomUUID()}
  assert.equal((await ok(path+'/'+v1.id+'/events',{cookie:manager,method:'POST',body:submit})).revision.status,'submitted')
  const approval={action:'approve',expected_status:'submitted',hash:v1.hash,request_id:randomUUID(),source:'email',client_name:'Fixture buyer',client_at:new Date().toISOString(),evidence:'SECRET_CLIENT_EVIDENCE'}
  assert.equal((await req(path+'/'+v1.id+'/events',{cookie:manager,method:'POST',body:{...approval,evidence:''}})).status,400)
  assert.equal((await req(path+'/'+v1.id+'/events',{cookie:manager,method:'POST',body:{...approval,client_at:'2025-02-31T12:00:00Z'}})).status,400)
  const approved=await ok(path+'/'+v1.id+'/events',{cookie:manager,method:'POST',body:approval});assert.equal(approved.revision.status,'recorded');assert.equal(approved.events[1].evidence,'SECRET_CLIENT_EVIDENCE');assert.equal(approved.events[1].client_name,'Fixture buyer')
  assert.equal((await ok(path+'/'+v1.id+'/events',{cookie:manager,method:'POST',body:approval})).events.length,2)
  const staffView=await ok(path+'/'+v1.id,{cookie:staff});assert.equal(staffView.revision.hash,null);assert.equal(staffView.revision.status,'recorded');assert(!JSON.stringify(staffView).includes('SECRET_'));assert(!JSON.stringify(staffView).includes('1234.56'));assert(!JSON.stringify(staffView).includes('777'));assert(!JSON.stringify(staffView).includes('PRIVATE MATRIX'));assert(!JSON.stringify(staffView).includes('\"price\":'));assert(!JSON.stringify(staffView).includes('Fixture buyer'));assert(!staffView.diff.changes.some(c=>c.path==='/commercial'));assert.equal((await ok(path,{cookie:staff})).source_hash,null)
  assert.equal(business(),before,'capture and manual review did not mutate existing business tables')
  db.prepare('UPDATE jobs SET title=?,line_sizes=? WHERE id=?').run('Second revision title',JSON.stringify([...lines].reverse()),job)
  const next=await ok(path,{cookie:manager}),draft=await ok(path,{cookie:manager,method:'POST',body:{base_id:v1.id,source_hash:next.source_hash,request_id:randomUUID()}});assert.equal(draft.revision.number,2);assert.equal(draft.revision.parent_id,v1.id);assert.equal(draft.diff.whole_order,true);assert(draft.diff.changes.some(c=>c.path==='/positions'));assert(draft.diff.changes.some(c=>c.path==='/fields/title'))
  assert.equal((await ok(path+'/'+v1.id)).revision.snapshot.fields.title,'First revision title');assert.equal((await ok(path+'/'+v1.id)).revision.status,'recorded')
  const submit2={action:'submit',expected_status:'draft',hash:draft.revision.hash,request_id:randomUUID()};assert.equal((await ok(path+'/'+draft.revision.id+'/events',{method:'POST',body:submit2})).revision.status,'submitted');const rejected=await ok(path+'/'+draft.revision.id+'/events',{method:'POST',body:{...approval,action:'reject',hash:draft.revision.hash,request_id:randomUUID()}});assert.equal(rejected.revision.status,'rejected');assert.equal((await req(path+'/'+draft.revision.id+'/events',{method:'POST',body:{...approval,hash:draft.revision.hash,request_id:randomUUID()}})).status,409)
  assert.throws(()=>db.prepare('UPDATE spec_revisions SET snapshot=? WHERE id=?').run('{}',v1.id),/immutable/);assert.throws(()=>db.prepare('DELETE FROM spec_revision_events WHERE revision_id=?').run(v1.id),/immutable/)
  writeFileSync(filePath,Buffer.from('tampered image fixture'));const tampered=await ok(path);assert.equal(tampered.source_hash,null);assert(tampered.warnings.includes('spec_attachment_changed'));assert.equal((await req(path,{method:'POST',body:{base_id:draft.revision.id,source_hash:next.source_hash,request_id:randomUUID()}})).status,409)
  writeFileSync(filePath,bytes)
  const legacyPath=base('job',legacy),legacyPreview=await ok(legacyPath);assert(legacyPreview.warnings.includes('legacy_quantity_unstructured'));const old=await ok(legacyPath,{method:'POST',body:{base_id:null,source_hash:legacyPreview.source_hash,request_id:randomUUID()}});assert.equal(old.revision.snapshot.position_identity,'ambiguous')
  const estimatePath=base('estimate',estimate),ep=await ok(estimatePath);assert.equal(ep.latest_id,null);const ev=await ok(estimatePath,{method:'POST',body:{base_id:null,source_hash:ep.source_hash,request_id:randomUUID()}});assert.equal(ev.revision.number,1);assert.equal((await req(path+'/'+ev.revision.id)).status,404)
  // Delete an isolated legacy job. The scope becomes orphaned; reusing the numeric ID cannot access its history.
  db.prepare('DELETE FROM jobs WHERE id=?').run(legacy);db.prepare('INSERT INTO jobs(id,contact_id,job_number,title) VALUES(?,?,?,?)').run(legacy,contact,'SPEC-REUSED','Reused id');assert.equal((await ok(legacyPath)).revisions.length,0);assert.equal((await req(legacyPath+'/'+old.revision.id)).status,404)
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])
 }finally{other?.close();db?.close();control?.close();await server.close();rmSync(temp,{recursive:true,force:true,maxRetries:10,retryDelay:200})}
})
