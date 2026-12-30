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
const temp=mkdtempSync(join(tmpdir(),'eskiz-transfer-browser-')),dest=join(temp,'instance'),server=await createHttpTestServer()
let browser,db,control;const secrets=[]
const shotDir=process.env.PSC_TRANSFER_SCREENSHOTS;if(shotDir)mkdirSync(shotDir,{recursive:true})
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
 const src=(await write('inventory/warehouses',{code:'WH-SOURCE',name:'Исходный склад'})).warehouse
 const dst=(await write('inventory/warehouses',{code:'WH-DEST',name:'Принимающий склад'})).warehouse
 const unknown=(await write('inventory/warehouses',{code:'WH-UNKNOWN',name:'Не учтённый склад'})).warehouse
 await write('inventory/documents',{kind:'opening',request_id:'fixture-opening-stock',reason:'Fixture',lines:[{warehouse_id:src.id,variant_id:variant.id,quantity_minor:5000,revision:0},{warehouse_id:dst.id,variant_id:variant.id,quantity_minor:0,revision:0}]})
 const manager=await context(owner,false),page=manager.p
 await page.goto(server.base+'/#/inventory')
 await page.locator('a[href="#/warehouse-transfers?new=1&variant='+variant.id+'&warehouse='+src.id+'"]').first().click()
 const f=page.locator('#wt-form')
 await f.locator('[name=from] option[value="'+src.id+'"]').waitFor({state:'attached'})
 assert.equal(await f.locator('[name=from]').inputValue(),String(src.id))
 assert.equal(await f.locator('[name=to] option[value="'+unknown.id+'"]').count(),0)
 assert.equal(await f.locator('[name=receiver] option[value="'+member.id+'"]').count(),0)
 await f.locator('[name=to]').selectOption(String(dst.id))
 await f.locator('[name=receiver]').selectOption(String(staffId))
 await f.locator('[name=quantity]').fill('3')
 await f.locator('[name=reason]').fill('Фактически отправлено на склад')
 await screenshot(page,'dispatch-desktop')
 await page.locator('button[form=wt-form]').click()
 await page.waitForURL(/#\/warehouse-transfers\/[a-f0-9-]{36}$/)
 await page.locator('.wt-status').getByText('В пути').waitFor()
 const transferURL=page.url(),transferId=transferURL.split('/').pop(),transferCode=(await page.locator('.wt-eyebrow').innerText()).trim()
 assert.equal(await page.locator('[data-wt-action=receive]').count(),0)
 async function position(warehouse_id){const r=await fetch(server.base+'/api/inventory/position?'+new URLSearchParams({warehouse_id,variant_id:variant.id}),{headers:{Cookie:'psc_session='+owner}});return r.json()}
 let a=await position(src.id),b=await position(dst.id)
 assert.deepEqual([a.quantity_minor,a.outbound_transit_minor,a.unassigned_minor,b.quantity_minor,b.inbound_transit_minor,b.unassigned_minor],[5000,3000,2000,0,3000,0])
 await page.goto(server.base+'/#/inventory')
 await page.locator('.inv-row').getByText(/Отправлено, ещё в пути: 3 кг/).waitFor()
 await page.locator('.inv-row').getByText(/Ожидается к приёмке: 3 кг/).waitFor()
 await page.goto(server.base+'/#/storage')
 await page.locator('#sl-lookup').click()
 await page.locator('.sl-lookup-search input').fill('MAT-A')
 await page.locator('.sl-lookup-search button').click()
 await page.locator('[data-look-variant="'+variant.id+'"]').click()
 const balances=page.locator('.sl-lookup-results .sl-warehouse-balance')
 await balances.first().waitFor()
 assert.match(await balances.filter({hasText:'Исходный склад'}).innerText(),/Отправлено, ещё в пути\s+3 кг/)
 assert.match(await balances.filter({hasText:'Принимающий склад'}).innerText(),/Ожидается к приёмке\s+3 кг/)
 await page.locator('.modal-f [data-close]').click()

 const staff=await context(staffToken,true),phone=staff.p
 await phone.goto(server.base+'/#/lookup')
 await phone.locator('#il-code').fill(transferCode)
 await phone.locator('#il-form button[type=submit]').click()
 await phone.locator('.il-row a[href="#/warehouse-transfers/'+transferId+'"]').click()
 await phone.waitForURL(transferURL)
 await phone.goto(server.base+'/#/warehouse-transfers')
 await phone.locator('#wt-scan input').fill(transferCode)
 await phone.locator('#wt-scan button').click()
 await phone.waitForURL(transferURL)
 await phone.locator('[data-wt-action=receive]').click()
 const sf=phone.locator('#wt-form')
 await sf.locator('[name=quantity]').fill('1,5')
 await sf.locator('[name=reason]').fill('Фактически получено')
 await screenshot(phone,'receive-mobile')
 await phone.locator('button[form=wt-form]').click()
 await phone.locator('.wt-metrics dd').getByText(/1[.,]5 кг/).first().waitFor()
 a=await position(src.id);b=await position(dst.id)
 assert.deepEqual([a.quantity_minor,a.outbound_transit_minor,b.quantity_minor,b.inbound_transit_minor],[3500,1500,1500,1500])
 await phone.locator('[data-wt-action=discrepancy]').click()
 await sf.locator('[name=reason]').fill('Остаток ещё не прибыл')
 await phone.locator('button[form=wt-form]').click()
 await phone.locator('.wt-history').getByText('Расхождение зафиксировано').waitFor()
 a=await position(src.id);b=await position(dst.id);assert.deepEqual([a.outbound_transit_minor,b.inbound_transit_minor],[1500,1500])
 assert.equal(await phone.locator('[data-wt-action=return]').count(),0)
 assert(await phone.locator('.wt').evaluate(el=>el.scrollWidth<=el.clientWidth+2),'Transfer mobile overflow: '+JSON.stringify(await phone.locator('.wt').evaluate(el=>({width:el.clientWidth,scroll:el.scrollWidth,wide:[...el.querySelectorAll('*')].filter(x=>x.scrollWidth>x.clientWidth+3).map(x=>[x.tagName,x.className,x.clientWidth,x.scrollWidth]).slice(0,12)}))))
 await phone.locator('.wt-label img').waitFor();assert(await phone.locator('.wt-label img').evaluate(el=>el.complete&&el.naturalWidth>0))
 await staff.end()

 await page.goto(transferURL)
 await page.locator('[data-wt-action=reassign]').click()
 await f.locator('[name=receiver]').selectOption(String(otherId))
 await f.locator('[name=reason]').fill('Другая смена')
 await page.locator('button[form=wt-form]').click()
 await page.locator('.wt-title').getByText(/Second worker/).waitFor()
 await page.locator('[data-wt-action=return]').click()
 await f.locator('[name=quantity]').fill('0,5')
 await f.locator('[name=reason]').fill('Часть товара вернулась физически')
 await f.locator('[name=confirmReturn]').check()
 await page.locator('button[form=wt-form]').click()
 await page.locator('.wt-history').getByText('Физически возвращено',{exact:true}).waitFor()
 a=await position(src.id);b=await position(dst.id);assert.deepEqual([a.quantity_minor,a.outbound_transit_minor,b.quantity_minor,b.inbound_transit_minor],[3500,1000,1500,1000])
 const other=await context(otherToken,true)
 await other.p.addInitScript(()=>localStorage.setItem('eskiz-interface-language','en'))
 await other.p.goto(transferURL)
 await other.p.locator('[data-wt-action=receive]').click()
 const of=other.p.locator('#wt-form')
 await of.locator('[name=quantity]').fill('1')
 await of.locator('[name=reason]').fill('Remaining goods arrived')
 await other.p.locator('button[form=wt-form]').click()
 await other.p.locator('.wt-status').getByText('Resolved in parts').waitFor()
 await other.end()
 a=await position(src.id);b=await position(dst.id);assert.deepEqual([a.quantity_minor,a.outbound_transit_minor,b.quantity_minor,b.inbound_transit_minor],[2500,0,2500,0])
 assert.equal(db.prepare('SELECT count(*) n FROM inventory_documents').get().n,3)
 await page.goto(server.base+'/#/inventory')
 await page.locator('[data-tab=journal]').click()
 const confirmed=page.locator('.inv-row').filter({hasText:'Подтверждённая передача между складами'})
 await confirmed.first().waitFor();assert.equal(await confirmed.count(),2);assert.equal(await confirmed.locator('[data-action=reverse]').count(),0)
 await manager.end()
 const old=await context(staffToken,true);await old.p.goto(server.base+'/#/warehouse-transfers');await old.p.getByText('Нет подходящих передач.',{exact:true}).waitFor()
 await old.p.goto(server.base+'/#/lookup')
 await old.p.locator('#il-code').fill(transferCode)
 await old.p.locator('#il-form button[type=submit]').click()
 await old.p.locator('#il-result').getByText(/Нет доступного точного совпадения/).waitFor()
 await old.end()
 const anonContext=await browser.newContext({serviceWorkers:'block'}),guardEvidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]}
 const guard=await isolateBrowser(anonContext,server.base,guardEvidence),anon=await anonContext.newPage()
 await anon.goto(transferURL,{waitUntil:'domcontentloaded'});await anon.waitForURL(/\/login#\/warehouse-transfers\//,{waitUntil:'domcontentloaded'})
 await anon.locator('input[name=email]').fill(readDemoEmail(dest));await anon.locator('input[name=password]').fill(password)
 await anon.locator('#submit').click();await anon.waitForURL(transferURL,{waitUntil:'domcontentloaded'});await anon.locator('.wt-status').getByText('Завершено частями').waitFor()
 await guard.close();await anonContext.close()
 console.log('Transfer browser: manager dispatch from existing inventory, outbound/inbound breakdown, assigned staff partial actual receipt/discrepancy, reassign and physical return, second staff final receipt and old receiver isolation, no generic reversal, QR/login same record.')
}catch(e){console.error(redact(e.stack||e,secrets));process.exitCode=1}
finally{await browser?.close();db?.close();control?.close();await server.close();rmSync(temp,{recursive:true,force:true})}
