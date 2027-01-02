import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {isolateBrowser} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE).href)
const f=await makeStatsFixture(),browser=await chromium.launch({executablePath:process.env.PSC_CHROMIUM_PATH,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']})
const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},contexts=[]
try{
 f.db.prepare("INSERT INTO settings(key,value) VALUES('currency','RUB'),('locale','ru-RU') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run()
 const customer=await f.expect(200,'/contacts',{name:'Duplicate UI fixture'})
 const invoice=await f.expect(201,'/invoices',{request_id:randomUUID(),contact_id:customer.id,currency:'RUB',tax_mode:'none',tax_rate:0,verified:true,due_date:f.today,basis:'Synthetic duplicate check',items:[{description:'Synthetic',qty:5,unit:'piece',unit_price:200}]},f.manager.cookie)
 await f.expect(200,'/invoices/'+invoice.id+'/payments',{amount:125,method:'cash',note:'fixture receipt'},f.manager.cookie)
 const login=await fetch(f.server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'stats-manager@example.test',password:f.secrets[1]})})
 assert.equal(login.status,200);const managerCookie=login.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
 for(const lang of ['ru','en']){
  const context=await browser.newContext({locale:lang==='ru'?'ru-RU':'en-GB',serviceWorkers:'block'}),guard=await isolateBrowser(context,f.server.base,evidence);contexts.push({context,guard})
  await context.addCookies([{name:'psc_session',value:managerCookie.split('=')[1],url:f.server.base,httpOnly:true,sameSite:'Lax'}])
  await context.addInitScript(lang=>localStorage.setItem('eskiz-interface-language',lang),lang)
  const p=await context.newPage();await p.goto(f.server.base+'/#/invoices/'+invoice.id)
  await p.locator('#pay').click();await p.locator('#pay-amount').fill('125');await p.locator('#pay-method').selectOption('cash');await p.locator('#pay-note').fill('fixture receipt');if(await p.locator('#pay-currency-confirm').count())await p.locator('#pay-currency-confirm').check();await p.locator('#go').click();await p.locator('#pay-dup').waitFor({state:'visible'})
  const msg=await p.locator('#pay-dup').innerText(),amount=msg.match(/\(([^)]+)\)/)[1]
  assert.match(amount,/125/);assert.match(amount,/₽|RUB/)
  assert.equal(msg,lang==='ru'?'Идентичный платёж ('+amount+') по счёту '+invoice.invoice_number+' уже недавно записан. Повторите запись только в том случае, если это действительно отдельный платёж.':'An identical payment ('+amount+') was already recorded on invoice '+invoice.invoice_number+' recently. Record it again only if this really is a separate payment.')
  assert.equal(await p.locator('#go').innerText(),lang==='ru'?'Всё равно записать':'Record it anyway')
  assert.equal(f.db.prepare('SELECT count(*) n FROM payments WHERE invoice_id=?').get(invoice.id).n,1)
  await p.locator('.modal-bg [data-close]').first().click();console.log(lang,msg)
 }
 assert.deepEqual(evidence.blockedRequests,[]);console.log('PASS RU and EN duplicate warning, single receipt remains')
}finally{for(const {guard,context} of contexts){await guard.close();await context.close()}await browser.close();await f.close()}
