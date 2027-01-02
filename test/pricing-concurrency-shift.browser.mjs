/** Synthetic concurrent owner, sales manager and production employee in one tenant. */
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {isolateBrowser,redact} from './browser/isolation.mjs'
import {chooseTheme} from './browser/choose-theme.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE).href)
const f=await makeStatsFixture();let browser
const out=process.env.PSC_SHIFT_PRICING_SHOTS
if(out)mkdirSync(out,{recursive:true})
const shot=async(p,name)=>{if(out)await p.screenshot({path:join(out,name+'.png'),animations:'disabled'})}
const note=(s)=>console.log(new Date().toISOString(),s)
try{
 const {db,server,owner,manager,worker}=f
 db.prepare("INSERT INTO settings(key,value) VALUES('currency','RUB'),('locale','ru-RU') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run()
 const buyer=Number(db.prepare("INSERT INTO contacts(name,email) VALUES('Синтетический покупатель','pricing-shift@example.test')").run().lastInsertRowid)
 const job=Number(db.prepare("INSERT INTO jobs(contact_id,job_number,title,status,stage,line_sizes,sizes) VALUES(?,'SHIFT-PRICE-OLD','Синтетический заказ с фиксированными позициями','active','new',?,?)").run(buyer,JSON.stringify([{description:'Историческая позиция',sizes:{M:3,L:2}}]),'{"M":3,"L":2}').lastInsertRowid)
 const release=await f.release(f.variant.id,7),cut=release.e.tasks.find(t=>t.operation_id==='cut'),taskPath='/production-demands/'+release.d.uid+'/execution/tasks/'+cut.task_id
 await f.expect(201,taskPath,{action:'assign',assigned_id:worker.id,revision:0,request_id:randomUUID()},manager.cookie)
 const historic=Object.fromEntries(['invoices','jobs','estimates','payments'].map(t=>[t,db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()]))
 const oldPrices=await f.expect(200,'/pricebook')
 const oldMatrix=await f.expect(200,'/pricebook/matrix?service=Screen+Print&colors=8')
 browser=await chromium.launch({headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false})
 const traces=[]
 async function open(who,mobile,theme){
  const c=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:920},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'}),evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},isolation=await isolateBrowser(c,server.base,evidence),errors=[]
  await c.addCookies([{name:'psc_session',value:who.cookie.match(/psc_session=([^;]+)/)[1],url:server.base,httpOnly:true,sameSite:'Lax'}])
  await c.addInitScript(()=>localStorage.setItem('eskiz-interface-language','ru'))
  function wire(p){
   p.on('pageerror',e=>errors.push(String(e.message||e)))
   p.on('response',r=>{if(r.request().method()==='POST'&&/\/api\/(pricing\/profiles|production-demands|invoices)/.test(r.url())) traces.push({method:r.request().method(),path:new URL(r.url()).pathname.replace(/\b[a-f0-9-]{36}\b/g,'<id>'),status:r.status()})})
   return p
  }
  const p=wire(await c.newPage())
  await p.goto(server.base+'/#/');await p.locator('#theme-toggle').waitFor();await chooseTheme(p,theme);note('Theme '+theme+' ready '+(mobile?'mobile':'desktop'))
  return {p,c,newPage:async()=>wire(await c.newPage()),async end(){await isolation.waitForIdle();await isolation.close();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[]);await c.close()}}
 }
 const [tech,sales,floor]=await Promise.all([open({cookie:owner},true,'storm'),open(manager,false,'glass'),open(worker,true,'storm')])
 const a=tech.p,b=sales.p,w=floor.p,field=(p,path)=>p.locator('[data-pr-path="'+path+'"]'),act=(p,name)=>p.locator('[data-pr-action="'+name+'"]').first()
 const width=async(p)=>assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'document overflow')
 const snapshot=async(p)=>({prices:await p.locator('[data-price]').evaluateAll(es=>es.map(e=>e.value)),descriptions:await p.locator('[data-desc]').evaluateAll(es=>es.map(e=>e.value)),basis:await p.locator('#di-basis').inputValue(),buyer:await p.locator('#di-buyer').inputValue(),tax:await p.locator('#di-mode').inputValue()})
 const calc=async(p,expected)=>{const response=p.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/quote'));await p.locator('#pr-calculate').click();const res=await response;assert.equal(res.status(),200,await res.text());const result=await res.json();assert.equal(result.total_minor,expected);await p.locator('.pr-result:not(.pr-unconfigured)').first().waitFor();return result}
 let managerReady;const noProfileReady=new Promise(r=>managerReady=r)
 const workerStart=async()=>{await w.goto(server.base+'/#/production-execution/mine');await w.locator('.ex-queue-task[href*="'+release.d.uid+'"]').click();await w.locator('[data-ex-action=start][data-task="'+cut.task_id+'"]').click();await w.locator('[data-ex-finish="'+cut.task_id+'"] input').waitFor();await width(w);await shot(w,'worker-start-storm')}
 const draftStart=async()=>{await b.goto(server.base+'/#/invoices');await b.locator('a[href="#/invoices/new"]').first().click();await b.locator('#di-form').waitFor();await b.locator('#di-buyer').selectOption(String(buyer));await b.locator('[data-desc]').fill('Футболка, ручная цена');await b.locator('[data-price]').fill('150,25');await b.locator('[data-qty]').fill('12');await b.locator('#di-basis').fill('Тестовый черновик, не отправлять');await b.locator('#di-mode').selectOption('none');await width(b);await shot(b,'sales-draft-glass');await b.locator('#di-pricing-reference summary').click();await b.locator('[data-pr-refresh]').waitFor();assert.equal(await b.locator('#pr-embedded-profile').isDisabled(),true);managerReady()}
 const pricingStart=async()=>{await a.goto(server.base+'/#/catalog');const link=a.locator('#section-links a[href="#/pricing/profiles"]');if(!await link.isVisible())await a.locator('#section-links .section-more summary').click();await link.click();await a.locator('.pr-method-card').first().waitFor();await shot(a,'pricing-entry-storm-mobile');await width(a);await a.locator('[data-pr-action=new-technique][data-pr-target=dtf]').click();await a.locator('#pr-editor').waitFor();assert.equal(await a.locator('.pr-guidebar,#pr-new').count(),0);await field(a,'name').fill('Тест ДТФ — станок А');assert.equal(await field(a,'limits.max_width_mm').inputValue(),'');assert.equal(await field(a,'setup_minor').inputValue(),'');await field(a,'limits.max_width_mm').fill('400');await field(a,'limits.max_height_mm').fill('500');await field(a,'setup_minor').fill('2,50');await act(a,'add-format').click();await field(a,'formats.0.name').fill('Тестовый формат');await field(a,'formats.0.width_mm').fill('200');await field(a,'formats.0.height_mm').fill('300');await act(a,'bulk-tariff').click();await a.locator('#pr-bulk-input').fill('1\t49\t10,25\n50\t*\t8,00');await a.locator('#pr-bulk-add').click();await a.locator('.pr-matrix-rate').first().waitFor();await shot(a,'method-matrix-storm-mobile');await width(a);await noProfileReady;await a.locator('#pr-save').click();await a.locator('#pr-save-status').filter({hasText:'Редакция 1 сохранена'}).waitFor()}

 await Promise.all([pricingStart(),draftStart(),workerStart()]);note('Three concurrent browser sessions: pricing saved v1, manual invoice still open, worker running')
 const profile=(await f.expect(200,'/pricing/profiles')).profiles.find(p=>p.name==='Тест ДТФ — станок А');assert(profile)
 const initialDraft=await snapshot(b)
 await b.locator('[data-pr-refresh]').click();await b.locator('#pr-embedded-profile').selectOption(profile.id);assert.deepEqual(await snapshot(b),initialDraft);await field(b,'quantity').fill('12');await field(b,'placements.0.width_mm').fill('100');await field(b,'placements.0.height_mm').fill('100');const v1=await calc(b,12550);assert.equal(v1.revision,1)
 // Second manager's stale rules tab; it does not replace the independently open invoice draft.
 const c=await sales.newPage()
 await c.goto(server.base+'/#/pricing/profiles');await c.locator('.pr-profile-card [data-pr-action=edit]').click();await field(c,'tariffs.0.unit_minor').fill('99,99');await width(c)
 await act(a,'back').click();await a.locator('.pr-profile-card [data-pr-action=edit]').click();await field(a,'tariffs.0.unit_minor').fill('11,25')
 await w.locator('[data-ex-finish="'+cut.task_id+'"] input').fill('3')
 await Promise.all([a.locator('#pr-save').click(),w.locator('[data-ex-finish="'+cut.task_id+'"] button').click()])
 await a.locator('#pr-save-status').filter({hasText:'Редакция 2 сохранена'}).waitFor()
 await w.locator('[data-ex-action=start][data-task="'+cut.task_id+'"]').waitFor()
 // The old exact result is still in manager draft, now stale against version 2.
 const reject=b.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/quote'))
 await b.locator('[data-draft-apply]').click();assert.equal((await reject).status(),409)
 await b.locator('[data-draft-transfer-status]').filter({hasText:'Не удалось подтвердить'}).waitFor()
 assert.deepEqual(await snapshot(b),initialDraft);assert.equal(await b.locator('[data-draft-apply]').isDisabled(),true)
 await shot(b,'stale-invoice-protection-glass');note('Old exact quote rejected; all manual invoice fields intact')
 const conflict=c.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/api/pricing/profiles'))
 await c.locator('#pr-save').click();assert.equal((await conflict).status(),409)
 await c.locator('.pr-error').filter({hasText:'профиль изменился'}).waitFor()
 assert.equal(await field(c,'tariffs.0.unit_minor').inputValue(),'99,99');await shot(c,'stale-profile-conflict-glass')
 assert.equal((await f.expect(200,'/pricing/profiles')).profiles.find(p=>p.id===profile.id).config.tariffs[0].unit_minor,1125)
 note('Concurrent profile editor safely rejected; unsaved rate still visible')
 const refresh=b.locator('[data-pr-refresh]')
 await b.route('**/api/pricing/profiles',route=>route.request().method()==='GET'?route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Synthetic temporarily unavailable'})}):route.fallback())
 await refresh.click();await b.locator('.pr-refresh-message').filter({hasText:'Не удалось загрузить'}).waitFor()
 assert.deepEqual(await snapshot(b),initialDraft);assert.equal(await b.locator('[data-draft-apply]').isDisabled(),true)
 await b.unroute('**/api/pricing/profiles')
 await refresh.click();await b.locator('#pr-embedded-profile').waitFor()
 assert.equal(await b.locator('#pr-embedded-profile').inputValue(),profile.id);assert.match(await b.locator('#pr-embedded-profile option:checked').innerText(),/2/)
 assert.equal(await field(b,'quantity').inputValue(),'12');assert.equal(await field(b,'placements.0.width_mm').inputValue(),'100')
 assert.deepEqual(await snapshot(b),initialDraft);assert.equal(await b.locator('[data-draft-apply]').isDisabled(),true);assert.equal(await b.locator('.pr-result').count(),0)
 const v2=await calc(b,13750);assert.equal(v2.revision,2)
 await b.locator('[data-draft-apply]').click();await b.waitForFunction(()=>document.querySelectorAll('.di-line').length===3)
 const updated=await snapshot(b);assert.deepEqual(updated.prices,['150,25','11.25','2.50']);assert.equal(updated.basis,initialDraft.basis);assert.equal(updated.buyer,initialDraft.buyer)
 assert.equal(await b.locator('#di-confirm').isChecked(),false);assert(await b.locator('[data-draft-apply]').isDisabled())
 await shot(b,'refreshed-reviewed-invoice-glass')
 // Only here, after explicit review, create the synthetic invoice. No mail or external send.
 await b.locator('#di-confirm').check();await b.locator('#di-save').click();await b.waitForURL(/#\/invoices\/\d+$/);await b.getByText('Футболка, ручная цена',{exact:true}).waitFor()
 const invoice=db.prepare('SELECT direct_commercial,amount_due FROM invoices WHERE id=?').get(Number(b.url().split('/').at(-1)))
 assert.equal(invoice.amount_due,1940.5);assert.equal(JSON.parse(invoice.direct_commercial).items.length,3)
 note('Current revision recalculated and added only on explicit action; invoice saved locally after review')
 // Continue the independent production session; prices do not affect reported quantity.
 await w.locator('[data-ex-action=start][data-task="'+cut.task_id+'"]').click();await w.locator('[data-ex-finish="'+cut.task_id+'"] input').fill('4');await w.locator('[data-ex-finish="'+cut.task_id+'"] button').click()
 const e=await f.expect(200,'/production-demands/'+release.d.uid+'/execution');const completed=e.tasks.find(t=>t.task_id===cut.task_id);assert.equal(completed.readiness.status,'complete');assert.equal(completed.completed_minor,7)
 // Fixed order documents expose price calculator as reference only; manual full unit cost stays.
 await c.close()
 await b.goto(server.base+'/#/invoices/new?job='+job);await b.locator('#di-form').waitFor();await b.locator('[data-price]').fill('300')
 await b.locator('#di-pricing-reference summary').click();await b.locator('#pr-embedded-profile').selectOption(profile.id);await field(b,'quantity').fill('5');await field(b,'placements.0.width_mm').fill('100');await field(b,'placements.0.height_mm').fill('100');await calc(b,5875)
 assert.equal(await b.locator('[data-draft-apply]').count(),0);assert.equal(await b.locator('[data-price]').inputValue(),'300')
 await act(a,'back').click();await a.locator('.pr-profile-card [data-pr-action=archive]').click();await a.locator('#yes').click();await a.locator('.pr-archived').waitFor()
 await b.locator('[data-pr-refresh]').click();await b.locator('.pr-refresh-message').filter({hasText:'больше недоступен'}).waitFor()
 assert.equal(await b.locator('[data-price]').inputValue(),'300');assert.equal(await b.locator('#pr-embedded-profile').isDisabled(),true);assert.equal(await b.locator('.pr-result').count(),0)
 
 // Original historical commercial records are byte-for-byte unchanged, excluding newly issued standalone invoice.
 for(const table of Object.keys(historic)){const current=db.prepare('SELECT * FROM '+table+' ORDER BY rowid').all();assert.deepEqual(current.slice(0,historic[table].length),historic[table],table+' historical rows changed')}
 assert.deepEqual(await f.expect(200,'/pricebook'),oldPrices);assert.deepEqual(await f.expect(200,'/pricebook/matrix?service=Screen+Print&colors=8'),oldMatrix)
 await Promise.all([tech.end(),sales.end(),floor.end()]);note('PASS actual overlapping owner/manager/worker, preserved histories, exact reported 7 pieces, no external traffic');console.log(JSON.stringify(traces))
}catch(e){console.error(redact(e.stack||e,f.secrets));process.exitCode=1}
finally{await browser?.close();await f.close()}
