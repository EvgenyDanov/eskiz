import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {attachProcessorReceipt} from './helpers/release-payment-fixture.mjs'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {isolateBrowser} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE).href)
const f=await makeStatsFixture({ESKIZ_CUSTOM_ACCESS_PILOT:'1'}),browser=await chromium.launch({executablePath:process.env.PSC_CHROMIUM_PATH,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']})
const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},contexts=[]
const req=async(method,path,body,cookie=f.owner)=>{const r=await fetch(f.server.base+'/api'+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie},...(body===undefined?{}:{body:JSON.stringify(body)})});let b;try{b=await r.json()}catch{}return {status:r.status,b,headers:r.headers}}
const login=async(email,password)=>{const r=await req('POST','/auth/login',{email,password},'');assert.equal(r.status,200);return r.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]}
const open=async(cookie,lang)=>{const context=await browser.newContext({locale:lang==='ru'?'ru-RU':'en-GB',serviceWorkers:'block'}),guard=await isolateBrowser(context,f.server.base,evidence);contexts.push({context,guard});await context.addCookies([{name:'psc_session',value:cookie.split('=')[1],url:f.server.base,httpOnly:true,sameSite:'Lax'}]);await context.addInitScript(lang=>localStorage.setItem('eskiz-interface-language',lang),lang);return context.newPage()}
try {
 f.db.prepare("INSERT INTO settings(key,value) VALUES('currency','RUB'),('locale','ru-RU') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run()
 const manager=await login('stats-manager@example.test',f.secrets[1]),staff=await login('stats-worker@example.test',f.secrets[1])
 const role=(await f.expect(201,'/custom-access/roles',{name:'Finance test read',grants:[{id:'finance.invoices.read',scope:'all'}]})).role,email='manual-test-finance@example.test',password='Synthetic-Fixture-Read-2027!'
 await f.expect(201,'/custom-access/accounts',{name:'Finance test',email,password,role_id:role.id,department_codes:[]})
 const reader=await login(email,password)
 const customer=await f.expect(200,'/contacts',{name:'Synthetic manual denominations'})
 const issue=async()=>await f.expect(201,'/invoices',{request_id:randomUUID(),contact_id:customer.id,currency:'RUB',tax_mode:'none',tax_rate:0,verified:true,due_date:f.today,basis:'Synthetic',items:[{description:'Synthetic',qty:5,unit:'piece',unit_price:200}]},manager)
 const invoice=await issue(),legacy=await issue(),mixed=await issue(),other=await issue(),matchedMixed=await issue()
 const exact=(i,amount,extra={})=>({amount,method:'cash',note:'fixture receipt',currency_confirmation:{confirmed:true,invoice_id:i.id,invoice_number:i.invoice_number,currency:'RUB',amount_minor:Math.round(amount*100),...extra}})
 const post=async(i,body,who=manager)=>await req('POST','/invoices/'+i.id+'/payments',body,who)
 for(const wrong of [{currency:'USD'},{invoice_id:other.id},{invoice_number:other.invoice_number},{amount_minor:12345},{confirmed:false},{extra:'forbidden'}])assert.equal((await post(invoice,exact(invoice,100,wrong))).status,409)
 assert.equal((await post(invoice,exact(invoice,100.001))).status,409)
 assert.equal((await post(invoice,exact(invoice,100),staff)).status,403)
 assert.equal((await post(invoice,exact(invoice,100),reader)).status,403)
 assert.equal(f.db.prepare('SELECT count(*) n FROM payments WHERE invoice_id=?').get(invoice.id).n,0)
 const p=await open(manager,'ru');await p.goto(f.server.base+'/#/invoices/'+invoice.id)
 await p.locator('#pay').click();await p.locator('#pay-currency-confirm').waitFor()
 assert(await p.locator('#go').isDisabled());assert(!(await p.locator('#pay-currency-confirm').isChecked()))
 await p.locator('#pay-amount').fill('123.45');await p.locator('#pay-method').selectOption('cash');await p.locator('#pay-note').fill('Synthetic source receipt 42')
 await p.locator('#pay-currency-confirm').check();assert(await p.locator('#go').isEnabled())
 await p.locator('#pay-amount').fill('500.001');assert(await p.locator('#go').isDisabled());assert(await p.locator('#pay-currency-confirm').isDisabled());assert(!(await p.locator('#pay-currency-confirm').isChecked()))
 await p.locator('#pay-amount').fill('123.45');await p.locator('#pay-currency-confirm').check()
 const summary=await p.locator('#pay-currency-preview').innerText();assert.match(summary,/123,45\s*₽.*RUB/);assert(summary.includes(invoice.invoice_number))
 await p.locator('#go').click();await p.locator('.modal-bg').waitFor({state:'detached'})
 const e=f.db.prepare('SELECT * FROM manual_payment_denominations WHERE invoice_id=?').get(invoice.id)
 assert.equal(e.invoice_number,invoice.invoice_number);assert.equal(e.currency,'RUB');assert.equal(e.amount_minor,12345);assert.equal(e.declared_by,f.manager.id)
 assert.throws(()=>f.db.prepare('UPDATE manual_payment_denominations SET currency=? WHERE payment_id=?').run('USD',e.payment_id),/cannot be changed/)
 const detail=async(i)=>(await req('GET','/custom-workspace/finance/invoices/'+i.id+'?number='+i.invoice_number,undefined,reader)).b
 const d=await detail(invoice);assert.equal(d.invoice.ledger_basis,'declared_manual');assert.equal(d.invoice.paid_minor,12345);assert.equal(d.invoice.outstanding_minor,87655);assert.equal(d.payments[0].kind,'manual_payment');assert(!JSON.stringify(d).includes('Synthetic source receipt'))
 const duplicate={...exact(invoice,123.45),note:'Synthetic source receipt 42'}
 assert.equal((await post(invoice,duplicate)).status,409)
 assert.equal(f.db.prepare('SELECT count(*) n FROM manual_payment_denominations WHERE invoice_id=?').get(invoice.id).n,1)
 await post(legacy,{amount:100,method:'cash',note:'old untagged'})
 await post(mixed,{amount:100,method:'cash',note:'old untagged'});await post(mixed,exact(mixed,200))
 assert.equal((await detail(legacy)).invoice.ledger_state,'manual_currency_unknown')
 assert.equal((await detail(mixed)).invoice.ledger_state,'manual_currency_unknown')
 assert.equal((await post(matchedMixed,exact(matchedMixed,100))).status,200)
 attachProcessorReceipt(f,{invoiceId:matchedMixed.id,estimate:null},{currency:'RUB',amount:200,refund:50})
 const md=await detail(matchedMixed);assert.equal(md.invoice.ledger_basis,'mixed_manual_processor');assert.equal(md.invoice.paid_minor,25000);assert.deepEqual(md.payments.map(x=>x.kind),['manual_payment','processor_payment','processor_reversal_adjustment'])
 f.db.prepare('UPDATE payments SET amount=101 WHERE invoice_id=? AND stripe_session IS NULL').run(matchedMixed.id);assert.equal((await detail(matchedMixed)).invoice.ledger_state,'ledger_incomplete')
 const readerPage=await open(reader,'ru');await readerPage.goto(f.server.base+'/custom-workspace');await readerPage.locator('#custom-desk .desk-nav').waitFor()
 await readerPage.locator('[data-finance-open="'+invoice.id+'"]').click();await readerPage.locator('[data-finance-back]').waitFor()
 assert.equal(await readerPage.locator('[data-finance-field="paid_minor"] strong').innerText(),'123,45 RUB')
 assert.equal(await readerPage.locator('[data-finance-field="outstanding_minor"] strong').innerText(),'876,55 RUB')
 assert.match(await readerPage.locator('[data-finance-ledger]').innerText(),/не подтверждение банка/)
 assert.equal(await readerPage.locator('[data-finance-payment=manual_payment]').count(),1)
 f.db.prepare("UPDATE settings SET value='USD' WHERE key='currency'").run()
 assert.equal((await detail(invoice)).invoice.currency,'RUB');assert.equal((await detail(invoice)).invoice.paid_minor,12345)
 assert.equal((await post(other,exact(other,100))).status,409)
 const p2=await open(manager,'ru');await p2.goto(f.server.base+'/#/invoices/'+other.id);await p2.locator('#pay').click()
 assert(await p2.locator('#go').isDisabled());assert.match(await p2.locator('.modal-bg [role=alert]').first().innerText(),/не совпадает/)
 const del=await req('DELETE','/payments/'+e.payment_id,undefined,manager);assert.equal(del.status,200)
 assert.equal(f.db.prepare('SELECT count(*) n FROM manual_payment_denominations WHERE payment_id=?').get(e.payment_id).n,0);assert.equal((await detail(invoice)).invoice.paid_minor,0)
 assert.deepEqual(evidence.blockedRequests,[])
 console.log('PASS explicit RU manager declaration, exact receipt amount/identity/currency, unchecked and changed input, no legacy inference, unauthorized API rejected, immutable declaration, duplicate, finance UI and amount, no external traffic')
}finally{for(const {guard,context} of contexts){await guard.close();await context.close()}await browser.close();await f.close()}
