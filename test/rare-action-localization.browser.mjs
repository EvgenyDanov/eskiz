/* Action-dependent states absent from initial page screenshots: planning results and validation,
   data import file classification/receipt, and mockup search's empty state. All records synthetic. */
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {isolateBrowser,redact} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE).href)
const f=await makeStatsFixture();let browser
try{
 f.db.prepare("INSERT INTO settings(key,value) VALUES('currency','RUB') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run()
 f.db.prepare("INSERT INTO settings(key,value) VALUES('locale','ru-RU') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run()
 browser=await chromium.launch({executablePath:process.env.PSC_CHROMIUM_PATH,headless:true,chromiumSandbox:false})
 const results=[]
 for(const language of ['ru','en']){
  const context=await browser.newContext({viewport:{width:1440,height:900},locale:language==='ru'?'ru-RU':'en-GB',serviceWorkers:'block'}),evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},iso=await isolateBrowser(context,f.server.base,evidence),p=await context.newPage(),errors=[]
  p.on('pageerror',e=>errors.push(redact(e.message,f.secrets)))
  await context.addCookies([{name:'psc_session',value:f.owner.match(/psc_session=([^;]+)/)[1],url:f.server.base,httpOnly:true,sameSite:'Lax'}])
  await context.addInitScript(lang=>localStorage.setItem('eskiz-interface-language',lang),language)
  const ru=language==='ru',contains=async (locator,rus,eng)=>assert.match(await locator.innerText(),ru?rus:eng)
  const route=async(path,wait)=>{await p.goto(f.server.base+'/#'+path);await p.locator(wait).first().waitFor();await iso.waitForIdle({quietMs:300,timeoutMs:10000});assert.equal(await p.locator('html').getAttribute('lang'),language)}
  try{
   await route('/profit-planner','#profit-example');await p.locator('#profit-example').click();await contains(p.locator('#profit-quote-results'),/Расчётное время производства/,/Modeled production:/)
   const quoteMetrics=await p.locator('#profit-quote-results .val').allInnerTexts()
   await p.locator('#profit-quantity').fill('0');await contains(p.locator('#profit-quote-results [role=alert]'),/Готовые изделия.*целое положительное число/,/Finished pieces.*whole positive number/);assert(await p.locator('#profit-export').isDisabled())
   for(const [key,value] of Object.entries({fixed_cost_month:'10000',variable_cost_pct:'50',target_profit_month:'5000',forecast_revenue:'1000',productive_hours_month:'100'}))await p.locator('#profit-month-'+key).fill(value)
   await contains(p.locator('#profit-month-results'),/Маржа после переменных расходов/,/Contribution margin/)
   const monthMetrics=await p.locator('#profit-month-results .val').allInnerTexts();await p.locator('#profit-month-variable_cost_pct').fill('100');await contains(p.locator('#profit-month-results [role=alert]'),/Переменные расходы.*меньше 100/,/Variable costs.*less than 100/)
   // Only the disposable fixture is changed: two CSV imports (one classified as irrelevant,
   // one actual synthetic contact) verify the real post-import message in both languages.
   await route('/move-in','#mi-in');const email='locale-fixture-'+language+'@example.test'
   await p.locator('#mi-in').setInputFiles([{name:'payments-fixture.csv',mimeType:'text/csv',buffer:Buffer.from('Deposit ID,Amount\n1,20\n')},{name:'contacts-fixture.csv',mimeType:'text/csv',buffer:Buffer.from('Name,Email,Phone,Company,City,State\nLocale Fixture,'+email+',555-0101,Locale Co,Sampleton,NY\n')}])
   await p.locator('#mi-files .mi-file').nth(1).waitFor();await p.locator('#mi-go-row').waitFor({state:'visible'})
   await contains(p.locator('#mi-files .mi-file').first(),/выгрузка платежей/,/payments export/)
   await contains(p.locator('#mi-files .mi-file').first().locator('[data-as=orders]'),/Распознать как заказы/,/Read it as orders/)
   await p.locator('#mi-go').click();await p.locator('#mi-done').waitFor();await contains(p.locator('#mi-files .mi-file').nth(1),/Клиентов добавлено: 1/,/Customers added: 1/)
   assert.equal(f.db.prepare('SELECT count(*) AS n FROM contacts WHERE email=?').get(email).n,1)
   // User-entered query is preserved verbatim as text, not markup.
   await route('/do/mockup','#mk-q');const search='<&>不明 impossible mockup query';await p.locator('#mk-q').fill(search);await contains(p.locator('#mk-list'),/Открытых заказов по запросу/,/No open order matches/);assert((await p.locator('#mk-list').innerText()).includes(search));assert.equal(await p.locator('#mk-list img').count(),0)
   results.push({quoteMetrics,monthMetrics});assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
  }finally{await iso.close();await context.close()}
 }
 assert.deepEqual(results[0],results[1]);console.log('Action-dependent localization: planning and invalid input, CSV classification + actual synthetic import, mockup empty search. RU/EN values identical.')
}finally{await browser?.close();await f.close()}
