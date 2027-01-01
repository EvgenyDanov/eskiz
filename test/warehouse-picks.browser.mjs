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
const temp=mkdtempSync(join(tmpdir(),'eskiz-picking-browser-')),dest=join(temp,'instance'),server=await createHttpTestServer()
let browser,db,control;const secrets=[]
const shotDir=process.env.PSC_PICKING_SCREENSHOTS;if(shotDir)mkdirSync(shotDir,{recursive:true})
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
 const item=(await write('inventory/items',{article:'MAT-01',name:'Материал',kind:'raw_material',supply_mode:'mixed',unit:'kg',precision:3})).item
 const variant=(await write('inventory/items/'+item.id+'/variants',{sku:'MAT-A',parameters:{Материал:'Сталь'}})).variant
 browser=await chromium.launch(process.env.PSC_CHROMIUM_PATH?{headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false}:{channel:'chrome',headless:true,chromiumSandbox:true})
 async function context(token,mobile){
  const c=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'})
  const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},isolation=await isolateBrowser(c,server.base,evidence)
  const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(String(e.message||e)))
  await c.addCookies([{name:'psc_session',value:token,url:server.base,httpOnly:true,sameSite:'Lax'}])
  return {p,async end(){await isolation.waitForIdle();await isolation.close();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])}}
 }
 const warehouse=(await write('inventory/warehouses',{code:'WH-BROWSER',name:'Склад тест'})).warehouse
 await write('inventory/documents',{kind:'opening',request_id:'fixture-opening-stock',reason:'Fixture',lines:[{warehouse_id:warehouse.id,variant_id:variant.id,quantity_minor:7000,revision:0}]})
 const bin1=(await write('storage/locations',{kind:'bin',warehouse_id:warehouse.id,parent_uid:null,code:'01',name:'Ячейка 01'})).location
 const bin2=(await write('storage/locations',{kind:'bin',warehouse_id:warehouse.id,parent_uid:null,code:'02',name:'Ячейка 02'})).location
 await write('storage/commands',{request_id:'fixture-place1',kind:'place',variant_id:variant.id,quantity_minor:2000,to_uid:bin1.uid,to_revision:0})
 await write('storage/commands',{request_id:'fixture-place2',kind:'place',variant_id:variant.id,quantity_minor:1500,to_uid:bin2.uid,to_revision:0})
 const bin3=(await write('storage/locations',{kind:'bin',warehouse_id:warehouse.id,parent_uid:null,code:'03',name:'Ячейка 03'})).location
 const bin4=(await write('storage/locations',{kind:'bin',warehouse_id:warehouse.id,parent_uid:null,code:'04',name:'Ячейка 04'})).location
 await write('storage/commands',{request_id:'fixture-place3',kind:'place',variant_id:variant.id,quantity_minor:1000,to_uid:bin3.uid,to_revision:0})
 await write('storage/commands',{request_id:'fixture-place4',kind:'place',variant_id:variant.id,quantity_minor:500,to_uid:bin4.uid,to_revision:0})

 const d=(await write('production-demands/job/'+job,{request_id:'fixture-demand-job',variant_id:variant.id,quantity_minor:4000,source:'from_stock',purpose:'Private job notes'})).demand

 const manager=await context(owner,false),page=manager.p
 await page.goto(server.base+'/#/production-demands/job/'+job)
 await page.locator('a[href="#/warehouse-picks?demand='+d.uid+'"]').click()
 const form=page.locator('#pk-create form')
 await form.locator('[name=warehouse]').selectOption(String(warehouse.id))
 await form.locator('[name=assigned]').selectOption(String(staffId))
 await form.locator('[data-pk-qty="3"]').waitFor()
 await form.locator('[data-pk-qty="3"]').fill('0,5')
 assert.match(await form.locator('#pk-total').innerText(),/0[.,]5/)
 await form.locator('[data-pk-qty="3"]').fill('0')
 await form.locator('[data-pk-qty="0"]').fill('2')
 await form.locator('[data-pk-qty="1"]').fill('1')
 await form.locator('[name=reason]').fill('Резерв для заказа')
 assert(await form.locator('[type=submit]').isDisabled(),'Partial reservation must require explicit consent')
 await form.locator('[name=partial]').check()
 await screenshot(page,'reserve-desktop')
 await form.locator('[type=submit]').click()
 await page.waitForURL(/#\/warehouse-picks\/[a-f0-9-]{36}$/)
 await page.locator('.pk-card .pk-task').first().waitFor()
 const taskURL=page.url()
 assert.equal(await page.locator('[data-pk-action=pick]').count(),0,'Manager not assigned must not pick')
 assert.equal(await page.locator('[data-pk-action=release]').count(),1)
 assert.equal(await page.locator('.pk-card .pk-task').count(),2)
 const staff=await context(staffToken,true),phone=staff.p
 await phone.goto(server.base+'/#/warehouse-picks')
 await phone.locator('.pk header h1').getByText('Мои задачи склада').waitFor()
 assert.equal(await phone.locator('.pk-list .pk-task').count(),1)
 await phone.locator('a[href="'+taskURL.split('#')[1].replace(/^/,'#')+'"]').click()
 await phone.locator('[data-pk-action=pick]').first().click()
 const cmd=phone.locator('#pk-command')
 await cmd.locator('[name=actual]').fill('1')
 await cmd.locator('[name=reason]').fill('Часть товара не найдена')
 await screenshot(phone,'pick-mobile')
 await phone.locator('button[form=pk-command]').click()
 await phone.locator('.pk-unit').first().waitFor()
 assert.match(await phone.locator('.pk-unit').first().innerText(),/Код тары/)
 await phone.locator('[data-pk-action=pick]').click()
 await cmd.locator('[name=unit] option').nth(1).waitFor({state:'attached'})
 await cmd.locator('[name=unit]').selectOption({index:1})
 await cmd.locator('[name=reason]').fill('Собрано полностью')
 await phone.locator('button[form=pk-command]').click()
 await phone.locator('.pk-status').getByText('Закрыта').waitFor()
 assert.equal(await phone.locator('.pk-unit').count(),2)
 assert.equal(await phone.locator('.pk-unit strong').nth(0).innerText(),await phone.locator('.pk-unit strong').nth(1).innerText())
 assert.equal(await phone.locator('[data-pk-action=release]').count(),0)
 assert.equal(await phone.getByText('Private job notes').count(),0)
 assert(await phone.locator('.pk').evaluate(el=>el.scrollWidth<=el.clientWidth+2),'Mobile picking page overflows')
 await screenshot(phone,'picked-mobile')
 assert.equal(db.prepare('SELECT quantity_minor FROM inventory_positions WHERE warehouse_id=? AND variant_id=?').get(warehouse.id,variant.id).quantity_minor,7000)
 assert.equal(db.prepare('SELECT sum(quantity_minor) n FROM handling_current WHERE demand_id=?').get(d.id).n,2000)
 assert.equal(db.prepare('SELECT sum(quantity_minor) n FROM storage_current WHERE variant_id=?').get(variant.id).n,3000)
 assert.equal(db.prepare('SELECT count(*) n FROM inventory_documents').get().n,1)
 await staff.end()
 const other=await context(otherToken,true)
 await other.p.addInitScript(()=>localStorage.setItem('eskiz-interface-language','en'))
 await other.p.goto(server.base+'/#/warehouse-picks')
 await other.p.getByText('No picking tasks yet.',{exact:true}).waitFor()
 assert.equal(await other.p.locator('.pk-list .pk-task').count(),0)
 await other.end()
 await page.goto(server.base+'/#/warehouse-picks?demand='+d.uid)
 await form.locator('[name=warehouse]').selectOption(String(warehouse.id))
 await form.locator('[name=assigned]').selectOption(String(staffId))
 await form.locator('[data-pk-action=suggest]').click()
 assert(await form.locator('[name=partial]').isHidden(),'Full reservation needs no partial consent')
 assert(await form.locator('[name=partial]').isDisabled())
 await form.locator('[name=reason]').fill('Остаток')
 await form.locator('[type=submit]').click()
 await page.waitForURL(/#\/warehouse-picks\/[a-f0-9-]{36}$/)
 await page.locator('[data-pk-action=reassign]').click()
 const managerCmd=page.locator('#pk-command')
 await managerCmd.locator('[name=assigned]').selectOption(String(otherId))
 await managerCmd.locator('[name=reason]').fill('Смена')
 await page.locator('button[form=pk-command]').click()
 await page.locator('.pk-title').first().getByText(/Second worker/).waitFor()
 await page.locator('[data-pk-action=release]').click()
 await managerCmd.locator('[name=reason]').fill('Заказ изменён')
 await page.locator('button[form=pk-command]').click()
 await page.locator('.pk-status').getByText('Закрыта').waitFor()
 await manager.end()
 const anonContext=await browser.newContext({serviceWorkers:'block'}),guardEvidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]}
 const guard=await isolateBrowser(anonContext,server.base,guardEvidence),anon=await anonContext.newPage()
 await anon.goto(taskURL);await anon.waitForURL(/\/login#\/warehouse-picks\//)
 await anon.locator('input[name=email]').fill(readDemoEmail(dest));await anon.locator('input[name=password]').fill(password)
 await anon.locator('#submit').click();await anon.waitForURL(taskURL);await anon.locator('.pk-status').getByText('Закрыта').waitFor()
 await guard.close();await anonContext.close()
 console.log('Picking browser: manager demand→selected bins→explicit partial reserve→assigned staff mobile actual shortage+same container→manager reassign/release; other staff isolation, English, no physical stock change.')
}catch(e){console.error(redact(e.stack||e,secrets));process.exitCode=1}
finally{await browser?.close();db?.close();control?.close();await server.close();rmSync(temp,{recursive:true,force:true})}
