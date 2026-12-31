import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync,readFileSync,readdirSync,rmSync,mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { createHttpTestServer } from './helpers/http-test-server.mjs'
import { readDemoEmail } from './helpers/demo-credentials.mjs'
import { initInventorySchema } from '../lib/inventory-schema.mjs'
import { initProductionDemandSchema } from '../lib/production-demand-schema.mjs'
import { initStorageSchema } from '../lib/storage-schema.mjs'
import { initHandlingSchema } from '../lib/handling-schema.mjs'

import {qrSvg} from '../lib/qr.mjs'
import {parseInternalLookup} from '../public/js/shared/internal-lookup-code.js'

test('canonical reference parser rejects unsafe URLs and unscoped numeric labels',()=>{
 const opts={origins:['https://eskiz.example'],tenant:'shop'}
 for(const code of ['https://evil.example/#/production/jobs/1?shop=shop','https://eskiz.example/p/order-status/abc#k=SECRET','https://eskiz.example/p/o?s=shop#k=SECRET','javascript:alert(1)','https://eskiz.example/a/../#/production/jobs/1?shop=shop','#/production/jobs/1','#/production/jobs/1?shop=other','#/production/jobs/01?shop=shop','#/production/jobs/1?shop=shop&x=1'])assert(parseInternalLookup(code,opts).error,code)
 assert.deepEqual(parseInternalLookup('https://eskiz.example/#/production/jobs/1?shop=shop',opts),{type:'id',entity:'order',id:1,shop:'shop',canonical:'#/production/jobs/1?shop=shop'})
 assert.equal(parseInternalLookup('2026 / 001',opts).value,'2026 / 001')
})

