/** Manager's suggested next action follows recorded evidence, not stage/payment guesses. */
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
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools/node_modules/playwright/index.mjs')).href)
const temp=mkdtempSync(join(tmpdir(),'eskiz-next-browser-')),dest=join(temp,'instance'),server=await createHttpTestServer(),secrets=[]
let browser,db
const shots=process.env.PSC_NEXT_SCREENSHOTS;if(shots)mkdirSync(shots,{recursive:true})
const shot=async(p,name)=>{if(shots){await p.evaluate(()=>window.scrollTo(0,0));await p.screenshot({path:join(shots,name+'.png'),fullPage:false,animations:'disabled'})}}
try{
 const prepared=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:resolve(new URL('..',import.meta.url).pathname),encoding:'utf8',timeout:120000})
 assert.equal(prepared.status,0)
 const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8')),password=readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)[1].trim()
 secrets.push(env.PSC_SECRET,password);env.PSC_TICK_MS='3600000'
 db=new DatabaseSync(join(dest,'data/tenants',readdirSync(join(dest,'data/tenants'))[0],'eskiz.db'));db.exec('PRAGMA busy_timeout=5000')
 await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
 const request=async(path,{cookie,method='GET',body}={})=>fetch(server.base+'/api/'+path,{method,headers:{...(cookie?{Cookie:cookie}:{}),...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})})
 const signin=async(email,password)=>{const r=await request('auth/login',{method:'POST',body:{email,password}});assert.equal(r.status,200);const token=r.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0];secrets.push(token);return token}
 const owner=await signin(readDemoEmail(dest),password)
 const members=[]
 for(const role of ['manager','staff']){
  const email=role+'-next@example.test',password='Synthetic-next-password-89';secrets.push(password)
  const r=await request('members',{cookie:owner,method:'POST',body:{role,name:role==='manager'?'Менеджер тест':'Сотрудник тест',email,password}});assert.equal(r.status,200);members.push({role,id:(await r.json()).id,cookie:await signin(email,password)})
 }
 const manager=members[0],staff=members[1]
 const call=async(path,body,status=body===undefined?200:201,method=body===undefined?'GET':'POST',cookie=manager.cookie)=>{const r=await request(path,{method,cookie,body});assert.equal(r.status,status,path+' '+await r.clone().text());return r.json()}
 await call('settings',{currency:'RUB',locale:'ru-RU',timezone:'Europe/Moscow',confirm_currency_change:true},200,'PUT',owner)
 const contact=await call('contacts',{name:'Клиент проверки'},200)
 const item=(await call('inventory/items',{article:'READY-ITEM',name:'Футболка проверка',kind:'product',unit:'piece',precision:0,supply_mode:'mixed'})).item
 const v=(await call('inventory/items/'+item.id+'/variants',{sku:'READY-M',parameters:{Размер:'M'}})).variant
 const warehouse=(await call('inventory/warehouses',{code:'READY-WH',name:'Склад проверки'})).warehouse
 await call('inventory/documents',{kind:'opening',request_id:randomUUID(),reason:'Synthetic',lines:[{warehouse_id:warehouse.id,variant_id:v.id,quantity_minor:9,revision:0}]})
 await call('production/route-rules',{expected_revision:0,request_id:randomUUID(),reason:'Проверка',operations:[{id:'sew',title:'Проверка пошива',department_id:'sewing',quantity:'line',requires:[]}]})
 const effects=()=>JSON.stringify(['settings','contacts','jobs','estimates','invoices','payments','inventory_documents','inventory_positions','inventory_warehouses','spec_revision_events','route_rule_versions'].map(t=>db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()))
 const old=effects()
 browser=await chromium.launch(process.env.PSC_CHROMIUM_PATH?{headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false}:{channel:'chrome',headless:true,chromiumSandbox:true})
 async function context(token,mobile,language){
  const c=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:960},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'}),evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},isolation=await isolateBrowser(c,server.base,evidence),p=await c.newPage(),errors=[]
  p.on('pageerror',e=>errors.push(String(e.message||e)))
  await c.addCookies([{name:'psc_session',value:token.slice('psc_session='.length),url:server.base,httpOnly:true,sameSite:'Lax'}])
  await c.addInitScript(lang=>localStorage.setItem('eskiz-interface-language',lang),language)
  return {p,async end(){await isolation.waitForIdle();await isolation.close();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])}}
 }
 const url=server.base+'/#/setup'
 const m=await context(manager.cookie,false,'ru'),p=m.p,requests=[]
 p.on('request',r=>requests.push([r.method(),r.url()]))
 await p.goto(url);await p.locator('#sr-refresh:not([disabled])').waitFor()
 const box=p.locator('.sr-page');assert.equal(await box.locator('[data-readiness-step]').count(),6)
 assert.match(await box.locator('[data-readiness-step=organization]').innerText(),/RUB · ru-RU · Europe\/Moscow/)
 assert.match(await box.locator('[data-readiness-step=team]').innerText(),/Активные учётные записи: 3/)
 assert.match(await box.locator('[data-readiness-step=catalog]').innerText(),/Активных карточек номенклатуры: [1-9]/)
 assert.match(await box.locator('[data-readiness-step=warehouse]').innerText(),/Есть активный склад/)
 assert.match(await box.locator('[data-readiness-step=production]').innerText(),/Сохранена редакция правил № 1/)
 assert.match(await box.locator('[data-readiness-step=trial]').innerText(),/Автоматически не проверяется/)
 assert.equal(await p.locator('.sr-optional').evaluate(n=>n.open),false)
 assert(!requests.some(([method,url])=>method!=='GET'||/\/api\/(payments\/setup|gdrive\/status|sms-setup|developers|onboarding)/.test(url)))
 assert.equal(effects(),old)
 await shot(p,'setup-desktop-ru')
 await p.route('**/api/catalog?status=active&page=1&page_size=1',route=>route.fulfill({status:503,contentType:'application/json',body:'{"error":"unavailable"}'}))
 await p.locator('#sr-refresh').click();await p.locator('#sr-refresh:not([disabled])').waitFor()
 assert.match(await box.locator('[data-readiness-step=catalog]').innerText(),/Не удалось проверить/)
 await p.unroute('**/api/catalog?status=active&page=1&page_size=1')
 await p.locator('#sr-refresh').click();await p.locator('#sr-refresh:not([disabled])').waitFor()
 assert.match(await box.locator('[data-readiness-step=catalog]').innerText(),/Активных карточек/)
 for(const [section,href,selector] of [['organization','#/settings?section=shop','#fs-shop_name'],['team','#/team','.team-page'],['catalog','#/catalog','#cat-q'],['warehouse','#/storage','#sl-search'],['production','#/production-rules','.rr-page'],['trial','#/board','#board']]){
   const link=p.locator('[data-readiness-step='+section+'] a[href="'+href+'"]')
   await link.click();await p.waitForURL(u=>u.hash===href);await p.locator(selector).waitFor();await p.goto(url);await p.locator('#sr-refresh:not([disabled])').waitFor()
 }
 assert.equal(effects(),old)
 // Legacy functionality is loaded only after this explicit expansion; no external checks run.
 await p.locator('.sr-optional>summary').click();await p.locator('#cx .cx-list').waitFor();await p.locator('.setup-all>summary').click()
 await p.locator('.setup-all .setup-section details>summary').first().click();await p.locator('#setup-customers').waitFor();assert.equal(effects(),old)
 await m.end()
 const en=await context(owner,true,'en');await en.p.goto(url);try{await en.p.locator('#sr-refresh:not([disabled])').waitFor({timeout:15000})}catch(e){throw Error('Owner setup state: '+en.p.url()+' '+(await en.p.locator('body').innerText()).slice(0,600),{cause:e})}
 assert.match(await en.p.locator('.sr-page').innerText(),/Prepare for production/)
 assert(await en.p.locator('.sr-page').evaluate(n=>n.scrollWidth<=n.clientWidth+1))
 assert.equal(await en.p.locator('[data-readiness-step]').count(),6)
 await shot(en.p,'setup-mobile-en')
 await en.p.goto(server.base+'/#/welcome?step=welcome');await en.p.locator('.ob-panel a[href="#/setup"]').waitFor();await en.p.locator('.ob-panel a[href="#/setup"]').click();await en.p.locator('#sr-refresh:not([disabled])').waitFor()
 await en.end()
 const w=await context(staff.cookie,true,'ru');const staffReq=[];w.p.on('request',r=>staffReq.push(r.url()))
 await w.p.goto(url);await w.p.waitForTimeout(500)
 assert.equal(await w.p.locator('.sr-page').count(),0)
 assert(!staffReq.some(u=>u.includes('/api/production/route-rules')))
 await w.end()
 assert.equal(effects(),old)
 console.log('Read-only setup checklist, live saved indicators, no fake readiness, manager RU desktop and owner EN mobile, staff denied, unavailable/refreshed, links and optional legacy settings.')
}catch(e){console.error(redact(e.stack||e,secrets));process.exitCode=1}
finally{await browser?.close();db?.close();await server.close();rmSync(temp,{recursive:true,force:true})}
