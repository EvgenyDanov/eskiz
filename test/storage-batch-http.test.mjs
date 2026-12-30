import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtempSync,mkdirSync,readFileSync,readdirSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {DatabaseSync} from 'node:sqlite'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {readDemoEmail} from './helpers/demo-credentials.mjs'

test('manager-reviewed batch address generation is exact, tenant-scoped and atomic; QR labels are read-only and internal',{timeout:120000},async()=>{
 const temp=mkdtempSync(join(tmpdir(),'eskiz-storage-batch-')),dest=join(temp,'demo'),server=await createHttpTestServer();let db,control
 try{
  const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:90000});assert.equal(built.status,0,built.stderr)
  const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000'
  const start=()=>server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']});await start()
  const slug=readdirSync(join(dest,'data/tenants'))[0];db=new DatabaseSync(join(dest,'data/tenants',slug,'eskiz.db'));db.exec('PRAGMA foreign_keys=ON;PRAGMA busy_timeout=5000')
  control=new DatabaseSync(join(dest,'data/control.db'));control.exec('PRAGMA busy_timeout=5000')
  const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password:readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/Password: (.+)/)[1]})});assert.equal(login.status,200)
  const owner=login.headers.getSetCookie().map(x=>x.split(';')[0]).join('; '),member=control.prepare('SELECT * FROM members LIMIT 1').get()
  const account=(role,tenant=member.tenant_id)=>{const token=randomUUID(),id=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(tenant,'Batch '+role,'batch-'+token+'@example.test',member.password_hash,role,'active').lastInsertRowid);control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(token,tenant,id,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19));return 'psc_session='+token}
  const staff=account('staff'),manager=account('manager')
  const api=async(path,body,auth=owner,method=body===undefined?'GET':'POST')=>{const r=await fetch(server.base+'/api'+path,{method,headers:{...(auth?{Cookie:auth}:{}),...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})});return {status:r.status,...await r.json()}}
  const post=async(path,b,auth=owner,status=201)=>{const r=await api(path,b,auth);assert.equal(r.status,status,JSON.stringify(r));return r}
  const batch=async(path,body,auth=owner)=>{const r=await fetch(server.base+'/api/storage/location-batch'+path,{method:'POST',headers:{...(auth?{Cookie:auth}:{}),'Content-Type':'application/json'},body:JSON.stringify(body)});if(auth)assert.match(r.headers.get('cache-control')||'',/no-store/);return {status:r.status,...await r.json()}}
  const w=(await post('/inventory/warehouses',{name:'Fixture warehouse',code:'WH-BATCH'})).warehouse,w2=(await post('/inventory/warehouses',{name:'Second warehouse',code:'WH-OTHER'})).warehouse
  const location=async(kind,code,parent=null,warehouse=w.id,name=code)=>(await post('/storage/locations',{kind,code,name,parent_uid:parent,warehouse_id:warehouse})).location
  const zone=await location('zone','A'),rack=await location('rack','R-01',zone.uid)
  const active=await location('bin','B-02',rack.uid),archived=await location('bin','B-03',rack.uid)
  assert.equal((await api('/storage/locations/'+archived.uid,{revision:1,archived:true},owner,'PUT')).status,201)
  const archivedGroup=await location('rack','R-ARCH',zone.uid)
  assert.equal((await api('/storage/locations/'+archivedGroup.uid,{revision:1,archived:true},owner,'PUT')).status,201)
  const tables=['inventory_items','inventory_variants','inventory_positions','inventory_documents','inventory_movements','storage_commands','storage_events','picking_tasks','picking_lines','handling_units','handling_commands','handling_events','invoices','payments','production_demands',...db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND (name LIKE 'quarantine_%' OR name LIKE 'warehouse_transfer_%')").all().map(r=>r.name).filter(n=>/^[a-z_]+$/.test(n))]
  const snapshot=()=>JSON.stringify(tables.map(t=>db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()))
  const stock=snapshot(),counts=()=>({locations:db.prepare('SELECT count(*) n FROM storage_locations').get().n,batches:db.prepare('SELECT count(*) n FROM storage_location_batches').get().n})
  const base={warehouse_id:w.id,parent_uid:rack.uid,prefix:'B-',from:1,to:3,padding:2,name_prefix:'Fixture bin'}
  const before=counts(),p=await batch('/preview',base)
  assert.equal(p.status,200);assert.deepEqual(p.rows.map(r=>r.code),['B-01','B-02','B-03']);assert.equal(p.summary.collisions,2);assert.equal(p.summary.archived_collisions,1);assert.equal(p.summary.can_create,false)
  assert.deepEqual(counts(),before);assert.equal(p.rows[1].existing.uid,active.uid);assert.equal(p.rows[2].existing.uid,archived.uid);assert.equal(p.rows[2].existing.archived,true)
  const confirm=(p,input=base)=>({...input,preview_sha256:p.preview_sha256,confirmed:true,request_id:randomUUID()})
  assert.equal((await batch('',confirm(p))).code,'storage_batch_collision');assert.deepEqual(counts(),before)
  assert.equal((await batch('/preview',{...base,prefix:'ｂ-'})).summary.collisions,2)
  assert.equal((await batch('/preview',{...base,warehouse_id:w2.id})).code,'storage_batch_scope')
  assert.equal((await batch('/preview',{...base,parent_uid:active.uid})).code,'storage_batch_scope')
  assert.equal((await batch('/preview',{...base,parent_uid:archivedGroup.uid})).code,'storage_batch_scope')
  assert.equal((await batch('/preview',{...base,to:201})).status,413)
  assert.equal((await batch('/preview',{...base,from:9,to:2})).code,'storage_batch_range')
  assert.equal((await batch('/preview',{...base,prefix:'x'.repeat(40)})).code,'storage_batch_length')
  assert.equal((await batch('/preview',base,staff)).status,403)
  assert.equal((await batch('',confirm(p),staff)).status,403)
  assert.equal((await batch('/preview',base,null)).status,401)
  const foreignTenant=Number(control.prepare('INSERT INTO tenants(slug,shop_name,owner_email,password_hash,embed_key) VALUES(?,?,?,?,?)').run('storage-batch-other','Other fixture','batch-other@example.test',member.password_hash,'batch-other-key').lastInsertRowid)
  const otherDir=join(dest,'data/tenants/storage-batch-other');mkdirSync(otherDir);db.prepare('VACUUM INTO ?').run(join(otherDir,'eskiz.db'));const foreign=account('manager',foreignTenant)
  const raceInput={...base,prefix:'RACE-'},race=await batch('/preview',raceInput)
  assert.equal(race.summary.can_create,true)
  await location('bin','RACE-02',rack.uid);const raceBefore=counts()
  assert.equal((await batch('',confirm(race,raceInput))).code,'storage_batch_stale');assert.deepEqual(counts(),raceBefore)
  const good={...base,prefix:'L-',from:10,to:13,name_prefix:'Ячейка <img src=x>'},review=await batch('/preview',good)
  assert.equal(review.summary.can_create,true);assert.equal(review.rows[0].name,'Ячейка <img src=x> 10');assert.equal(review.rows[0].path,'WH-BATCH / A / R-01 / L-10')
  const req=confirm(review,good)
  assert.equal((await batch('',{...req,confirmed:false})).status,400)
  assert.equal((await batch('',req,manager)).code,'storage_batch_stale')
  assert.equal((await batch('',req,foreign)).code,'storage_batch_stale')
  const baseline=counts()
  db.exec("CREATE TRIGGER storage_batch_fixture_failure BEFORE INSERT ON storage_locations WHEN NEW.code='L-13' BEGIN SELECT RAISE(ABORT,'Synthetic last location failure');END")
  assert.equal((await batch('',req)).status,500);assert.deepEqual(counts(),baseline)
  db.exec('DROP TRIGGER storage_batch_fixture_failure')
  const committed=await batch('',req);assert.equal(committed.status,201,JSON.stringify(committed));assert.equal(committed.created,4)
  assert.equal(new Set(committed.locations.map(l=>l.uid)).size,4);assert.deepEqual(committed.locations.map(l=>l.code),['L-10','L-11','L-12','L-13'])
  assert.deepEqual(counts(),{locations:baseline.locations+4,batches:baseline.batches+1})
  assert.equal(db.prepare('SELECT actor_id FROM storage_location_batches WHERE request_id=?').get(req.request_id).actor_id,member.id)
  assert.throws(()=>db.prepare('UPDATE storage_location_batches SET result=? WHERE request_id=?').run('{}',req.request_id),/immutable/)
  const replay=await batch('',req);assert.deepEqual(replay,{...committed,status:200,replayed:true})
  assert.equal((await batch('',{...req,name_prefix:'Changed'})).code,'storage_batch_request_conflict')
  const labels=await batch('/labels',{uids:committed.locations.map(l=>l.uid)},staff)
  assert.equal(labels.status,200);assert.equal(labels.labels.length,4)
  for(const [i,l] of labels.labels.entries()){
   assert.equal(l.uid,committed.locations[i].uid);assert.equal(l.url,server.base+'/#/storage/'+l.uid+'?shop='+slug)
   assert.match(l.image,/^data:image\/svg\+xml;base64,/);const svg=Buffer.from(l.image.split(',')[1],'base64').toString('utf8');assert.match(svg,/<path d=/);assert.doesNotMatch(svg,/<script|href=|<image/i)
  }
  assert.equal((await batch('/labels',{uids:[archived.uid]})).code,'storage_batch_labels_scope')
  assert.equal((await batch('/labels',{uids:[rack.uid]})).code,'storage_batch_labels_scope')
  assert.equal((await batch('/labels',{uids:[active.uid,active.uid]})).code,'storage_batch_labels_invalid')
  assert.equal((await batch('/labels',{uids:[active.uid,committed.locations[0].uid]},foreign)).status,404)
  assert.equal((await batch('/labels',{uids:[active.uid]},null)).status,401)
  const root={...base,warehouse_id:w2.id,parent_uid:null,prefix:'',from:0,to:2,padding:2,name_prefix:''},rootReview=await batch('/preview',root)
  const createdRoot=await batch('',confirm(rootReview,root));assert.equal(createdRoot.created,3);assert.deepEqual(createdRoot.locations.map(l=>l.code),['00','01','02']);assert.equal(createdRoot.locations[0].path,'WH-OTHER / 00')
  const inZone={...base,parent_uid:zone.uid,prefix:'Z-',from:1,to:1},zoneReview=await batch('/preview',inZone)
  assert.equal((await batch('',confirm(zoneReview,inZone))).locations[0].path,'WH-BATCH / A / Z-01')
  assert.equal(snapshot(),stock,'no stock, reservation, handling, quarantine, transfer or finance changes')
  await server.stop();await start();assert.deepEqual(await batch('',req),{...committed,status:200,replayed:true})
 }finally{db?.close();control?.close();await server.close();rmSync(temp,{recursive:true,force:true})}
})
