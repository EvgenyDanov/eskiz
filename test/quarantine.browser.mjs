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
const temp=mkdtempSync(join(tmpdir(),'eskiz-quarantine-browser-')),dest=join(temp,'instance'),server=await createHttpTestServer()
let browser,db,control;const secrets=[]
const shotDir=process.env.PSC_QUARANTINE_SCREENSHOTS;if(shotDir)mkdirSync(shotDir,{recursive:true})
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
 const bin=(await write('storage/locations',{kind:'bin',warehouse_id:warehouse.id,parent_uid:null,code:'01',name:'Ячейка 01'})).location
 await write('storage/commands',{request_id:'fixture-place1',kind:'place',variant_id:variant.id,quantity_minor:3000,to_uid:bin.uid,to_revision:0})
 const demand=(await write('production-demands/job/'+job,{request_id:'fixture-demand-job',variant_id:variant.id,quantity_minor:4000,source:'from_stock',purpose:'PRIVATE JOB NOTES'})).demand

 const staff=await context(staffToken,true),phone=staff.p
 await phone.goto(server.base+'/#/storage/'+bin.uid)
 await phone.locator('.sl-stock a[href*="#/quarantine?new=1"]').click()
 const f=phone.locator('#q-form')
 await f.locator('[name=warehouse] option[value="'+warehouse.id+'"]').waitFor({state:'attached'});assert.equal(await f.locator('[name=warehouse]').inputValue(),String(warehouse.id))
 await f.locator('[name=quantity]').fill('2')
 await f.locator('[name=reason]').fill('Брак ткани в ячейке 01')
 await screenshot(phone,'report-mobile')
 await phone.locator('button[form=q-form]').click()
 await phone.waitForURL(/#\/quarantine\/[a-f0-9-]{36}$/)
 await phone.locator('.q-status').getByText('Ожидает приёмки').waitFor()
 const reportURL=phone.url(),reportId=reportURL.split('/').pop(),reportCode=(await phone.locator('.q-eyebrow').innerText()).split(' · ')[0]
 assert.equal(await phone.locator('[data-q-action=accept]').count(),0)
 await phone.locator('.q-label img').waitFor()
 assert(await phone.locator('.q-label img').evaluate(el=>el.complete&&el.naturalWidth>0))
 const total=()=>db.prepare('SELECT quantity_minor FROM inventory_positions WHERE warehouse_id=? AND variant_id=?').get(warehouse.id,variant.id).quantity_minor
 const cells=()=>db.prepare('SELECT coalesce(sum(quantity_minor),0) n FROM storage_current WHERE variant_id=?').get(variant.id).n
 assert.equal(total(),5000);assert.equal(cells(),3000)
 const manager=await context(owner,false),page=manager.p
 await page.goto(server.base+'/#/quarantine')
 await page.locator('a[href="#/quarantine/'+reportId+'"]').click()
 await page.locator('[data-q-action=accept]').click()
 const mf=page.locator('#q-form')
 await mf.locator('[name=sourceFilter]').fill(bin.path);const sourceOption=mf.locator('[name=source] option').filter({hasText:bin.path});await sourceOption.waitFor({state:'attached'});await mf.locator('[name=source]').selectOption(await sourceOption.getAttribute('value'))
 await mf.locator('[name=reason]').fill('Брак подтверждён кладовщиком')
 await screenshot(page,'accept-desktop')
 await page.locator('button[form=q-form]').click()
 await page.locator('.q-status').getByText('В карантине').waitFor()
 assert.equal(total(),5000);assert.equal(cells(),1000)
 await page.goto(server.base+'/#/inventory')
 await page.locator('.inv-row').getByText(/В карантине: 2 кг/).waitFor()
 await page.goto(server.base+'/#/storage')
 await page.locator('#sl-lookup').click()
 await page.locator('.sl-lookup-search input').fill('0000000012348')
 await page.locator('.sl-lookup-search button').click()
 await page.locator('[data-look-variant="'+variant.id+'"]').click()
 const balancePanel=page.locator('.sl-lookup-results .sl-warehouse-balance')
 await balancePanel.getByText('В карантине',{exact:true}).waitFor()
 assert.match(await balancePanel.innerText(),/В карантине\s+2 кг/)
 assert.match(await balancePanel.innerText(),/Без адреса на складе\s+2 кг/)
 await page.locator('.modal-f [data-close]').click()
 await page.goto(reportURL)
 await page.locator('[data-q-action=start_repair]').click()
 await mf.locator('[name=reason]').fill('Пробуем исправить')
 await page.locator('button[form=q-form]').click()
 await page.locator('.q-status').getByText('На ремонте').waitFor()
 await page.locator('[data-q-action=release]').click()
 await mf.locator('[name=quantity]').fill('1,25')
 await mf.locator('[name=reason]').fill('Восстановлено')
 await page.locator('button[form=q-form]').click()
 await page.locator('.q-metrics dd').getByText(/0[.,]75 кг/).waitFor()
 assert.equal(total(),5000);assert.equal(cells(),1000)
 await page.locator('[data-q-action=scrap]').click()
 await mf.locator('[name=quantity]').fill('0,75')
 await mf.locator('[name=reason]').fill('Не подлежит ремонту')
 await mf.locator('[name=confirmScrap]').check()
 await page.locator('button[form=q-form]').click()
 await page.locator('.q-status').getByText('Закрыто').waitFor()
 assert.equal(total(),4250);assert.equal(cells(),1000)
 await screenshot(page,'closed-desktop')
 const r=await fetch(server.base+'/api/inventory/position?warehouse_id='+warehouse.id+'&variant_id='+variant.id,{headers:{Cookie:'psc_session='+owner}})
 const position=await r.json();assert.equal(position.quarantined_minor,0);assert.equal(position.unassigned_minor,3250)
 await page.goto(server.base+'/#/inventory')
 await page.locator('[data-tab=journal]').click()
 const scrapRow=page.locator('.inv-row').filter({hasText:'Списание брака'})
 await scrapRow.waitFor();assert.equal(await scrapRow.locator('[data-action=reverse]').count(),0)
 await manager.end()
 await phone.goto(server.base+'/#/quarantine')
 await phone.locator('#q-scan input').fill(reportCode)
 await phone.locator('#q-scan button').click()
 await phone.waitForURL(reportURL)
 await phone.locator('.q-status').getByText('Закрыто').waitFor()
 assert.equal(await phone.locator('[data-q-action=scrap]').count(),0)
 assert(await phone.locator('.q').evaluate(el=>el.scrollWidth<=el.clientWidth+2),'Quarantine UI overflows on mobile')
 await phone.goto(server.base+'/#/production-demands/job/'+job)
 await phone.locator('a[href*="#/quarantine?new=1"]').click()
 await f.locator('[name=warehouse]').selectOption(String(warehouse.id))
 await f.locator('[name=quantity]').fill('0,5')
 await f.locator('[name=reason]').fill('Обнаружено по заказу')
 await phone.locator('button[form=q-form]').click()
 await phone.waitForURL(/#\/quarantine\/[a-f0-9-]{36}$/)
 await phone.locator('.q-eyebrow').getByText(/J-BROWSER/).waitFor()
 assert.equal(await phone.getByText('PRIVATE JOB NOTES').count(),0)
 await staff.end()
 const other=await context(otherToken,true)
 await other.p.addInitScript(()=>localStorage.setItem('eskiz-interface-language','en'))
 await other.p.goto(server.base+'/#/quarantine')
 await other.p.getByText('No matching reports.',{exact:true}).waitFor()
 await other.p.locator('#q-new').click()
 const of=other.p.locator('#q-form')
 await of.locator('[name=search]').fill('0000000012348')
 await of.locator('#q-find').click()
 await of.locator('[data-q-action=choose]').click()
 await of.locator('[name=warehouse]').selectOption(String(warehouse.id))
 await of.locator('[name=quantity]').fill('0.25')
 await of.locator('[name=reason]').fill('Other staff report')
 await other.p.locator('button[form=q-form]').click()
 await other.p.waitForURL(/#\/quarantine\/[a-f0-9-]{36}$/)
 await other.p.locator('.q-status').getByText('Awaiting acceptance').waitFor()
 assert.equal(total(),4250);assert.equal(cells(),1000)
 await other.end()
 const anonContext=await browser.newContext({serviceWorkers:'block'}),guardEvidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]}
 const guard=await isolateBrowser(anonContext,server.base,guardEvidence),anon=await anonContext.newPage()
 await anon.goto(reportURL,{waitUntil:'domcontentloaded'});await anon.waitForURL(/\/login#\/quarantine\//,{waitUntil:'domcontentloaded'})
 await anon.locator('input[name=email]').fill(readDemoEmail(dest));await anon.locator('input[name=password]').fill(password)
 await anon.locator('#submit').click();await anon.waitForURL(reportURL,{waitUntil:'domcontentloaded'});await anon.locator('.q-status').getByText('Закрыто').waitFor()
 await guard.close();await anonContext.close()
 assert.equal(db.prepare('SELECT count(*) n FROM inventory_documents').get().n,2)
 console.log('Quarantine browser: staff own mobile report from bin and order, manager confirms source, repair, partial release and scrap, direct QR/login, other staff isolation, English barcode report, quantity conservation.')
}catch(e){console.error(redact(e.stack||e,secrets));process.exitCode=1}
finally{await browser?.close();db?.close();control?.close();await server.close();rmSync(temp,{recursive:true,force:true})}
