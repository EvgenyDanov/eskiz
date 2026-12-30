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

test('guided receipt placement has exact receipt scope, cumulative cap, revision and retry safety',{timeout:120000},async()=>{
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
  const w=(await post('/inventory/warehouses',{name:'Fixture',code:'PLACE-W'})).warehouse,w2=(await post('/inventory/warehouses',{name:'Other fixture',code:'PLACE-X'})).warehouse
  const item=(await post('/inventory/items',{article:'PLACE-I',name:'Fixture',kind:'product',unit:'kg',precision:3,supply_mode:'purchased'})).item
  const sku=(await post('/inventory/items/'+item.id+'/variants',{sku:'PLACE-V',parameters:{}})).variant
  const v=sku.id
  const cell=async(code,warehouse=w)=>(await post('/storage/locations',{kind:'bin',name:code,code,warehouse_id:warehouse.id,parent_uid:null})).location
  const a=await cell('A'),b=await cell('B'),other=await cell('C',w2)
  let serial=0;const key=()=> 'place-unit-'+(++serial)
  const doc=async(kind,q,revision)=>(await post('/inventory/documents',{kind,request_id:key(),reason:'Test',lines:[{warehouse_id:w.id,variant_id:v,quantity_minor:q,revision}]})).document
  const opening=await doc('opening',10000,0),receipt=await doc('receipt',3000,1)
  const job=Number(db.prepare("INSERT INTO jobs(job_number,title,status,stage) VALUES('J-PLACE','Fixture','active','new')").run().lastInsertRowid)
  const demand=(await post('/production-demands/job/'+job,{request_id:key(),variant_id:v,quantity_minor:5000,source:'purchased',purpose:'Test'})).demand
  const po=(await post('/procurement/demands/'+demand.uid,{request_id:key(),warehouse_id:w.id,quantity_minor:5000,supplier_reference:'Test'})).order
  await post('/procurement/orders/'+po.uid+'/confirm',{request_id:key(),revision:1,confirmed:true,reference:'Agreed'})
  const delivery=await post('/procurement/orders/'+po.uid+'/receive',{request_id:key(),revision:2,confirmed:true,reference:'Partial',quantity_minor:2000,position_revision:2})
  assert.equal(delivery.order.remaining_minor,3000)
  const P='/storage/receipt-placement',summary=id=>api(P+'/'+id),preview=body=>api(P+'/preview',body)
  const body=(document_id,location_uid=a.uid,quantity_minor=1000)=>({document_id,location_uid,quantity_minor,warehouse_id:w.id,variant_id:v})
  const make=(input,p)=>({...input,preview_sha256:p.preview_sha256,confirmed:true,request_id:randomUUID()})
  const tables=['inventory_documents','inventory_movements','inventory_positions','procurement_events','handling_current','picking_tasks','quarantine_reports','warehouse_transfer_current','invoices','payments']
  const rows=t=>JSON.stringify(t.map(name=>db.prepare('SELECT * FROM '+name+' ORDER BY '+(name==='handling_current'||name==='warehouse_transfer_current'?'id':'rowid')).all()))
  const physical=rows(tables)
  const state=()=>rows(['storage_commands','storage_events','receipt_placements'])
  const initial=state()
  assert.equal((await summary(opening.id)).code,'receipt_placement_receipt')
  assert.equal((await api(P+'/'+receipt.id,undefined,staff)).status,403)
  assert.equal((await api(P+'/preview',body(receipt.id),staff)).status,403)
  assert.equal((await preview(body(receipt.id,other.uid))).code,'receipt_placement_cell')
  assert.equal((await preview({...body(receipt.id),variant_id:999999})).code,'receipt_placement_line')
  assert.equal((await preview(body(receipt.id,a.uid,3001))).can_apply,false)
  const first=await summary(receipt.id);assert.equal(first.lines[0].cap_minor,3000);assert.equal(first.lines[0].available_minor,3000)
  const input=body(receipt.id),review=await preview(input),request=make(input,review)
  assert.equal(state(),initial);assert.equal((await api(P,{...request,confirmed:false})).status,400)
  assert.equal((await api(P,request,manager)).code,'receipt_placement_stale')
  const foreignTenant=Number(control.prepare('INSERT INTO tenants(slug,shop_name,owner_email,password_hash,embed_key) VALUES(?,?,?,?,?)').run('placement-other','Other fixture','placement-other@example.test',member.password_hash,'place-other-key').lastInsertRowid)
  mkdirSync(join(dest,'data/tenants/placement-other'));db.prepare('VACUUM INTO ?').run(join(dest,'data/tenants/placement-other/eskiz.db'))
  const foreign=account('manager',foreignTenant)
  assert.equal((await api(P,request,foreign)).code,'receipt_placement_stale')
  db.exec("CREATE TRIGGER place_failure BEFORE INSERT ON receipt_placements BEGIN SELECT RAISE(ABORT,'Fixture failure');END")
  assert.equal((await api(P,request)).status,500);assert.equal(state(),initial)
  db.exec('DROP TRIGGER place_failure')
  const saved=await api(P,request);assert.equal(saved.status,201,JSON.stringify(saved))
  assert.equal((await api(P,request)).replayed,true)
  assert.equal((await api(P,{...request,quantity_minor:999})).code,'receipt_placement_request_conflict')
  assert.equal((await summary(receipt.id)).lines[0].cap_minor,2000)
  const staleBody=body(receipt.id,b.uid,2000),stale=await preview(staleBody)
  await post('/storage/commands',{request_id:key(),kind:'place',variant_id:v,quantity_minor:100,to_uid:b.uid,to_revision:0})
  assert.equal((await api(P,make(staleBody,stale))).code,'receipt_placement_stale')
  const second=await preview(staleBody)
  assert.equal((await api(P,make(staleBody,second))).status,201)
  assert.equal((await summary(receipt.id)).lines[0].available_minor,0);assert.equal((await preview(body(receipt.id))).can_apply,false)
  const purchaseBody=body(delivery.inventory_document_id,a.uid,1000),purchase=await preview(purchaseBody)
  assert.equal(purchase.line.delta_minor,2000);assert.equal(purchase.line.guided_minor,0)
  assert.equal((await api(P,make(purchaseBody,purchase))).status,201)
  assert.equal((await summary(delivery.inventory_document_id)).lines[0].cap_minor,1000)
  assert.equal(rows(tables),physical)
  assert.equal(db.prepare('SELECT sum(quantity_minor) n FROM storage_current WHERE warehouse_id=? AND variant_id=?').get(w.id,v).n,4100)
  assert.throws(()=>db.prepare('DELETE FROM receipt_placements WHERE request_id=?').run(request.request_id),/immutable/)
  await server.stop();await start();assert.equal((await api(P,request)).replayed,true)
  // Reversal is still a separate inventory operation. A reversed receipt cannot guide placement.
  const newer=await doc('receipt',1000,3)
  await post('/inventory/documents/'+newer.id+'/reverse',{request_id:key(),reason:'Fixture reversal',lines:[{warehouse_id:w.id,variant_id:v,revision:4}]})
  assert.equal((await summary(newer.id)).code,'receipt_placement_receipt')
  assert.equal((await preview(body(newer.id))).code,'receipt_placement_receipt')
 }finally{db?.close();control?.close();await server.close();rmSync(temp,{recursive:true,force:true})}
})
