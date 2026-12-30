import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {mkdtempSync,readFileSync,readdirSync,rmSync,mkdirSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {spawnSync} from 'node:child_process'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {isolateBrowser} from './browser/isolation.mjs'

test('opt-in public work evidence is coarse, generation-scoped, exact order-only and read-only',{timeout:120000},async()=>{
 const temp=mkdtempSync(join(tmpdir(),'eskiz-tracking-work-')),dest=join(temp,'instance'),server=await createHttpTestServer();let db,control,browser,publicPage,managerPage;const contexts=[]
 try{
  const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:90000});assert.equal(built.status,0,built.stderr)
  const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000';control=new DatabaseSync(join(dest,'data/control.db'));control.exec('PRAGMA busy_timeout=5000')
  const slug=readdirSync(join(dest,'data/tenants'))[0];db=new DatabaseSync(join(dest,'data/tenants',slug,'eskiz.db'));db.exec('PRAGMA busy_timeout=5000;PRAGMA foreign_keys=ON')
  const member=control.prepare('SELECT * FROM members LIMIT 1').get()
  const actor=(tenant,role,name)=>{const id=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(tenant,name,name+'@example.test',member.password_hash,role,'active').lastInsertRowid);const key='tracking-work-fixture-'+name;control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(key,tenant,id,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19));return {id,name,key,cookie:'psc_session='+key}}
  const manager=actor(member.tenant_id,'manager','PRIVATE_MANAGER'),staff=actor(member.tenant_id,'staff','PRIVATE_WORKER')
  await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
  const req=async(path,body,method=body===undefined?'GET':'POST',cookie=manager.cookie)=>{const r=await fetch(server.base+'/api'+path,{method,headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)});return {status:r.status,body:await r.json()}}
  const ok=async(...args)=>{const r=await req(...args);assert([200,201].includes(r.status),JSON.stringify(r.body));return r.body}
  const denied=async(status,...args)=>{const r=await req(...args);assert.equal(r.status,status,JSON.stringify(r.body));return r.body}
  const customer=await ok('/contacts',{name:'PRIVATE_CUSTOMER'}),newCustomer=await ok('/contacts',{name:'PRIVATE_NEW_CUSTOMER'})
  const item=(await ok('/inventory/items',{article:'PRIVATE_ARTICLE',name:'PRIVATE_ITEM',kind:'product',unit:'piece',precision:0,supply_mode:'mixed'})).item
  const variant=(await ok('/inventory/items/'+item.id+'/variants',{sku:'PRIVATE_SKU',parameters:{size:'M'}})).variant
  const order=async(title,n)=>{const j=await ok('/jobs',{title,contact_id:customer.id}),ed=await ok('/jobs/'+j.id+'/line-editor');await ok('/jobs/'+j.id,{line_sizes_base:ed.base,line_sizes:Array.from({length:n},(_,i)=>({source_index:i===0&&ed.rows.length?0:null,description:'PRIVATE_POSITION_'+i,sku:variant.sku,catalog_variant_id:variant.id,sizes:{M:5}}))},'PUT');return j}
  const j=await order('PRIVATE_JOB',2),otherJob=await order('PRIVATE_OTHER_JOB',1)
  const spec=jj=>'/order-workspace/job/'+jj.id+'/spec-revisions'
  const approved=async jj=>{const p=spec(jj),l=await ok(p),r=(await ok(p,{base_id:l.latest_id,source_hash:l.source_hash,request_id:randomUUID()})).revision;await ok(p+'/'+r.id+'/events',{action:'submit',expected_status:'draft',hash:r.hash,request_id:randomUUID()});return (await ok(p+'/'+r.id+'/events',{action:'approve',expected_status:'submitted',hash:r.hash,request_id:randomUUID(),source:'email',client_name:'PRIVATE_APPROVAL',client_at:new Date().toISOString(),evidence:'PRIVATE_EVIDENCE'})).revision}
  const jr=await approved(j),or=await approved(otherJob)
  const demand=async jj=>(await ok(jj?'/production-demands/job/'+jj.id:'/production-demands/stock',{request_id:randomUUID(),variant_id:variant.id,source:'manufactured',quantity_minor:5,purpose:'PRIVATE_PURPOSE'})).demand
  const target=await demand(j),unrelated=await demand(otherJob),stock=await demand(null)
  const rules={expected_revision:0,request_id:randomUUID(),reason:'PRIVATE_RULE_REASON',operations:[{id:'secret-cut',title:'PRIVATE_OPERATION',department_id:'PRIVATE_DEPT',quantity:'line',requires:[]}]};await ok('/production/route-rules',rules)
  const exec=d=>'/production-demands/'+d.uid+'/execution'
  // One of the target order's two positions is intentionally unrepresented: no whole-order claim.
  const release=async(d,r)=>{const path=exec(d),b={ruleset_revision:1,facts:{},...(r?{spec_revision_id:r.id,position_index:0}:{})},preview=await ok(path+'/preview',b),result=(await ok(path,{...b,review_sha256:preview.review_sha256,request_id:randomUUID(),verified_release:true,release_note:'PRIVATE_RELEASE_NOTE'})).execution,t=result.tasks[0];await ok(path+'/tasks/'+t.task_id,{action:'assign',revision:0,assigned_id:staff.id,request_id:randomUUID()})}
  await release(target,jr);await release(unrelated,or);await release(stock,null)
  const operation=async(d,action,q,expected=201)=>{const t=(await ok(exec(d))).tasks[0],r=await req(exec(d)+'/tasks/'+t.task_id,{action,revision:t.revision,request_id:randomUUID(),...(q!==undefined?{quantity_minor:q}:{})},'POST',staff.cookie);assert.equal(r.status,expected,JSON.stringify(r.body));return r.body}
  const tracking='/jobs/'+j.id+'/order-tracking',change=(action,generation,show)=>ok(tracking,{action,generation,...(show!==undefined?{show_work_activity:show}:{})}),parse=url=>{const u=new URL(url);return {path:u.pathname+u.search,key:new URLSearchParams(u.hash.slice(1)).get('k'),url}}
  const publicRead=async(link,expected=200)=>{const r=await fetch(server.base+link.path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({k:link.key})});assert.equal(r.status,expected);assert.match(r.headers.get('cache-control'),/no-store/);assert.equal(r.headers.get('referrer-policy'),'no-referrer');return r.json()}
  await denied(403,tracking,undefined,'GET',staff.cookie);await denied(403,tracking,{action:'create',generation:0,show_work_activity:true},'POST',staff.cookie)
  await denied(400,tracking,{action:'create',generation:0,show_work_activity:'true'})
  const old=parse((await change('create',0)).url),initial=await publicRead(old);assert(!Object.hasOwn(initial,'work_activity'))
  // Pre-generation work, including a real partial output, is never backfilled.
  await operation(target,'start');await operation(target,'finish',2);assert(!Object.hasOwn(await publicRead(old),'work_activity'))
  if(process.env.PSC_TRACKING_WORK_BROWSER){
   const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE).href);browser=await chromium.launch({headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false})
   const newContext=async(token,language,mobile)=>{const c=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,locale:language==='ru'?'ru-RU':'en-GB',serviceWorkers:'block'}),evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},isolation=await isolateBrowser(c,server.base,evidence),p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(String(e.message||e)));if(token)await c.addCookies([{name:'psc_session',value:token,url:server.base,httpOnly:true,sameSite:'Lax'}]);await p.addInitScript(lang=>localStorage.setItem('eskiz-interface-language',lang),language);contexts.push({isolation,evidence,errors});return p}
   managerPage=await newContext(manager.key,'ru',false);publicPage=await newContext(null,'ru',true)
  }
  let enabled
  if(managerPage){
   await managerPage.goto(server.base+'/#/work-order/job/'+j.id);const root=managerPage.locator('[data-order-tracking]');await root.waitFor({state:'attached'});const outer=root.locator('xpath=ancestor::details').first();if(await outer.count()&&!await outer.evaluate(e=>e.open))await outer.locator('summary').first().click()
   await root.getByRole('button',{name:'Перевыпустить ссылку',exact:true}).click();const checkbox=root.locator('#ow-tracking-work');assert(!await checkbox.isChecked());await checkbox.check()
   const changed=managerPage.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/order-tracking'));await root.locator('[data-tracking-confirm]').click();const r=await changed;assert.equal(r.status(),200);enabled=await r.json()
  }else enabled=await change('rotate',1,true)
  assert.equal(enabled.show_work_activity,true);assert.equal(enabled.generation,2)
  const link=parse(enabled.url);await publicRead(old,404);let status=await publicRead(link);assert.deepEqual(status.work_activity,{events:[]})
  const floor=db.prepare('SELECT event_floor FROM order_tracking_work_scopes').get().event_floor;assert.equal(floor,db.prepare('SELECT max(id) n FROM production_execution_events').get().n)
  if(publicPage){await publicPage.goto(link.url);await publicPage.locator('[data-tracking-lang=ru]').click();await publicPage.locator('#tracking-work').waitFor();assert.match(await publicPage.locator('#tracking-work-empty').innerText(),/не означает, что работа не началась/)}
  // Real later activity of a different job and a warehouse replenishment is not attributable to this order.
  await operation(unrelated,'start');await operation(unrelated,'finish',5);await operation(stock,'start');await operation(stock,'finish',5)
  assert.deepEqual((await publicRead(link)).work_activity.events,[])
  const stage=(await publicRead(link)).stage
  await operation(target,'start');status=await publicRead(link);assert.equal(status.stage,stage);assert.deepEqual(status.work_activity.events.map(e=>e.kind),['work_started'])
  await operation(target,'finish',4,409);assert.equal((await publicRead(link)).work_activity.events.length,1,'Rejected output cannot create public evidence')
  if(publicPage){await publicPage.locator('#tracking-refresh').click();await publicPage.getByText('Зафиксировано начало работы',{exact:true}).waitFor();assert.equal(await publicPage.locator('#tracking-work-list li').count(),1)}
  await operation(target,'finish',1);await operation(target,'start');await operation(target,'finish',2)
  status=await publicRead(link);assert.equal(status.stage,stage);assert.deepEqual(status.work_activity.events.map(e=>e.kind),['work_started','work_reported']);assert(status.work_activity.events.every(e=>Object.keys(e).sort().join(',')==='day,kind'&&/^\d{4}-\d{2}-\d{2}$/.test(e.day)))
  assert(!JSON.stringify(status).includes('PRIVATE_'));assert(!JSON.stringify(status).includes('execution_event_id'));assert(!JSON.stringify(status).includes('quantity'));assert.equal(db.prepare('SELECT count(*) n FROM order_tracking_work_events').get().n,2)
  assert(db.prepare('SELECT execution_event_id FROM order_tracking_work_events').all().every(e=>e.execution_event_id>floor));assert.throws(()=>db.prepare('DELETE FROM order_tracking_work_events').run(),/immutable/);assert.throws(()=>db.prepare('UPDATE order_tracking_work_scopes SET event_floor=0').run(),/immutable/)
  if(publicPage){await publicPage.locator('#tracking-refresh').click();await publicPage.getByText('Зафиксирован результат работы',{exact:true}).waitFor();assert.equal(await publicPage.locator('#tracking-work-list li').count(),2);assert(await publicPage.locator('.tracking-card').evaluate(el=>el.scrollWidth<=el.clientWidth+2),'Public activity overflows mobile');await publicPage.locator('[data-tracking-lang=en]').click();await publicPage.getByText('Work output recorded',{exact:true}).waitFor();assert.match(await publicPage.locator('#tracking-work').innerText(),/do not establish readiness of the whole order/)}
  // Exact copied IDs and events in another organization cannot be opened with a bearer from this organization.
  const foreign=Number(control.prepare('INSERT INTO tenants(slug,shop_name,owner_email,password_hash,embed_key) VALUES(?,?,?,?,?)').run('tracking-work-other','Other fixture','fixture-work-other@example.test',member.password_hash,'work-other-embed').lastInsertRowid);actor(foreign,'owner','other-work-owner');mkdirSync(join(dest,'data/tenants/tracking-work-other'));db.prepare('VACUUM INTO ?').run(join(dest,'data/tenants/tracking-work-other/eskiz.db'))
  await publicRead({...link,path:link.path.replace('s='+slug,'s=tracking-work-other')},404)
  if(publicPage){await publicPage.goto(link.url.replace('s='+slug,'s=tracking-work-other'));await publicPage.locator('[data-tracking-lang=ru]').click();await publicPage.locator('#tracking-message').waitFor();await publicPage.waitForFunction(()=>document.querySelector('#tracking-message')?.textContent.includes('недоступен'));assert(await publicPage.locator('#tracking-detail').isHidden())}
  // Coarse board stage stays independent even if a position is changed or work later held.
  db.prepare("UPDATE jobs SET stage='qc' WHERE id=?").run(j.id);status=await publicRead(link);assert.equal(status.stage,'quality');assert.equal(status.work_activity.events.length,2)
  db.prepare("UPDATE jobs SET stage='prepress' WHERE id=?").run(j.id);status=await publicRead(link);assert.equal(status.stage,'preparation');assert.equal(status.work_activity.events.length,2)
  // Customer reassignment invalidates the previously shared generation; new customer starts without history from old link.
  db.prepare('UPDATE jobs SET contact_id=? WHERE id=?').run(newCustomer.id,j.id);await publicRead(link,404)
  const changed=await ok(tracking),next=parse((await change('rotate',changed.generation,true)).url);assert.deepEqual((await publicRead(next)).work_activity,{events:[]})
  const disabled=await change('rotate',changed.generation+1,false),disabledLink=parse(disabled.url);await publicRead(next,404);assert(!Object.hasOwn(await publicRead(disabledLink),'work_activity'))
  await denied(400,tracking,{action:'revoke',generation:disabled.generation,show_work_activity:true});await change('revoke',disabled.generation);await publicRead(disabledLink,404)
  if(publicPage){await publicPage.goto(link.url);await publicPage.locator('[data-tracking-lang=ru]').click();await publicPage.waitForFunction(()=>document.querySelector('#tracking-message')?.textContent.includes('недоступен'));assert(await publicPage.locator('#tracking-detail').isHidden());assert.equal(await publicPage.locator('#tracking-work-list li').count(),0)}
  const firstEnabled=(await ok('/jobs/'+otherJob.id+'/order-tracking',{action:'create',generation:0,show_work_activity:true}));assert.equal(firstEnabled.show_work_activity,true);assert.deepEqual((await publicRead(parse(firstEnabled.url))).work_activity,{events:[]})
  for(const c of contexts){await c.isolation.waitForIdle();await c.isolation.close();assert.deepEqual(c.errors,[]);assert.deepEqual(c.evidence.networkErrors,[]);assert.deepEqual(c.evidence.blockedRequests,[])}
 }finally{await browser?.close();db?.close();control?.close();await server.close();rmSync(temp,{recursive:true,force:true,maxRetries:10,retryDelay:200})}
})
