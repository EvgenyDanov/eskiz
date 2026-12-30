/** Synthetic browser smoke, no external traffic.
 * PSC_PLAYWRIGHT_MODULE=/absolute/path/index.mjs PSC_CHROMIUM_PATH=/usr/bin/chromium node test/storage-ui.browser.mjs
 */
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
const tools=process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools','node_modules','playwright','index.mjs')
const {chromium}=await import(pathToFileURL(tools).href)
const temp=mkdtempSync(join(tmpdir(),'eskiz-replacement-browser-')),dest=join(temp,'instance'),server=await createHttpTestServer()
let browser,db,control;const secrets=[]
const shotDir=process.env.PSC_REPLACEMENT_SCREENSHOTS;if(shotDir)mkdirSync(shotDir,{recursive:true})
const screenshot=async(p,name)=>{if(shotDir)await p.screenshot({path:join(shotDir,name+'.png'),fullPage:true,animations:'disabled'})}
try{
 const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:resolve(new URL('..',import.meta.url).pathname),encoding:'utf8',timeout:120000})
 assert.equal(built.status,0,'Isolated demo preparation failed')
 const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8')),password=readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)?.[1]?.trim()
 secrets.push(env.PSC_SECRET,password)
 env.PSC_TICK_MS='3600000'
 control=new DatabaseSync(join(dest,'data/control.db'));control.exec('PRAGMA busy_timeout=5000')
 db=new DatabaseSync(join(dest,'data/tenants',readdirSync(join(dest,'data/tenants'))[0],'eskiz.db'))
 const job=Number(db.prepare("INSERT INTO jobs(job_number,title,status,stage) VALUES('J-BROWSER','Browser job','active','new')").run().lastInsertRowid)
 const member=control.prepare('SELECT * FROM members LIMIT 1').get()
 const staffId=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(member.tenant_id,'Staff','demand-browser@example.test',member.password_hash,'staff','active').lastInsertRowid)
 const staffToken='fixture-browser-staff-session';secrets.push(staffToken)
 control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(staffToken,member.tenant_id,staffId,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19))
 const otherId=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(member.tenant_id,'Second worker','picking-other@example.test',member.password_hash,'staff','active').lastInsertRowid)
 const otherToken='fixture-picking-other-session';secrets.push(otherToken)
 control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(otherToken,member.tenant_id,otherId,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19))
 await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
 const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password})});assert.equal(login.status,200)
 const owner=login.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0].slice('psc_session='.length);secrets.push(owner)
 const write=async(path,payload)=>{const r=await fetch(server.base+'/api/'+path,{method:'POST',headers:{'Content-Type':'application/json',Cookie:'psc_session='+owner},body:JSON.stringify(payload)});assert.equal(r.status,201);return r.json()}
 const item=(await write('catalog/items',{article:'MAT-01',name:'Материал',kind:'raw_material',supply_mode:'mixed',unit:'kg',precision:3})).item
 const variant=(await write('catalog/items/'+item.id+'/variants',{barcodes:[{type:'EAN13',code:'0000000012348'}],sku:'MAT-A',parameters:{Материал:'Сталь'}})).variant
 browser=await chromium.launch(process.env.PSC_CHROMIUM_PATH?{headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false}:{channel:'chrome',headless:true,chromiumSandbox:true})
 async function context(token,mobile){
  const c=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'})
  const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},isolation=await isolateBrowser(c,server.base,evidence)
  const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(String(e.message||e)))
  await c.addCookies([{name:'psc_session',value:token,url:server.base,httpOnly:true,sameSite:'Lax'}])
  return {p,async end(){await isolation.waitForIdle();await isolation.close();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[]);await c.close()}}
 }
 const warehouse=(await write('inventory/warehouses',{code:'WH-BROWSER',name:'Склад тест'})).warehouse
 await write('inventory/documents',{kind:'opening',request_id:'fixture-opening-stock',reason:'Fixture',lines:[{warehouse_id:warehouse.id,variant_id:variant.id,quantity_minor:5000,revision:0}]})
 const demand=(await write('production-demands/job/'+job,{request_id:'fixture-demand-job',variant_id:variant.id,quantity_minor:4000,source:'from_stock',purpose:'PRIVATE JOB NOTES'})).demand
 const hu=(await write('handling-commands',{request_id:'fixture-unit',kind:'create',reason:'Fixture',demand_uid:demand.uid,warehouse_id:warehouse.id})).units[0]
 await write('handling-commands',{request_id:'fixture-pack',kind:'pack',reason:'Fixture',unit_id:hu.id,revision:hu.revision,custody_revision:hu.custody_revision??0,quantity_minor:3000})

 const staff=await context(staffToken,true),phone=staff.p
 await phone.goto(server.base+'/#/production-demands/job/'+job)
 await phone.locator('a[href*="#/quarantine?new=1"]').click()
 const f=phone.locator('#q-form')
 await f.locator('[name=warehouse]').selectOption(String(warehouse.id))
 await f.locator('[name=quantity]').fill('1')
 await f.locator('[name=reason]').fill('Брак товара из тары '+hu.display_code)
 await phone.locator('button[form=q-form]').click()
 await phone.waitForURL(/#\/quarantine\/[a-f0-9-]{36}$/)
 await phone.locator('.q-status').getByText('Ожидает приёмки').waitFor()
 const reportURL=phone.url(),reportId=reportURL.split('/').pop()
 assert.equal(await phone.locator('#q-replacement-create').count(),0)
 const manager=await context(owner,false),page=manager.p
 await page.goto(reportURL)
 await page.locator('#q-replacements').getByText('Брак ещё не принят в карантин.').waitFor()
 assert.equal(await page.locator('#q-replacement-create').count(),0)
 await page.locator('[data-q-action=accept]').click()
 const mf=page.locator('#q-form');await mf.locator('[name=sourceFilter]').fill(hu.display_code)
 const sourceOption=mf.locator('[name=source] option').filter({hasText:hu.display_code})
 await sourceOption.waitFor({state:'attached'});await mf.locator('[name=source]').selectOption(await sourceOption.getAttribute('value'))
 await mf.locator('[name=reason]').fill('Брак подтверждён из тары заказа')
 await page.locator('button[form=q-form]').click()
 await page.locator('.q-status').getByText('В карантине').waitFor()
 await page.locator('#q-replacement-create').waitFor()
 const stock=()=>db.prepare('SELECT quantity_minor FROM inventory_positions WHERE warehouse_id=? AND variant_id=?').get(warehouse.id,variant.id).quantity_minor
 const inHU=()=>db.prepare('SELECT quantity_minor FROM handling_current WHERE id=?').get(hu.id).quantity_minor
 assert.equal(stock(),5000);assert.equal(inHU(),2000)
 assert.match(await page.locator('#q-replacements .q-metrics').first().innerText(),/Можно создать сейчас\s+1 кг/)
 await page.locator('#q-replacement-create').click()
 await mf.locator('[name=quantity]').fill('1,1')
 await mf.locator('[name=source]').selectOption('from_stock')
 await mf.locator('[name=reason]').fill('Попытка сверх лимита')
 await page.locator('button[form=q-form]').click();await mf.locator('[role=alert]').getByText(/Проверьте/).waitFor()
 await mf.locator('[name=quantity]').fill('0,6')
 await mf.locator('[name=reason]').fill('Замена со склада')
 await page.locator('button[form=q-form]').click()
 await page.locator('#q-replacements .q-row').first().waitFor()
 assert.equal(stock(),5000);assert.equal(inHU(),2000)
 assert.match(await page.locator('#q-replacements .q-metrics').first().innerText(),/Можно создать сейчас\s+0[.,]4 кг/)
 const reserveChild=page.locator('#q-replacements a[href*="#/warehouse-picks?demand="]')
 await reserveChild.waitFor()
 await reserveChild.click()
 await page.locator('#pk-create').getByText(/0[.,]6 кг/).first().waitFor()
 await page.goto(reportURL)
 await page.locator('#q-replacement-create').waitFor()
 await screenshot(page,'replacement-desktop')
 await page.locator('#q-replacement-create').click()
 await mf.locator('[name=quantity]').fill('0,4')
 await mf.locator('[name=source]').selectOption('manufactured')
 await mf.locator('[name=reason]').fill('Замена изготовлением')
 await page.locator('button[form=q-form]').click()
 await page.locator('#q-replacements').getByText('Всё подтверждённое количество брака уже связано с заменами.').waitFor()
 assert.equal(await page.locator('#q-replacements .q-row').count(),2)
 assert.equal(await page.locator('#q-replacement-create').count(),0)
 assert.equal(stock(),5000);assert.equal(inHU(),2000);assert.equal(db.prepare('SELECT count(*) n FROM inventory_documents').get().n,1)
 // Cancellation is an existing requirement workflow. It must not restore the cap silently.
 const firstReplacement=await page.locator('#q-replacements a[href*="#/warehouse-picks?demand="]').getAttribute('href'),childUID=firstReplacement.split('=')[1]
 await page.locator('#q-replacements .q-row a[href^="#/production-demands/job/"]').first().click()
 await page.getByText(/Все связанные замены исходной потребности: 1 кг/).waitFor()
 await page.getByText(/Исходное количество без связанных замен: 3 кг/).waitFor()
 await page.locator('[data-pick="'+demand.uid+'"]').click()
 const preview=page.locator('#sl-picking .sl-stats')
 await preview.getByText('Все связанные замены исходной потребности',{exact:true}).waitFor()
 assert.match(await preview.innerText(),/Все связанные замены исходной потребности\s+1 кг/)
 await page.locator('.modal-f [data-close]').click()
 // Original reservation form must use effective remaining quantity = 4 - 2 handling - 1 linked.
 await page.locator('a[href="#/warehouse-picks?demand='+demand.uid+'"]').click()
 await page.locator('#pk-create').getByText('Ещё требуется зарезервировать',{exact:true}).waitFor()
 assert.match(await page.locator('#pk-create .pk-metrics').innerText(),/Ещё требуется зарезервировать\s+1 кг/)
 await page.goto(server.base+'/#/production-demands/job/'+job)
 const childCancel=page.locator('[data-cancel="'+childUID+'"]')
 await childCancel.click()
 await page.locator('#pd-reason').fill('Отмена после проверки')
 await page.locator('button[form=pd-cancel]').first().click()
 await page.locator('[data-cancel="'+childUID+'"]').waitFor({state:'detached'})
 await page.goto(reportURL)
 await page.locator('#q-replacements .q-row .q-status').getByText('Отменена',{exact:true}).waitFor()
 assert.equal(await page.locator('#q-replacement-create').count(),0)
 assert.match(await page.locator('#q-replacements').innerText(),/Отменённые потребности на замену учитываются/)
 await manager.end()
 await phone.reload({waitUntil:'domcontentloaded'})
 await phone.locator('#q-replacements .q-row').first().waitFor()
 assert.equal(await phone.locator('#q-replacements .q-row').count(),2)
 assert.equal(await phone.locator('#q-replacement-create').count(),0)
 assert.equal(await phone.locator('#q-replacements a').count(),0)
 assert.equal(await phone.locator('#q-replacements').getByText('Замена со склада').count(),0)
 assert(await phone.locator('.q').evaluate(el=>el.scrollWidth<=el.clientWidth+2),'Replacement mobile overflow')
 await screenshot(phone,'replacement-staff-mobile')
 await staff.end()
 const other=await context(otherToken,true)
 await other.p.addInitScript(()=>localStorage.setItem('eskiz-interface-language','en'))
 await other.p.goto(server.base+'/#/quarantine')
 await other.p.getByText('No matching reports.',{exact:true}).waitFor()
 await other.end()
 console.log('Replacement browser: staff report tied to original order; manager HU intake, explicit 0.6 stock + 0.4 manufacture replacements, cap and cancellation remain, staff readonly/minimal, no change to physical stock or HU on creation.')
}catch(e){console.error(redact(e.stack||e,secrets));process.exitCode=1}
finally{await browser?.close();db?.close();control?.close();await server.close();rmSync(temp,{recursive:true,force:true})}
