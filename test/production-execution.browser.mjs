/** Synthetic actual Chromium flow. No external traffic or production database. */
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,readdirSync,rmSync,mkdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {spawnSync} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {readDemoEmail} from './helpers/demo-credentials.mjs'
import {isolateBrowser,redact} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools','node_modules','playwright','index.mjs')).href)
const temp=mkdtempSync(join(tmpdir(),'eskiz-exec-browser-')),dest=join(temp,'instance'),server=await createHttpTestServer()
let browser,db,control;const secrets=[]
const shotDir=process.env.PSC_EXECUTION_SCREENSHOTS;if(shotDir)mkdirSync(shotDir,{recursive:true})
const shot=async(p,name)=>{if(shotDir)await p.screenshot({path:join(shotDir,name+'.png'),fullPage:true,animations:'disabled'})}
try{
 const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:resolve(new URL('..',import.meta.url).pathname),encoding:'utf8',timeout:120000})
 assert.equal(built.status,0,'Isolated demo preparation failed')
 const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8')),password=readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)?.[1]?.trim()
 secrets.push(env.PSC_SECRET,password);env.PSC_TICK_MS='3600000'
 control=new DatabaseSync(join(dest,'data/control.db'));control.exec('PRAGMA busy_timeout=5000')
 db=new DatabaseSync(join(dest,'data/tenants',readdirSync(join(dest,'data/tenants'))[0],'eskiz.db'))
 const shirt={description:'Футболка',garment:'Футболка',sizes:{M:5}},hoodie={description:'Толстовка',garment:'Толстовка',sizes:{L:5}}
 const job=Number(db.prepare("INSERT INTO jobs(job_number,title,status,stage,line_sizes) VALUES('J-EXEC','Browser job','active','production',?)").run(JSON.stringify([shirt,hoodie])).lastInsertRowid)
 const member=control.prepare('SELECT * FROM members LIMIT 1').get()
 const staffId=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(member.tenant_id,'Исполнитель','execution-browser@example.test',member.password_hash,'staff','active').lastInsertRowid)
 const staffToken='fixture-browser-execution-session';secrets.push(staffToken)
 control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(staffToken,member.tenant_id,staffId,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19))
 await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
 const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password})});assert.equal(login.status,200)
 const owner=login.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0].slice('psc_session='.length);secrets.push(owner)
 const write=async(path,payload,status=201,method=payload===undefined?'GET':'POST')=>{const r=await fetch(server.base+'/api/'+path,{method,headers:{'Content-Type':'application/json',Cookie:'psc_session='+owner},...(payload===undefined?{}:{body:JSON.stringify(payload)})});assert.equal(r.status,status);return r.json()}
 const item=(await write('inventory/items',{article:'SHIRT',name:'Футболка',kind:'product',supply_mode:'mixed',unit:'piece',precision:0})).item
 const variant=(await write('inventory/items/'+item.id+'/variants',{sku:'SHIRT-A',parameters:{size:'M'}})).variant
 await write('jobs/'+job,{line_sizes:[shirt,hoodie]},200,'PUT')
 const demand=(await write('production-demands/job/'+job,{request_id:'exec-browser-demand',variant_id:variant.id,quantity_minor:5,source:'manufactured',purpose:'Заказ'})).demand
 const sp='order-workspace/job/'+job+'/spec-revisions'
 const approveCurrent=async()=>{const list=await write(sp,undefined,200),revision=(await write(sp,{base_id:list.latest_id,source_hash:list.source_hash,request_id:randomUUID()},200)).revision
  await write(sp+'/'+revision.id+'/events',{action:'submit',expected_status:'draft',hash:revision.hash,request_id:randomUUID()},200)
  await write(sp+'/'+revision.id+'/events',{action:'approve',expected_status:'submitted',hash:revision.hash,request_id:randomUUID(),source:'email',client_name:'Клиент',client_at:new Date().toISOString(),evidence:'Согласовано'},200)
  return revision}
 await approveCurrent()
 const operation=(id,title,when=[],requires=[])=>({id,title,department_id:'sewing',quantity:'line',when,requires})
 await write('production/route-rules',{expected_revision:0,request_id:'execution-browser-rules',reason:'Тест',operations:[operation('cut','Раскрой'),operation('sew','Пошив',[{fact:'method',values:['sewing']}],[{operation_id:'cut',mode:'quantity'}])]})
 browser=await chromium.launch(process.env.PSC_CHROMIUM_PATH?{headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false}:{channel:'chrome',headless:true,chromiumSandbox:true})
 async function context(token,mobile){
  const c=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'})
  const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},isolation=await isolateBrowser(c,server.base,evidence)
  const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(String(e.message||e)))
  await c.addCookies([{name:'psc_session',value:token,url:server.base,httpOnly:true,sameSite:'Lax'}])
  return {p,async end(){await isolation.waitForIdle();await isolation.close();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])}}
 }
 const manager=await context(owner,false),page=manager.p
 await page.goto(server.base+'/#/production-demands/job/'+job)
 await page.locator('.pd-row a[href^="#/production-execution/"]').click()
 await page.locator('#ex-position').selectOption('0')
 await page.locator('#ex-fact-0').selectOption('"sewing"')
 await page.locator('#ex-preview button[type=submit]').click()
 await page.locator('#ex-release').waitFor()
 assert.equal(await page.locator('.ex-task').count(),2)
 assert.equal(db.prepare('SELECT count(*) n FROM production_execution_plans').get().n,0)
 await page.locator('#ex-release-note').fill('Проверено менеджером')
 await page.locator('#ex-verify').check()
 await page.locator('#ex-release button').click()
 await page.locator('.modal-bg [data-close]').first().click()
 assert.equal(db.prepare('SELECT count(*) n FROM production_execution_plans').get().n,0)
 await page.locator('#ex-release button').click()
 await page.locator('.modal-bg #yes').click()
 await page.locator('[data-ex-assign]').first().waitFor()
 for(const n of [0,1]){
  const form=page.locator('[data-ex-assign]').nth(n)
  await form.locator('select').selectOption(String(staffId))
  const response=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname.includes('/execution/tasks/'))
  await form.locator('button').click();assert.equal((await response).status(),201)
  await page.waitForFunction(()=>![...document.querySelectorAll('[data-ex-assign] select')].some(s=>s.disabled))
 }
 await page.goto(server.base+'/#/production-execution/mine')
 await page.getByText('Нет назначенных задач',{exact:true}).waitFor()
 await manager.end()
 const staff=await context(staffToken,true),p=staff.p
 await p.goto(server.base+'/#/production')
 await p.locator('#page-actions a[href="#/production-execution/mine"]').click()
 await p.locator('.ex-queue-task').first().waitFor()
 assert.equal(await p.locator('.ex-queue-task').count(),2)
 assert.equal(await p.locator('.ex-queue-task .ex-status-candidate').count(),1)
 assert.equal(await p.locator('.ex-queue-task .ex-status-blocked').count(),1)
 assert(await p.locator('.ex-queue').evaluate(e=>e.scrollWidth<=e.clientWidth+2))
 await shot(p,'tasks-mobile')
 const desktopStaff=await context(staffToken,false)
 await desktopStaff.p.addInitScript(()=>localStorage.setItem('eskiz-interface-language','en'))
 await desktopStaff.p.goto(server.base+'/#/production-execution/mine')
 await desktopStaff.p.getByRole('heading',{name:'Your assignments'}).waitFor()
 assert.equal(await desktopStaff.p.locator('.ex-queue-task').count(),2)
 assert.equal(await desktopStaff.p.locator('.ex-queue-cta').filter({hasText:'Open to start'}).count(),1)
 await shot(desktopStaff.p,'tasks-desktop')
 await desktopStaff.p.locator('[data-ex-filter=running]').click()
 await desktopStaff.p.getByText('No tasks in this view',{exact:true}).waitFor()
 await desktopStaff.end()
 await p.locator('[data-ex-filter=blocked]').click()
 assert.equal(await p.locator('.ex-queue-task').count(),1)
 assert.match(await p.locator('.ex-queue-task').innerText(),/Пошив/)
 await p.locator('[data-ex-filter=candidate]').click()
 await p.locator('.ex-queue-task').click()
 await p.locator('.ex-task-selected').waitFor()
 assert.match(await p.locator('.ex-task-selected').innerText(),/Раскрой/)
 await p.locator('.ex-task').first().waitFor()
 assert.equal(await p.locator('[data-ex-assign]').count(),0)
 assert.equal(await p.locator('[data-ex-action=start]').count(),1)
 await p.locator('[data-ex-action=start]').click()
 await p.locator('[data-ex-finish] input').waitFor()
 await p.goto(server.base+'/#/production-execution/mine')
 await p.locator('.ex-queue-task .ex-status-running').waitFor()
 await p.locator('[data-ex-filter=running]').click()
 await p.locator('.ex-queue-task').click()
 await p.locator('[data-ex-finish] input').fill('3')
 await p.locator('[data-ex-finish] button').click()
 await p.waitForFunction(()=>document.querySelectorAll('[data-ex-action=start]').length===2)
 assert(await p.locator('.ex-page').evaluate(el=>el.scrollWidth<=el.clientWidth+2),'Execution overflows on mobile')
 const labels=await p.locator('.ex-page input,.ex-page select,.ex-page textarea').evaluateAll(nodes=>nodes.filter(n=>!n.labels?.length).map(n=>n.id))
 assert.deepEqual(labels,[])
 assert.match(await p.locator('.ex-task').first().innerText(),/3.*5/)
 // A real edit changes the second position, shifts the unchanged shirt to index 1 and
 // re-derives the top-level size summary. Only the manager can review/continue the unchanged item.
 await write('jobs/'+job,{line_sizes:[{...hoodie,sizes:{L:7}},shirt]},200,'PUT')
 await approveCurrent()
 await p.locator('#ex-refresh').click()
 await p.locator('.ex-hold').waitFor()
 await p.goto(server.base+'/#/production-execution/mine')
 await p.locator('.ex-queue-task .ex-status-held').first().waitFor()
 assert.equal(await p.locator('.ex-queue-task .ex-status-held').count(),2)
 await p.locator('[data-ex-filter=held]').click()
 await shot(p,'tasks-held-mobile')
 await p.locator('.ex-queue-task').first().click()
 await p.locator('.ex-hold').waitFor()
 assert.equal(await p.locator('#ex-rebind-check,[data-ex-action=start]').count(),0)
 const manager2=await context(owner,false),m=manager2.p
 await m.goto(server.base+'/#/production-demands/job/'+job)
 await m.locator('.pd-row a[href^="#/production-execution/"]').click()
 await m.locator('#ex-rebind-check').click()
 await m.locator('#ex-rebind-form').waitFor()
 assert.match(await m.locator('#ex-rebind-review').innerText(),/Было: версия 1, позиция 1/)
 assert.match(await m.locator('#ex-rebind-review').innerText(),/Стало: версия 2, позиция 2/)
 const rebindLabels=await m.locator('#ex-rebind-form input,#ex-rebind-form textarea').evaluateAll(nodes=>nodes.filter(n=>!n.labels?.length).map(n=>n.id))
 assert.deepEqual(rebindLabels,[])
 await m.locator('#ex-rebind-reason').fill('Изменена только толстовка')
 await m.locator('#ex-rebind-verify').check()
 await m.locator('#ex-rebind-form button').click()
 await m.locator('.modal-bg [data-close]').first().click()
 assert.equal(db.prepare('SELECT count(*) n FROM production_execution_rebindings').get().n,0)
 await m.locator('#ex-rebind-form button').click()
 await m.locator('.modal-bg #yes').click()
 await m.locator('.ex-rebind-history').waitFor()
 assert.match(await m.locator('.ex-page').innerText(),/Действующее ТЗ: версия 2, позиция 2/)
 assert.match(await m.locator('.ex-task').first().innerText(),/3.*5/)
 assert.equal(db.prepare('SELECT count(*) n FROM production_execution_rebindings').get().n,1)
 await manager2.end()
 await p.locator('#ex-refresh').click()
 await p.waitForFunction(()=>document.querySelectorAll('[data-ex-action=start]').length===2)
 assert.equal(await p.locator('.ex-hold').count(),0)
 await p.locator('[data-ex-action=start]').first().click()
 await p.locator('[data-ex-finish] input').fill('2')
 await p.locator('[data-ex-finish] button').click()
 await p.locator('.ex-task').first().getByText('Выполнено',{exact:true}).waitFor()
 assert.match(await p.locator('.ex-task').first().innerText(),/5.*5/)
 await p.goto(server.base+'/#/production-execution/mine')
 await p.locator('[data-ex-filter=complete]').click()
 await p.locator('.ex-queue-task .ex-status-complete').waitFor()
 await p.setViewportSize({width:1440,height:960})
 assert(await p.locator('.ex-queue').evaluate(e=>e.scrollWidth<=e.clientWidth+2))
 await staff.end()
 assert.equal(db.prepare('SELECT count(*) n FROM production_execution_plans').get().n,1)
 assert.equal(db.prepare("SELECT count(*) n FROM production_execution_events WHERE action='finish' AND reported_minor=3").get().n,1)
 assert.equal(db.prepare("SELECT count(*) n FROM production_execution_events WHERE action='finish' AND reported_minor=2").get().n,1)
 assert.equal(db.prepare('SELECT count(*) n FROM production_execution_tasks').get().n,2)
 assert.equal(db.prepare('SELECT count(*) n FROM inventory_documents').get().n,0)
 console.log('Production execution browser: real manager review, cancellable confirmation, release, assignment, mobile employee partial report, actual order edit and explicit rebind preserving progress, no external traffic.')
}catch(e){console.error(redact(e.stack||e,secrets));process.exitCode=1}
finally{await browser?.close();await server.close();db?.close();control?.close();rmSync(temp,{recursive:true,force:true})}