test('internal lookup role-aware exact matches, tenant scope and read-only route',{timeout:120000},async()=>{
 const temp=mkdtempSync(join(tmpdir(),'eskiz-internal-lookup-')),dest=join(temp,'demo'),server=await createHttpTestServer();let db,control
 try{
  const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:90000});assert.equal(built.status,0,built.stderr)
  const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000'
  control=new DatabaseSync(join(dest,'data/control.db'));control.exec('PRAGMA busy_timeout=5000')
  const slug=readdirSync(join(dest,'data/tenants'))[0];db=new DatabaseSync(join(dest,'data/tenants',slug,'eskiz.db'));db.exec('PRAGMA busy_timeout=5000;PRAGMA foreign_keys=ON')
  const member=control.prepare('SELECT * FROM members LIMIT 1').get()
  const token=(tenant,role,name)=>{const memberId=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(tenant,name,name+'@example.test',member.password_hash,role,'active').lastInsertRowid);const key='hu-fixture-'+name;control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(key,tenant,memberId,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19));return 'psc_session='+key}
  const staff=token(member.tenant_id,'staff','hu-staff'),manager=token(member.tenant_id,'manager','hu-manager')
  const second=Number(control.prepare('INSERT INTO tenants(slug,shop_name,owner_email,password_hash,embed_key) VALUES(?,?,?,?,?)').run('hu-other','Other fixture','hu-other@example.test',member.password_hash,'hu-other-key').lastInsertRowid)
  const otherCookie=token(second,'owner','other-hu-owner');mkdirSync(join(dest,'data/tenants/hu-other'))
  db.prepare('VACUUM INTO ?').run(join(dest,'data/tenants/hu-other/eskiz.db'))
  const start=()=>server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']});await start()
  const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password:readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/Password: (.+)/)[1]})});assert.equal(login.status,200)
  const owner=login.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ')
  const req=async(path,body,method=body===undefined?'GET':'POST',cookie=owner)=>{const r=await fetch(server.base+'/api'+path,{method,headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)});return {status:r.status,headers:r.headers,body:await r.json()}}
  const ok=async(...args)=>{const r=await req(...args);assert([200,201].includes(r.status),JSON.stringify(r.body));return r.body}
  const denied=async(status,...args)=>{const r=await req(...args);assert.equal(r.status,status,JSON.stringify(r.body));return r.body}
    const slugRow=control.prepare('SELECT slug FROM tenants WHERE id=?').get(member.tenant_id)
  const shop=slugRow.slug
  const job=(number)=>Number(db.prepare("INSERT INTO jobs(job_number,title,status,stage) VALUES(?, 'Synthetic lookup', 'active','new')").run(number).lastInsertRowid)
  const j=job('JOB-LOOKUP'),j2=job('job-lookup'),numeric=job('JOB-987654321')
  const item=(await ok('/catalog/items',{article:'MAT',name:'Material',kind:'product',unit:'piece',precision:0})).item
  const v=(await ok('/catalog/items/'+item.id+'/variants',{sku:'SKU-MAT',parameters:{}})).variant
  const w=(await ok('/inventory/warehouses',{code:'W',name:'Warehouse one'})).warehouse
  const w2=(await ok('/inventory/warehouses',{code:'Z',name:'Warehouse two'})).warehouse
  const a=(await ok('/storage/locations',{kind:'bin',name:'Cell 01',code:'01',warehouse_id:w.id,parent_uid:null})).location
  const b=(await ok('/storage/locations',{kind:'bin',name:'Cell 01',code:'01',warehouse_id:w2.id,parent_uid:null})).location
  await ok('/inventory/documents',{kind:'opening',request_id:'lookup-opening',reason:'Fixture',lines:[{warehouse_id:w.id,variant_id:v.id,quantity_minor:10,revision:0},{warehouse_id:w2.id,variant_id:v.id,quantity_minor:0,revision:0}]})
  await ok('/storage/commands',{request_id:'lookup-place',kind:'place',variant_id:v.id,quantity_minor:5,to_uid:a.uid,to_revision:0})
  const d=(await ok('/production-demands/job/'+j,{request_id:'lookup-demand',variant_id:v.id,quantity_minor:5,source:'from_stock',purpose:'PRIVATE JOB NOTES'})).demand
  const hu=(await ok('/handling-commands',{request_id:'lookup-hu',kind:'create',reason:'Fixture',demand_uid:d.uid,warehouse_id:w.id})).units[0]
  const staffId=control.prepare("SELECT id FROM members WHERE email='hu-staff@example.test'").get().id
  const transfer=(await ok('/warehouse-transfers',{request_id:'lookup-transfer',from_warehouse_id:w.id,to_warehouse_id:w2.id,variant_id:v.id,quantity_minor:1,from_revision:1,to_revision:1,receiver_id:staffId,reason:'PRIVATE TRANSFER'})).transfer
  const task=(await ok('/picking/tasks',{request_id:'lookup-pick',demand_uid:d.uid,warehouse_id:w.id,assigned_id:staffId,requested_minor:2,allow_partial:false,reason:'PRIVATE PICK NOTES',lines:[{location_uid:a.uid,quantity_minor:2,stock_revision:1}]})).task
  const defect=(await ok('/quarantine/reports',{request_id:'lookup-defect',warehouse_id:w.id,variant_id:v.id,quantity_minor:1,reason:'PRIVATE DEFECT NOTES'},'POST',staff)).report
  const ownerDefect=(await ok('/quarantine/reports',{request_id:'lookup-defect-owner',warehouse_id:w.id,variant_id:v.id,quantity_minor:1,reason:'OWNER PRIVATE DEFECT'})).report
  job(hu.display_code)
  const query=code=>'/internal-lookup?'+new URLSearchParams({code})
  const lookup=(code,cookie=staff)=>ok(query(code),undefined,'GET',cookie)
  let result=await lookup('JOB-LOOKUP');assert.equal(result.matches.length,2);assert(result.matches.every(x=>x.kind==='order'));assert.deepEqual(new Set(result.matches.map(x=>x.href)),new Set([ '#/production/jobs/'+j+'?shop='+shop,'#/production/jobs/'+j2+'?shop='+shop]))
  assert.equal((await lookup('JOB-LOOK')).matches.length,0);assert.equal((await lookup('987654321')).matches.length,0)
  assert.equal((await lookup(hu.display_code,owner)).matches.length,2);assert.deepEqual((await lookup(hu.display_code)).matches.map(x=>x.kind),['order'])
  assert.deepEqual((await lookup('eskiz:hu:'+hu.id,manager)).matches.map(x=>x.kind),['handling'])
  assert.equal((await lookup('eskiz:hu:'+hu.id,staff)).matches.length,0)
  assert.equal((await lookup('01')).matches.length,2);assert.equal((await lookup(a.path)).matches[0].href,'#/storage/'+a.uid)
  assert.equal((await lookup(defect.display_code)).matches[0].href,'#/quarantine/'+defect.uid)
  assert.equal((await lookup(ownerDefect.display_code)).matches.length,0)
  assert.equal((await lookup('#/warehouse-picks/'+task.uid)).matches[0].href,'#/warehouse-picks/'+task.uid)
  assert.equal((await lookup('#/warehouse-picks/'+task.uid,otherCookie)).matches.length,0)
  assert.equal((await lookup('#/warehouse-picks/'+task.uid,manager)).matches.length,1)
  assert.equal((await lookup(transfer.display_code)).matches[0].href,'#/warehouse-transfers/'+transfer.uid)
  // Exact generated QR matrix corresponds to the tenant-bound label payload.
  for(const [path,route,auth] of [[a.qr_url,'storage/'+a.uid,staff],['/api/handling-units/'+hu.id+'/label.svg','handling-units/'+hu.id,owner],['/api/quarantine/reports/'+defect.uid+'/label.svg','quarantine/'+defect.uid,staff],['/api/warehouse-transfers/'+transfer.uid+'/label.svg','warehouse-transfers/'+transfer.uid,staff]]){
   const image=await fetch(server.base+path,{headers:{Cookie:auth}});assert.equal(image.status,200)
   const matrix=svg=>svg.match(/<path d="([^"]+)"/)[1]
   assert.equal(matrix(await image.text()),matrix(qrSvg(server.base+'/#/'+route+'?shop='+shop)))
  }

  assert.equal((await lookup('#/warehouse-transfers/'+transfer.uid,manager)).matches.length,1)
  assert.equal((await lookup(transfer.uid,otherCookie)).matches.length,0)
  assert(!JSON.stringify(await lookup(transfer.display_code)).includes('PRIVATE'))

  assert.equal((await lookup('#/storage/'+b.uid)).matches.length,1)
  assert.equal((await lookup(a.uid,otherCookie)).matches.length,0)
  assert.equal((await lookup('JOB-LOOKUP',otherCookie)).matches.length,0)
  assert.equal((await lookup(server.base+'/#/production/jobs/'+j+'?shop='+shop)).matches.length,1)
  await denied(403,query('#/production/jobs/'+j+'?shop=hu-other'),undefined,'GET',staff)
  await denied(400,query('#/jobs/'+j),undefined,'GET',staff)
  await denied(400,query('https://evil.example/#/production/jobs/'+j+'?shop='+shop),undefined,'GET',staff)
  const secret='SYNTHETIC_PUBLIC_SECRET_NOT_RETURNED'
  const rejected=await req(query(server.base+'/p/order-status/0123456789abcdef0123456789abcdef#k='+secret),undefined,'GET',staff)
  assert.equal(rejected.status,400);assert(!JSON.stringify(rejected.body).includes(secret))
  await denied(401,query('JOB-LOOKUP'),undefined,'GET',null)
  assert.equal((await req(query('01'),undefined,'GET',staff)).headers.get('cache-control'),'private, no-store')
  assert(!JSON.stringify(await lookup(defect.display_code)).includes('PRIVATE'))
  assert(!JSON.stringify(await lookup('#/warehouse-picks/'+task.uid)).includes('PRIVATE'))
  assert.equal((await ok('/scan/987654321',undefined,'GET',staff)).id,numeric)
  await denied(409,'/scan/'+encodeURIComponent('JOB-LOOKUP'),undefined,'GET',staff)
  assert([400,404].includes((await req('/scan/'+encodeURIComponent('https://evil.example/p/ticket/'+j),undefined,'GET',staff)).status))
  assert.equal(db.prepare('SELECT count(*) n FROM job_scans WHERE job_id=?').get(j).n,0)
  assert.equal(db.prepare('SELECT count(*) n FROM inventory_documents').get().n,1)
 }finally{db?.close();control?.close();await server.close();rmSync(temp,{recursive:true,force:true,maxRetries:10,retryDelay:200})}
})
