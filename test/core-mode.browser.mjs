import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {isolateBrowser} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE).href)
const f=await makeStatsFixture();let browser
try{
 const {db,server,manager,worker}=f
 for(const [k,v] of Object.entries({stripe_secret:'sk_test_fixture',twilio_sid:'ACfixture',twilio_token:'fixture',slack_bot_token:'xoxb-fixture',ai_provider:'openai',ai_api_key:'sk-fixture',qbo_realm_id:'fixture',qbo_refresh_token:'fixture',gdrive_refresh_token:'fixture',ss_account:'fixture',ss_api_key:'fixture'}))db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k,v)
 db.prepare("INSERT INTO messages(direction,channel,body,read) VALUES('in','sms','synthetic old inbound',0)").run()
 browser=await chromium.launch({headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false})
 async function open(who,mobile,lang){
  const context=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:920},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'}),evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},isolation=await isolateBrowser(context,server.base,evidence),page=await context.newPage(),errors=[],disabled=[]
  page.on('pageerror',e=>errors.push(String(e.message||e)));page.on('response',x=>{if(x.status()===410)disabled.push(new URL(x.url()).pathname)})
  await context.addCookies([{name:'psc_session',value:who.cookie.split('=')[1],url:server.base,httpOnly:true,sameSite:'Lax'}])
  await context.addInitScript(lang=>localStorage.setItem('eskiz-interface-language',lang),lang)
  return {page,async end(){await isolation.waitForIdle();await isolation.close();assert.deepEqual(errors,[]);assert.deepEqual(disabled,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[]);await context.close()}}
 }
 const d=await open(manager,false,'ru'),p=d.page
 await p.goto(server.base+'/#/dashboard');await p.locator('#view .rollup').waitFor();assert.equal(await p.locator('#view a[href="#/conversations"],#view a[href="#/automations"]').count(),0)
 await p.goto(server.base+'/#/');await p.locator('#home-q').waitFor();assert.equal(await p.locator('#view a[href="#/conversations"],#view a[href="#/automations"]').count(),0)
 await p.goto(server.base+'/#/settings');await p.locator('#shop').waitFor()
 assert.equal(await p.locator('#ai,#slack,#online,#gdrive,#suppliers,#modes,[name=twilio_sid]').count(),0)
 assert.equal(await p.locator('#asst-trigger').isVisible(),false)
 assert.ok(await p.getByText('Почта (SMTP)',{exact:true}).count())
 assert.ok(await p.getByText('Подключение конструктора',{exact:true}).count())
 await p.locator('[name=shop_tagline]').fill('Synthetic core tagline');const saving=p.waitForResponse(r=>r.request().method()==='PUT'&&r.url().endsWith('/api/settings'));await p.locator('#save').click();const saved=await saving;assert.equal(saved.status(),200,JSON.stringify(Object.keys(saved.request().postDataJSON()))+" "+await saved.text());assert.equal(db.prepare("SELECT value FROM settings WHERE key='shop_tagline'").get().value,'Synthetic core tagline')
 await p.goto(server.base+'/#/books');await p.locator('#books-page').waitFor();await p.getByText(/QuickBooks/).count().then(n=>assert.equal(n,0));assert.equal(await p.locator('#qbo-card').count(),0)
 await p.goto(server.base+'/#/payments');await p.getByText('Дополнительный модуль не установлен',{exact:true}).waitFor();await p.locator('#view').getByText(/интеграция не установлена/i).waitFor();assert.equal(await p.locator('#view').getByText(/интеграция не установлена/i).count(),1)
 await p.goto(server.base+'/#/agent-keys');await p.locator('#agent-key-form').waitFor();assert.equal(await p.locator('[name=scope]').count(),1);assert.equal(await p.locator('[name=scope]').inputValue(),'constructor:intake');assert.equal(await p.locator('[name=scope]').isChecked(),true)
 await d.end()
 const w=await open(worker,true,'en');await w.page.goto(server.base+'/#/settings');await w.page.locator('#shop').waitFor();assert.equal(await w.page.locator('#save').count(),0);assert.equal(await w.page.locator('#ai,#slack,#online,#gdrive,#suppliers,#modes,[name=twilio_sid]').count(),0);assert.equal(await w.page.locator('#asst-trigger').isVisible(),false);await w.end()
 console.log('Core settings and navigation: RU desktop manager, EN mobile staff, local data and constructor connection passed; no addon requests.')
} finally {await browser?.close();await f.close()}
