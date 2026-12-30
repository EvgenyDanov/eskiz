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
 browser=await chromium.launch(process.env.PSC_CHROMIUM_PATH?{headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false}:{channel:'chrome',headless:true,chromiumSandbox:true})
 async function context(token,mobile,language){
  const c=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:960},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'}),evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},isolation=await isolateBrowser(c,server.base,evidence),p=await c.newPage(),errors=[]
  p.on('pageerror',e=>errors.push(String(e.message||e)))
  await c.addCookies([{name:'psc_session',value:token.slice('psc_session='.length),url:server.base,httpOnly:true,sameSite:'Lax'}])
  await c.addInitScript(lang=>localStorage.setItem('eskiz-interface-language',lang),language)
  return {p,async end(){await isolation.waitForIdle();await isolation.close();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])}}
 }
 const url=server.base+'/#/setup',m=await context(manager.cookie,true,'ru'),p=m.p
 await p.goto(url);await p.locator('#sr-refresh:not([disabled])').waitFor()
 const beforeJobs=db.prepare('SELECT count(*) n FROM jobs').get().n,beforeEstimates=db.prepare('SELECT count(*) n FROM estimates').get().n
 await p.locator('[data-readiness-step=trial] a').click();await p.locator('#board').waitFor()
 await p.locator('#new-job').click();await p.locator('#job-customer').selectOption(String(contact.id))
 assert(await p.locator('.modal').evaluate(n=>n.scrollWidth<=n.clientWidth+1))
 await p.locator('#save-and-fill').click();assert.equal(db.prepare('SELECT count(*) n FROM jobs').get().n,beforeJobs);assert.equal(await p.locator('.modal-bg').count(),1)
 const optional=p.locator('#job-legacy-fields');assert.equal(await optional.evaluate(n=>n.open),false);assert.match(await optional.locator('summary').innerText(),/Шелкография/);assert.equal(await p.locator('.modal [name=quantities]').isVisible(),false)
 if(shots){await p.locator('.modal-bg').evaluate(n=>n.scrollTop=0);await shot(p,'manager-compact-create-mobile')}
 await optional.locator('summary').click();await p.locator('.modal [name=decoration]').selectOption('Embroidery');await optional.locator('summary').click();assert.match(await optional.locator('summary').innerText(),/Вышивка/);assert.equal(await optional.evaluate(n=>n.open),false)
 await p.locator('.modal [name=title]').fill('Пробный заказ из настройки')
 await p.locator('#save-and-fill').click();await p.locator('[data-jle-row]').first().waitFor()
 const row=p.locator('[data-jle-row]').first()
 await row.locator('[data-action=lookup]').click();await row.locator('[data-picker] input').fill(v.sku);await row.locator('[data-action=search]').click()
 await row.locator('[data-pick]').filter({hasText:v.sku}).click()
 await row.locator('[data-jle-field=description]').fill('Тестовая футболка')
 await row.locator('[data-size-name]').fill('M');await row.locator('[data-size-count]').fill('5')
 await p.locator('#jle-save').click();await p.locator('.modal-bg').waitFor({state:'detached'})
 const job=db.prepare('SELECT * FROM jobs WHERE title=?').get('Пробный заказ из настройки');assert(job);assert.equal(job.decoration,'Embroidery')
 assert.equal(JSON.parse(job.line_sizes)[0].catalog_variant_id,v.id);assert.equal(db.prepare('SELECT count(*) n FROM jobs').get().n,beforeJobs+1)
 await p.locator('#ow-tab-overview').click();await p.locator('.ow-next a').waitFor()
 await p.locator('.ow-next a').click();await p.locator('#ow-panel-revisions:not([hidden])').waitFor()
 await p.locator('#ow-tab-finance').click();await p.locator('#ow-panel-finance:not([hidden])').waitFor()
 // The selected tab must be represented by the link; reload should not silently return to TЗ.
 assert.equal(new URLSearchParams(new URL(p.url()).hash.split('?')[1]||'').get('tab'),'finance')
 await p.reload();await p.locator('#ow-panel-finance:not([hidden])').waitFor()
 const selected=p.locator('#ow-tab-finance');assert(await selected.evaluate(b=>{const a=b.getBoundingClientRect(),c=b.parentElement.getBoundingClientRect();return a.left>=c.left-1&&a.right<=c.right+1}))
 await p.locator('[data-ow-estimate-draft]').click()
 await p.locator('[data-draft-price]').fill('220');await p.locator('#od-tax').fill('0');await p.locator('#od-discount').fill('100')
 await p.locator('#od-save').click();await p.locator('.modal-bg').waitFor({state:'detached'})
 const created=db.prepare('SELECT * FROM jobs WHERE id=?').get(job.id),estimate=db.prepare('SELECT * FROM estimates WHERE id=?').get(created.estimate_id)
 assert.equal(estimate.status,'draft');assert.equal(estimate.total,1000);assert.equal(db.prepare('SELECT count(*) n FROM jobs').get().n,beforeJobs+1);assert.equal(db.prepare('SELECT count(*) n FROM estimates').get().n,beforeEstimates+1)
 assert.equal(created.invoice_id,null);assert.equal(created.line_sizes,job.line_sizes)
 await p.locator('#ow-panel-finance:not([hidden])').getByRole('link',{name:'Открыть предложение',exact:false}).click()
 await p.waitForURL(u=>u.hash==='#/estimates/'+estimate.id)
 await m.end()
 const s=await context(staff.cookie,true,'en');await s.p.goto(server.base+'/#/work-order/job/'+job.id+'?tab=finance');await s.p.locator('.ow').waitFor();assert.equal(await s.p.locator('#ow-tab-finance').count(),0);assert.equal(await s.p.locator('[data-ow-estimate-draft]').count(),0);await s.end()
 console.log('Setup to board, guided order, exact catalog line, Next→TЗ→Finance→draft, reload keeps current tab; manager mobile and staff guard.')
}catch(e){console.error(redact(e.stack||e,secrets));process.exitCode=1}
finally{await browser?.close();db?.close();await server.close();rmSync(temp,{recursive:true,force:true})}
