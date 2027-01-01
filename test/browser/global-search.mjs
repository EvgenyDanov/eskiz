/** Synthetic browser: real search/navigation, both themes, mobile, scoped legacy roles.
 * Delayed/error responses are injected only at the exact local endpoint to check UI recovery.
 */
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {mkdirSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import {makeStatsFixture} from '../helpers/production-stats-fixture.mjs'
import {isolateBrowser,redact,appRequestAllowed} from './isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools','node_modules','playwright','index.mjs')).href)
const f=await makeStatsFixture({ESKIZ_CUSTOM_ACCESS_PILOT:'1'});let browser
const out=process.env.PSC_SEARCH_SCREENSHOTS||join(tmpdir(),'eskiz-global-search-evidence')
mkdirSync(out,{recursive:true})
// A rendered icon must resolve to a local symbol with visible geometry.
async function assertIcons(page,selector){
 const icons=page.locator(selector)
 await icons.first().waitFor({state:'visible'})
 assert.deepEqual(await icons.evaluateAll(list=>list.filter(svg=>{
  const use=svg.querySelector('use'),href=use?.getAttribute('href'),symbol=href?.startsWith('#i-')&&document.querySelector(href)
  if(!symbol||svg.getAttribute('aria-hidden')!=='true'||svg.getAttribute('viewBox')!=='0 0 24 24')return true
  const rect=svg.getBoundingClientRect(),geometry=use.getBBox()
  return !(rect.width>0&&rect.height>0&&geometry.width>0&&geometry.height>0)
 }).map(svg=>svg.outerHTML)),[])
}
try{
 const contact=Number(f.db.prepare('INSERT INTO contacts(name,company,phone) VALUES(?,?,?)').run('Ёжик УНИКАЛЬНЫЙ','ООО Поисковый образец','+7 (921) 355-22-17').lastInsertRowid)
 const job=Number(f.db.prepare("INSERT INTO jobs(job_number,title,status,stage,contact_id) VALUES('UX-НЕПОВТОРИМЫЙ','ШЁЛКОВАЯ майка','active','art_approval',?)").run(contact).lastInsertRowid)
 browser=await chromium.launch(process.env.PSC_CHROMIUM_PATH?{headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false}:{channel:'chrome',headless:true,chromiumSandbox:true})
 async function open(cookie,lang,width,theme){
  const c=await browser.newContext({viewport:{width,height:width<761?760:900},isMobile:width<761,hasTouch:width<761,serviceWorkers:'block',colorScheme:theme})
  const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},guard=await isolateBrowser(c,f.server.base,evidence)
  const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(String(e.message||e)))
  await c.addCookies([{name:'psc_session',value:cookie.match(/psc_session=([^;]+)/)[1],url:f.server.base,httpOnly:true,sameSite:'Lax'}])
  await p.addInitScript(({lang,theme})=>{localStorage.setItem('eskiz-interface-language',lang);localStorage.setItem('psc-theme',theme)},{lang,theme})
  await p.goto(f.server.base+'/#/');await p.locator('.daily-workspace').waitFor()
  const trigger=p.locator('#search-trigger'),query=p.locator('#cmd-q'),status=p.locator('.cmd-state'),scope=id=>p.locator('[data-scope="'+id+'"]'),opts=p.locator('#cmd-list [role=option]')
  const show=async()=>{await trigger.click();await query.waitFor();assert.equal(await query.evaluate(x=>x===document.activeElement),true)}
  const settled=async()=>p.waitForFunction(()=>document.querySelector('#cmd-list')?.getAttribute('aria-busy')==='false')
  const type=async(q)=>{await query.fill(q);await settled()}
  const fit=async()=>assert(await p.locator('.cmd').evaluate(el=>{const r=el.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth+1&&r.top>=0&&r.bottom<=innerHeight+1&&el.scrollWidth<=el.clientWidth+1}), 'search dialog fits viewport')
  const close=async()=>{await p.keyboard.press('Escape');await p.locator('.cmd-bg').waitFor({state:'detached'})}
  return {p,c,show,trigger,query,status,scope,opts,settled,type,fit,close,async done(){await guard.waitForIdle();await guard.close();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])}}
 }

 const owner=await open(f.owner,'ru',1440,'light'),p=owner.p
 // Sticky navigation trigger remains present and accessible even near the bottom of a long page.
 assert.equal(await owner.trigger.evaluate(x=>!!x.closest('.business-header')),true)
 assert.equal(await owner.trigger.getAttribute('aria-haspopup'),'dialog')
 await owner.show();await owner.fit();assert.match(await owner.status.innerText(),/Найдите/)
 await owner.scope('records').click()
 assert.match(await owner.status.innerText(),/Введите номер/)
 await owner.type('ёжик уникальный');assert.equal(await owner.opts.count(),2)
 await assertIcons(p,'#cmd-list .ci svg')
 assert.equal(await owner.opts.filter({hasText:'Ёжик УНИКАЛЬНЫЙ'}).count(),2)
 assert.match(await owner.opts.filter({hasText:'ШЁЛКОВАЯ майка'}).innerText(),/Заказ/);assert.doesNotMatch(await owner.opts.filter({hasText:'ШЁЛКОВАЯ майка'}).innerText(),/art_approval/)
 await p.screenshot({path:join(out,'owner-light-records.png'),animations:'disabled'})
 await p.keyboard.press('ArrowDown');assert.equal(await owner.query.getAttribute('aria-activedescendant'),'cmd-i-1')
 await p.keyboard.press('Enter');await p.waitForURL('**/#/jobs/'+job)
 await owner.show();await owner.type('9213552217')
 assert.match(await owner.opts.first().innerText(),/Ёжик/);await owner.close()
 assert.equal(await owner.trigger.evaluate(x=>x===document.activeElement),true)
 // Scope-only query never asks the record endpoint. Repeated scopes do not duplicate navigation.
 let requests=0
 p.on('request',req=>{if(new URL(req.url()).pathname==='/api/search')requests++})
 await owner.show();await owner.scope('commands').click();await owner.type('Адресное хранение')
 await assertIcons(p,'#cmd-list .ci svg')
 const startCount=requests;await p.waitForTimeout(300);assert.equal(requests,startCount)
 await owner.opts.filter({hasText:'Адресное хранение'}).first().click();await p.waitForURL('**/#/storage')
 await owner.show();await owner.type('E23456789ABCDEFGHJKMNPQ')
 const protectedCount=requests;await p.waitForTimeout(300);assert.equal(requests,protectedCount)
 assert.match(await owner.status.innerText(),/отдельный поиск/);assert.equal(await owner.opts.count(),1)
 await owner.close()
 await owner.show();await owner.scope('records').click();await owner.type('NO-RECORD-XYZ-000')
 assert.equal(await owner.opts.count(),0);assert.match(await owner.status.innerText(),/Ничего не найдено/)
 await p.keyboard.press('ArrowDown');assert.equal(await owner.query.getAttribute('aria-activedescendant'),null)
 await p.keyboard.press('Enter');assert.equal(await owner.query.isVisible(),true)
 await p.locator('.cmd-clear').click();assert.equal(await owner.query.inputValue(),'')
 assert.match(await owner.status.innerText(),/Введите номер/)
 // Simulate one explicit failed API call; Retry preserves the input and obtains the real data.
 let failed=false,delayRelease
 const hold=new Promise(resolve=>{delayRelease=resolve}),oldStarted=[]
 await p.route('**/api/search?**',async r=>{
  const url=r.request().url();assert(appRequestAllowed(url,f.server.base))
  const q=new URL(url).searchParams.get('q')
  if(q==='9213552217'&&!failed){failed=true;return r.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Synthetic'})})}
  if(q==='UX-НЕПОВТОРИМЫЙ'){oldStarted.push(q);const response=await r.fetch({maxRedirects:0});await hold;return r.fulfill({response})}
  return r.fallback()
 })
 await owner.query.fill('9213552217');await p.locator('.cmd-retry').waitFor()
 assert.match(await owner.status.innerText(),/Не удалось/)
 await p.locator('.cmd-retry').click();assert.equal(await owner.query.inputValue(),'9213552217');await owner.settled();assert.match(await owner.opts.first().innerText(),/Ёжик/)
 await owner.query.fill('UX-НЕПОВТОРИМЫЙ')
 await p.waitForFunction(()=>document.querySelector('#cmd-list').getAttribute('aria-busy')==='true')
 for(let n=0;n<40&&!oldStarted.length;n++)await p.waitForTimeout(50)
 assert.equal(oldStarted.length,1)
 await owner.close();await owner.show();await owner.scope('records').click();await owner.type('9213552217')
 delayRelease();await p.waitForTimeout(200)
 assert.equal(await owner.opts.count(),1);assert.match(await owner.opts.first().innerText(),/Ёжик/);assert.doesNotMatch(await owner.opts.first().innerText(),/ШЁЛКОВАЯ/)
 await owner.close();await owner.done()

 const manager=await open(f.manager.cookie,'en',1024,'dark'),m=manager.p
 await manager.show();await manager.fit()
 await manager.type('nwj')
 assert(await manager.opts.filter({hasText:'New job'}).count())
 assert.equal(await manager.query.getAttribute('aria-activedescendant'),null)
 await m.keyboard.press('Enter');assert(await manager.query.isVisible())
 await m.keyboard.press('ArrowDown');assert.equal(await manager.query.getAttribute('aria-activedescendant'),'cmd-i-0')
 // On endpoint failure an unconfirmed fuzzy suggestion never becomes a default action.
 await m.route('**/api/search?**',async r=>{assert(appRequestAllowed(r.request().url(),f.server.base));return new URL(r.request().url()).searchParams.get('q')==='nwj'?r.fulfill({status:503,contentType:'application/json',body:'{}'}):r.fallback()})
 await manager.query.fill('nw');await manager.query.fill('nwj');await m.locator('.cmd-retry').waitFor()
 assert.equal(await manager.query.getAttribute('aria-activedescendant'),null);await m.keyboard.press('Enter');assert(await manager.query.isVisible())
 await manager.type('new job')
 assert(await manager.opts.filter({hasText:'New job'}).count())
 await manager.scope('commands').click();await manager.type('new automation')
 assert.equal(await manager.opts.filter({hasText:'New automation'}).count(),0)
 await manager.scope('records').click();await manager.type('UX-НЕПОВТОРИМЫЙ')
 assert.match(await manager.opts.first().innerText(),/Order/)
 await m.screenshot({path:join(out,'manager-dark-records.png'),animations:'disabled'})
 await manager.close();await manager.done()

 for(const [cookie,lang,w,theme] of [[f.worker.cookie,'ru',360,'dark'],[f.manager.cookie,'en',390,'light']]){
  const phone=await open(cookie,lang,w,theme)
  await phone.show();await phone.fit()
  assert.equal(await phone.p.locator('.cmd-close').evaluate(x=>x.offsetHeight>=44),true)
  await phone.scope('records').click();await phone.type('ёжик');await phone.fit()
  assert.equal(await phone.opts.count(),2)
  assert(await phone.opts.first().evaluate(x=>x.offsetHeight>=44))
  await phone.p.screenshot({path:join(out,'phone-'+w+'-'+theme+'.png'),animations:'disabled'})
  await phone.scope('commands').click();await phone.type('production statistics')
  if(w===360)assert.equal(await phone.opts.filter({hasText:'Статистика производства'}).count(),0)
  await phone.p.locator('.cmd-close').click();await phone.p.locator('.cmd-bg').waitFor({state:'detached'})
  assert.equal(await phone.trigger.evaluate(x=>x===document.activeElement),true)
  await phone.done()
 }
 // Genuine restricted sessions load their own shell, not the broad application.
 const password='Synthetic-Search-Restricted-47';f.secrets.push(password)
 await f.expect(200,'/members',{name:'Search worker fixture',email:'search-worker@example.test',password,role:'worker'})
 const role=(await f.expect(201,'/custom-access/roles',{name:'Lookup limited fixture',grants:[{id:'warehouse.cells.read',scope:'all'}]})).role
 await f.expect(201,'/custom-access/accounts',{name:'Search custom fixture',email:'search-custom@example.test',password,role_id:role.id,department_codes:[]})
 for(const [email,path,ready] of [['search-worker@example.test','/worker','nav button'],['search-custom@example.test','/custom-workspace','#custom-desk .desk-nav']]){
  const login=await fetch(f.server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password})});assert.equal(login.status,200)
  const value=login.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0].slice('psc_session='.length);f.secrets.push(value)
  const c=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'}),ev={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},guard=await isolateBrowser(c,f.server.base,ev)
  const page=await c.newPage(),errors=[],requests=[];page.on('pageerror',e=>errors.push(String(e.message)));page.on('request',r=>requests.push(new URL(r.url()).pathname))
  await c.addCookies([{name:'psc_session',value,url:f.server.base,httpOnly:true,sameSite:'Lax'}])
  await page.goto(f.server.base+path);await page.locator(ready).first().waitFor()
  await assertIcons(page,'button .desk-icon');await page.screenshot({path:join(out,path.slice(1)+'-icons.png'),animations:'disabled'})
  await page.keyboard.press('Control+k');await page.keyboard.press('Meta+k')
  assert.equal(await page.locator('#search-trigger,.cmd-bg,#cmd-q').count(),0)
  assert(!requests.includes('/api/search')&&!requests.includes('/js/app.js'))
  assert.equal(await page.evaluate(async()=>await fetch('/api/search?q=Ёжик',{cache:'no-store'}).then(r=>r.status)),403)
  await guard.waitForIdle();await guard.close();assert.deepEqual(errors,[]);assert.deepEqual(ev.networkErrors,[]);assert.deepEqual(ev.blockedRequests,[])
 }
 console.log('PASS: search scopes, real Cyrillic/phone records, navigation, no stale result after reopen, retry, keyboard and touch, 4 role/language/theme/width contexts; two restricted shells stay isolated.')
}catch(e){console.error(redact(e.stack||e,f.secrets));process.exitCode=1}
finally{await browser?.close();await f.close()}
