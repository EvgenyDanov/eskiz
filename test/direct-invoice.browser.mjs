import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {isolateBrowser} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE).href)
const f=await makeStatsFixture();let browser
try{
 const {db,server,manager,worker}=f
 const buyer=Number(db.prepare("INSERT INTO contacts(name,email) VALUES('Synthetic browser buyer','invoice-browser@example.test')").run().lastInsertRowid)
 const job=Number(db.prepare("INSERT INTO jobs(contact_id,job_number,title,status,stage,line_sizes,sizes) VALUES(?,'JOB-BROWSER-DI','Synthetic browser order','active','new',?,?)").run(buyer,JSON.stringify([{description:'The original job position',sizes:{M:3,L:2}}]),'{"M":3,"L":2}').lastInsertRowid)
 browser=await chromium.launch({headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false})
 async function open(who,mobile,lang){
  const context=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:920},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'}),evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},isolation=await isolateBrowser(context,server.base,evidence),page=await context.newPage(),errors=[]
  page.on('pageerror',e=>errors.push(String(e.message||e)))
  await context.addCookies([{name:'psc_session',value:who.cookie.split('=')[1],url:server.base,httpOnly:true,sameSite:'Lax'}])
  await context.addInitScript(lang=>localStorage.setItem('eskiz-interface-language',lang),lang)
  return {page,async end(){await isolation.waitForIdle();await isolation.close();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[]);await context.close()}}
 }
 const d=await open(manager,false,'ru'),p=d.page
 await p.goto(server.base+'/#/do/invoice');await p.locator('#view').getByRole('link',{name:'Новый счёт →'}).click();await p.locator('#di-form').waitFor()
 assert.equal(await p.locator('#di-save').isDisabled(),true)
 await p.locator('#di-buyer').selectOption(String(buyer))
 await p.locator('[data-desc]').fill('Synthetic first position');await p.locator('[data-qty]').fill('2');await p.locator('[data-price]').fill('50,25')
 await p.locator('#di-add').click();await p.locator('[data-desc]').nth(1).fill('Synthetic workshop hour');await p.locator('[data-unit]').nth(1).selectOption('hour');await p.locator('[data-qty]').nth(1).fill('1,5');await p.locator('[data-price]').nth(1).fill('20')
 await p.locator('#di-mode').selectOption('exclusive');await p.locator('#di-rate').fill('10')
 await p.locator('#di-confirm').check();assert.equal(await p.locator('#di-save').isEnabled(),true)
 assert.ok(await p.locator('#di-total').textContent().then(x=>x.includes('143')))
 await p.locator('[data-price]').nth(1).fill('30');assert.equal(await p.locator('#di-confirm').isChecked(),false);await p.locator('#di-confirm').check()
 await p.locator('#di-save').click();await p.waitForURL(/#\/invoices\/\d+$/);await p.getByText('Synthetic first position',{exact:true}).waitFor();await p.getByText('Synthetic workshop hour',{exact:true}).waitFor()
 assert.equal(db.prepare("SELECT count(*) n FROM invoices WHERE direct_commercial IS NOT NULL").get().n,1)
 await d.end()
 const m=await open(manager,true,'ru'),q=m.page
 await q.goto(server.base+`/#/invoices/new?job=${job}`);await q.locator('#di-form').waitFor()
 assert.equal(await q.locator('[data-qty]').inputValue(),'5');assert.equal(await q.locator('[data-qty]').getAttribute('readonly'),'')
 assert.ok(await q.locator('#di-form').evaluate(n=>n.scrollWidth<=n.clientWidth+1))
 await q.locator('[data-desc]').fill('Invoice-friendly name');await q.locator('[data-price]').fill('100');await q.locator('#di-mode').selectOption('none');await q.locator('#di-confirm').check();await q.locator('#di-save').click();await q.waitForURL(/#\/invoices\/\d+$/);await q.getByText('Invoice-friendly name',{exact:true}).waitFor()
 const row=db.prepare('SELECT i.direct_commercial FROM invoices i JOIN jobs j ON j.invoice_id=i.id WHERE j.id=?').get(job);const snap=JSON.parse(row.direct_commercial);assert.equal(snap.total,500);assert.equal(snap.items[0].source_description,'The original job position')
 await m.end()
 const staff=await open(worker,true,'ru');await staff.page.goto(server.base+'/#/invoices/new');await staff.page.getByText('Выставлять счета могут руководители и менеджеры.').waitFor();assert.equal(await staff.page.locator('#di-form').count(),0);await staff.end()
 console.log('Direct invoice browser desktop/mobile, RU labels, exact order link, staff guard, no external traffic: passed')
} finally {await browser?.close();await f.close()}
