/** Manager's suggested next action follows recorded evidence, not stage/payment guesses. */
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,readdirSync,rmSync,mkdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {spawnSync} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {readDemoEmail} from './helpers/demo-credentials.mjs'
import {isolateBrowser,redact} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools/node_modules/playwright/index.mjs')).href)
const temp=mkdtempSync(join(tmpdir(),'eskiz-next-browser-')),dest=join(temp,'instance'),server=await createHttpTestServer(),secrets=[]
let browser,db
const shots=process.env.PSC_NEXT_SCREENSHOTS;if(shots)mkdirSync(shots,{recursive:true})
const shot=async(p,name)=>{if(shots){await p.evaluate(()=>window.scrollTo(0,0));await p.screenshot({path:join(shots,name+'.png'),fullPage:false,animations:'disabled'})}}
try{
 const prepared=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:resolve(new URL('..',import.meta.url).pathname),encoding:'utf8',timeout:120000})
 assert.equal(prepared.status,0)
 const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8')),password=readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)[1].trim()
 secrets.push(env.PSC_SECRET,password);env.PSC_TICK_MS='3600000'
 db=new DatabaseSync(join(dest,'data/tenants',readdirSync(join(dest,'data/tenants'))[0],'eskiz.db'));db.exec('PRAGMA busy_timeout=5000')
 await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
 const request=async(path,{cookie,method='GET',body}={})=>fetch(server.base+'/api/'+path,{method,headers:{...(cookie?{Cookie:cookie}:{}),...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})})
 const signin=async(email,password)=>{const r=await request('auth/login',{method:'POST',body:{email,password}});assert.equal(r.status,200);const token=r.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0];secrets.push(token);return token}
 const owner=await signin(readDemoEmail(dest),password)
 const members=[]
 for(const role of ['manager','staff']){
  const email=role+'-next@example.test',password='Synthetic-next-password-89';secrets.push(password)
  const r=await request('members',{cookie:owner,method:'POST',body:{role,name:role==='manager'?'Менеджер тест':'Сотрудник тест',email,password}});assert.equal(r.status,200);members.push({role,id:(await r.json()).id,cookie:await signin(email,password)})
 }
 const manager=members[0],staff=members[1]
 const call=async(path,body,status=body===undefined?200:201,method=body===undefined?'GET':'POST',cookie=manager.cookie)=>{const r=await request(path,{method,cookie,body});assert.equal(r.status,status,path+' '+await r.clone().text());return r.json()}
 await call('settings',{currency:'RUB',locale:'ru-RU',timezone:'Europe/Moscow',confirm_currency_change:true},200,'PUT',owner)
 const contact=await call('contacts',{name:'Клиент проверки'},200)
 const blank=await call('jobs',{contact_id:contact.id,title:'Пустой тестовый заказ'},200)
 const estimate=await call('estimates',{contact_id:contact.id,items:[{description:'Тестовая футболка',sizes:{M:5},unit_price:20}]},200)
 await call('estimates/'+estimate.id+'/approve',{},200)
 const converted=await call('estimates/'+estimate.id+'/convert',{},200)
 const job=converted.job_id,invoice=converted.invoice_id
 const item=(await call('inventory/items',{article:'NEXT-ITEM',name:'Футболка проверка',kind:'product',unit:'piece',precision:0,supply_mode:'mixed'})).item
 const v=(await call('inventory/items/'+item.id+'/variants',{sku:'NEXT-M',parameters:{Размер:'M'}})).variant
 const warehouse=(await call('inventory/warehouses',{code:'NEXT-WH',name:'Склад проверки'})).warehouse
 await call('inventory/documents',{kind:'opening',request_id:randomUUID(),reason:'Синтетический остаток',lines:[{warehouse_id:warehouse.id,variant_id:v.id,quantity_minor:9,revision:0}]})
 const bin=(await call('storage/locations',{kind:'bin',warehouse_id:warehouse.id,parent_uid:null,code:'01',name:'Ячейка проверки'})).location
 await call('storage/commands',{request_id:randomUUID(),kind:'place',variant_id:v.id,quantity_minor:9,to_uid:bin.uid,to_revision:0})
 await call('production/route-rules',{expected_revision:0,request_id:randomUUID(),reason:'Проверка',operations:[{id:'sew',title:'Проверка пошива',department_id:'sewing',quantity:'line',requires:[]}]})
 browser=await chromium.launch(process.env.PSC_CHROMIUM_PATH?{headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false}:{channel:'chrome',headless:true,chromiumSandbox:true})
 async function context(token,mobile,language){
  const c=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:960},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'}),evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},isolation=await isolateBrowser(c,server.base,evidence),p=await c.newPage(),errors=[]
  p.on('pageerror',e=>errors.push(String(e.message||e)))
  await c.addCookies([{name:'psc_session',value:token.slice('psc_session='.length),url:server.base,httpOnly:true,sameSite:'Lax'}])
  await c.addInitScript(lang=>localStorage.setItem('eskiz-interface-language',lang),language)
  return {p,async end(){await isolation.waitForIdle();await isolation.close();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])}}
 }
 const m=await context(manager.cookie,false,'ru'),page=m.p,next=page.locator('[data-ow-next]'),url=server.base+'/#/work-order/job/'+job,history=()=>call('order-workspace/job/'+job+'/spec-revisions')
 const check=async(label,hint)=>{try{await next.getByRole('link',{name:label,exact:false}).waitFor({timeout:10000})}catch(e){throw Error(label+' not found; current card: '+await next.innerText(),{cause:e})};if(hint)await next.getByRole('status').filter({hasText:hint}).waitFor();assert.equal(await next.locator('.ow-next a').count(),1)}
 const go=async(label,hint)=>{if(page.url()===url)await page.locator('#ow-refresh').click();else await page.goto(url);await check(label,hint)}
 const click=()=>next.locator('.ow-next a').click()
 const effects=()=>JSON.stringify(['invoices','payments','estimates','inventory_documents','inventory_positions','spec_revision_events','production_demands','picking_tasks','production_execution_plans','order_tracking_links'].map(name=>db.prepare('SELECT * FROM '+name+' ORDER BY rowid').all()))
 const untouched=async(label,hint)=>{const before=effects();await go(label,hint);assert.equal(effects(),before)}
 await page.goto(server.base+'/#/work-order/job/'+blank.id);await next.getByRole('link',{name:'Заполнить изделия',exact:false}).click();await page.locator('#ow-edit-lines').waitFor()
 await page.goto(url+'?tab=items');await page.locator('#ow-edit-lines').click()
 const row=page.locator('[data-jle-row]').first()
 await row.locator('[data-action=lookup]').click();await row.locator('[data-picker] input').fill('NEXT-M');await row.locator('[data-action=search]').click();await row.locator('[data-pick]').filter({hasText:'NEXT-M'}).click()
 await row.locator('[data-jle-field=description]').fill('Футболка точная')
 await row.locator('[data-size-name]').fill('M');await row.locator('[data-size-count]').fill('5')
 await page.locator('#jle-save').click();await page.locator('.modal-bg').waitFor({state:'detached'})
 await untouched('Открыть версии ТЗ','Нет сохранённой версии')
 await click();await page.locator('.ow-sr-capture button').click();await page.locator('[data-spec-submit]').waitFor()
 await page.locator('#ow-tab-overview').click();await check('Открыть версии ТЗ','Последняя версия — черновик')
 await click();await page.locator('[data-spec-submit]').click();await page.locator('.ow-sr-decision').waitFor()
 await page.locator('#ow-tab-overview').click();await check('Открыть версии ТЗ','Передача ТЗ отмечена')
 await click()
 const panel=page.locator('#ow-panel-revisions');await panel.locator('[name=client_name]').fill('Клиент проверки')
 const yesterday=await page.evaluate(()=>{const d=new Date(Date.now()-86400000);return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16)})
 await panel.locator('[name=client_at]').fill(yesterday);await panel.locator('[name=source]').selectOption('email');await panel.locator('[name=evidence]').fill('Синтетическое согласование')
 await panel.getByRole('button',{name:'Зафиксировать согласование'}).click();await page.locator('.ow-smd').waitFor()
 const approved=(await history()).latest_id
 await untouched('Проверить потребности','есть позиции для точной проверки')
 await shot(page,'next-approved-desktop');await click()
 await page.locator('.ow-smd [data-smd-check]').click()
 await page.locator('.ow-smd-review summary').click()
 const cf=page.locator('[data-smd-form]');await cf.locator('[name=source]').selectOption('from_stock');await cf.locator('[name=reason]').fill('Проверен склад');await cf.locator('[name=verified]').check()
 await cf.getByRole('button',{name:'Создать потребность',exact:true}).click()
 await page.locator('.ow-smd').getByText('Потребность создана.',{exact:false}).waitFor()
 const demand=(await call('production-demands/job/'+job)).rows[0];assert.equal(demand.spec_material_source_open,true)
 // Unpaid invoice is visible evidence, not a blocking policy while material and work are pending.
 await untouched('Зарезервировать и назначить сборку','не записано задач сборки')
 assert.match(await next.innerText(),/Счетов с записанным остатком: 1/)
 await click()
 const form=page.locator('#pk-create form');await form.locator('[name=warehouse]').selectOption(String(warehouse.id));await form.locator('[name=assigned]').selectOption(String(staff.id))
 await form.locator('[data-pk-qty="0"]').fill('5');await form.locator('[name=reason]').fill('Синтетический резерв')
 await form.locator('[type=submit]').click();await page.waitForURL(/#\/warehouse-picks\/[a-f0-9-]{36}$/)
 const pickUrl=page.url()
 await untouched('Проверить сборку','собрано 0 шт.')
 assert.match(await next.locator('.ow-next a').getAttribute('href'),/#\/warehouse-picks\/[a-f0-9-]{36}/)
 const w=await context(staff.cookie,true,'ru'),phone=w.p
 await phone.goto(pickUrl);await phone.locator('[data-pk-action=pick]').click()
 const cmd=phone.locator('#pk-command');await cmd.locator('[name=reason]').fill('Собрано полностью')
 await phone.locator('button[form=pk-command]').click();await phone.locator('.pk-status').getByText('Закрыта').waitFor()
 const picked=(await call('picking/tasks?demand_uid='+demand.uid)).rows[0];assert.equal(picked.picked_minor,5);assert.equal(picked.status,'closed')
 await untouched('Проверить маршрут производства','запущенный маршрут не найден')
 await click()
 await page.locator('#ex-position').selectOption('0')
 await page.locator('#ex-preview button[type=submit]').click();await page.locator('#ex-release').waitFor()
 await page.locator('#ex-release-note').fill('Проверено менеджером');await page.locator('#ex-verify').check();await page.locator('#ex-release button').click();await page.locator('.modal-bg #yes').click()
 const assign=page.locator('[data-ex-assign]');await assign.locator('select').selectOption(String(staff.id));await assign.locator('button').click()
 await page.waitForFunction(()=>![...document.querySelectorAll('[data-ex-assign] select')].some(s=>s.disabled))
 await untouched('Проверить маршрут производства','остаётся работа')
 await shot(page,'next-work-desktop')
 await phone.goto(server.base+'/#/production-execution/'+demand.uid)
 await phone.locator('[data-ex-action=start]').click();await phone.locator('[data-ex-finish] input').fill('5');await phone.locator('[data-ex-finish] button').click()
 await phone.locator('.ex-badge').getByText('Выполнено').waitFor()
 await untouched('Проверить счета','не правило запуска производства')
 await click();await page.locator('#ow-panel-finance').getByText(/INV-/).first().waitFor()
 const inv=db.prepare('SELECT amount_due,amount_paid FROM invoices WHERE id=?').get(invoice)
 await call('invoices/'+invoice+'/payments',{amount:inv.amount_due-inv.amount_paid,method:'other',note:'Синтетическая запись оплаты'},200)
 await untouched('Проверить ссылку для клиента','Действующая ссылка отслеживания не записана')
 await page.setViewportSize({width:390,height:844});assert(await next.evaluate(n=>n.scrollWidth<=n.clientWidth+1))
 await click();await page.locator('[data-order-tracking]').waitFor();await page.locator('[data-order-tracking]').getByRole('button',{name:'Создать ссылку',exact:true}).waitFor()
 await page.waitForFunction(()=>document.activeElement?.hasAttribute('data-order-tracking'))
 assert.equal(db.prepare('SELECT count(*) n FROM order_tracking_links WHERE job_id=?').get(job).n,0)
 await page.locator('[data-order-tracking]').getByRole('button',{name:'Создать ссылку',exact:true}).click();await page.locator('[data-tracking-confirm]').click()
 await page.locator('#ow-tracking-url').waitFor()
 await next.getByText('Ссылка клиента активна',{exact:true}).waitFor()
 assert.equal(await next.locator('#ow-tracking-url').count(),0)
 const shared=await call('jobs/'+job+'/order-tracking');assert.equal(shared.state,'active')
 const en=await context(manager.cookie,true,'en');await en.p.goto(url)
 await en.p.locator('[data-ow-next]').getByText('Customer status link active',{exact:true}).waitFor()
 assert.match(await en.p.locator('[data-ow-next]').innerText(),/checked routes have no remaining operation quantities/)
 await shot(en.p,'next-english-mobile')
 await en.end()
 // Actual source edit: no stage-based ready claim, and the original approval remains immutable.
 const editor=await call('jobs/'+job+'/line-editor'),r=editor.rows[0]
 await call('jobs/'+job,{line_sizes_base:editor.base,line_sizes:[{source_index:r.source_index,description:r.description,garment:r.garment,sizes:{M:6}}]},200,'PUT')
 await untouched('Открыть версии ТЗ','больше не соответствует текущему заказу')
 assert.equal((await history()).latest_id,approved)
 await phone.goto(url);await phone.locator('.ow-next a').waitFor()
 assert.equal(await phone.locator('.ow-next a').getAttribute('href'),'#/production/jobs/'+job)
 assert.equal(await phone.locator('.ow-next-facts').count(),0)
 assert.equal(await request('order-workspace/job/'+job+'/spec-revisions/'+approved+'/material-demands',{cookie:staff.cookie}).then(r=>r.status),403)
 await m.end();await w.end()
 console.log('Manager: blank order→exact SKU→draft/submission/manual approval→material→reserve/pick→route/tasks→recorded invoice balance→explicit status link→stale approval; RU/EN and staff private boundaries with read-only checks.')
}catch(e){console.error(redact(e.stack||e,secrets));process.exitCode=1}
finally{await browser?.close();db?.close();await server.close();rmSync(temp,{recursive:true,force:true})}
