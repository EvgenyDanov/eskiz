import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync,readFileSync,readdirSync,rmSync,mkdirSync,writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { createHttpTestServer } from './helpers/http-test-server.mjs'
import { readDemoEmail } from './helpers/demo-credentials.mjs'
import { initInventorySchema } from '../lib/inventory-schema.mjs'
import { initProductionDemandSchema } from '../lib/production-demand-schema.mjs'
import { initStorageSchema } from '../lib/storage-schema.mjs'
import { initPickingSchema } from '../lib/picking-schema.mjs'
import { initQuarantineSchema } from '../lib/quarantine-schema.mjs'
import { initHandlingCustodySchema } from '../lib/handling-custody-schema.mjs'
import { initProductionExecutionSchema } from '../lib/production-execution-schema.mjs'
import { initReplacementSchema } from '../lib/replacement-schema.mjs'
import { initSpecRevisionSchema } from '../lib/spec-revision-schema.mjs'
import { initSpecMaterialDemandSchema } from '../lib/spec-material-demand-schema.mjs'
import { initProcurementSchema } from '../lib/procurement-schema.mjs'
import { initHandlingSchema } from '../lib/handling-schema.mjs'

test('spec material demand schema additive and repeatable',()=>{
 const db=new DatabaseSync(':memory:')
 try{
  db.exec('PRAGMA foreign_keys=ON;CREATE TABLE schema_migrations(name TEXT PRIMARY KEY);CREATE TABLE jobs(id INTEGER PRIMARY KEY,status TEXT);INSERT INTO jobs VALUES(1,\'active\')')
  initInventorySchema(db);initSpecRevisionSchema(db);initProductionDemandSchema(db);initProductionExecutionSchema(db);initProcurementSchema(db)
  const before=db.prepare('SELECT * FROM jobs').all()
  initHandlingSchema(db);initHandlingCustodySchema(db);initStorageSchema(db);initPickingSchema(db);initQuarantineSchema(db);initReplacementSchema(db);initSpecMaterialDemandSchema(db);initSpecMaterialDemandSchema(db)
  assert.deepEqual(db.prepare('SELECT * FROM jobs').all(),before)
  assert.equal(db.prepare('SELECT count(*) n FROM spec_material_demands').get().n,0)
  assert.equal(db.prepare('SELECT count(*) n FROM inventory_positions').get().n,0)
 }finally{db.close()}
})

