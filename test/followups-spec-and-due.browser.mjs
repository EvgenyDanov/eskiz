import assert from 'node:assert/strict'
import {mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {isolateBrowser} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE).href)
const f=await makeStatsFixture({ESKIZ_CUSTOM_ACCESS_PILOT:'1'}),browser=await chromium.launch({executablePath:process.env.PSC_CHROMIUM_PATH,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']})
const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},contexts=[]
const make=async(cookie,lang,width,theme='dark')=>{const context=await browser.newContext({locale:lang==='ru'?'ru-RU':'en-GB',serviceWorkers:'block',viewport:{width,height:900},isMobile:width<500,hasTouch:width<500}),guard=await isolateBrowser(context,f.server.base,evidence);contexts.push({context,guard});await context.addCookies([{name:'psc_session',value:cookie.match(/psc_session=([^;]+)/)[1],url:f.server.base,httpOnly:true,sameSite:'Lax'}]);await context.addInitScript(({lang,theme})=>{localStorage.setItem('eskiz-interface-language',lang);localStorage.setItem('psc-theme',theme)},{lang,theme});return context.newPage()}
const req=async(method,path,body,cookie=f.owner)=>{const r=await fetch(f.server.base+'/api'+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie},...(body===undefined?{}:{body:JSON.stringify(body)})});let b;try{b=await r.json()}catch{}return {status:r.status,b,headers:r.headers}}
const login=async(email,password)=>{const r=await req('POST','/auth/login',{email,password},'');assert.equal(r.status,200);return r.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]}
try{
 f.db.prepare("INSERT INTO settings(key,value) VALUES('currency','RUB'),('locale','ru-RU') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run()
 f.db.exec("UPDATE invoices SET status='void'; UPDATE estimates SET status='draft'; UPDATE jobs SET status='complete',stage='complete'")
 const buyer=await f.expect(200,'/contacts',{name:'Синтетический клиент согласования',email:'private-synthetic@example.test'})
 const order=async title=>await f.expect(201,'/jobs/create/structured',{request_id:randomUUID(),contact_id:buyer.id,title,line_sizes:[{description:'Synthetic',sizes:{M:5}}]},f.manager.cookie)
 const specOnly=await order('ТЗ без макета'),dual=await order('ТЗ и макет вместе'),changed=await order('ТЗ изменено после передачи'),draft=await order('Новый черновик ТЗ'),approved=await order('ТЗ согласовано'),rejected=await order('ТЗ отклонено'),closed=await order('ТЗ закрытого заказа'),artOnly=await order('Только макет')
 const art=j=>f.db.prepare("INSERT INTO art_versions(job_id,version,status,filename,original_name,mime,size,sent_at) VALUES(?,2,'sent','synthetic-missing.png','private-file.png','image/png',100,datetime('now','-2 days'))").run(j.id)
 art(dual);art(artOnly)
 const scope=j=>'/order-workspace/job/'+j.id+'/spec-revisions'
 const capture=async j=>{const p=await f.expect(200,scope(j),undefined,f.manager.cookie);return (await f.expect(200,scope(j),{base_id:p.latest_id,source_hash:p.source_hash,request_id:randomUUID(),note:'PRIVATE_SPEC_NOTE'},f.manager.cookie)).revision}
 const event=async(j,rev,action)=>await f.expect(200,scope(j)+'/'+rev.id+'/events',{action,expected_status:action==='submit'?'draft':'submitted',hash:rev.hash,request_id:randomUUID(),...(action==='submit'?{}:{source:'email',client_name:'PRIVATE_CLIENT',client_at:new Date().toISOString(),evidence:'PRIVATE_APPROVAL_EVIDENCE'})},f.manager.cookie)
 const submit=async j=>{const r=await capture(j);await event(j,r,'submit');return r}
 const p=await make(f.manager.cookie,'ru',1440,'storm')
 await p.goto(f.server.base+'/#/work-order/job/'+specOnly.id);await p.getByRole('tab',{name:'Версии ТЗ',exact:true}).click()
 const panel=p.locator('#ow-panel-revisions');await panel.locator('[name=note]').fill('Тестовое ТЗ без макета')
 await panel.getByRole('button',{name:'Сохранить текущий заказ как версию ТЗ'}).click();await panel.getByRole('button',{name:'Отметить как переданное'}).click();await panel.getByText('Зафиксировать решение клиента').waitFor()
 await submit(dual);await submit(changed);f.db.prepare('UPDATE jobs SET title=? WHERE id=?').run('ТЗ изменено после передачи (текущий заказ)',changed.id)
 await submit(draft);await capture(draft)
 await event(approved,await submit(approved),'approve');await event(rejected,await submit(rejected),'reject')
 await submit(closed);f.db.prepare("UPDATE jobs SET status='complete',stage='complete' WHERE id=?").run(closed.id)
 const delta=n=>new Date(Date.parse(f.today+'T00:00:00Z')+n*86400000).toISOString().slice(0,10)
 const issue=async(n)=>await f.expect(201,'/invoices',{request_id:randomUUID(),contact_id:buyer.id,currency:'RUB',tax_mode:'none',tax_rate:0,verified:true,due_date:delta(n),basis:'PRIVATE_BASIS',items:[{description:'PRIVATE_LINE',qty:5,unit:'piece',unit_price:200}]},f.manager.cookie)
 const overdue=await issue(-1),dueToday=await issue(0),dueSoon=await issue(7),tooLate=await issue(8),paid=await issue(0),voided=await issue(0),needsReview=await issue(1)
 await f.expect(200,'/invoices/'+paid.id+'/payments',{amount:1000,method:'cash'},f.manager.cookie)
 await f.expect(200,'/invoices/'+voided.id+'/void',{reason:'Synthetic'},f.manager.cookie)
 f.db.prepare("UPDATE invoices SET payment_review='Synthetic private review' WHERE id=?").run(needsReview.id)
 const legacy=Number(f.db.prepare("INSERT INTO invoices(invoice_number,contact_id,status,amount_due,due_date) VALUES('INV-555555',?,'unpaid',125,?)").run(buyer.id,delta(2)).lastInsertRowid)
 const d=await f.expect(200,'/followups',undefined,f.owner)
 assert.deepEqual(d.spec_waiting.map(r=>r.job_id).sort((a,b)=>a-b),[specOnly.id,dual.id].sort((a,b)=>a-b));assert.deepEqual(d.spec_review.map(r=>[r.job_id,r.reason]),[[changed.id,'changed']])
 assert.deepEqual(d.proofs.map(r=>r.job_id).sort((a,b)=>a-b),[dual.id,artOnly.id].sort((a,b)=>a-b))
 assert.deepEqual(d.overdue.map(i=>i.id),[overdue.id]);assert.deepEqual(d.due_soon.map(i=>i.id),[dueToday.id,needsReview.id,legacy,dueSoon.id])
 assert.equal(d.due_soon[0].due_today,true);assert.equal(d.due_soon[1].review_required,1);assert.equal(d.due_soon[2].currency,null)
 for(const x of [...d.spec_waiting,...d.spec_review,...d.due_soon]){assert(!JSON.stringify(x).includes('PRIVATE_'));assert(!JSON.stringify(x).includes('private-file'));assert(!JSON.stringify(x).includes('private-synthetic'))}
 const staffData=await f.expect(200,'/followups',undefined,f.worker.cookie);assert.equal(staffData.spec_waiting,undefined);assert.equal(staffData.due_soon,undefined)
 const foreignData=await f.expect(200,'/followups',undefined,f.foreign.cookie);assert(!JSON.stringify(foreignData.spec_waiting).includes('ТЗ без макета'));assert(!foreignData.spec_waiting.some(x=>x.job_id===specOnly.id))
 const readerRole=(await f.expect(201,'/custom-access/roles',{name:'Followups finance probe',grants:[{id:'finance.invoices.read',scope:'all'}]})).role,pass='Synthetic-Followup-Fixture!'
 await f.expect(201,'/custom-access/accounts',{name:'Followups finance probe',email:'followups-reader@example.test',password:pass,role_id:readerRole.id,department_codes:[]})
 const reader=await login('followups-reader@example.test',pass);assert.equal((await req('GET','/followups',undefined,reader)).status,403)
 const en=await make(f.owner,'en',390,'air');await Promise.all([p.goto(f.server.base+'/#/followups'),en.goto(f.server.base+'/#/followups')])
 for(const [page,lang] of [[p,'ru'],[en,'en']]){
  await page.locator('#fu-body').waitFor();assert.equal(await page.locator('#fu-quotes').evaluate(n=>n.open),false)
  const rows=page.locator('.fu-approval');assert.equal(await rows.count(),4)
  const duplicate=page.locator('[data-fu-job="'+dual.id+'"]')
  assert.equal(await duplicate.count(),1);assert.equal(await duplicate.locator('[data-fu-spec=waiting]').count(),1);assert.equal(await duplicate.locator('[data-fu-proof]').count(),1)
  assert.equal(await page.locator('[data-fu-job="'+changed.id+'"] [data-fu-spec=review]').count(),1)
  for(const j of [draft,approved,rejected,closed])assert.equal(await page.locator('[data-fu-job="'+j.id+'"]').count(),0)
  assert.equal(await page.locator('.fu-upcoming [data-fu-due-invoice]').count(),4);assert.equal(await page.locator('.fu-upcoming button[data-nudge-inv]').count(),0)
  assert.equal(await page.locator('[data-fu-due-invoice="'+dueToday.id+'"] .fu-record').getByText(lang==='ru'?'Срок оплаты сегодня':'Due today').count(),1)
  assert.match(await page.locator('[data-fu-due-invoice="'+legacy+'"]').innerText(),lang==='ru'?/Исходная валюта не сохранена/:/Original currency not saved/)
  assert.match(await page.locator('[data-fu-due-invoice="'+needsReview.id+'"]').innerText(),lang==='ru'?/Требуется сверка оплаты/:/Payment review required/)
  assert.equal(await page.locator('.fu-overdue-list').getByText(overdue.invoice_number).count(),1)
  assert.equal(await page.locator('.fu-overdue-list').getByText(dueToday.invoice_number).count(),0)
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2))
  assert.equal(await page.locator('html').getAttribute('data-theme'),lang==='ru'?'storm':'air')
  const overflows=await page.locator('.fu-approval,.fu-upcoming .fu-item,.fu-approval-detail').evaluateAll(nodes=>nodes.filter(x=>x.scrollWidth>x.clientWidth+3).map(x=>x.className));assert.deepEqual(overflows,[])
  if(process.env.PSC_FOLLOWUPS_SCREENSHOTS){mkdirSync(process.env.PSC_FOLLOWUPS_SCREENSHOTS,{recursive:true});await page.screenshot({path:join(process.env.PSC_FOLLOWUPS_SCREENSHOTS,lang+'-spec-due.png'),fullPage:true,animations:'disabled'})}
 }
 const staff=await make(f.worker.cookie,'ru',390);await staff.goto(f.server.base+'/#/followups');await staff.locator('#fu-body').waitFor()
 assert.equal(await staff.locator('[data-fu-spec]').count(),0);assert.equal(await staff.locator('.fu-upcoming').count(),0)
 await p.locator('[data-fu-job="'+specOnly.id+'"] a[href="#/work-order/job/'+specOnly.id+'?tab=revisions"]').click()
 const rp=p.locator('#ow-panel-revisions');await rp.getByText('Зафиксировать решение клиента').waitFor()
 await rp.locator('[name=client_name]').fill('Синтетический клиент');await rp.locator('[name=client_at]').fill(await p.evaluate(()=>{let d=new Date(Date.now()-86400000);return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16)}));await rp.locator('[name=source]').selectOption('email');await rp.locator('[name=evidence]').fill('Синтетическое согласование');await rp.getByRole('button',{name:'Зафиксировать согласование'}).click()
 await rp.getByText('Согласование зафиксировано именно',{exact:false}).waitFor();await en.reload();await en.locator('#fu-body').waitFor();assert.equal(await en.locator('[data-fu-job="'+specOnly.id+'"]').count(),0)
 assert.deepEqual(evidence.blockedRequests,[]);console.log('PASS actual spec submitted→reminder→approved→removed, latest current metadata, stale review, deduped artwork, due today through +7 days, no collection action, legacy unknown currency, roles/tenant, RU/EN mobile')
}finally{for(const {guard,context} of contexts){await guard.close();await context.close()}await browser.close();await f.close()}
