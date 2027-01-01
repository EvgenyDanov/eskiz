import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {isolateBrowser} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE).href)
const f=await makeStatsFixture();let browser
const evidenceDir=process.env.PSC_FINANCE_SCREENSHOTS
if(evidenceDir)mkdirSync(evidenceDir,{recursive:true})
const capture=async (page,name)=>{if(evidenceDir)await page.screenshot({path:join(evidenceDir,name+'.png'),fullPage:true,animations:'disabled'})}
try{
 const {db,server,manager,worker}=f
 db.prepare("INSERT INTO settings(key,value) VALUES('currency','RUB'),('locale','ru-RU') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run()
 const buyer=Number(db.prepare("INSERT INTO contacts(name,email) VALUES('Synthetic browser buyer','invoice-browser@example.test')").run().lastInsertRowid)
 const job=Number(db.prepare("INSERT INTO jobs(contact_id,job_number,title,status,stage,line_sizes,sizes) VALUES(?,'JOB-BROWSER-DI','Synthetic browser order','active','new',?,?)").run(buyer,JSON.stringify([{description:'The original job position',sizes:{M:3,L:2}}]),'{"M":3,"L":2}').lastInsertRowid)
 browser=await chromium.launch({headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false})
 async function open(who,mobile,lang,scheme='light'){
  const context=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:920},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block',colorScheme:scheme}),evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},isolation=await isolateBrowser(context,server.base,evidence),page=await context.newPage(),errors=[]
  page.on('pageerror',e=>errors.push(String(e.message||e)))
  await context.addCookies([{name:'psc_session',value:who.cookie.match(/psc_session=([^;]+)/)[1],url:server.base,httpOnly:true,sameSite:'Lax'}])
  await context.addInitScript(lang=>localStorage.setItem('eskiz-interface-language',lang),lang)
  return {page,async end(){await isolation.waitForIdle();await isolation.close();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[]);await context.close()}}
 }
 const d=await open(manager,false,'ru'),p=d.page
 await p.goto(server.base+'/#/do/invoice');await p.locator('#view').getByRole('link',{name:'Новый счёт →'}).click();await p.locator('#di-form').waitFor()
 assert.equal(await p.locator('#di-save').isDisabled(),true)
 assert.equal(await p.locator('.di-review #di-save').count(),1)
 assert.equal(await p.locator('.di-tax').evaluate(n=>!!(n.compareDocumentPosition(document.querySelector('.di-positions'))&Node.DOCUMENT_POSITION_FOLLOWING)),true)
 assert.ok(await p.locator('#di-form').evaluate(n=>n.scrollWidth<=n.clientWidth+1))
 await capture(p,'ru-light-create-empty')
 assert.match(await p.locator('#di-readiness').innerText(),/Выберите контрагента/)
 await p.locator('[data-di-go]').click()
 assert(await p.locator('#di-buyer').evaluate(n=>document.activeElement===n))
 assert.equal(await p.locator('#di-buyer').getAttribute('aria-invalid'),'true')

 await p.locator('#di-buyer').selectOption(String(buyer))
 assert.equal(await p.locator('#di-buyer').getAttribute('aria-invalid'),null)
 assert.match(await p.locator('#di-readiness').innerText(),/Позиция 1: введите наименование/)
 await p.locator('[data-di-go]').click()
 assert.equal(await p.locator('[data-desc]').first().getAttribute('aria-invalid'),'true')
 await p.locator('[data-desc]').fill('Synthetic first position');await p.locator('[data-qty]').fill('2');await p.locator('[data-price]').fill('50,25')
 await p.locator('#di-add').click();await p.locator('[data-desc]').nth(1).fill('Synthetic workshop hour');await p.locator('[data-unit]').nth(1).selectOption('hour');await p.locator('[data-qty]').nth(1).fill('1,5');await p.locator('[data-price]').nth(1).fill('20')
 await p.locator('#di-mode').selectOption('exclusive');await p.locator('#di-rate').fill('10')
 assert.match(await p.locator('#di-readiness').innerText(),/отметьте подтверждение/)
 assert.equal(await p.locator('[data-desc]').first().getAttribute('aria-invalid'),null)
 await p.locator('#di-confirm').check();assert.equal(await p.locator('#di-save').isEnabled(),true);assert.match(await p.locator('#di-readiness').innerText(),/готов к выставлению/)
 assert.ok(await p.locator('#di-total').textContent().then(x=>x.includes('143')))
 await p.locator('[data-price]').nth(1).fill('30');assert.equal(await p.locator('#di-confirm').isChecked(),false);await p.locator('#di-confirm').check()
 await p.locator('#di-save').click();await p.waitForURL(/#\/invoices\/\d+$/);await p.getByText('Synthetic first position',{exact:true}).waitFor();await p.getByText('Synthetic workshop hour',{exact:true}).waitFor()
 assert.equal(db.prepare("SELECT count(*) n FROM invoices WHERE direct_commercial IS NOT NULL").get().n,1)
 assert.equal(await p.locator('.finance-overview #pay').count(),1)
 assert.equal(await p.locator('#pay2').count(),0)
 await capture(p,'ru-light-invoice-detail')
 await p.locator('#pay').click();await p.locator('#pay-method').waitFor()
 assert.equal(await p.locator('label[for=pay-method]').count(),1)
 await p.locator('.modal-bg [data-close]').first().click()
 await p.locator('.modal-bg').waitFor({state:'detached'})
 // Independent synthetic gross invoice: exact included rate at total and labels, no double tax.
 await p.goto(server.base+'/#/invoices/new');await p.locator('#di-form').waitFor()
 await p.locator('#di-buyer').selectOption(String(buyer))
 await p.locator('[data-desc]').fill('Синтетическая позиция А');await p.locator('[data-qty]').fill('1');await p.locator('[data-price]').fill('91729,56')
 await p.locator('#di-add').click();await p.locator('[data-desc]').nth(1).fill('Синтетическая позиция Б');await p.locator('[data-qty]').nth(1).fill('2');await p.locator('[data-price]').nth(1).fill('317,29')
 await p.locator('#di-mode').selectOption('included');await p.locator('#di-rate').fill('5')
 const taxPreview=(await p.locator('#di-total').textContent()).replace(/\s/g,'')
 assert.ok(taxPreview.includes('4398,29'));assert.ok(taxPreview.includes('92364,14'));assert.ok(taxPreview.includes('87965,85'))
 assert.equal(await p.getByText('Цена с НДС',{exact:true}).count(),2);assert.equal(await p.getByText('Сумма с НДС',{exact:true}).count(),2)
 await p.locator('#di-confirm').check();await p.locator('#di-mode').selectOption('exclusive');assert.equal(await p.locator('#di-confirm').isChecked(),false);assert.equal(await p.locator('[data-price]').first().inputValue(),'91729,56')
 await p.locator('#di-mode').selectOption('included');await p.locator('#di-confirm').check();await p.locator('#di-save').click();await p.waitForURL(/#\/invoices\/\d+$/);await p.getByText('Синтетическая позиция А',{exact:true}).waitFor();await p.getByText('В том числе НДС (5%)',{exact:true}).waitFor()
 const included=db.prepare("SELECT direct_commercial,amount_due FROM invoices WHERE json_extract(direct_commercial,'$.tax_mode')='included'").get();assert.equal(included.amount_due,92364.14);assert.equal(JSON.parse(included.direct_commercial).tax,4398.29)
 await d.end()
 const m=await open(manager,true,'ru'),q=m.page
 await q.goto(server.base+`/#/invoices/new?job=${job}`);await q.locator('#di-form').waitFor()
 await capture(q,'ru-light-mobile-linked');assert.equal(await q.locator('[data-qty]').inputValue(),'5');assert.equal(await q.locator('[data-qty]').getAttribute('readonly'),'')
 assert.ok(await q.locator('#di-form').evaluate(n=>n.scrollWidth<=n.clientWidth+1))
 await q.locator('[data-desc]').fill('Invoice-friendly name');await q.locator('[data-price]').fill('100');await q.locator('#di-mode').selectOption('none');await q.locator('#di-confirm').check();await q.locator('#di-save').click();await q.waitForURL(/#\/invoices\/\d+$/);await q.getByText('Invoice-friendly name',{exact:true}).waitFor()
 const row=db.prepare('SELECT i.direct_commercial FROM invoices i JOIN jobs j ON j.invoice_id=i.id WHERE j.id=?').get(job);const snap=JSON.parse(row.direct_commercial);assert.equal(snap.total,500);assert.equal(snap.items[0].source_description,'The original job position')
 await m.end()
 const staff=await open(worker,true,'ru');await staff.page.goto(server.base+'/#/invoices/new');await staff.page.getByText('Выставлять счета могут руководители и менеджеры.').waitFor();assert.equal(await staff.page.locator('#di-form').count(),0);await staff.end()
 const owner=await open({cookie:f.owner},true,'en','dark'),o=owner.page
 await o.goto(server.base+'/#/invoices');await o.locator('.doc-list').waitFor()
 assert.equal(await o.locator('label[for=list-q]').innerText(),'Search invoices')
 await o.locator('#list-q').fill('NO SUCH INVOICE');await o.locator('[data-reset-search]').waitFor();await o.locator('[data-reset-search]').click()
 assert.equal(await o.locator('#list-q').inputValue(),'')
 assert.ok(await o.locator('.finance-list-tools').evaluate(n=>n.scrollWidth<=n.clientWidth+1))
 await capture(o,'en-dark-mobile-registry')
 await o.locator('a[href="#/invoices/new"]').first().click();await o.locator('#di-form').waitFor()
 assert.equal(await o.locator('#di-review-title').innerText(),'Review and issue')
 assert.ok(await o.locator('#di-form').evaluate(n=>n.scrollWidth<=n.clientWidth+1))
 await capture(o,'en-dark-mobile-create')
 await owner.end()
 console.log('Direct invoice browser desktop/mobile, RU/EN, light/dark, owner/manager/staff, exact order link, finance UI and no external traffic: passed')
} finally {await browser?.close();await f.close()}