test('approved exact specification creates one material demand and holds it when source changes',{timeout:120000},async()=>{
 const temp=mkdtempSync(join(tmpdir(),'eskiz-handling-http-')),dest=join(temp,'demo'),server=await createHttpTestServer();let db,control
 try{
  const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:90000});assert.equal(built.status,0,built.stderr)
  const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000'
  control=new DatabaseSync(join(dest,'data/control.db'));control.exec('PRAGMA busy_timeout=5000')
  const slug=readdirSync(join(dest,'data/tenants'))[0];db=new DatabaseSync(join(dest,'data/tenants',slug,'eskiz.db'));db.exec('PRAGMA busy_timeout=5000;PRAGMA foreign_keys=ON')
  const member=control.prepare('SELECT * FROM members LIMIT 1').get()
  const token=(tenant,role,name)=>{const memberId=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(tenant,name,name+'@example.test',member.password_hash,role,'active').lastInsertRowid);const key='hu-fixture-'+name;control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(key,tenant,memberId,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19));return 'psc_session='+key}
  const staff=token(member.tenant_id,'staff','hu-staff'),staff2=token(member.tenant_id,'staff','hu-staff2'),manager=token(member.tenant_id,'manager','hu-manager')
  const memberId=name=>control.prepare('SELECT id FROM members WHERE name=?').get(name).id
  const staffId=memberId('hu-staff'),staff2Id=memberId('hu-staff2')
  const second=Number(control.prepare('INSERT INTO tenants(slug,shop_name,owner_email,password_hash,embed_key) VALUES(?,?,?,?,?)').run('hu-other','Other fixture','hu-other@example.test',member.password_hash,'hu-other-key').lastInsertRowid)
  const otherCookie=token(second,'owner','other-hu-owner');mkdirSync(join(dest,'data/tenants/hu-other'))
  db.prepare('VACUUM INTO ?').run(join(dest,'data/tenants/hu-other/eskiz.db'))
  const start=()=>server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']});await start()
  const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password:readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/Password: (.+)/)[1]})});assert.equal(login.status,200)
  const owner=login.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ')
  const req=async(path,body,method=body===undefined?'GET':'POST',cookie=owner)=>{const r=await fetch(server.base+'/api'+path,{method,headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)});return {status:r.status,headers:r.headers,body:await r.json()}}
  const ok=async(...args)=>{const r=await req(...args);assert([200,201].includes(r.status),JSON.stringify(r.body));return r.body}
  const denied=async(status,...args)=>{const r=await req(...args);assert.equal(r.status,status,JSON.stringify(r.body));return r.body}
  const contact=await ok('/contacts',{name:'Fixture customer'})
  const job=await ok('/jobs',{contact_id:contact.id,title:'Exact structured job'})
  const item=(await ok('/inventory/items',{article:'MAT-ITEM',name:'Blank tee',kind:'product',unit:'piece',precision:0})).item
  const variant=async(sku,size)=>(await ok('/inventory/items/'+item.id+'/variants',{sku,parameters:{size}})).variant
  const m=await variant('MAT-M','M'),l=await variant('MAT-L','L'),x=await variant('MAT-X','X'),z=await variant('MAT-Z','Z')
  const rows=[
   {description:'First M',garment:'Tee',sku:m.sku,catalog_variant_id:m.id,sizes:{M:5},color:'Red'},
   {description:'Manual conflict L',garment:'Tee',sku:l.sku,catalog_variant_id:l.id,sizes:{L:7}},
   {description:'Second M',garment:'Tee',sku:m.sku,catalog_variant_id:m.id,sizes:{M:5},color:'Blue'},
   {description:'Purchased X',garment:'Tee',sku:x.sku,catalog_variant_id:x.id,sizes:{X:3}},
   {description:'Mixed size',garment:'Tee',sku:z.sku,catalog_variant_id:z.id,sizes:{M:1,L:2}},
   {description:'Manual item',garment:'Tee',sizes:{M:2}}]
  const writeLines=async(j,values,existing=false)=>{
   const ed=await ok('/jobs/'+j.id+'/line-editor')
   return ok('/jobs/'+j.id,{line_sizes_base:ed.base,line_sizes:values.map((row,i)=>({...row,source_index:existing?i:null}))},'PUT')
  }
  await writeLines(job,rows)
  const spec=j=>'/order-workspace/job/'+j.id+'/spec-revisions'
  const capture=async(j)=>{const path=spec(j),list=await ok(path);return (await ok(path,{base_id:list.latest_id,source_hash:list.source_hash,request_id:randomUUID()})).revision}
  const approve=async(j,r)=>{
   await ok(spec(j)+'/'+r.id+'/events',{action:'submit',expected_status:'draft',hash:r.hash,request_id:randomUUID()})
   return (await ok(spec(j)+'/'+r.id+'/events',{action:'approve',expected_status:'submitted',hash:r.hash,request_id:randomUUID(),source:'email',client_name:'Private approval',client_at:new Date().toISOString(),evidence:'PRIVATE CUSTOMER EVIDENCE'})).revision
  }
  const endpoint=(j,r)=>spec(j)+'/'+r.id+'/material-demands'
  const draft=await capture(job)
  await denied(409,endpoint(job,draft));await denied(403,endpoint(job,draft),undefined,'GET',staff)
  let rev=await approve(job,draft)
  const url=endpoint(job,rev)
  let keySerial=0;const key=()=> 'spec-material-fixture-'+(++keySerial)
  const manual=(await ok('/production-demands/job/'+job.id,{request_id:key(),variant_id:l.id,quantity_minor:7,source:'from_stock',purpose:'Manual existing demand'})).demand
  const stockBefore=()=>JSON.stringify(['jobs','inventory_documents','inventory_positions','invoices','payments','estimates','production_execution_plans','picking_tasks','procurement_orders'].map(t=>db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()))
  const before=stockBefore()
  let candidate=await ok(url)
  assert.equal(candidate.revision_id,rev.id);assert.equal(candidate.spec_sha256,rev.hash)
  assert.deepEqual(candidate.positions.map(p=>[p.position_index,p.eligible,p.reason_code]),[[0,true,null],[1,false,'spec_demand_manual_conflict'],[2,true,null],[3,true,null],[4,false,'spec_demand_quantity'],[5,false,'spec_demand_variant_missing']])
  assert.equal(candidate.positions[1].existing_demand_uid,manual.uid);assert.equal(candidate.positions[0].quantity_minor,5);assert.equal(candidate.positions[0].variant_id,m.id)
  assert.equal(db.prepare('SELECT count(*) n FROM spec_material_demands').get().n,0)
  const create=(c,source='from_stock',extra={})=>({request_id:key(),spec_sha256:rev.hash,position_index:c.position_index,review_sha256:c.review_sha256,source,reason:'Reviewed position',verified:true,...extra})
  const request=create(candidate.positions[0])
  await denied(403,url,request,'POST',staff)
  await denied(401,url,undefined,'GET',null)
  const foreign=await req(url,undefined,'GET',otherCookie);assert([404,409].includes(foreign.status))
  await denied(400,url,{...request,quantity_minor:999})
  await denied(400,url,{...request,verified:false})
  await denied(409,url,{...request,review_sha256:'a'.repeat(64)})
  const [a,b]=await Promise.all([ok(url,request),ok(url,request)])
  assert.notEqual(a.replayed,b.replayed);assert.equal(a.demand.uid,b.demand.uid)
  const d=a.demand
  assert.deepEqual([d.job_id,d.variant_id,d.quantity_minor,d.unit,d.precision,d.source,d.spec_material_source_open],[job.id,m.id,5,'piece',0,'from_stock',true])
  assert.equal(a.link.raw_position_sha256,rev.snapshot.raw_position_fingerprints[0])
  assert.equal(a.link.spec_revision_id,rev.id);assert.equal(a.link.spec_sha256,rev.hash)
  assert.equal(stockBefore(),before,'Material demand creation must not change job, stock, price, route, reservation or purchase.')
  await denied(409,url,{...request,source:'purchased'})
  await denied(409,url,{...request,request_id:key()})
  candidate=await ok(url);assert.equal(candidate.positions[0].reason_code,'spec_demand_already_linked')
  const purchased=(await ok(url,create(candidate.positions[3],'purchased'))).demand
  const routeDemand=(await ok(url,create(candidate.positions[2],'manufactured'))).demand
  const list=(await ok('/production-demands/job/'+job.id)).rows
  const linked=list.find(z=>z.uid===d.uid);assert.equal(linked.spec_material_revision_id,rev.id);assert.equal(linked.spec_material_position_index,0)
  assert.equal(list.find(z=>z.uid===manual.uid).spec_material_revision_id,null)
  await ok('/production/route-rules',{expected_revision:0,request_id:key(),reason:'Test',operations:[{id:'cut',title:'Cut',department_id:'sewing',quantity:'line',requires:[]}]})
  const routeUrl='/production-demands/'+routeDemand.uid+'/execution',inputs={ruleset_revision:1,facts:{},spec_revision_id:rev.id,position_index:2}
  const ri=await ok(routeUrl+'/inputs');assert.deepEqual(ri.specification.matching_position_indices,[2])
  await denied(409,routeUrl+'/preview',{...inputs,position_index:0})
  const pv=await ok(routeUrl+'/preview',inputs)
  await ok(routeUrl,{...inputs,review_sha256:pv.review_sha256,verified_release:true,release_note:'Reviewed route',request_id:key()})
  let route=await ok(routeUrl);const routeTaskId=route.tasks[0].task_id
  const actRoute=async(action,extra={},cookie=owner,status=201)=>{
   const t=route.tasks[0],res=await req(routeUrl+'/tasks/'+t.task_id,{request_id:key(),revision:t.revision,action,...extra},'POST',cookie);assert.equal(res.status,status,JSON.stringify(res.body));if(status===201)route=res.body.execution
  }
  await actRoute('assign',{assigned_id:staffId});await actRoute('start',{},staff);await actRoute('finish',{quantity_minor:2},staff)
  const warehouse=(await ok('/inventory/warehouses',{code:'MAT-WH',name:'Warehouse'})).warehouse
  await ok('/inventory/documents',{request_id:key(),kind:'opening',reason:'Fixture',lines:[{warehouse_id:warehouse.id,variant_id:m.id,quantity_minor:10,revision:0},{warehouse_id:warehouse.id,variant_id:x.id,quantity_minor:0,revision:0}]})
  const cell=(await ok('/storage/locations',{kind:'bin',code:'MAT-A',name:'Cell',warehouse_id:warehouse.id,parent_uid:null})).location
  await ok('/storage/commands',{request_id:key(),kind:'place',variant_id:m.id,quantity_minor:5,to_uid:cell.uid,to_revision:0})
  const task=(await ok('/picking/tasks',{request_id:key(),demand_uid:d.uid,warehouse_id:warehouse.id,assigned_id:staffId,requested_minor:5,allow_partial:false,reason:'Fixture',lines:[{location_uid:cell.uid,quantity_minor:5,stock_revision:1}]})).task
  const proc=(await ok('/procurement/demands/'+purchased.uid,{request_id:key(),warehouse_id:warehouse.id,quantity_minor:3,supplier_reference:'Fixture supplier'})).order
  // Change known metadata while keeping approved version unchanged. No new demand, packing,
  // picking or procurement confirmation may silently continue; release/cancel still possible.
  const changed=rows.map((r,i)=>i===0?{...r,color:'Changed red'}:r)
  await writeLines(job,changed,true)
  await denied(409,url);await denied(409,'/storage/pick-preview?demand_uid='+d.uid)
  const staleTask=(await ok('/picking/tasks/'+task.uid)).task
  assert.equal(staleTask.source_open,false)
  const heldPlan=(await ok('/inventory/replenishment?warehouse_id='+warehouse.id)).rows.find(r=>r.variant_id===m.id)
  assert(heldPlan.held_requested_minor>=5)
  assert.equal(heldPlan.positions.find(p=>p.warehouse_id===warehouse.id).reserved_minor,5)
  assert.equal(heldPlan.available_minor,0) // stale source releases neither the reservation nor allocates other demand

  assert.throws(()=>db.prepare("INSERT INTO picking_tasks(uid,demand_id,warehouse_id,variant_id,requested_minor,created_at) VALUES(?, ?, ?, ?, 1, '2026-01-01')").run(randomUUID(),d.id,warehouse.id,m.id),/approved material-demand specification/i)
  const line=staleTask.lines[0]
  await denied(409,'/picking/tasks/'+task.uid+'/commands',{request_id:key(),kind:'pick',revision:staleTask.revision,line_uid:line.uid,line_revision:line.revision,stock_revision:line.stock_revision,quantity_minor:1,reason:'Stale'},'POST',staff)
  await denied(409,'/handling-commands',{request_id:key(),kind:'create',reason:'Stale',demand_uid:d.uid,warehouse_id:warehouse.id})
  assert.equal((await ok(routeUrl)).held_reason,'demand_spec_material_inactive')
  const procDetail=await ok('/procurement/demands/'+purchased.uid)
  assert.equal(procDetail.demand.can_create,false)
  await denied(409,'/procurement/orders/'+proc.uid+'/confirm',{request_id:key(),revision:proc.revision,reference:'Stale',confirmed:true})
  await ok('/picking/tasks/'+task.uid+'/commands',{request_id:key(),kind:'release',revision:staleTask.revision,reason:'Source changed'})
  await ok('/procurement/orders/'+proc.uid+'/cancel',{request_id:key(),revision:proc.revision,reference:'Source changed',received_minor:0,confirmed:true})
  // Restoring exact unchanged source restores the metadata check; a subsequently recorded
  // different version still holds the old linked demands and cannot generate duplicates.
  await writeLines(job,rows,true)
  assert.equal((await ok('/storage/pick-preview?demand_uid='+d.uid)).requested_minor,5)
  const newer=await approve(job,await capture(job))
  assert.equal(newer.hash,rev.hash)
  await denied(409,url);await denied(409,'/storage/pick-preview?demand_uid='+d.uid)
  let latest=await ok(endpoint(job,newer))
  assert.equal(latest.positions[0].reason_code,'spec_demand_already_linked');assert.equal(latest.positions[2].reason_code,'spec_demand_already_linked')
  await denied(409,endpoint(job,newer),{...request,request_id:key(),spec_sha256:newer.hash})
  const rebindPath=endpoint(job,newer)+'/rebind',reviewed=await ok(rebindPath)
  const firstReview=reviewed.requirements.find(r=>r.demand_uid===d.uid),routeReview=reviewed.requirements.find(r=>r.demand_uid===routeDemand.uid)
  assert.equal(firstReview.eligible,true,JSON.stringify(reviewed));assert.equal(routeReview.eligible,true,JSON.stringify(reviewed));assert.equal(routeReview.execution,true)
  await denied(403,rebindPath,undefined,'GET',staff);await denied(403,rebindPath,{link_id:firstReview.link_id},'POST',staff)
  const rb=(r,extra={})=>({link_id:r.link_id,review_sha256:r.review_sha256,request_id:key(),reason:'Reviewed unchanged position and route',verified:true,...extra})
  const rbBefore=stockBefore(),input=rb(firstReview)
  await denied(409,rebindPath,{...input,review_sha256:'a'.repeat(64)})
  await denied(400,rebindPath,{...input,verified:false})
  const results=await Promise.all([ok(rebindPath,input),ok(rebindPath,input)]);assert.notEqual(results[0].replayed,results[1].replayed)
  assert.equal(results[0].demand.uid,d.uid);assert.equal(results[0].effective_link.spec_revision_id,newer.id)
  assert.equal((await ok('/storage/pick-preview?demand_uid='+d.uid)).requested_minor,5)
  assert.equal((await ok(routeUrl)).held_reason,'demand_spec_material_inactive') // no split or implicit route release
  const routeInput=rb(routeReview)
  // Synthetic DB failpoint after route receipt: the enclosing transaction must undo
  // the route receipt as well, even though its separate SQL insert had succeeded.
  db.exec(`CREATE TRIGGER fixture_material_rebind_abort BEFORE INSERT ON spec_material_rebindings WHEN NEW.link_id=${routeReview.link_id} BEGIN SELECT RAISE(ABORT,'fixture atomic rollback'); END;`)
  try{await denied(500,rebindPath,routeInput)}finally{db.exec('DROP TRIGGER fixture_material_rebind_abort')}
  assert.equal(db.prepare('SELECT count(*) n FROM production_execution_rebindings').get().n,0)
  assert.equal(db.prepare('SELECT count(*) n FROM spec_material_rebindings').get().n,1)
  assert.equal((await ok(routeUrl)).held_reason,'demand_spec_material_inactive')
  const routeResult=await ok(rebindPath,routeInput);assert.equal(routeResult.effective_link.spec_revision_id,newer.id)
  const resumed=await ok(routeUrl);assert.equal(resumed.held_reason,null);assert.equal(resumed.effective_spec_revision_id,newer.id);assert.equal(resumed.tasks[0].task_id,routeTaskId);assert.equal(resumed.tasks[0].completed_minor,2)
  assert.equal(db.prepare('SELECT count(*) n FROM spec_material_rebindings').get().n,2)
  assert.equal(db.prepare('SELECT count(*) n FROM production_execution_rebindings').get().n,1)
  assert.equal(stockBefore(),rbBefore,'Rebinding changes no jobs, inventory, route plans/tasks, purchase orders or prices')
  assert.throws(()=>db.prepare('UPDATE spec_material_rebindings SET reason=?').run('tamper'),/immutable/)
  // A different, newly planned requirement can use the current target only after all
  // prior route bindings are authorized for that target; old immutable plan rows do not monopolize it.
  const dRoute='/production-demands/'+d.uid+'/execution',dInputs={ruleset_revision:1,facts:{},spec_revision_id:newer.id,position_index:0}
  const dPreview=await ok(dRoute+'/preview',dInputs);await ok(dRoute,{...dInputs,review_sha256:dPreview.review_sha256,verified_release:true,release_note:'Reviewed first route separately',request_id:key()})
  await writeLines(job,changed,true)
  const modified=await approve(job,await capture(job))
  latest=await ok(endpoint(job,modified));assert.equal(latest.positions[0].reason_code,'spec_demand_prior_version')
  const later=await ok(endpoint(job,modified)+'/rebind'),changedDemand=later.requirements.find(r=>r.demand_uid===d.uid),unchangedRoute=later.requirements.find(r=>r.demand_uid===routeDemand.uid)
  assert.equal(changedDemand.eligible,false);assert.equal(unchangedRoute.eligible,true,JSON.stringify(later))
  assert.equal((await ok(routeUrl)).held_reason,'demand_spec_material_inactive')
  await ok(endpoint(job,modified)+'/rebind',rb(unchangedRoute));route=await ok(routeUrl);assert.equal(route.held_reason,null);assert.equal(route.tasks[0].completed_minor,2);await actRoute('start',{},staff);await actRoute('finish',{quantity_minor:3},staff);assert.equal(route.tasks[0].completed_minor,5)
  await denied(409,endpoint(job,modified)+'/rebind',rb({...changedDemand,review_sha256:'a'.repeat(64)}))
  assert.equal(db.prepare('SELECT count(*) n FROM production_execution_rebindings').get().n,2)
  // Canceled generated demand remains linked; no duplicate is inferred.
  await ok('/production-demands/'+d.uid+'/cancel',{request_id:key(),revision:1,reason:'Cancelled'})
  assert.equal((await ok(endpoint(job,modified))).positions[0].reason_code,'spec_demand_prior_version')
  // A second job with duplicate exact raw rows cannot generate a demand by arbitrary index.
  const dup=await ok('/jobs',{contact_id:contact.id,title:'Duplicate positions'})
  await writeLines(dup,[rows[0],rows[0]])
  const dupRev=await approve(dup,await capture(dup));assert((await ok(endpoint(dup,dupRev))).positions.every(c=>c.reason_code==='spec_demand_duplicate_position'))
  // Full attachment proof is also required at confirmation, not only preview.
  const fileJob=await ok('/jobs',{contact_id:contact.id,title:'Attachment proof job'})
  await writeLines(fileJob,[rows[0]])
  const form=new FormData();form.append('file',new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>'],{type:'image/svg+xml'}),'fixture.svg')
  const uploaded=await fetch(server.base+'/api/jobs/'+fileJob.id+'/art',{method:'POST',headers:{Cookie:owner},body:form});assert.equal(uploaded.status,200)
  const fRev=await approve(fileJob,await capture(fileJob)),fileUrl=endpoint(fileJob,fRev),fCandidate=(await ok(fileUrl)).positions[0]
  const storedFile=db.prepare('SELECT filename FROM art_versions WHERE job_id=?').get(fileJob.id).filename,filePath=join(dest,'public/uploads',storedFile),bytes=readFileSync(filePath)
  const fInput={request_id:key(),spec_sha256:fRev.hash,position_index:0,review_sha256:fCandidate.review_sha256,source:'from_stock',reason:'Verified',verified:true}
  writeFileSync(filePath,Buffer.from('tampered'))
  await denied(409,fileUrl,fInput)
  writeFileSync(filePath,bytes)
  const fileDemand=(await ok(fileUrl,fInput)).demand;assert.equal(fileDemand.quantity_minor,5)
  const fileNew=await approve(fileJob,await capture(fileJob)),fileRebind=endpoint(fileJob,fileNew)+'/rebind'
  const fileCheck=(await ok(fileRebind)).requirements[0];assert.equal(fileCheck.eligible,true)
  writeFileSync(filePath,Buffer.from('tampered after preview'));await denied(409,fileRebind,rb(fileCheck));writeFileSync(filePath,bytes)
  await ok(fileRebind,rb(fileCheck));assert.equal((await ok('/production-demands/job/'+fileJob.id)).rows[0].spec_material_source_open,true)
  await writeLines(fileJob,[{...rows[0],color:'Changed intermediate'}],true);await approve(fileJob,await capture(fileJob));await writeLines(fileJob,[rows[0]],true)
  const restored=await approve(fileJob,await capture(fileJob)),restoredReview=(await ok(endpoint(fileJob,restored)+'/rebind')).requirements[0]
  assert.equal(restoredReview.eligible,false);assert.equal(restoredReview.reason_code,'execution_rebind_changed');assert.equal((await ok('/production-demands/job/'+fileJob.id)).rows[0].spec_material_source_open,false)
  await server.stop();await start()
  const replay=await ok(url,request);assert.equal(replay.replayed,true);assert.equal(replay.demand.uid,d.uid)
  assert.equal(db.prepare('SELECT count(*) n FROM spec_material_demands WHERE spec_revision_id=?').get(rev.id).n,3)
  assert.throws(()=>db.prepare('UPDATE spec_material_demands SET size=? WHERE demand_id=?').run('tamper',d.id),/immutable/)
 }finally{db?.close();control?.close();await server.close();rmSync(temp,{recursive:true,force:true,maxRetries:10,retryDelay:200})}
})
