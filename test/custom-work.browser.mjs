import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {join} from 'node:path'
import {mkdirSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {isolateBrowser,appRequestAllowed} from './browser/isolation.mjs'
const deskTheme=process.env.PSC_DESK_THEME==='storm'?'storm':'light'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE).href)
const f=await makeStatsFixture({ESKIZ_CUSTOM_ACCESS_PILOT:'1'}),browser=await chromium.launch({executablePath:process.env.PSC_CHROMIUM_PATH||undefined,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']})
const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},contexts=[],shots=process.env.PSC_COMPANY_ACCESS_SCREENSHOTS
if(shots)mkdirSync(shots,{recursive:true})
const make=async(cookie,mobile,lang,theme)=>{const context=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,locale:lang==='ru'?'ru-RU':'en-GB',serviceWorkers:'block',colorScheme:theme});const iso=await isolateBrowser(context,f.server.base,evidence),page=await context.newPage(),errors=[];contexts.push({context,iso,errors});page.on('pageerror',err=>errors.push(err.message));if(cookie)await context.addCookies([{name:'psc_session',value:cookie.match(/psc_session=([^;]+)/)[1],url:f.server.base,httpOnly:true,sameSite:'Lax'}]);await context.addInitScript(({lang,theme})=>{localStorage.setItem('eskiz-interface-language',lang);localStorage.setItem('psc-theme',theme)},{lang,theme});return page}
const shot=async(p,n)=>{if(shots)await p.screenshot({path:join(shots,n+'.png'),animations:'disabled'})}
try{
 await f.expect(201,"/production/departments",{code:"SEW",name:"Швейный отдел",route_department_id:"sewing"})
 const owner=await make(f.owner,false,'ru','light')
 await owner.goto(f.server.base+'/#/team/roles');await owner.locator('[data-ca-role-new]').click()
 const editor=owner.locator('#ca-role-form');await editor.locator('[name=name]').fill('Мои производственные задачи')
 const work=editor.locator('[data-capability="production.tasks.work"]')
 assert.deepEqual(await work.locator('option').evaluateAll(es=>es.map(e=>e.value)),['','own'])
 await work.selectOption('own');assert.equal(await owner.locator('.ca-preview article').count(),2);await shot(owner,'own-work-role')
 await editor.locator('[type=submit]').click();await owner.locator('[data-ca-role]').filter({hasText:'Мои производственные задачи'}).waitFor()
 const role=(await f.expect(200,'/custom-access')).roles.find(r=>r.name==='Мои производственные задачи')
 assert.deepEqual(role.grants,[{id:'production.tasks.work',scope:'own'}])
 const readRole=(await f.expect(201,'/custom-access/roles',{name:'Чтение',grants:[{id:'production.tasks.read',scope:'all'}]})).role
 await owner.goto(f.server.base+'/#/team');await owner.locator('[data-ca-add-account]').click()
 const account=owner.locator('#ca-account-form'),email='work-ui@example.test',password='Synthetic-Work-Password-27'
 await account.locator('[name=name]').fill('Исполнитель UI')
 await account.locator('[name=email]').fill(email);await account.locator('[name=password]').fill(password);await account.locator('[name=role_id]').selectOption(role.id)
 await owner.locator('[form=ca-account-form][type=submit]').click();await owner.locator('.ca-account-row').filter({hasText:email}).waitFor()
 const worker=(await f.expect(200,'/custom-access')).accounts.find(a=>a.email===email)
 const reader=(await f.expect(201,'/custom-access/accounts',{name:'Наблюдатель UI',email:'read-ui@example.test',password,role_id:readRole.id,department_codes:[]})).account
 const a=await f.release(f.variant.id,5),b=await f.release(f.variant.id,4),cut=a.e.tasks.find(t=>t.operation_id==='cut'),sew=a.e.tasks.find(t=>t.operation_id==='sew')
 const manager=await make(f.manager.cookie,false,'ru','light')
 await manager.goto(f.server.base+'/#/production-execution/'+a.d.uid)
 const picker=manager.locator('[data-ex-assign="'+cut.task_id+'"]');await picker.waitFor()
 assert.equal(await picker.locator('option[value="'+reader.id+'"]').count(),0)
 await picker.locator('select').selectOption(String(worker.id));await picker.locator('button[type=submit]').click()
 await manager.waitForFunction(async({uid,task,id})=>{const r=await fetch('/api/production-demands/'+uid+'/execution');const d=await r.json();return d.tasks?.find(x=>x.task_id===task)?.assigned_id===id},{uid:a.d.uid,task:cut.task_id,id:worker.id})
 await shot(manager,'own-work-manager-assignment')
 await f.expect(201,'/production-demands/'+a.d.uid+'/execution/tasks/'+sew.task_id,{action:'assign',assigned_id:f.worker.id,revision:0,request_id:randomUUID()},f.manager.cookie)
 const login=async(email,theme='dark',mobile=true)=>{const p=await make(null,mobile,'ru',theme);await p.context().route(f.server.base+'/',async route=>{assert(appRequestAllowed(route.request().url(),f.server.base));const response=await route.fetch({maxRedirects:0});assert.equal(response.status(),302);assert.equal(response.headers().location,'/custom-workspace');await route.fulfill({response})});await p.goto(f.server.base+'/login');await p.locator('#f-email').fill(email);await p.locator('#f-password').fill(password);await p.locator('button[type=submit]').click();await p.locator('#custom-desk .desk-nav').waitFor();return p}
 const custom=await login(email);assert.deepEqual(await custom.locator('[data-tab]').evaluateAll(x=>x.map(e=>e.dataset.tab)),['my-tasks','profile'])
 await custom.locator('[data-work-open]').waitFor();assert.equal(await custom.locator('[data-work-open]').count(),1)
 await custom.locator('[data-work-open]').click();const task=custom.locator('[data-work-task="'+cut.task_id+'"]');await task.waitFor();assert.equal(await custom.locator('[data-work-task]').count(),1)
 assert.equal(await custom.getByText('Private purpose',{exact:false}).count(),0)
 await task.locator('[data-work-action=start]').click();await task.locator('[data-work-report]').waitFor()
 await shot(custom,'own-work-running-mobile')
 // Touch action and validation: selecting the available quantity must not write an event.
 assert.equal(await task.locator('[name=amount]').inputValue(),'')
 assert(await task.locator('[data-work-full]').evaluate(el=>el.getBoundingClientRect().height>=48))
 assert(await task.locator('[data-work-report] button[type=submit]').evaluate(el=>el.getBoundingClientRect().height>=48))
 assert(await custom.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2))
 await custom.setViewportSize({width:320,height:680});assert(await custom.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));await custom.setViewportSize({width:390,height:844})
 assert.equal(await task.locator('progress').getAttribute('aria-label'),'Выполнено')
 await task.locator('[data-work-full]').click()
 assert.equal(await task.locator('[name=amount]').inputValue(),'5')
 assert.equal(await task.locator('[data-work-action=pause]').count(),1)
 assert.equal(f.db.prepare("SELECT count(*) n FROM production_execution_events WHERE task_id=? AND action='finish'").get(cut.task_id).n,0)

 await task.locator('[name=amount]').fill('6');await task.locator('[data-work-report] button[type=submit]').click();await task.getByText('Введите положительное количество в пределах доступного выпуска.',{exact:true}).waitFor()
 assert.equal(await task.locator('[name=amount]').getAttribute('aria-invalid'),'true')
 assert(await task.locator('[name=amount]').evaluate(e=>e===document.activeElement))
 assert.equal(f.db.prepare("SELECT count(*) n FROM production_execution_events WHERE task_id=? AND action='finish'").get(cut.task_id).n,0)

 // Simulate a lost acknowledgement after a real committed partial report. Never
 // replay the write implicitly: the desk refreshes canonical state before another action.
 const actionUrl=f.server.base+'/api/custom-workspace/my-tasks/'+a.d.uid+'/'+cut.task_id
 await custom.context().route(actionUrl,async route=>{assert(appRequestAllowed(route.request().url(),f.server.base));assert.equal(route.request().method(),'POST');const response=await route.fetch({maxRedirects:0});assert.equal(response.status(),201);await route.fulfill({status:504,contentType:'application/json',body:'{}'})},{times:1})
 await task.locator('[name=amount]').fill('2');await task.locator('[data-work-report] button[type=submit]').click();await task.locator('[data-work-action=start]').waitFor();assert.match(await task.innerText(),/2 шт\. \/ 5 шт\./)
 await custom.getByText('Результат действия не подтверждён. Проверьте обновлённое состояние перед повтором.',{exact:true}).waitFor();assert.equal(f.db.prepare("SELECT count(*) n FROM production_execution_events WHERE task_id=? AND action='finish'").get(cut.task_id).n,1)
 await shot(custom,'own-work-partial-mobile')
 await task.locator('[data-work-action=start]').click();await task.locator('[data-work-action=pause]').click();await task.locator('[data-work-action=start]').waitFor()
 await task.locator('[data-work-action=start]').click();await task.locator('[data-work-report]').waitFor();await task.locator('[data-work-full]').click();assert.equal(await task.locator('[name=amount]').inputValue(),'3');assert.equal(f.db.prepare("SELECT count(*) n FROM production_execution_events WHERE task_id=? AND action='finish'").get(cut.task_id).n,1);await task.locator('[data-work-report] button[type=submit]').click()
 await task.getByText('Выполнено',{exact:true}).waitFor();assert.match(await task.innerText(),/5 шт\. \/ 5 шт\./);assert.equal(await task.locator('[data-work-action],[data-work-report]').count(),0)
 const deny=await custom.evaluate(async({a,b,sew})=>Promise.all(['/api/custom-workspace/tasks','/api/custom-workspace/my-tasks/'+b,'/api/custom-workspace/my-tasks/'+a+'/'+sew].map((path,i)=>fetch(path,i===2?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'start',request_id:'synthetic-denied-0001',revision:1})}:{cache:'no-store'}).then(r=>r.status))),{a:a.d.uid,b:b.d.uid,sew:sew.task_id})
 assert.deepEqual(deny,[403,404,404]);assert(await custom.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2))
 assert.equal(f.db.prepare("SELECT count(*) n FROM production_execution_events WHERE task_id=? AND action='finish'").get(cut.task_id).n,2)
 const desktop=await login(email,'light',false);await desktop.locator('[data-work-open]').click();await desktop.locator('[data-work-task="'+cut.task_id+'"]').getByText('Выполнено',{exact:true}).waitFor();await shot(desktop,'own-work-completed-desktop')
 // The same real desk in a desktop English/light preference, not mocked data.
 const englishCut=b.e.tasks.find(t=>t.operation_id==='cut')
 await f.expect(201,'/production-demands/'+b.d.uid+'/execution/tasks/'+englishCut.task_id,{action:'assign',assigned_id:worker.id,revision:0,request_id:randomUUID()},f.manager.cookie)
 await desktop.locator('[data-tab=profile]').click()
 const preferences=desktop.locator('[data-preferences]');await preferences.locator('[name=language]').selectOption('en');await preferences.locator('[name=theme]').selectOption(deskTheme);await preferences.locator('[type=submit]').click()
 await desktop.getByRole('heading',{name:'My profile',exact:true}).first().waitFor()
 await desktop.locator('[data-tab=my-tasks]').click();await desktop.locator('[data-work-open="'+b.d.uid+'"]').click()
 const englishTask=desktop.locator('[data-work-task="'+englishCut.task_id+'"]');await englishTask.locator('[data-work-action=start]').click()
 await englishTask.getByRole('heading',{name:'Finish work session'}).waitFor()
 assert.equal(await desktop.locator('html').getAttribute('data-theme'),deskTheme);assert.equal(await desktop.locator('html').evaluate(el=>getComputedStyle(el).colorScheme),deskTheme==='storm'?'dark':'light')
 await englishTask.getByRole('button',{name:'All available'}).click();assert.equal(await englishTask.locator('[name=amount]').inputValue(),'4')
 assert(await desktop.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2))
 await shot(desktop,'own-work-running-desktop-en')
 await englishTask.locator('[data-work-action=pause]').click();await englishTask.locator('[data-work-action=start]').waitFor()
 assert.equal(f.db.prepare("SELECT count(*) n FROM production_execution_events WHERE task_id=? AND action='finish'").get(englishCut.task_id).n,0)
 const read=await login(reader.email,'light',false);assert.deepEqual(await read.locator('[data-tab]').evaluateAll(x=>x.map(e=>e.dataset.tab)),['tasks','profile'])
 await read.locator('.desk-task').first().waitFor();assert.equal(await read.locator('[data-work-action],[data-work-report]').count(),0);assert.equal(await read.evaluate(async()=> (await fetch('/api/custom-workspace/my-tasks')).status),403)
 // Owner revokes work grant in normal UI; already open custom work page must fail closed on refresh.
 await owner.goto(f.server.base+'/#/team/roles');await owner.locator('[data-ca-role]').filter({hasText:role.name}).click();await owner.locator('[data-capability="production.tasks.work"]').selectOption('');await owner.locator('#ca-role-form [type=submit]').click()
 await owner.locator('[data-ca-role]').filter({hasText:role.name}).getByText(/Разрешения: 0/).waitFor()
 await custom.locator('[data-work-refresh]').click();await custom.locator('.desk-signin').waitFor();assert.equal(await custom.locator('[data-work-task]').count(),0)
 for(const {iso,errors} of contexts){await iso.waitForIdle();assert.deepEqual(errors,[])}assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
 console.log('PASS owner work grant and assignment, manager canonical assignment, real custom login start/partial/pause/resume/full, read-only and unrelated denied, revoked session, mobile and desktop')
}finally{for(const {context,iso} of contexts){await iso.close();await context.close()}await browser.close();await f.close()}
