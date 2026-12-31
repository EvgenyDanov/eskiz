import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,rmSync,mkdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {randomUUID} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {readDemoEmail} from './helpers/demo-credentials.mjs'
import {appRequestAllowed,requestLabel} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools/node_modules/playwright/index.mjs')).href)
const temp=mkdtempSync(join(tmpdir(),'eskiz-scoped-browser-')),dest=join(temp,'instance'),server=await createHttpTestServer()
let browser
try{
 const prepared=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:resolve(new URL('..',import.meta.url).pathname),encoding:'utf8',timeout:120000});assert.equal(prepared.status,0,prepared.stderr)
 const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8')),password=readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)[1].trim();env.PSC_TICK_MS='3600000'
 await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
 const request=async(path,cookie,body,method=body===undefined?'GET':'POST')=>{const r=await fetch(server.base+'/api/'+path,{method,headers:{...(cookie?{Cookie:cookie}:{}),...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})});assert(r.ok,`${method} ${path}: ${r.status}`);return r}
 const login=async(email,password)=>{const r=await request('auth/login',null,{email,password});return r.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]}
 const ownerEmail=readDemoEmail(dest),owner=await login(ownerEmail,password),userEmail='scope-browser@example.test',workerPassword='Synthetic-Worker-Browser-88'
 browser=await chromium.launch(process.env.PSC_CHROMIUM_PATH?{headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false}:{channel:'chrome',headless:true,chromiumSandbox:true})
 const contexts=[]
 async function context(width){const c=await browser.newContext({viewport:{width,height:844},isMobile:width<500,hasTouch:width<500,serviceWorkers:'block'}),blocked=[],errors=[],bad=[],ws=[];contexts.push(c)
  // Every redirect/request is checked by the browser interceptor; unlike the ordinary isolated
  // helper, same-origin login redirects are the actual subject of this test.
  await c.route('**/*',async r=>{if(!appRequestAllowed(r.request().url(),server.base)){blocked.push(requestLabel(r.request().url()));return r.abort()}await r.continue()})
  await c.routeWebSocket('**/*',s=>{ws.push(requestLabel(s.url()));s.close()})
  const p=await c.newPage();p.on('pageerror',e=>errors.push(String(e.message)));p.on('response',r=>{if(r.status()>=400)bad.push([requestLabel(r.url()),r.status()])});await c.addInitScript(()=>localStorage.setItem('eskiz-interface-language','ru'));return {c,p,blocked,errors,bad,ws}}
 const admin=await context(1280);await admin.c.addCookies([{name:'psc_session',value:owner.slice('psc_session='.length),url:server.base,httpOnly:true,sameSite:'Lax'}]);await admin.p.goto(server.base+'/#/team');await admin.p.locator('#team-add').click();const popup=admin.p.locator('.team-dialog');await popup.locator('[name=name]').fill('Мобильная швея');await popup.locator('[name=email]').fill(userEmail);await popup.locator('[name=role]').selectOption('worker');assert.match(await popup.locator('[data-role-caption]').innerText(),/назначенные задания/);await popup.locator('[name=password]').fill(workerPassword);await admin.p.locator('#team-invite-save').click();await admin.p.locator('.team-member').filter({hasText:userEmail}).getByText('Исполнитель производства',{exact:true}).waitFor();await admin.p.locator('.team-member').filter({hasText:userEmail}).locator('[data-edit]').click();assert.equal(await admin.p.locator('.team-dialog select[name=role] option').count(),1);await admin.p.locator('.team-dialog').locator('[name=status]').click();await admin.p.keyboard.press('Escape');await admin.c.close();assert.deepEqual(admin.errors,[]);assert.deepEqual(admin.blocked,[])
 const roster=await (await request('members',owner)).json(),worker=roster.members.find(m=>m.email===userEmail);assert.equal(worker.role,'worker')
 const post=async(path,body)=>(await request(path,owner,body)).json()
 const item=(await post('inventory/items',{article:'SCOPE-BROWSER',name:'Футболка',kind:'product',unit:'piece',precision:0,supply_mode:'mixed'})).item
 const v=(await post('inventory/items/'+item.id+'/variants',{sku:'SCOPE-A',parameters:{size:'M'}})).variant
 await post('production/route-rules',{expected_revision:0,request_id:randomUUID(),reason:'Scope browser fixture',operations:[{id:'sew',title:'Пошив',department_id:'sewing',quantity:'line',requires:[]}]})
 const demand=(await post('production-demands/stock',{request_id:randomUUID(),variant_id:v.id,quantity_minor:5,source:'manufactured',purpose:'Test fixture'})).demand
 const base='production-demands/'+demand.uid+'/execution',inputs={ruleset_revision:1,facts:{}},pv=await post(base+'/preview',inputs),plan=(await post(base,{...inputs,review_sha256:pv.review_sha256,verified_release:true,release_note:'PRIVATE RELEASE',request_id:randomUUID()})).execution
 await post(base+'/tasks/'+plan.tasks[0].task_id,{action:'assign',assigned_id:worker.id,revision:0,request_id:randomUUID()})
 const phone=await context(390),p=phone.p;await p.goto(server.base+'/login');await p.locator('#f-email').fill(userEmail);await p.locator('#f-password').fill(workerPassword);await p.locator('#submit').click();await p.waitForURL('**/worker');await p.getByText('Пошив',{exact:true}).waitFor();await p.getByText('Швейный цех',{exact:true}).waitFor();assert.equal(await p.locator('nav button').count(),3);assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
 await p.getByRole('button',{name:'Открыть →'}).click();await p.getByRole('button',{name:'Начать',exact:true}).click();await p.getByRole('button',{name:'Записать выпуск'}).waitFor();await p.locator('[data-amount]').fill('2');await p.getByRole('button',{name:'Записать выпуск'}).click();await p.getByText(/Выполнено: 2 шт\. \/ 5 шт\./).waitFor();assert.equal(await p.locator('body').innerText().then(x=>x.includes('PRIVATE RELEASE')),false)
 const shots=process.env.PSC_WORKER_SCREENSHOTS;if(shots){mkdirSync(shots,{recursive:true});await p.screenshot({path:join(shots,'worker-mobile.png'),fullPage:true,animations:'disabled'})}
 await p.getByRole('button',{name:'Профиль',exact:true}).click();await p.locator('[name=name]').fill('Мобильная швея 2');await p.locator('[name=language]').selectOption('en');await p.locator('#personal button').click();await p.getByRole('heading',{name:'Profile',exact:true}).waitFor();assert.equal(await p.locator('[name=name]').inputValue(),'Мобильная швея 2');await p.getByRole('button',{name:'My tasks'}).click();await p.getByText('Пошив',{exact:true}).waitFor();await p.getByText('Sewing',{exact:true}).waitFor();assert.deepEqual(phone.ws,[]);assert.deepEqual(phone.errors,[]);assert.deepEqual(phone.blocked,[]);assert.deepEqual(phone.bad,[])
 await p.getByRole('button',{name:'Sign out'}).click();await p.waitForURL('**/login');await phone.c.close();console.log('PASS owner UI creation + immutable role, mobile worker login/assigned route start & partial output, profile and RU/EN, sign-out; no WS or external requests.')
}finally{await browser?.close();await server.close();rmSync(temp,{recursive:true,force:true})}
