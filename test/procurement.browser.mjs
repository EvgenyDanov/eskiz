/** Synthetic real-browser exact procurement through ordinary order/demand/warehouse entry points. */
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,readdirSync,rmSync,mkdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {spawnSync} from 'node:child_process'
import {DatabaseSync} from 'node:sqlite'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {readDemoEmail} from './helpers/demo-credentials.mjs'
import {isolateBrowser,redact} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools','node_modules','playwright','index.mjs')).href)
const tmp=mkdtempSync(join(tmpdir(),'eskiz-procurement-browser-')),dest=join(tmp,'demo'),server=await createHttpTestServer()
let browser,db,control;const guards=[],secrets=[]
const shots=process.env.PSC_PROCUREMENT_SCREENSHOTS
if(shots)mkdirSync(shots,{recursive:true})
const shot=async(p,name)=>{if(shots)await p.screenshot({path:join(shots,name+'.png'),fullPage:true,animations:'disabled'})}
try{
 const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:resolve(new URL('..',import.meta.url).pathname),encoding:'utf8',timeout:120000});assert.equal(built.status,0,built.stderr)
 const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8')),password=readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)[1].trim();env.PSC_TICK_MS='3600000';secrets.push(password,env.PSC_SECRET)
 control=new DatabaseSync(join(dest,'data/control.db'));control.exec('PRAGMA busy_timeout=5000')
 db=new DatabaseSync(join(dest,'data/tenants',readdirSync(join(dest,'data/tenants'))[0],'eskiz.db'))
 const job=Number(db.prepare("INSERT INTO jobs(job_number,title,status,stage) VALUES('J-PROC-BROWSER','Заказ закупки тест','active','new')").run().lastInsertRowid)
 const member=control.prepare('SELECT * FROM members LIMIT 1').get()
 const token=(role)=>{const id=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(member.tenant_id,'Synthetic '+role,role+'-proc-browser@example.test',member.password_hash,role,'active').lastInsertRowid);const key='proc-browser-'+role;secrets.push(key);control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(key,member.tenant_id,id,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19));return key}
 const manager=token('manager'),staff=token('staff')
 const supplier=Number(db.prepare('INSERT INTO contacts(name,company,created_at,updated_at) VALUES(?,?,?,?)').run('Поставщик проверки закупки','Синтетическая фирма','2026-01-01','2026-01-01').lastInsertRowid)
 await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
 const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password})});assert.equal(login.status,200)
 const owner=login.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0].slice('psc_session='.length);secrets.push(owner)
 const write=async(path,payload)=>{const r=await fetch(server.base+'/api/'+path,{method:'POST',headers:{'Content-Type':'application/json',Cookie:'psc_session='+owner},body:JSON.stringify(payload)});assert.equal(r.status,201);return r.json()}
 const item=(await write('inventory/items',{article:'UI-PROC-01',name:'Тестовая ткань',kind:'raw_material',supply_mode:'purchased',unit:'kg',precision:3})).item
 const variant=(await write('inventory/items/'+item.id+'/variants',{sku:'PROC-UI-BLUE',parameters:{Цвет:'Синий'}})).variant
 const warehouse=(await write('inventory/warehouses',{code:'PROC-UI-WH',name:'Склад проверки'})).warehouse
 await write('inventory/documents',{kind:'opening',request_id:'fixture-proc-ui-opening',reason:'Fixture baseline',lines:[{warehouse_id:warehouse.id,variant_id:variant.id,quantity_minor:1000,revision:0}]})
 const bin=(await write('storage/locations',{kind:'bin',name:'Ячейка проверки',code:'PROC-BIN',parent_uid:null,warehouse_id:warehouse.id})).location
 const demand=(await write('production-demands/job/'+job,{request_id:'fixture-proc-ui-demand',variant_id:variant.id,quantity_minor:3000,source:'purchased',purpose:'Synthetic purchase demand'})).demand
 await write('production-demands/stock',{request_id:'fixture-proc-ui-stock',variant_id:variant.id,quantity_minor:500,source:'purchased',purpose:'Synthetic stock replenishment'})
 browser=await chromium.launch(process.env.PSC_CHROMIUM_PATH?{headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false}:{channel:'chrome',headless:true,chromiumSandbox:true})
 async function context(token,mobile,lang='ru'){
  const c=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block',colorScheme:mobile?'dark':'light'})
  const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]};const guard=await isolateBrowser(c,server.base,evidence);guards.push(guard)
  const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(String(e.message||e)))
  await c.addCookies([{name:'psc_session',value:token,url:server.base,httpOnly:true,sameSite:'Lax'}])
  await p.addInitScript(lang=>localStorage.setItem('eskiz-interface-language',lang),lang)
  return {p,c,async end(){await guard.waitForIdle();await guard.close();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[]);await c.close()}}
 }
 const button=(p,action)=>p.locator('[data-procurement-action='+action+']').first()
 const f=p=>p.locator('#pc-form')
 const save=p=>p.locator('button[form=pc-form]').click()
 const create=async(p,qty,structured=false)=>{await button(p,'create').click();if(structured){await f(p).locator('input[name=supplier_query]').fill('Поставщик проверки закупки');await p.locator('#pc-supplier-find').click();await f(p).locator('[data-supplier-id="'+supplier+'"]').click();await f(p).locator('input[name=supplier_confirmed]').check()}else{await f(p).locator('select[name=supplier_mode]').selectOption('manual');await f(p).locator('input[name=supplier]').fill('Поставщик тест')}await f(p).locator('select[name=warehouse] option[value="'+warehouse.id+'"]').waitFor({state:'attached'});await f(p).locator('select[name=warehouse]').selectOption(String(warehouse.id));await f(p).locator('input[name=quantity]').fill(qty);await save(p);await button(p,'confirm').waitFor()}
 const command=async(p,action,reference,qty)=>{await button(p,action).click();await f(p).locator('input[name=reference]').fill(reference);if(qty)await f(p).locator('input[name=quantity]').fill(qty);await f(p).locator('input[name=confirmed]').check();await save(p)}
 const pc=await context(manager,false),p=pc.p,detail=server.base+'/#/procurement/demand/'+demand.uid
 await p.goto(server.base+'/#/work-order/job/'+job);await p.locator('#ow-tab-production').click();await p.locator('a[href="#/production-demands/job/'+job+'"]').click();await p.locator('a[href="#/procurement/demand/'+demand.uid+'"]').click();await p.locator('.pc-list').waitFor();await p.waitForURL(detail)
 assert.equal(await p.locator('#section-links a[href="#/procurement"][aria-current=page]').count(),1)
 await create(p,'2,5',true)
 await p.locator('.pc-supplier-snapshot a[href="#/contacts/'+supplier+'"]').waitFor();assert.equal(db.prepare('SELECT contact_id FROM procurement_counterparties').get().contact_id,supplier)
 assert.equal(db.prepare('SELECT count(*) n FROM inventory_documents').get().n,1)
 await button(p,'confirm').click();await f(p).locator('input[name=reference]').fill('Внешнее подтверждение');assert(await p.locator('button[form=pc-form]').isDisabled(),'External confirmation is not a default')
 assert.equal(await f(p).isVisible(),true);assert.equal(db.prepare("SELECT count(*) n FROM procurement_events WHERE kind='confirmed'").get().n,0)
 await f(p).locator('input[name=confirmed]').check();await save(p);await button(p,'receive').waitFor()
 await command(p,'receive','Накладная 01','1,0');await p.locator('.pc-badge[data-status=partial]').waitFor()
 assert.equal(db.prepare('SELECT quantity_minor FROM inventory_positions WHERE variant_id=? AND warehouse_id=?').get(variant.id,warehouse.id).quantity_minor,2000)
 await p.locator('#rp-bin option[value="'+bin.uid+'"]').waitFor({state:'attached'})
 assert((await p.locator('.rp').innerText()).includes('Поставка частичная'))
 await p.locator('#rp-bin').selectOption(bin.uid);await p.locator('#rp-quantity').fill('0,5');await p.locator('#rp-preview').click();await p.locator('#rp-confirm').waitFor()
 assert(await p.locator('#rp-apply').isDisabled());assert.equal(db.prepare('SELECT count(*) n FROM receipt_placements').get().n,0)
 await p.locator('#rp-confirm').check();await p.locator('#rp-apply').click();await p.locator('#rp-review [role=status]').waitFor()
 assert.equal(db.prepare('SELECT count(*) n FROM receipt_placements').get().n,1)
 await p.locator('.modal-f [data-close]').click()
 await p.locator('.pc-history summary').click();await p.locator('.pc-event').getByText(/INV-000002/).waitFor();await shot(p,'procurement-desktop-partial')
 await button(p,'receipt-placement').click();await p.locator('#rp-line-stats .rp-stats').waitFor();assert.match(await p.locator('#rp-line-stats').innerText(),/0[.,]5/);await p.locator('.modal-f [data-close]').click()
 // Record exact partial receipt document evidence without changing stock.
 await button(p,'evidence').click()
 const ef=x=>x.locator('#pc-evidence-form')
 await ef(p).locator('[name=document_reference]').fill('Накладная № 01, эта поставка')
 await ef(p).locator('[name=document_date]').fill(new Date().toISOString().slice(0,10))
 await ef(p).locator('[name=currency]').selectOption('RUB')
 await ef(p).locator('[name=amount]').fill('1234,56')
 await ef(p).locator('[name=reason]').fill('Сверен документ этой приёмки')
 await ef(p).locator('[name=verified]').check()
 await p.locator('button[form=pc-evidence-form]').click();await ef(p).waitFor({state:'detached'})
 await p.locator('.pc-history summary').click()
 await p.getByText(/Заявленная сумма по документу поставщика: 1234[.,]56 RUB/).waitFor()
 const stored=db.prepare('SELECT * FROM procurement_receipt_evidence').get();assert.equal(stored.amount_minor,123456);assert.equal(db.prepare('SELECT contact_id FROM procurement_counterparties').get().contact_id,supplier);await p.locator('.pc-supplier-snapshot a[href="#/contacts/'+supplier+'"]').waitFor()
 assert.equal(db.prepare('SELECT quantity_minor FROM inventory_positions WHERE variant_id=? AND warehouse_id=?').get(variant.id,warehouse.id).quantity_minor,2000)
 await button(p,'evidence').click();await ef(p).locator('[name=currency]').selectOption('JPY');await ef(p).locator('[name=amount]').fill('550');await ef(p).locator('[name=reason]').fill('Исправлена валюта по документу')
 await ef(p).locator('[name=verified]').check();await p.locator('button[form=pc-evidence-form]').click();await ef(p).waitFor({state:'detached'})
 await p.locator('.pc-history summary').click();await p.getByText('Заявленная сумма по документу поставщика: 550 JPY').waitFor()
 assert.equal(db.prepare('SELECT count(*) n FROM procurement_receipt_evidence').get().n,2)
 await command(p,'cancel','Отмена неполученного остатка');await p.locator('.pc-badge[data-status=cancelled]').waitFor()
 assert.equal(db.prepare("SELECT count(*) n FROM inventory_documents WHERE kind='receipt'").get().n,1)
 await p.locator('a[href="#/procurement"]').first().click();await p.locator('#pc-search').waitFor();await p.locator('#pc-search input').fill('PROC-UI-BLUE');await p.locator('#pc-search button').click();await p.locator('.pc-demand').first().waitFor();assert.equal(await p.locator('.pc-demand').count(),2);await shot(p,'procurement-queue-desktop')
 await pc.end()
 const phone=await context(manager,true,'en'),m=phone.p;await m.goto(detail);await m.locator('.pc-page h1').getByText('Demand-based purchasing',{exact:true}).waitFor();await create(m,'2.0');await command(m,'confirm','Supplier confirmation mobile');await button(m,'receive').waitFor();await button(m,'receive').click();await f(m).locator('input[name=reference]').fill('Delivery note mobile');await f(m).locator('input[name=quantity]').fill('2.0');await f(m).locator('input[name=confirmed]').check()
 assert(await m.locator('.modal').evaluate(el=>el.scrollWidth<=el.clientWidth+2),'Procurement receipt modal overflows on mobile');await shot(m,'procurement-mobile-receipt');await save(m);await m.locator('.pc-badge[data-status=received]').waitFor()
 await m.locator('#rp-bin option[value="'+bin.uid+'"]').waitFor({state:'attached'})
 assert((await m.locator('.rp').innerText()).includes('The receipt is already recorded'))
 assert(await m.locator('.modal').evaluate(el=>el.scrollWidth<=el.clientWidth+2),'Placement modal overflows on mobile')
 await m.locator('.modal-f [data-close]').click()
 assert(await m.locator('.pc-page').evaluate(el=>el.scrollWidth<=el.clientWidth+2),'Procurement page overflows on mobile')
 assert.equal(db.prepare('SELECT quantity_minor FROM inventory_positions WHERE variant_id=? AND warehouse_id=?').get(variant.id,warehouse.id).quantity_minor,4000)
 await m.locator('.pc-card').filter({has:m.locator('.pc-badge[data-status=received]')}).locator('.pc-history summary').click()
 const mobileReceipt=m.locator('.pc-card').filter({has:m.locator('.pc-badge[data-status=received]')}).locator('[data-procurement-action=evidence]')
 await mobileReceipt.click()
 await ef(m).locator('[name=document_reference]').fill('Delivery note mobile')
 await ef(m).locator('[name=document_date]').fill(new Date().toISOString().slice(0,10))
 await ef(m).locator('[name=currency]').selectOption('CHF');await ef(m).locator('[name=amount]').fill('101.25')
 await ef(m).locator('[name=reason]').fill('Verified exact delivery')
 await ef(m).locator('[name=verified]').check()
 assert(await m.locator('.modal').evaluate(el=>el.scrollWidth<=el.clientWidth+2),'Evidence modal overflows on mobile')
 await m.locator('button[form=pc-evidence-form]').click();await ef(m).waitFor({state:'detached'})
 await m.locator('.pc-card').filter({has:m.locator('.pc-badge[data-status=received]')}).locator('.pc-history summary').click()
 await m.getByText('Declared supplier document amount: 101,25 CHF').or(m.getByText('Declared supplier document amount: 101.25 CHF')).waitFor()
 await mobileReceipt.click();await ef(m).locator('[name=action]').selectOption('void')
 assert.equal(await ef(m).locator('[name=amount]').isVisible(),false)
 await ef(m).locator('[name=reason]').fill('Incorrect declaration');await ef(m).locator('[name=verified]').check()
 await m.locator('button[form=pc-evidence-form]').click();await ef(m).waitFor({state:'detached'})
 await m.locator('.pc-card').filter({has:m.locator('.pc-badge[data-status=received]')}).locator('.pc-history summary').click()
 await m.getByText('Declared supplier document amount: Voided').waitFor()
 assert.equal(db.prepare('SELECT count(*) n FROM procurement_receipt_evidence').get().n,4)
 await shot(m,'procurement-mobile-received');await phone.end()
 const sf=await context(staff,true,'ru'),s=sf.p;await s.goto(detail);await s.getByRole('alert').getByText(/Закупки доступны/).waitFor()
 assert.equal(await s.locator('#section-links a[href="#/procurement"]').count(),0);assert.equal(await s.locator('[data-procurement-action=receive]').count(),0)
 await sf.end()
 console.log('Procurement browser: manager order-demand entry, exact structured counterparty through receipt, evidence and placement, draft, external confirmation, partial stock receipt, cancel remainder, queue, mobile confirmed receipt, immutable receipt document declarations and correction/void, stock exact, staff denial; no external traffic.')
}catch(e){console.error(redact(e.stack||e,secrets));process.exitCode=1}
finally{for(const guard of guards)await guard.close();await browser?.close();db?.close();control?.close();await server.close();rmSync(tmp,{recursive:true,force:true})}
