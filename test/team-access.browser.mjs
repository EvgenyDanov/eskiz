/** Real, isolated account administration; synthetic identities only and network guard enabled. */
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,rmSync,mkdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {spawnSync} from 'node:child_process'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {readDemoEmail} from './helpers/demo-credentials.mjs'
import {isolateBrowser,redact} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools/node_modules/playwright/index.mjs')).href)
const temp=mkdtempSync(join(tmpdir(),'eskiz-team-access-browser-')),dest=join(temp,'instance'),server=await createHttpTestServer(),secrets=[]
let browser
const shotDir=process.env.PSC_TEAM_SCREENSHOTS;if(shotDir)mkdirSync(shotDir,{recursive:true})
const shot=async(p,name)=>{if(shotDir)await p.screenshot({path:join(shotDir,name+'.png'),fullPage:true,animations:'disabled'})}
try{
 const prepared=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:resolve(new URL('..',import.meta.url).pathname),encoding:'utf8',timeout:120000})
 assert.equal(prepared.status,0)
 const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8')),password=readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)[1].trim()
 secrets.push(env.PSC_SECRET,password);env.PSC_TICK_MS='3600000'
 await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
 const request=async(path,{cookie,method='GET',body}={})=>fetch(server.base+'/api/'+path,{method,headers:{...(cookie?{Cookie:cookie}:{}),...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})})
 const signin=async(email,password)=>{const r=await request('auth/login',{method:'POST',body:{email,password}});assert.equal(r.status,200);const token=r.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0];secrets.push(token);return token}
 const ownerEmail=readDemoEmail(dest),owner=await signin(ownerEmail,password)
 const roster=async(cookie=owner)=>{const r=await request('members',{cookie});assert.equal(r.status,200);return (await r.json()).members}
 const lookup=async email=>(await roster()).find(m=>m.email===email)
 const ownerId=(await lookup(ownerEmail)).id
 async function create(role,name,email){
  const password='Synthetic-Employee-Password-88';secrets.push(password)
  const r=await request('members',{cookie:owner,method:'POST',body:{role,name,email,password}})
  assert.equal(r.status,200)
  const item=await r.json();return {...item,password,cookie:await signin(email,password)}
 }
 const manager=await create('manager','Fixture Manager','team-manager@example.test'),staff=await create('staff','Fixture Worker <test>','team-worker@example.test')
 for(const [path,method,body] of [['members','GET'],['members','POST',{role:'owner'}],['members/'+staff.id,'PATCH',{role:'owner'}],['members/'+staff.id,'DELETE'],['members/'+staff.id+'/profile','GET']])assert.equal((await request(path,{cookie:staff.cookie,method,body})).status,403)
 for(const [path,method,body] of [['members/'+ownerId,'PATCH',{role:'staff'}],['members/'+ownerId,'PATCH',{status:'disabled'}],['members/'+ownerId,'DELETE'],['members','POST',{role:'owner',name:'No',email:'no-owner@example.test',password:'Example-Tmp-88'}],['members/'+staff.id,'PATCH',{role:'owner'}]])assert.equal((await request(path,{cookie:manager.cookie,method,body})).status,403)
 for(const body of [{role:'manager'},{status:'disabled'}])assert.equal((await request('members/'+ownerId,{cookie:owner,method:'PATCH',body})).status,409)
 assert.equal((await request('members/'+ownerId,{cookie:owner,method:'DELETE'})).status,400)
 browser=await chromium.launch(process.env.PSC_CHROMIUM_PATH?{headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false}:{channel:'chrome',headless:true,chromiumSandbox:true})
 async function context(cookie,language,mobile){
  const c=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:960},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'}),evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},isolation=await isolateBrowser(c,server.base,evidence),p=await c.newPage(),errors=[]
  p.on('pageerror',e=>errors.push(String(e.message||e)))
  await c.addCookies([{name:'psc_session',value:cookie.slice('psc_session='.length),url:server.base,httpOnly:true,sameSite:'Lax'}])
  await c.addInitScript(lang=>localStorage.setItem('eskiz-interface-language',lang),language)
  return {p,async end(){await isolation.waitForIdle();await isolation.close();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])}}
 }
 const own=await context(owner,'ru',false),page=own.p
 await page.goto(server.base+'/#/settings')
 await page.locator('#view a[href="#/team"]').click()
 await page.locator('#team-search').waitFor()
 assert.equal(await page.locator('#page-title').innerText(),'Сотрудники')
 assert.equal(await page.locator('.team-member').count(),3)
 const ownerRow=page.locator('.team-member').filter({hasText:ownerEmail})
 assert.equal(await ownerRow.locator('[data-edit],[data-remove]').count(),0)
 const worker=page.locator('.team-member').filter({hasText:staff.email})
 assert.equal(await worker.locator('test').count(),0)
 await page.locator('.team-guide summary').click()
 assert.match(await page.locator('.team-guide').innerText(),/индивидуальная матрица прав пока не реализованы/)
 await shot(page,'team-owner-desktop')
 await worker.locator('[data-edit]').click()
 const dialog=page.getByRole('dialog')
 await dialog.locator('[name=role]').selectOption('owner')
 assert.equal(await dialog.locator('[data-owner-warning]').isVisible(),true)
 assert.equal((await lookup(staff.email)).role,'staff')
 await dialog.getByRole('button',{name:'Отмена',exact:true}).click()
 assert.equal((await lookup(staff.email)).role,'staff')
 // Owner may explicitly grant/revoke owner on a different account; no auto-save.
 await worker.locator('[data-edit]').click();await dialog.locator('[name=role]').selectOption('owner')
 await dialog.locator('#team-access-save').click()
 await worker.getByText('Владелец',{exact:true}).waitFor()
 assert.equal((await lookup(staff.email)).role,'owner')
 await worker.locator('[data-edit]').click();await dialog.locator('[name=role]').selectOption('staff')
 await dialog.locator('#team-access-save').click();await worker.getByText('Сотрудник',{exact:true}).waitFor()
 assert.equal((await lookup(staff.email)).role,'staff')
 await own.end()
 const man=await context(manager.cookie,'en',true),p=man.p
 await p.goto(server.base+'/#/profile');await p.locator('#profile-role').waitFor()
 assert.equal(await p.locator('#profile-role').evaluate(e=>e.readOnly),true)
 await p.locator('#view a[href="#/team"]').click()
 await p.locator('#team-search').waitFor()
 const orow=p.locator('.team-member').filter({hasText:ownerEmail}),mrow=p.locator('.team-member').filter({hasText:manager.email})
 assert.equal(await orow.locator('[data-edit],[data-member-profile],[data-remove]').count(),0)
 assert.equal(await mrow.locator('[data-edit],[data-remove]').count(),0)
 assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),true)
 await shot(p,'team-manager-mobile')
 await p.locator('#team-search').fill('FIXTURE WORKER')
 assert.equal(await p.locator('.team-member').count(),1)
 await p.locator('#team-search').fill('')
 const srow=p.locator('.team-member').filter({hasText:staff.email})
 await srow.locator('[data-edit]').click()
 const d=p.getByRole('dialog')
 assert.equal(await d.locator('[name=role] option[value=owner]').count(),0)
 await d.locator('[name=role]').selectOption('manager')
 // A concurrent authorized account change is detected before Save; no stale role grant.
 assert.equal((await request('members/'+staff.id,{cookie:owner,method:'PATCH',body:{name:'Fixture Worker renamed'}})).status,200)
 await d.locator('#team-access-save').click()
 await d.getByRole('alert').getByText(/This account changed/).waitFor()
 assert.equal((await lookup(staff.email)).role,'staff')
 await d.getByRole('button',{name:'Cancel',exact:true}).click()
 await p.locator('#team-refresh').click();await srow.getByText('Fixture Worker renamed').waitFor()
 await srow.locator('[data-edit]').click();await d.locator('[name=role]').selectOption('manager')
 assert.equal((await lookup(staff.email)).role,'staff')
 await d.locator('#team-access-save').click()
 await srow.getByText('Manager',{exact:true}).waitFor()
 assert.equal((await request('members',{cookie:staff.cookie})).status,200)
 await srow.locator('[data-edit]').click();await d.locator('[name=role]').selectOption('staff')
 await d.locator('#team-access-save').click();await srow.getByText('Employee',{exact:true}).waitFor()
 assert.equal((await request('members',{cookie:staff.cookie})).status,403)
 await srow.locator('[data-edit]').click();await d.locator('[name=status]').selectOption('disabled')
 await shot(p,'team-access-mobile')
 assert.equal((await lookup(staff.email)).status,'active')
 await d.locator('#team-access-save').click();await srow.getByText('Blocked',{exact:true}).waitFor()
 assert.equal((await request('auth/profile',{cookie:staff.cookie})).status,401)
 const denied=await request('auth/login',{method:'POST',body:{email:staff.email,password:staff.password}})
 assert(denied.status>=400)
 await p.locator('#team-filter').selectOption('blocked');assert.equal(await p.locator('.team-member').count(),1)
 await srow.locator('[data-edit]').click();await d.locator('[name=status]').selectOption('active')
 await d.locator('#team-access-save').click();await p.locator('.team-empty').waitFor()
 assert.equal((await lookup(staff.email)).status,'active')
 // Existing sessions resume on reactivation; the UI explains that limitation.
 assert.equal((await request('auth/profile',{cookie:staff.cookie})).status,200)
 await p.locator('#team-filter').selectOption('all')
 await srow.locator('[data-member-profile]').click();await d.locator('[name=position]').fill('Press operator');await d.locator('[name=department]').fill('Production')
 await d.locator('#staff-profile-save').click();await d.waitFor({state:'detached'})
 assert.equal((await lookup(staff.email)).role,'staff')
 const profile=(await (await request('auth/profile',{cookie:staff.cookie})).json()).profile;assert.equal(profile.position,'Press operator');assert.equal(profile.department,'Production')
 await p.locator('#team-add').click();assert.equal(await d.locator('[name=role]').inputValue(),'staff');assert.equal(await d.locator('[name=role] option[value=owner]').count(),0)
 await d.locator('[name=name]').fill('New Member');await d.locator('[name=email]').fill('team-new@example.test');await d.locator('[name=password]').fill('Synthetic-new-password-88')
 await d.getByRole('button',{name:'Cancel',exact:true}).click();assert.equal(await lookup('team-new@example.test'),undefined)
 await p.locator('#team-add').click();await d.locator('[name=name]').fill('New Member');await d.locator('[name=email]').fill('team-new@example.test');await d.locator('[name=password]').fill('Synthetic-new-password-88');await d.locator('#team-invite-save').click()
 const newRow=p.locator('.team-member').filter({hasText:'team-new@example.test'});await newRow.waitFor();assert.equal((await lookup('team-new@example.test')).role,'staff')
 await newRow.locator('[data-edit]').click();await d.locator('#team-remove-open').click();await d.getByRole('button',{name:'Cancel',exact:true}).click();assert(await lookup('team-new@example.test'))
 await newRow.locator('[data-edit]').click();await d.locator('#team-remove-open').click();await d.locator('#team-remove-save').click();await newRow.waitFor({state:'detached'});assert.equal(await lookup('team-new@example.test'),undefined)
 await man.end()
 const workerView=await context(staff.cookie,'ru',true)
 await workerView.p.goto(server.base+'/#/team')
 await workerView.p.locator('.team-denied').waitFor()
 assert.match(await workerView.p.locator('.team-denied').innerText(),/только владелец и менеджер/)
 assert.equal(await workerView.p.locator('#team-add,.team-member').count(),0)
 await workerView.p.locator('.team-denied a[href="#/profile"]').click()
 await workerView.p.locator('#profile-role').waitFor()
 assert.equal(await workerView.p.locator('#view a[href="#/team"]').count(),0)
 assert.equal(await workerView.p.locator('#profile-position').inputValue(),'Press operator')
 await workerView.end()
 console.log('Owner desktop RU, manager mobile EN, employee mobile RU: explicit role changes, owner-only guards, search, disable/re-enable, real credentials, personnel without role changes, invite/remove cancel and save, denied staff UI/API, no external traffic.')
}catch(e){console.error(redact(e.stack||e,secrets));process.exitCode=1}
finally{await browser?.close();await server.close();rmSync(temp,{recursive:true,force:true})}
