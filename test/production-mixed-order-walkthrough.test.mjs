// Reproducible, isolated fictional mixed production order through actual HTTP.
import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {mkdtempSync,readFileSync,readdirSync,rmSync,mkdirSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import {isolateBrowser} from './browser/isolation.mjs'
import {randomUUID} from 'node:crypto'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {readDemoEmail} from './helpers/demo-credentials.mjs'
import {suggestRouteFact} from '../public/js/shared/route-facts.js'

const rules=JSON.parse(readFileSync(new URL('../docs/examples/mixed-order-rules.json',import.meta.url)))
const methods=['DTF на готовом изделии','DTF на крое','Шелкография на крое','DTF на готовом изделии']
const rows=[{size:'M',qty:5,source:'from_stock'},{size:'L',qty:6,source:'manufactured'},{size:'XL',qty:8,source:'manufactured'},{size:'S',qty:4,source:'purchased'}]

test('mixed order walkthrough: typed route branches per exact SKU, DTF pipeline, full screen-cut dependency, and physical order containers',{timeout:120000},async()=>{
 const temp=mkdtempSync(join(tmpdir(),'eskiz-mixed-walkthrough-')),dest=join(temp,'instance'),server=await createHttpTestServer();let db,control,browser,browserPage,isolation,browserEvidence;const browserErrors=[]
 try{
  const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:90000});assert.equal(built.status,0,built.stderr)
  const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000'
  control=new DatabaseSync(join(dest,'data/control.db'));control.exec('PRAGMA busy_timeout=5000')
  db=new DatabaseSync(join(dest,'data/tenants',readdirSync(join(dest,'data/tenants'))[0],'eskiz.db'));db.exec('PRAGMA busy_timeout=5000;PRAGMA foreign_keys=ON')
  const member=control.prepare('SELECT * FROM members LIMIT 1').get()
  const actor=(role,name)=>{const id=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(member.tenant_id,name,name+'@example.test',member.password_hash,role,'active').lastInsertRowid);const key='mixed-fixture-'+name;control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(key,member.tenant_id,id,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19));return {id,cookie:'psc_session='+key}}
  const manager=actor('manager','mixed-manager'),cutter=actor('staff','mixed-cutter'),printer=actor('staff','mixed-printer'),sewer=actor('staff','mixed-sewer'),warehouseStaff=actor('staff','mixed-warehouse'),quality=actor('staff','mixed-quality')
  await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
  const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password:readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/Password: (.+)/)[1]})});assert.equal(login.status,200)
  const owner=login.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ')
  // Optional actual Chromium screenshots of the same HTTP-verified fixture; no dependencies for normal test runs.
  const shotDir=process.env.PSC_MIXED_SCREENSHOTS
  if(shotDir){
   const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE).href)
   browser=await chromium.launch({headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false})
   const context=await browser.newContext({viewport:{width:1440,height:2400},serviceWorkers:'block'});browserEvidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]};isolation=await isolateBrowser(context,server.base,browserEvidence)
   await context.addCookies([{name:'psc_session',value:login.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0].slice('psc_session='.length),url:server.base,httpOnly:true,sameSite:'Lax'}])
   browserPage=await context.newPage();browserPage.on('pageerror',e=>browserErrors.push(String(e.message||e)));await browserPage.addInitScript(()=>localStorage.setItem('eskiz-interface-language','ru'));mkdirSync(shotDir,{recursive:true})
  }
  const show=async hash=>{if(browserPage){await browserPage.goto(server.base+'/#'+hash);await browserPage.reload()}}
  const shot=async(selector,name)=>{if(browserPage){await browserPage.locator(selector).screenshot({path:join(shotDir,name+'.png'),animations:'disabled'})}}

  const req=async(path,body,method=body===undefined?'GET':'POST',cookie=manager.cookie)=>{const r=await fetch(server.base+'/api'+path,{method,headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)});return {status:r.status,body:await r.json()}}
  const ok=async(...args)=>{const r=await req(...args);assert([200,201].includes(r.status),JSON.stringify(r.body));return r.body}
  const denied=async(status,...args)=>{const r=await req(...args);assert.equal(r.status,status,JSON.stringify(r.body));return r.body}
  // Stable department identifiers are consciously registered; rules don't create work centers.
  for(const id of new Set(rules.operations.map(o=>o.department_id)))await ok('/production/departments',{code:id,name:'Тест: '+id,route_department_id:id})
  const saved=await ok('/production/route-rules',{expected_revision:0,request_id:randomUUID(),reason:'Fictional mixed order route example',...rules})
  assert.equal(saved.rules.revision,1)
  const item=(await ok('/catalog/items',{article:'MIXED-BLANK',name:'Условный текстильный бланк',kind:'product',unit:'piece',precision:0,supply_mode:'mixed'})).item
  const variants=[];for(const row of rows)variants.push((await ok('/catalog/items/'+item.id+'/variants',{sku:'MIXED-'+row.size,parameters:{size:row.size,color:'white'}})).variant)
  const contact=await ok('/contacts',{name:'Вымышленный покупатель теста'})
  const job=await ok('/jobs',{title:'Смешанный учебный заказ',contact_id:contact.id})
  const editor=await ok('/jobs/'+job.id+'/line-editor')
  await ok('/jobs/'+job.id,{line_sizes_base:editor.base,line_sizes:rows.map((r,i)=>({source_index:i===0&&editor.rows.length?0:null,description:`Учебная позиция ${r.size}`,garment:'Условная модель',sizes:{[r.size]:r.qty},sku:variants[i].sku,catalog_variant_id:variants[i].id,color:'white',decoration:methods[i]}))},'PUT')
  const spec='/order-workspace/job/'+job.id+'/spec-revisions',list=await ok(spec)
  let revision=(await ok(spec,{base_id:list.latest_id,source_hash:list.source_hash,request_id:randomUUID()})).revision
  assert.deepEqual(revision.snapshot.positions.map(p=>[p.sku,p.qty,p.decoration]),rows.map((r,i)=>[variants[i].sku,r.qty,methods[i]]))
  const materials=spec+'/'+revision.id+'/material-demands'
  await denied(409,materials)
  await ok(spec+'/'+revision.id+'/events',{action:'submit',expected_status:'draft',hash:revision.hash,request_id:randomUUID()})
  revision=(await ok(spec+'/'+revision.id+'/events',{action:'approve',expected_status:'submitted',hash:revision.hash,request_id:randomUUID(),source:'email',client_name:'Synthetic test recipient',client_at:new Date().toISOString(),evidence:'Fictional approval only; no message sent'})).revision
  const demands=[]
  for(let i=0;i<rows.length;i++){
   const candidate=(await ok(materials)).positions[i];assert.equal(candidate.eligible,true)
   const r=(await ok(materials,{request_id:randomUUID(),spec_sha256:revision.hash,position_index:i,review_sha256:candidate.review_sha256,source:rows[i].source,reason:'Explicit manager supply selection for fixture',verified:true})).demand
   assert.deepEqual([r.job_id,r.variant_id,r.quantity_minor,r.source],[job.id,variants[i].id,rows[i].qty,rows[i].source]);demands.push(r)
  }
  const execution=i=>'/production-demands/'+demands[i].uid+'/execution'
  const inputs=[];for(let i=0;i<rows.length;i++){
   const r=await ok(execution(i)+'/inputs');assert.deepEqual(r.specification.matching_position_indices,[i]);assert.equal(r.specification.hash,revision.hash)
   const f=suggestRouteFact('spec.decoration',methods,{variantParameters:r.variant_parameters,position:r.specification.positions[i],positionEligible:true})
   assert.deepEqual(f,{source:'spec',field:'decoration',value:methods[i],matched:true})
   inputs.push({ruleset_revision:1,facts:{'spec.decoration':f.value},spec_revision_id:revision.id,position_index:i})
  }
  const preview=async(i,body=inputs[i])=>ok(execution(i)+'/preview',body)
  await denied(400,execution(0)+'/preview',{...inputs[0],facts:{}})
  for(const v of ['UNKNOWN',true,1,null,methods[1]]){
   const wrong={...inputs[0],facts:{'spec.decoration':v}}
   await denied(409,execution(0)+'/preview',wrong) // known source cannot be silently overridden
   // Even explicit review cannot authorize a value not supported by the exact rule group.
   await denied(400,execution(0)+'/preview',{...wrong,fact_overrides:{'spec.decoration':{source_value:methods[0],selected_value:v,reason:'Fictional invalid technique control'}}})
  }
  await denied(400,execution(0)+'/preview',{...inputs[0],facts:{...inputs[0].facts,supply_source:'manufactured'}})
  await denied(409,execution(0)+'/preview',{...inputs[0],position_index:1})
  await denied(403,execution(0)+'/preview',inputs[0],'POST',printer.cookie)
  const expected=[['stock-prepare','dtf-ready','check-pack'],['cut','dtf-cut','sew','check-pack'],['cut','screen-cut','sew','check-pack'],['purchase-receive','dtf-ready','check-pack']]
  const previews=[];for(let i=0;i<rows.length;i++){
   const p=await preview(i);assert.deepEqual(p.plan.nodes.map(n=>n.operation_id),expected[i]);assert(p.plan.nodes.every(n=>n.quantity.quantity_minor===rows[i].qty));previews.push(p)
  }
  assert.equal(db.prepare('SELECT count(*) n FROM production_execution_plans').get().n,0,'Previews cannot activate work')
  if(browserPage){
   await show('/production-execution/'+demands[1].uid)
   const fact=browserPage.locator('#ex-fact-0');await fact.waitFor();assert.equal(await browserPage.locator('#ex-position').inputValue(),'1');assert.equal(await fact.inputValue(),JSON.stringify(methods[1]));assert.match(await browserPage.locator('#ex-source-0').innerText(),/автоматически/i)
   await browserPage.locator('#ex-preview button[type=submit]').click();await browserPage.locator('#ex-release').waitFor();assert.equal(await browserPage.locator('.ex-task').count(),4);await shot('.ex-page','route-preview')
   assert.equal(db.prepare('SELECT count(*) n FROM production_execution_plans').get().n,0)
  }

  // Verify the real stock-blank source before the stock preparation step; manufacture remains unknown.
  const wh=(await ok('/inventory/warehouses',{code:'MIXED-FIXTURE',name:'Учебный склад'})).warehouse
  const position=i=>ok('/inventory/position?warehouse_id='+wh.id+'&variant_id='+variants[i].id)
  const createHu=i=>({kind:'create',request_id:randomUUID(),reason:'Fictional actual container',demand_uid:demands[i].uid,warehouse_id:wh.id})
  const pack=async(i)=>{const u=(await ok('/handling-commands',createHu(i))).units[0];return (await ok('/handling-commands',{kind:'pack',request_id:randomUUID(),reason:'Fictional observed contents',unit_id:u.id,revision:u.revision,quantity_minor:rows[i].qty})).units[0]}
  assert.equal((await position(0)).known,false);await denied(409,'/handling-commands',createHu(0))
  await ok('/inventory/documents',{kind:'opening',request_id:randomUUID(),reason:'Fictional verified physical initial count of the stocked blanks',lines:[{warehouse_id:wh.id,variant_id:variants[0].id,revision:0,quantity_minor:rows[0].qty}]})
  const units=[await pack(0)];assert.equal((await position(0)).allocated_minor,5)
  const business=()=>JSON.stringify(['jobs','invoices','payments','inventory_documents','inventory_positions','handling_events'].map(t=>db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()))
  const before=business(),plans=[]
  // Purchased position remains an unactivated preview awaiting actual receipt.
  for(let i=0;i<3;i++){
   const body={...inputs[i],review_sha256:previews[i].review_sha256,verified_release:true,release_note:'Fictional reviewed position and authorization',request_id:randomUUID()}
   await denied(400,execution(i),{...body,verified_release:false})
   await denied(409,execution(i),{...body,review_sha256:'0'.repeat(64)})
   plans.push((await ok(execution(i),body)).execution)
  }
  const workers={'cut':cutter,'stock-prepare':warehouseStaff,'dtf-ready':printer,'dtf-cut':printer,'screen-cut':printer,'sew':sewer,'check-pack':quality}
  const read=i=>ok(execution(i))
  const task=(execution,op)=>execution.tasks.find(t=>t.operation_id===op)
  const getTask=async(i,op)=>task(await read(i),op)
  const action=async(i,op,verb,extra={},cookie=workers[op].cookie,expectedStatus=201)=>{
   const t=await getTask(i,op),r=await req(execution(i)+'/tasks/'+t.task_id,{request_id:randomUUID(),action:verb,revision:t.revision,...extra},'POST',cookie)
   assert.equal(r.status,expectedStatus,JSON.stringify(r.body));return expectedStatus===201?task(r.body.execution,op):r.body
  }
  for(let i=0;i<3;i++)for(const op of expected[i])await action(i,op,'assign',{assigned_id:workers[op].id},manager.cookie)
  const finish=async(i,op,q)=>{await action(i,op,'start');return action(i,op,'finish',{quantity_minor:q})}
  // Stocked blank: printed only after the actual preparation operation reports the full batch.
  await action(0,'dtf-ready','start',{},printer.cookie,409)
  await finish(0,'stock-prepare',5);await finish(0,'dtf-ready',5);await finish(0,'check-pack',5)
  // Own manufacture: cut 3 of 6, DTF can process these pieces, sew only after the decorated output.
  await finish(1,'cut',3);assert.equal((await getTask(1,'dtf-cut')).readiness.dependency_ceiling_minor,3)
  await action(1,'sew','start',{},sewer.cookie,409)
  await action(1,'dtf-cut','start');await action(1,'dtf-cut','finish',{quantity_minor:4},printer.cookie,409)
  await action(1,'dtf-cut','finish',{quantity_minor:2});assert.equal((await getTask(1,'sew')).readiness.dependency_ceiling_minor,2)
  // Different portions of the same quantity pipeline can now be in three separate operations.
  await action(1,'cut','start');await action(1,'dtf-cut','start');await action(1,'sew','start')
  const parallel=await read(1);assert.deepEqual(['cut','dtf-cut','sew'].map(op=>task(parallel,op).running),[true,true,true]);assert.equal(task(parallel,'dtf-cut').readiness.dependency_ceiling_minor,1);assert.equal(task(parallel,'sew').readiness.dependency_ceiling_minor,2)
  if(browserPage){await show('/production-execution/'+demands[1].uid);await browserPage.locator('[data-ex-task-id]').first().waitFor();assert.equal(await browserPage.locator('[data-ex-task-id]').count(),4);await shot('.ex-tasks','parallel-progress')}
  await action(1,'dtf-cut','finish',{quantity_minor:1});await action(1,'sew','finish',{quantity_minor:2});await action(1,'cut','finish',{quantity_minor:3})
  await finish(1,'dtf-cut',3);await finish(1,'sew',4);await finish(1,'check-pack',6)
  // Screen printing requires the entire cutting quantity; not even one piece is eligible after half.
  await finish(2,'cut',4);assert.equal((await getTask(2,'screen-cut')).readiness.dependency_ceiling_minor,0)
  await action(2,'screen-cut','start',{},printer.cookie,409);await finish(2,'cut',4)
  assert.equal((await getTask(2,'screen-cut')).readiness.dependency_ceiling_minor,8)
  await finish(2,'screen-cut',8);await finish(2,'sew',8);await finish(2,'check-pack',8)
  for(let i=0;i<3;i++)assert((await read(i)).tasks.every(t=>t.readiness.status==='complete'))
  assert.equal(business(),before,'Route release and employee output must not update stock, invoice, payment or legacy order')
  // Separate physical stock evidence and tara allocations, never stock minted by completion.
  for(const i of [1,2]){assert.equal((await position(i)).known,false);await denied(409,'/handling-commands',createHu(i))}
  await ok('/inventory/documents',{kind:'opening',request_id:randomUUID(),reason:'Fictional verified first physical count after manufacture',lines:[1,2].map(i=>({warehouse_id:wh.id,variant_id:variants[i].id,revision:0,quantity_minor:rows[i].qty}))})
  for(const i of [1,2])units.push(await pack(i))
  for(let i=0;i<3;i++){const balance=await position(i);assert.deepEqual([balance.quantity_minor,balance.allocated_minor,balance.unpacked_minor],[rows[i].qty,rows[i].qty,0])}
  const linked=await ok('/handling-units?job_id='+job.id)
  assert.equal(linked.total,3);assert.deepEqual(linked.rows.map(u=>[u.variant_id,u.quantity_minor,u.demand_uid]).sort(),units.map(u=>[u.variant_id,u.quantity_minor,u.demand_uid]).sort())
  assert(linked.rows.every(u=>u.job_id===job.id&&u.demand_kind==='job'&&u.display_code.startsWith(u.job_number+'-')))
  assert.equal(new Set(linked.rows.map(u=>u.display_code)).size,3)
  await denied(403,'/handling-units?job_id='+job.id,undefined,'GET',sewer.cookie)
  const label=await fetch(server.base+'/api/handling-units/'+units[0].id+'/label.svg',{headers:{Cookie:owner}});assert.equal(label.status,200);assert.match(await label.text(),/Заказ \/ Order:/)
  assert.equal((await position(3)).known,false,'Purchase preview is not a recorded receipt')
  if(browserPage){await show('/work-order/job/'+job.id);await browserPage.locator('[data-order-handling] .ow-order-unit').first().waitFor();assert.equal(await browserPage.locator('[data-order-handling] .ow-order-unit').count(),3);await shot('[data-order-handling]','order-units');await isolation.waitForIdle();await isolation.close();isolation=null;assert.deepEqual(browserErrors,[]);assert.deepEqual(browserEvidence.networkErrors,[]);assert.deepEqual(browserEvidence.blockedRequests,[])}
 }finally{await isolation?.close();await browser?.close();db?.close();control?.close();await server.close();rmSync(temp,{recursive:true,force:true,maxRetries:10,retryDelay:200})}
})
