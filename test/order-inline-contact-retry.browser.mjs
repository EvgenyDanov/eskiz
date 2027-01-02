import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {isolateBrowser} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE).href)
const f=await makeStatsFixture(),browser=await chromium.launch({executablePath:process.env.PSC_CHROMIUM_PATH,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']})
const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},contexts=[]
const make=async(cookie,lang)=>{const context=await browser.newContext({locale:lang==='ru'?'ru-RU':'en-GB',serviceWorkers:'block'}),guard=await isolateBrowser(context,f.server.base,evidence);contexts.push({context,guard});await context.addCookies([{name:'psc_session',value:cookie.match(/psc_session=([^;]+)/)[1],url:f.server.base,httpOnly:true,sameSite:'Lax'}]);await context.addInitScript(lang=>localStorage.setItem('eskiz-interface-language',lang),lang);return context.newPage()}
const req=async(method,path,body,cookie=f.owner)=>{const r=await fetch(f.server.base+'/api'+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie},...(body===undefined?{}:{body:JSON.stringify(body)})});let b;try{b=await r.json()}catch{}return {status:r.status,b,headers:r.headers}}
const login=async(email,password)=>{const r=await req('POST','/auth/login',{email,password},'');assert.equal(r.status,200);return r.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]}
try{
 const firstManagerCookie=await login('stats-manager@example.test',f.secrets[1])
 assert.equal((await req('POST','/contacts',{name:'Legacy keyed denied',request_id:'fixture-legacy-keyed-denied'},f.manager.cookie)).status,403)
 const [a,b]=await Promise.all([make(firstManagerCookie,'ru'),make(f.owner,'en')])
 const init=async(p,title)=>{await p.goto(f.server.base+'/#/board?new=1');await p.locator('#order-create').waitFor();await p.locator('[name=title]').fill(title);await p.locator('[name=shipping_address]').fill('Synthetic address');const row=p.locator('[data-oc-line]').first();await row.locator('[data-oc-field=description]').fill('Synthetic item');await row.locator('[data-size-name]').fill('M');await row.locator('[data-size-count]').fill('5')}
 await Promise.all([init(a,'Заказ A'),init(b,'Order B')])
 const email='contact-retry@example.test',emailB='contact-concurrent@example.test'
 const addContact=async(p,email)=>{await p.locator('#job-new-customer summary').click();await p.locator('#job-customer-name').fill('Synthetic customer');await p.locator('#job-customer-email').fill(email)}
 await Promise.all([addContact(a,email),addContact(b,emailB)])
 let requests=[]
 await a.route('**/api/contacts',async route=>{
  if(route.request().method()!=='POST')return route.continue()
  requests.push(route.request().postDataJSON())
  const response=await route.fetch()
  if(requests.length===1){assert.equal(response.status(),200);return route.fulfill({status:502,contentType:'application/json',body:JSON.stringify({error:'Synthetic acknowledgement loss'})})}
  return route.fulfill({response})
 })
 await Promise.all([a.locator('#add-contact').click(),b.locator('#add-contact').click()])
 await a.locator('#job-customer-message').getByText(/Создание клиента не подтверждено/).waitFor()
 await b.waitForFunction(()=>!!document.querySelector('#job-customer').value&&!document.querySelector('#job-new-customer').open)
 const actual=()=>f.db.prepare('SELECT id,name,email FROM contacts WHERE email=? ORDER BY id').all(email)
 assert.equal(actual().length,1);const firstId=actual()[0].id,bId=Number(await b.locator('#job-customer').inputValue())
 assert.notEqual(bId,firstId);assert.equal(f.db.prepare('SELECT count(*) n FROM contacts WHERE email=?').get(emailB).n,1)
 assert(await a.locator('#job-customer-email').isDisabled());assert(await a.locator('#save').isDisabled())
 assert.equal(await a.locator('[name=title]').inputValue(),'Заказ A');assert.equal(await a.locator('[name=shipping_address]').inputValue(),'Synthetic address')
 await b.locator('#job-customer-search').fill(email);await b.locator('#oc-contact-count').getByText(/No matching customers/).waitFor()
 await b.locator('#oc-contact-refresh').click();await b.locator('#oc-contact-refresh-status').getByText('Customer list refreshed.',{exact:true}).waitFor()
 assert.equal(await b.locator('#job-customer option').filter({hasText:'Synthetic customer'}).count(),2)
 assert.equal(await b.locator('#job-customer').inputValue(),String(bId));assert.equal(await b.locator('[name=title]').inputValue(),'Order B');assert.equal(await b.locator('[name=shipping_address]').inputValue(),'Synthetic address')
 const managerCookie=await login('stats-manager@example.test',f.secrets[1])
 await a.context().addCookies([{name:'psc_session',value:managerCookie.split('=')[1],url:f.server.base,httpOnly:true,sameSite:'Lax'}])
 await a.locator('#add-contact').click();await a.waitForFunction(()=>!!document.querySelector('#job-customer').value&&!document.querySelector('#job-new-customer').open)
 assert.deepEqual(requests[0],requests[1]);assert.equal(actual().length,1);assert.equal(await a.locator('#job-customer').inputValue(),String(firstId))
 assert.equal(await a.locator('[name=title]').inputValue(),'Заказ A');assert.equal(await a.locator('[data-size-count]').inputValue(),'5');assert(await a.locator('#save').isEnabled())
 const receipt=f.db.prepare("SELECT * FROM order_inline_contact_receipts WHERE contact_id=?").get(firstId)
 assert.deepEqual(Object.keys(receipt).sort(),['contact_id','contact_uid','created_at','key_sha256','principal','request_sha256'])
 assert.equal(receipt.principal,'member:'+f.manager.id);assert(!JSON.stringify(receipt).includes(email));assert(!JSON.stringify(receipt).includes(requests[0].request_id))
 assert.throws(()=>f.db.prepare('UPDATE order_inline_contact_receipts SET contact_id=? WHERE contact_id=?').run(987,firstId),/immutable/)
 assert.throws(()=>f.db.prepare('DELETE FROM order_inline_contact_receipts WHERE contact_id=?').run(firstId),/immutable/)
 const changed=await req('POST','/contacts',{...requests[0],name:'Changed payload'},managerCookie);assert.equal(changed.status,409);assert.equal(actual().length,1)
 const differentActor=await req('POST','/contacts',{...requests[0]},f.owner);assert.equal(differentActor.status,200);assert.notEqual(differentActor.b.id,firstId);assert.equal(actual().length,2)
 const del=await req('DELETE','/contacts/'+firstId,undefined);assert.equal(del.status,200)
 f.db.prepare('INSERT INTO contacts(id,name,email) VALUES(?,?,?)').run(firstId,'Unrelated reused ID','other@example.test')
 const gone=await req('POST','/contacts',requests[0],managerCookie);assert.equal(gone.status,409);assert.equal(gone.b.code,'contact_replay_missing')
 assert.equal((await req('POST','/contacts',requests[0],f.foreign.cookie)).status,403)
 const foreignCookie=await login('stats-other-owner@example.test',f.secrets[1]),other=await req('POST','/contacts',requests[0],foreignCookie);assert.equal(other.status,200);assert.equal(actual().length,1)
 const faulty={request_id:'fixture-contact-atomic-rollback',name:'Fixture atomic contact'},activities=f.db.prepare('SELECT count(*) n FROM activities').get().n
 f.db.exec("CREATE TRIGGER fixture_abort_order_contact_receipt BEFORE INSERT ON order_inline_contact_receipts BEGIN SELECT RAISE(ABORT,'synthetic receipt rollback'); END;")
 const failed=await req('POST','/contacts',faulty);assert.equal(failed.status,500)
 assert.equal(f.db.prepare('SELECT count(*) n FROM contacts WHERE name=?').get(faulty.name).n,0);assert.equal(f.db.prepare('SELECT count(*) n FROM activities').get().n,activities)
 f.db.exec('DROP TRIGGER fixture_abort_order_contact_receipt')
 assert.equal((await req('POST','/contacts',faulty)).status,200)
 await f.restart();assert.equal((await req('POST','/contacts',faulty)).status,200)
 assert.equal(f.db.prepare('SELECT count(*) n FROM contacts WHERE name=?').get(faulty.name).n,1)
 assert.equal((await req('POST','/contacts',requests[0],managerCookie)).b.code,'contact_replay_missing')
 assert.deepEqual(evidence.blockedRequests,[])
 console.log('PASS concurrent RU/EN managers, 502-after-commit exact contact retry across personal re-login, locked request, selected identity, refreshed other manager list, draft preserved, actor/tenant/identity, atomic rollback, restart')
}finally{for(const {guard,context} of contexts){await guard.close();await context.close()}await browser.close();await f.close()}
