import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {join} from 'node:path'
import {mkdirSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {isolateBrowser,appRequestAllowed} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE).href)
const f=await makeStatsFixture({ESKIZ_CUSTOM_ACCESS_PILOT:'1'}),browser=await chromium.launch({executablePath:process.env.PSC_CHROMIUM_PATH||undefined,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']})
const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},contexts=[],shots=process.env.PSC_COMPANY_ACCESS_SCREENSHOTS
if(shots)mkdirSync(shots,{recursive:true})
const make=async(cookie,mobile,lang,theme)=>{const context=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,locale:lang==='ru'?'ru-RU':'en-GB',serviceWorkers:'block',colorScheme:theme});const iso=await isolateBrowser(context,f.server.base,evidence),page=await context.newPage(),errors=[];contexts.push({context,iso,errors});page.on('pageerror',err=>errors.push(err.message));if(cookie)await context.addCookies([{name:'psc_session',value:cookie.match(/psc_session=([^;]+)/)[1],url:f.server.base,httpOnly:true,sameSite:'Lax'}]);await context.addInitScript(({lang,theme})=>{localStorage.setItem('eskiz-interface-language',lang);localStorage.setItem('psc-theme',theme)},{lang,theme});return page}
const shot=async(p,n)=>{if(shots)await p.screenshot({path:join(shots,n+'.png'),animations:'disabled'})}
try{
 await f.expect(201,'/production/departments',{code:'SEW',name:'Швейный отдел',route_department_id:'sewing'})
 await f.expect(201,'/production/departments',{code:'PRINT',name:'Печатный отдел',route_department_id:'printing'})
 await f.expect(201,'/production/departments',{code:'OTHER',name:'Без маршрута'})
 const owner=await make(f.owner,false,'ru','light');await owner.goto(f.server.base+'/#/team/roles');await owner.locator('[data-ca-role-new]').click()
 const editor=owner.locator('#ca-role-form');await editor.locator('[name=name]').fill('Руководитель UI')
 const grant=editor.locator('[data-capability="production.tasks.assign"]')
 assert.deepEqual(await grant.locator('option').evaluateAll(x=>x.map(e=>e.value)),['','department','all']);await grant.selectOption('department')
 await editor.locator('[data-capability="production.tasks.work"]').selectOption('own');assert.equal(await owner.locator('[data-preview-cap="production.tasks.assign"]').count(),1);await shot(owner,'leader-role-owner')
 await editor.locator('[type=submit]').click();await owner.locator('[data-ca-role]').filter({hasText:'Руководитель UI'}).waitFor()
 const leaderRole=(await f.expect(200,'/custom-access')).roles.find(r=>r.name==='Руководитель UI'),password='Synthetic-Dept-Assign-Password-58'
 const makeRole=async(name,grants)=>(await f.expect(201,'/custom-access/roles',{name,grants})).role
 const workerRole=await makeRole('Исполнитель UI',[{id:'production.tasks.work',scope:'own'}]),viewerRole=await makeRole('Наблюдатель UI',[{id:'production.tasks.read',scope:'department'}]),allRole=await makeRole('Руководитель всех UI',[{id:'production.tasks.assign',scope:'all'}])
 const account=async(name,role,department_codes)=>{const email=name+'@example.test';return {...(await f.expect(201,'/custom-access/accounts',{name,email,password,role_id:role.id,department_codes})).account,role,email}}
 const leader=await account('leader-sew-ui',leaderRole,['SEW']),all=await account('leader-all-ui',allRole,[])
 const none=await account('leader-no-map-ui',leaderRole,['OTHER']),worker=await account('worker-sew-ui',workerRole,['SEW']),worker2=await account('worker-sew-two-ui',workerRole,['SEW']),print=await account('worker-print-ui',workerRole,['PRINT']),viewer=await account('viewer-sew-ui',viewerRole,['SEW'])
 await f.expect(201,'/production/route-rules',{expected_revision:1,request_id:randomUUID(),reason:'Test',operations:[{id:'sew',title:'Новая задача швейки',department_id:'sewing',quantity:'line',requires:[]},{id:'print',title:'Секрет чужого цеха',department_id:'printing',quantity:'line',requires:[{operation_id:'sew',mode:'full'}]}]})
 const p=await f.release(f.variant.id,5,2),q=await f.release(f.variant.id,3,2),sew=p.e.tasks.find(t=>t.operation_id==='sew'),printTask=p.e.tasks.find(t=>t.operation_id==='print'),second=q.e.tasks.find(t=>t.operation_id==='sew')
 const canonical=(uid,task,id,revision=0)=>f.expect(201,'/production-demands/'+uid+'/execution/tasks/'+task,{action:'assign',assigned_id:id,revision,request_id:randomUUID()},f.manager.cookie)
 await canonical(p.d.uid,sew.task_id,print.id)
 const snapshot=()=>Object.fromEntries(['inventory_movements','inventory_documents','inventory_positions','invoices','payments','production_demands','jobs'].map(t=>[t,f.db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()])),before=snapshot()
 const login=async(email,theme='dark',mobile=true)=>{const p=await make(null,mobile,'ru',theme);await p.context().route(f.server.base+'/',async route=>{assert(appRequestAllowed(route.request().url(),f.server.base));const response=await route.fetch({maxRedirects:0});assert.equal(response.status(),302);assert.equal(response.headers().location,'/custom-workspace');await route.fulfill({response})});await p.goto(f.server.base+'/login');await p.locator('#f-email').fill(email);await p.locator('#f-password').fill(password);await p.locator('button[type=submit]').click();await p.locator('#custom-desk .desk-nav').waitFor();return p}
 const custom=await login(leader.email);assert.deepEqual(new Set(await custom.locator('[data-tab]').evaluateAll(x=>x.map(e=>e.dataset.tab))),new Set(['my-tasks','assign-tasks','profile']))
 await custom.locator('[data-tab=assign-tasks]').click();await custom.locator('[data-assign-open]').first().waitFor();assert.equal(await custom.getByText('Секрет чужого цеха',{exact:true}).count(),0)
 const open=async(uid,task)=>custom.locator('[data-assign-open="'+uid+'"][data-assign-task="'+task+'"]').click()
 await open(p.d.uid,sew.task_id);const form=custom.locator('[data-assign-form]');await form.waitFor()
 assert.match(await custom.locator('#desk-content').innerText(),/Назначено сотруднику вне доступного списка/);assert.equal(await custom.getByText(print.name,{exact:true}).count(),0)
 assert.deepEqual(new Set(await form.locator('option').evaluateAll(x=>x.map(e=>e.value))),new Set(['',String(worker.id),String(worker2.id)]))
 await form.locator('[name=assigned_id]').selectOption(String(worker.id));await shot(custom,'leader-assignment-mobile-dark')
 await form.locator('[type=submit]').click();await custom.getByText('Исполнитель назначен.',{exact:true}).waitFor();assert.equal(await form.locator('option[value="'+worker.id+'"]:disabled').count(),1)
 assert.equal(await custom.locator('[data-work-action],[data-work-report]').count(),0)
 const w=await login(worker.email,'light',false);await w.locator('[data-work-open="'+p.d.uid+'"]').click();const task=w.locator('[data-work-task="'+sew.task_id+'"]');await task.locator('[data-work-action=start]').click()
 await task.locator('[data-work-report]').waitFor();await custom.locator('[data-assign-refresh]').click();await custom.getByText('В работе — изменение недоступно',{exact:true}).waitFor();assert.equal(await custom.locator('[data-assign-form]').count(),0)
 await task.locator('[name=amount]').fill('2');await task.locator('[data-work-report] button[type=submit]').click();await task.locator('[data-work-action=start]').click();await task.locator('[data-work-report]').waitFor();await task.locator('[name=amount]').fill('3');await task.locator('[data-work-report] button[type=submit]').click();await task.getByText('Выполнено',{exact:true}).waitFor()
 await custom.locator('[data-assign-refresh]').click();await custom.getByText('Выполнено',{exact:true}).waitFor();assert.equal(await custom.locator('[data-assign-form]').count(),0);await shot(custom,'leader-completed-mobile')
 await custom.locator('[data-assign-back]').click();await open(q.d.uid,second.task_id);await form.locator('[name=assigned_id]').selectOption(String(worker.id))
 await canonical(q.d.uid,second.task_id,worker2.id)
 const eventsBefore=f.db.prepare('SELECT count(*) n FROM production_execution_events WHERE task_id=?').get(second.task_id).n
 await form.locator('[type=submit]').click();await custom.getByText('Состояние задания изменилось. Проверьте обновлённые данные перед новым назначением.',{exact:true}).waitFor();assert.equal(f.db.prepare('SELECT count(*) n FROM production_execution_events WHERE task_id=?').get(second.task_id).n,eventsBefore);assert.equal(await form.locator('option[value="'+worker2.id+'"]:disabled').count(),1)
 const moved=await fetch(f.server.base+'/api/custom-access/accounts/'+worker2.id,{method:'PATCH',headers:{Cookie:f.owner,'Content-Type':'application/json'},body:JSON.stringify({revision:worker2.revision,role_id:workerRole.id,department_codes:['PRINT'],status:'active'})});assert.equal(moved.status,200)
 await custom.locator('[data-assign-refresh]').click();await custom.getByText('Назначено сотруднику вне доступного списка',{exact:true}).waitFor();assert.equal(await form.locator('option[value="'+worker2.id+'"]').count(),0)
 const movedWorker=await login(worker2.email,'light',false);await movedWorker.locator('[data-work-open="'+q.d.uid+'"]').waitFor();assert.equal(await movedWorker.locator('[data-tab=assign-tasks]').count(),0)
 const broad=await login(all.email,'light',false);await broad.locator('[data-assign-open="'+p.d.uid+'"][data-assign-task="'+printTask.task_id+'"]').waitFor();await shot(broad,'leader-all-desktop-light')
 const read=await login(viewer.email);assert.equal(await read.locator('[data-tab=assign-tasks]').count(),0);assert.equal(await read.evaluate(async()=> (await fetch('/api/custom-workspace/assign-tasks')).status),403)
 const no=await login(none.email);assert.equal(await no.locator('[data-tab=assign-tasks]').count(),0);assert.equal(await no.evaluate(async()=> (await fetch('/api/custom-workspace/assign-tasks')).status),403)
 const deny=await custom.evaluate(async({uid,task})=>Promise.all(['/api/custom-workspace/assign-tasks/'+uid+'/'+task,'/api/members','/api/contacts','/api/orders'].map(path=>fetch(path).then(r=>r.status))),{uid:p.d.uid,task:printTask.task_id});assert.deepEqual(deny,[404,403,403,403])
 assert.deepEqual(snapshot(),before)
 await owner.goto(f.server.base+'/#/team/roles');await owner.locator('[data-ca-role]').filter({hasText:leaderRole.name}).click();await owner.locator('[data-capability="production.tasks.assign"]').selectOption('');await owner.locator('#ca-role-form [type=submit]').click()
 await owner.locator('[data-ca-role]').filter({hasText:leaderRole.name}).getByText(/Разрешения: 1/).waitFor();await custom.locator('[data-assign-refresh]').click();await custom.locator('.desk-signin').waitFor();assert.equal(await custom.locator('[data-assign-form]').count(),0)
 assert(await custom.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2))
 for(const {iso,errors} of contexts){await iso.waitForIdle();assert.deepEqual(errors,[])}assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
 console.log('PASS leader exact department candidate assignment, worker start/partial/full, stale refresh without duplicate, moved worker retained prior own task, all/department/none scopes, revoke and no unrelated effects')
}finally{for(const {context,iso} of contexts){await iso.close();await context.close()}await browser.close();await f.close()}
