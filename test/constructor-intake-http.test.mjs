import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {mkdtempSync,readFileSync,readdirSync,rmSync,mkdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {createHash,randomUUID} from 'node:crypto'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
const source=readFileSync(new URL('./fixtures/constructor-manifest-v1.synthetic.json',import.meta.url))
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const base='/api/integrations/constructor',label='labs-custom-merch-ru',listPath=base+'/intake'
const savePath=base+'/'+label+'/intake',previewPath=base+'/'+label+'/manifest-preview'

test('constructor intake is tenant-bound, replay-safe, immutable and separate from orders; persists through restart',{timeout:120000},async()=>{
  const temp=mkdtempSync(join(tmpdir(),'eskiz-constructor-intake-')),dest=join(temp,'instance'),server=await createHttpTestServer()
  let db,control,other
  try{
    const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:90000});assert.equal(built.status,0,built.stderr)
    const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000'
    control=new DatabaseSync(join(dest,'data/control.db'));control.exec('PRAGMA busy_timeout=5000')
    db=new DatabaseSync(join(dest,'data/tenants',readdirSync(join(dest,'data/tenants'))[0],'eskiz.db'));db.exec('PRAGMA busy_timeout=5000;PRAGMA foreign_keys=ON;UPDATE automations SET enabled=0')
    // Old running databases gain only the additive intake schema.
    db.exec('DROP TRIGGER constructor_intake_event_after_order_link; DROP TABLE constructor_intake_order_links; DROP TABLE constructor_intake_events; DROP TABLE constructor_intake_requests; DELETE FROM schema_migrations WHERE name=\'constructor-intake-v1\'')
    const member=control.prepare('SELECT * FROM members LIMIT 1').get()
    const token=(tenant,role,name)=>{const uid=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(tenant,name,name+'@example.test',member.password_hash,role,'active').lastInsertRowid)
      const key='fixture-constructor-intake-'+name
      control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(key,tenant,uid,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19));return 'psc_session='+key}
    const manager=token(member.tenant_id,'manager','manager'),staff=token(member.tenant_id,'staff','staff')
    const tenant2=Number(control.prepare('INSERT INTO tenants(slug,shop_name,owner_email,password_hash,embed_key) VALUES(?,?,?,?,?)').run('constructor-intake-other','Other fixture','constructor-intake-other@example.test',member.password_hash,'constructor-intake-other-key').lastInsertRowid)
    const otherCookie=token(tenant2,'owner','other-owner')
    const otherDir=join(dest,'data/tenants/constructor-intake-other');mkdirSync(otherDir)
    const otherPath=join(otherDir,'eskiz.db');db.prepare('VACUUM INTO ?').run(otherPath);other=new DatabaseSync(otherPath)
    const tables=['jobs','contacts','estimates','invoices','payments','activities','inventory_items','inventory_variants','inventory_documents','inventory_movements','production_jobs','production_tasks','spec_revisions','spec_revision_events']
    const state=database=>Object.fromEntries(tables.map(t=>[t,sha(JSON.stringify(database.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()))]))
    const before=state(db),beforeOther=state(other),beforeFiles=readdirSync(join(dest,'public/uploads'),{recursive:true}).sort()
    await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
    const req=async(path=listPath,{cookie=manager,method='GET',body,extra={}}={})=>{
      const r=await fetch(server.base+path,{method,headers:{...(cookie?{Cookie:cookie}:{}),...(body&&!(body instanceof FormData)?{'Content-Type':'application/json'}:{}),...extra},...(body===undefined?{}:{body:body instanceof FormData?body:JSON.stringify(body)}),signal:AbortSignal.timeout(15000)})
      return {status:r.status,headers:r.headers,body:await r.json()}
    }
    const form=(bytes=source,confirm='true',expected=sha(bytes))=>{const f=new FormData();f.append('file',new Blob([bytes],{type:'application/json'}),'manifest.json');if(confirm!==null)f.append('confirm',confirm);if(expected!==null)f.append('expected_sha256',expected);return f}
    const save=(path=savePath,opts={})=>req(path,{method:'POST',body:form(),...opts})
    const ok=async(...args)=>{const r=await req(...args);assert.equal(r.status,200,JSON.stringify(r.body));return r.body}
    assert.deepEqual(state(db),before);assert.deepEqual(state(other),beforeOther)
    assert.equal((await req(listPath,{cookie:null})).status,401)
    assert.equal((await req(listPath,{cookie:staff})).status,403)
    assert.equal((await save(savePath,{cookie:staff})).status,403)
    assert.equal((await save(savePath,{extra:{'Sec-Fetch-Site':'cross-site'}})).status,403)
    assert.equal((await save(savePath,{extra:{Authorization:'Bearer invalid'}})).status,403)
    assert.equal((await save(savePath,{body:form(source,null)})).body.code,'constructor_intake_confirmation_required')
    assert.equal((await save(savePath,{body:form(source,'true','0'.repeat(64))})).body.code,'constructor_intake_source_changed')
    const preview=new FormData();preview.append('file',new Blob([source],{type:'application/json'}),'manifest.json')
    assert.equal((await req(previewPath,{method:'POST',body:preview})).status,200)
    assert.deepEqual((await ok()).items,[],'Preview alone has no durable inbound entry')
    const [a,b]=await Promise.all([save(),save()])
    assert.deepEqual([a.status,b.status].sort(),[200,201]);const saved=(a.status===201?a:b).body,replay=(a.status===200?a:b).body,uid=saved.request.uid
    assert.equal(saved.replayed,false);assert.equal(replay.replayed,true);assert.equal(replay.request.uid,uid)
    assert.equal(saved.actual_order_created,false);assert.equal(saved.request.eskiz_order_id,null)
    assert.equal(saved.request.state,'pending');assert.equal(saved.history.length,1)
    assert.match(a.headers.get('cache-control'),/no-store/)
    assert.equal(saved.preview.source.sha256,sha(source));assert.equal(saved.preview.summary.eskiz_price,null)
    assert.equal(db.prepare('SELECT COUNT(*) n FROM constructor_intake_requests').get().n,1)
    const raw=db.prepare('SELECT source_bytes,source_sha256,preview_json FROM constructor_intake_requests').get();assert(Buffer.from(raw.source_bytes).equals(source));assert.equal(raw.source_sha256,sha(source));assert.deepEqual(JSON.parse(raw.preview_json),saved.preview)
    const modified=Buffer.concat([source,Buffer.from('\n')]),conflict=await save(savePath,{body:form(modified)})
    assert.equal(conflict.status,409);assert.equal(conflict.body.code,'constructor_intake_conflict');assert.equal(conflict.body.details.existing_uid,uid)
    assert.equal(conflict.body.details.existing_sha256,sha(source));assert.equal(conflict.body.details.received_sha256,sha(modified))
    assert.equal((await ok(listPath+'/'+uid)).preview.source.sha256,sha(source))
    const alternate=await save(base+'/maker-repost32-ru/intake');assert.equal(alternate.status,201);assert.notEqual(alternate.body.request.uid,uid)
    assert.equal((await ok(listPath+'?state=pending')).items.length,2)
    assert.deepEqual((await ok(listPath,{cookie:otherCookie})).items,[])
    assert.equal((await req(listPath+'/'+uid,{cookie:otherCookie})).status,404)
    const otherSaved=await save(savePath,{cookie:otherCookie});assert.equal(otherSaved.status,201);assert.notEqual(otherSaved.body.request.uid,uid)
    assert.equal((await req(listPath+'/'+otherSaved.body.request.uid)).status,404)
    assert.equal((await req(listPath+'/'+uid,{cookie:staff})).status,403)
    const eventPath=listPath+'/'+uid+'/events'
    const review={action:'reviewed',expected_revision:1,request_id:randomUUID(),note:'Internal review only'}
    assert.equal((await req(eventPath,{cookie:staff,method:'POST',body:review})).status,403)
    assert.equal((await req(eventPath,{cookie:otherCookie,method:'POST',body:review})).status,404)
    assert.equal((await req(eventPath,{method:'POST',body:{...review,expected_revision:2}})).body.code,'constructor_intake_stale')
    const reviewed=await ok(eventPath,{method:'POST',body:review});assert.equal(reviewed.request.state,'reviewed');assert.equal(reviewed.request.revision,2);assert.equal(reviewed.history.length,2)
    assert.equal((await ok(eventPath,{method:'POST',body:review})).replayed,true)
    assert.equal((await req(eventPath,{method:'POST',body:{...review,note:'changed'}})).body.code,'constructor_intake_stale')
    const discard={action:'discarded',expected_revision:2,request_id:randomUUID(),note:'Customer requested no processing'}
    assert.equal((await req(eventPath,{method:'POST',body:{...discard,note:''}})).status,400)
    const archived=await ok(eventPath,{method:'POST',body:discard});assert.equal(archived.request.state,'discarded');assert.equal(archived.history.length,3)
    assert.deepEqual(archived.preview,saved.preview)
    assert.equal((await save()).body.request.state,'discarded','Identical retry never reopens an archived request')
    assert.equal((await req(eventPath,{method:'POST',body:{...review,request_id:randomUUID(),expected_revision:3}})).status,409)
    assert.equal((await ok(listPath+'?state=discarded')).items.length,1)
    assert.equal((await ok(listPath+'?state=pending')).items.length,1)
    assert.equal((await req(listPath+'?state=unknown')).status,400)
    assert.throws(()=>db.prepare('UPDATE constructor_intake_requests SET source_sha256=?').run('0'.repeat(64)),/immutable/)
    assert.throws(()=>db.prepare('DELETE FROM constructor_intake_events').run(),/immutable/)
    assert.deepEqual(state(db),before);assert.deepEqual(state(other),beforeOther);assert.deepEqual(readdirSync(join(dest,'public/uploads'),{recursive:true}).sort(),beforeFiles)
    await server.stop()
    await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
    const afterRestart=await ok(listPath+'/'+uid);assert.equal(afterRestart.request.state,'discarded');assert.deepEqual(afterRestart.preview,saved.preview);assert.equal(afterRestart.history.length,3)
    assert.equal((await save()).body.replayed,true)
    assert.deepEqual(state(db),before);assert.deepEqual(state(other),beforeOther)
    const aId=alternate.body.request.uid,aPath=listPath+'/'+aId,contact=db.prepare('SELECT id FROM contacts LIMIT 1').get().id
    const orderInput={contact_id:contact,title:'Explicit source order',expected_revision:2,source_sha256:sha(source),size_map:alternate.body.preview.items.map(i=>({source_line_id:i.source_line_id,targets:i.size_quantities===null?[{source_size:null,target_size:'OS'}]:i.size_quantities.filter(x=>x.quantity>0).map((x,n)=>({source_size:x.size,target_size:String(n+1)+'S'}))}))}
    const post=(path,body,cookie=manager)=>req(path,{method:'POST',body,cookie})
    assert.equal((await post(aPath+'/order-preview',orderInput)).status,409)
    assert.equal((await post(aPath+'/events',{...review,request_id:randomUUID()})).status,200)
    assert.equal((await post(aPath+'/order-preview',orderInput,staff)).status,403)
    assert.equal((await post(aPath+'/order-preview',orderInput,otherCookie)).status,404)
    assert.equal((await post(aPath+'/order-preview',{...orderInput,size_map:[]})).status,400)
    assert.equal((await post(aPath+'/order-preview',{...orderInput,price:0})).status,400)
    const proposal=(await post(aPath+'/order-preview',orderInput));assert.equal(proposal.status,200,JSON.stringify(proposal.body));assert.equal(proposal.body.proposed.price,null);assert.deepEqual(state(db),before)
    const orderBody={...orderInput,confirmation_token:proposal.body.confirmation_token,confirm:true,request_id:randomUUID()}
    const [create1,create2]=await Promise.all([post(aPath+'/order',orderBody),post(aPath+'/order',orderBody)])
    assert.deepEqual([create1.status,create2.status].sort(),[200,201],JSON.stringify([create1.body,create2.body]));const linked=create1.body.request,job=db.prepare('SELECT * FROM jobs WHERE id=?').get(linked.eskiz_order_id)
    assert.equal(db.prepare('SELECT count(*) n FROM order_code_identities WHERE job_id=?').get(job.id).n,1,'confirmed conversion assigns one durable order code');assert.equal(db.prepare('SELECT count(*) n FROM order_tracking_links WHERE job_id=?').get(job.id).n,0,'LAN conversion never issues public status automatically')
    assert.equal(linked.state,'linked');assert.equal(job.stage,'new');assert.equal(job.art_release_required,1);assert.equal(job.invoice_id,null);assert.equal(job.estimate_id,null)
    const lines=JSON.parse(job.line_sizes);assert.equal(lines.length,alternate.body.preview.items.length);assert.equal(lines.flatMap(l=>Object.values(l.sizes)).reduce((a,b)=>a+b,0),alternate.body.request.quantity);assert(lines.every(l=>!l.sku&&!l.catalog_variant_id&&l.constructor_source_line_id))
    assert.equal((await post(aPath+'/order',{...orderBody,title:'Different'})).status,409)
    assert.equal((await req('/api/jobs/'+job.id+'/po')).body.requires_supplier_review,true)
    assert.equal((await post('/api/jobs/'+job.id+'/po/submit',{})).status,409)
    const after=state(db);for(const t of tables.filter(t=>!['jobs','activities'].includes(t)))assert.equal(after[t],before[t],t)
    assert.throws(()=>db.prepare('DELETE FROM constructor_intake_order_links').run(),/immutable/)
    assert.equal((await ok(listPath+'?state=linked')).items.length,1)
    assert.equal((await post(aPath+'/order',orderBody)).body.request.eskiz_order_id,job.id)
    await server.stop();await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
    assert.equal((await post(aPath+'/order',orderBody)).body.request.eskiz_order_id,job.id)
    // A real order deletion leaves a non-reusable historical source link even if
    // the order's related rows are later removed through an authorized workflow.
    db.prepare('DELETE FROM activities WHERE job_id=?').run(job.id)
    db.prepare('DELETE FROM jobs WHERE id=?').run(job.id)
    const removed=await ok(aPath);assert.equal(removed.request.state,'linked');assert.equal(removed.request.eskiz_order_id,null)
    assert.equal((await post(aPath+'/order',orderBody)).body.request.eskiz_order_id,null)
    assert.equal((await post(aPath+'/order',{...orderBody,title:'Replacement'})).status,409)
    assert.deepEqual(state(other),beforeOther)
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])
  }finally{other?.close();db?.close();control?.close();await server.close();rmSync(temp,{recursive:true,force:true,maxRetries:10,retryDelay:200})}
})
