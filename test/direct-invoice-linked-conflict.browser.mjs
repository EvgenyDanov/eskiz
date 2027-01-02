import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {isolateBrowser} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE).href)
const f=await makeStatsFixture(),browser=await chromium.launch({executablePath:process.env.PSC_CHROMIUM_PATH,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']})
const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},contexts=[]
const make=async(cookie,lang)=>{const context=await browser.newContext({locale:lang==='ru'?'ru-RU':'en-GB',serviceWorkers:'block'}),guard=await isolateBrowser(context,f.server.base,evidence);contexts.push({context,guard});await context.addCookies([{name:'psc_session',value:cookie.match(/psc_session=([^;]+)/)[1],url:f.server.base,httpOnly:true,sameSite:'Lax'}]);await context.addInitScript(lang=>localStorage.setItem('eskiz-interface-language',lang),lang);return context.newPage()}
try{
 f.db.prepare("INSERT INTO settings(key,value) VALUES('currency','RUB'),('locale','ru-RU') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run()
 const buyer=await f.expect(200,'/contacts',{name:'Conflict synthetic buyer'})
 for(const lang of ['ru','en']){
  const job=await f.expect(201,'/jobs/create/structured',{request_id:randomUUID(),contact_id:buyer.id,title:'Synthetic conflict '+lang,line_sizes:[{description:'Synthetic position',sizes:{M:8}}]})
  const [winner,loser]=await Promise.all([make(f.owner,'ru'),make(f.manager.cookie,lang)])
  const prep=async(p,price)=>{await p.goto(f.server.base+'/#/invoices/new?job='+job.id);await p.locator('#di-form').waitFor();await p.locator('[data-price]').fill(price);await p.locator('#di-mode').selectOption('none');await p.locator('#di-confirm').check()}
  await Promise.all([prep(winner,'250'),prep(loser,'350')])
  const prior=f.db.prepare('SELECT count(*) n FROM invoices').get().n
  let release;const barrier=new Promise(r=>release=r)
  const response=winner.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/api/invoices'))
  await loser.route('**/api/invoices',async route=>{if(route.request().method()==='POST'){await barrier;await route.continue()}else await route.continue()})
  await Promise.all([winner.locator('#di-save').click(),loser.locator('#di-save').click()])
  assert.equal((await response).status(),201);release()
  await loser.locator('#di-error').waitFor({state:'visible'})
  const msg=await loser.locator('#di-error').innerText()
  assert.match(msg,lang==='ru'?/Второй счёт не выставлен\. Введённые цены остались в черновике\./:/A second invoice was not issued\. Your draft prices remain here/)
  assert(!msg.includes('direct_invoice_order_linked'));assert(await loser.locator('#di-save').isDisabled())
  assert.equal(await loser.locator('[data-price]').inputValue(),'350')
  const existing=f.db.prepare('SELECT invoice_id FROM jobs WHERE id=?').get(job.id).invoice_id
  assert(existing);assert.equal(f.db.prepare('SELECT count(*) n FROM invoices').get().n,prior+1)
  const link=loser.locator('#di-error a[href="#/invoices/'+existing+'"]');assert.equal(await link.count(),1)
  assert.equal(await link.innerText(),lang==='ru'?'Открыть связанный счёт':'Open existing invoice')
  await loser.locator('#di-confirm').uncheck();await loser.locator('#di-confirm').check();assert(await loser.locator('#di-save').isDisabled())
  await link.click();await loser.getByRole('dialog').waitFor();await loser.locator('.modal-f [data-close]').click();assert.equal(await loser.locator('[data-price]').inputValue(),'350')
  await link.click();await loser.getByRole('dialog').waitFor();await loser.getByRole('button',{name:lang==='ru'?'Покинуть страницу':'Leave page',exact:true}).click()
  await loser.waitForURL(/#\/invoices\/\d+$/);assert(loser.url().endsWith('/'+existing));assert.equal(f.db.prepare('SELECT count(*) n FROM invoices').get().n,prior+1)
  await winner.goto(f.server.base+'/#/invoices/new?job='+job.id);await winner.locator('a[href="#/invoices/'+existing+'"]').waitFor();assert.equal(await winner.locator('#di-form').count(),0)
  console.log(lang,msg)
 }
 assert.deepEqual(evidence.blockedRequests,[]);console.log('PASS concurrent direct invoice linked conflict, RU/EN exact associated invoice, no second invoice, preserved prices and guarded leave')
}finally{for(const {guard,context} of contexts){await guard.close();await context.close()}await browser.close();await f.close()}
